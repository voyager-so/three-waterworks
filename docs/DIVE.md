# Below the reef

Open `?scene=dive` in the lab. Orbit starts below water in the lane between the reefs. **Look up** points through Snell's window toward the sun. **Overhead** shows the same fish through the refracting surface. **Surface swim** moves through the interface and returns to air. Spray toggles bubbles and illuminated particles as well as splash droplets.

## A submerged camera

Use a WebGPU renderer, a perspective camera, one ocean, and a near plane around 5 cm. Draw the host's opaque underwater geometry before water. Supply linear color and let the final render pipeline handle tone mapping.

```ts
import { createOcean, createCaustics, createDivePass } from 'three-waterworks'
import { positionWorld } from 'three/tsl'

const sea = createOcean(scene, {
  style: 'reef', size: 257, transmission: true, underwater: true, internalReflections: true,
})
const caustics = createCaustics(sea.simulation)
const pass = createDivePass({ caustics, field: sea.simulation, elevation: sea.elevation })

// Multiply the direct lighting term of a receiving node material by this node.
const irradiance = caustics.sample(positionWorld)

function frame(dt: number) {
  sea.step(renderer, dt)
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

## Light and water

- For each update, 768 × 768 surface samples trace the refracted solar direction through the analytic reef swell and the live interaction gradients. Bilinear accumulation into unsigned atomic bins allows multiple rays to contribute to a receiver. A second pass resolves four 384 × 384 layers and clears the bins. One RGBA16F texture stores irradiance at 1.5, 4.25, 7 and 9.75 m depth. Sampling interpolates in sheared coordinates so light stays aligned along the mean ray.
- The GPU map returns a relative multiplier on direct illumination. The projection assumes the default reef spectrum, its fixed sun and unit swell scale. It fades to one outside the inner 32 m square or beyond 12 m depth. It omits terrain shadows and internal occlusion. Irradiance is limited to seven times the nominal value to bound flicker.
- The two-sided surface uses the water-to-air index ratio 1.333 from below. Beyond the critical angle it reflects submerged geometry when `internalReflections` is enabled. The option defaults to false in the library. Use `?scene=dive&reflections=off` to compare the procedural fallback. Inside the window, the sky and sun are evaluated along the refracted ray.
- The composite reconstructs the world position from scene depth. It tints and attenuates light according to the visible water path and integrates shaft intensity from the same four depth channels as the floor. Sixteen samples span the first 28 m or stop at the visible surface. Equal intervals of optical attenuation put more samples near the eye. Off-axis paths use coarser mip levels to reduce flicker. This adds a sampler and 16 reads per submerged pixel, reusing the existing map and passes. Omitting the `caustics` option uses a procedural aperture with no map reads that is independent of the projector. A local CPU swell tangent approximates the position of the near plane relative to the waterline. It omits local GPU disturbances, so large splashes through the eye can reveal a mismatch. Transparent particles receive the depth of the scene behind them.
- The default ocean transmission shader also contains an artistic approximation of seabed focusing. Avoid multiplying that term again in other post effects. The dive renderer uses its projected light for receiving geometry and retains screen-space refraction from above.

## Internal reflections

The opt-in mirror captures the underwater scene at half the drawing-buffer width and height from a virtual camera reflected across mean sea level. It adds one scene draw while the camera is below that plane and owns an RGBA16F target with depth. The capture omits recursive reflections. Surface slopes deflect the reflected ray toward a nominal receiver 6 m down. The optical path uses the sampled depth corrected for the mirror's oblique clipping plane. Only the reflected segment receives extra absorption. The post pass already handles the segment between the eye and the surface.

This approximation can misplace nearby fish or high-relief features because a single planar capture lacks the full directional radiance field. Unreliable samples blend into a procedural reef estimate near the border, at grazing angles, beyond useful range and as the eye rises through the last 61 cm. Submerged objects crossing a wave crest can be clipped at the mean plane. Standard WebGPU forward depth and perspective projection are assumed.

## Crossing a disturbed surface

Pass the ocean simulation as the `field` option to `createDivePass` for an open-water grid centred at the origin. The near-plane mask then follows the actual displaced triangles around the camera, including splash impulses. The previous base-swell tangent remains the fallback outside this 4 × 4 vertex block or without the field. Use a short near plane (about 5 cm). This path assumes the default quarter-metre mesh, a fixed 64 m interaction patch and no shoreline attenuation of the local disturbance.

Each frame samples the supplied elevation callback 16 additional times. Three fullscreen vertices gather the corresponding interaction heights into four interpolated vectors, using 16 field reads per vertex at size 257 or 64 at other resolutions. The fragment shader evaluates the local triangle height without storage reads. No additional scene draw, compute dispatch or GPU readback is required in production.

Run `node tests/crossing-probe.mjs` with the usual browser probe environment. The test freezes a splash and places the near-plane centre on its measured crest, then raises the camera 5 cm. It compares the field-aware and base-only composites on the same frames. The temporary readback is only for camera placement in the test.

## Verification

The test reads back a square of the projected field at seven metres depth. On SwiftShader the mean was 0.991, the peak reached the clamp at 7, and repeated evaluation at the same time produced zero drift. The smoke check verifies that the pattern evolves and reacts to a splash. The camera tests cover a submerged orbit, the sky window, overhead refraction and the descent. Hardware performance remains unmeasured.

## Water on the lens

Set `wetLens: true` in the options to leave a draining film and refracting drops on the camera after surfacing.

```ts
const pass = createDivePass({ caustics, field: sea.simulation, elevation: sea.elevation, wetLens: true })
pass.update(renderer, sea.time)
pass.render(renderer, scene, camera)
```

The lens arms at 1.5 cm below the supplied surface and starts draining 5 mm above it. Its clock follows simulation seconds. The film clears in about half a second and residual beads disappear within 3.25 seconds. The effect reuses the current scene colour in the existing composite and adds up to three texture reads where the film or beads are visible. Underwater pixels retain normal underwater scattering.

If the camera can dive and emerge between renders, call `pass.update(renderer, seconds, { position: worldEye })` at each intermediate simulation tick. Repeating the final pose in `render` is safe. Call `pass.resetLens()` for a camera cut. Rewinding time automatically clears the retained state. Tracking uses the supplied CPU elevation, so a local splash present only in the GPU field can move the visible waterline without wetting the lens.

Open `?scene=dive&camera=breach` to swim to the surface. The camera follows an eight-second arc relative to the analytic swell. It passes out of the water at 1.5 seconds. The demo also tracks the lens during simulation-only steps so a capture at tick 145 sees the same residual water as playback. Camera cuts reset this history.

## Swimming with the reef manta

Use `?scene=dive&camera=manta`. The camera follows a prescribed route and turns to keep both wing tips in view. The body deforms in the vertex shader. A smaller CPU mesh projects the moving silhouette along the light direction, so the shadow follows the sand and reef without a transparent plane.

Three schools share one instanced draw. Their 129 fish turn and accelerate at 30 Hz, responding to neighbors, the camera, the manta and the available lane through the coral. Large seeks rebuild from a short warmup. The school responds to the sequence of camera poses, so jumping directly to a tick can give different positions from playing an entire sequence. The animals animate the scene and do not add momentum to the water solver.
