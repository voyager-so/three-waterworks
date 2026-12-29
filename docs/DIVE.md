# Underwater and split views

## A submerged camera

Use a WebGPU renderer, a perspective camera, one ocean, and a near plane around 5 cm. Draw the host's opaque underwater geometry before water. Supply linear color and let the final render pipeline handle tone mapping.

```ts
import { createOcean, createCaustics, createDivePass } from 'three-waterworks'
import { positionWorld } from 'three/tsl'

const sea = createOcean(scene, {
  style: 'reef', size: 257, transmission: true, underwater: true, internalReflections: true,
})
const caustics = createCaustics(sea.simulation)
const pass = createDivePass({
  caustics, field: sea.simulation, elevation: sea.elevation,
  depthLighting: true, meniscus: true,
})

// Multiply the direct lighting term of a receiving node material by this node.
const irradiance = caustics.sample(positionWorld)

function frame(dt: number, holdWaterline = false) {
  sea.step(renderer, dt)
  if (holdWaterline) {
    // Aim the camera just below the horizon and keep it near the moving surface.
    camera.position.y = sea.elevation(camera.position.x, camera.position.z) + .02
  }
  caustics.update(renderer, sea.time)
  pass.update(renderer, sea.time)
  pass.render(renderer, scene, camera)
}

function dispose() {
  pass.dispose()
  caustics.dispose()
  sea.dispose()
}
```

The pass replaces the host's normal render call. It owns one offscreen scene pass and the final composite. It borrows the scene and perspective camera. For a different camera, recreate the pass. The caller owns receiving materials and their geometry.

Give the scene visible objects above and below Y = 0, then call `frame(dt, true)` to follow the swell and see both views in one frame. Leave the second argument out to move the camera yourself.

## Caustics and refraction

- The GPU map returns a relative multiplier on direct illumination. The projection assumes the default reef spectrum, its fixed sun and unit swell scale. It fades to one outside the inner 32 m square or beyond 12 m depth. It omits terrain shadows and internal occlusion. Irradiance is limited to seven times the nominal value to bound flicker.
- The two-sided surface uses the water-to-air index ratio 1.333 from below. Beyond the critical angle it reflects submerged geometry when `internalReflections` is enabled. The option defaults to false in the library. Use `?scene=dive&reflections=off` to compare the procedural fallback. Inside the window, the sky and sun are evaluated along the refracted ray.

### Depth lighting

Set `depthLighting: true` on `createDivePass` for a deeper blue water column. The receiver loses red light faster than blue as sunlight travels down. Fog brightness depends on the elevation of the viewing ray and the depth of the water along it. Viewing distance applies a separate RGB extinction term. The absorption and deep colour options still override the defaults. The downwelling model assumes a mean surface at world Y = 0.

For clear, sunlit water, enable `focusedShafts: true` with `caustics`. This doubles the projector samples from 16 to 32 per submerged pixel. The forward scattering term follows high irradiance across neighbouring depth layers. With `depthLighting`, the same setting also adjusts white balance on nearby subjects and fades the direct image between 12 and 27 m, leaving the scattered light. These are photographic adjustments. Leave the option off to keep the default exposure and extinction response.

To cast a moving shadow across the light shafts, supply `shaftBlocker` with `caustics`. Use a mutable `Vector4` with the centre in world XZ followed by a half-axis in metres. A one-metre radius around the segment approximates the hull.

## Internal reflections

The opt-in mirror captures the underwater scene at half the drawing-buffer width and height from a virtual camera reflected across mean sea level. It adds one scene draw while the camera is below that plane and owns an RGBA16F target with depth. The capture omits recursive reflections. Surface slopes deflect the reflected ray toward a nominal receiver 6 m down. The optical path uses the sampled depth corrected for the mirror's oblique clipping plane. Only the reflected segment receives extra absorption. The post pass already handles the segment between the eye and the surface.

This approximation can misplace nearby fish or high-relief features because a single planar capture lacks the full directional radiance field. Unreliable samples blend into a procedural reef estimate near the border, at grazing angles, beyond useful range and as the eye rises through the last 61 cm. Submerged objects crossing a wave crest can be clipped at the mean plane. Standard WebGPU forward depth and perspective projection are assumed.

## Crossing a disturbed surface

Pass the ocean simulation as the `field` option to `createDivePass` for an open-water grid centred at the origin. The near-plane mask then follows the actual displaced triangles around the camera, including splash impulses. The base-swell tangent is the fallback outside this 4 × 4 vertex block or without the field. Use a short near plane (about 5 cm). This path assumes the default quarter-metre mesh, a fixed 64 m interaction patch and no shoreline attenuation of the local disturbance.

### Hold the waterline

Try `?scene=dive&camera=breach` beside a trawler. Append `&split=swell` to pitch with the waves or `&split=cross` to move through the surface.

Enable `meniscus: true` on `createDivePass` to use the effect with your own camera. The lens takes its signed distance from the displaced triangles where available. A narrow highlight and an internal fold follow that contour. The submerged view magnifies near the interface. Colour and depth use the same screen-space refraction offset. At forward-depth discontinuities the shader selects the colour at the matching texel centre so distant haze does not erode thin silhouettes. Enable `wetLens` separately for residual water after surfacing. The demo enables the extra lighting and meniscus at full resolution with reflections.

Use `meniscus: 'dome'` for a wider port. The contact line climbs around the edges as the water moves. With `wetLens: true`, a held waterline also leaves a few beads of spray above the lip. The regular film takes over when the camera emerges.

## Water on the lens

Set `wetLens: true` in the options to leave a draining film and refracting drops on the camera after surfacing.

```ts
const pass = createDivePass({ caustics, field: sea.simulation, elevation: sea.elevation, wetLens: true })
pass.update(renderer, sea.time)
pass.render(renderer, scene, camera)
```

The lens arms at 1.5 cm below the supplied surface and starts draining 5 mm above it. Its clock follows simulation seconds. The film clears in about half a second and residual beads disappear within 3.25 seconds. The effect reuses the current scene colour in the existing composite and adds up to three texture reads where the film or beads are visible. Underwater pixels retain normal underwater scattering.

If the camera can dive and emerge between renders, call `pass.update(renderer, seconds, { position: worldEye })` at each intermediate simulation tick. Repeating the final pose in `render` is safe. Call `pass.resetLens()` for a camera cut. Rewinding time automatically clears the retained state. Tracking uses the supplied CPU elevation, so a local splash present only in the GPU field can move the visible waterline without wetting the lens.
