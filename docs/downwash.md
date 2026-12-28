# Rotor downwash

An optional rotor source pushes water away from the region under a hovering hub. The existing interaction solver transports the wave and whitewater. The response works with a stationary patch or a moving wake window and can coexist with boat wakes and local splashes.

```ts
import { createBluewater, createInteractionField } from 'three-waterworks'

const pool = createInteractionField({
  size: 257, style: 'storm', swellScale: 0,
  moving: true, foamHistory: true, downwash: true,
})
const ocean = createBluewater(scene, { interaction: pool })

function advance(dt: number, t: number, hub: { x: number, z: number, vx: number, vz: number, clearance: number }) {
  pool.follow(renderer, hub.x, hub.z)
  pool.setDownwash({
    x: hub.x, z: hub.z, height: hub.clearance,
    vx: hub.vx, vz: hub.vz, radius: 6.7, intensity: 1,
  })
  pool.step(renderer, dt)
  ocean.update(renderer, t)
}
```

Pass world X/Z and height above mean water level in metres, horizontal velocity in m/s and a disc radius in metres. Intensity scales nominal thrust, from zero to twice nominal. Its default is 1. Radius defaults to 6.7 m. The range checks allow radius 0.25–50 m, height 0–500 m and horizontal speed up to 120 m/s. Choose a footprint that fits inside the 64 m interaction patch with room for the waves to travel. The demo scale assumes a 7–16 m hover.

The source persists until changed. Supply the latest pose before stepping. During short catch-up intervals the field interpolates the frame-end poses in world space. A large positional jump starts a fresh track. Call `pool.setDownwash(null)` to stop forcing. Existing waves and foam continue evolving.

## Coupling to spray

The last simulated footprint is available as `pool.downwash`. It is null before the first simulation tick and after shutdown. To place spray without a GPU readback, use `sampleDownwash(footprint, x, z)` in world coordinates. The output includes horizontal wind components, air speed, estimated vertical spray speed (`lift`), normalized agitation (`foam`) and X/Z water acceleration. Velocities are in m/s. Foam is a local source estimate. The actual accumulated foam and water elevation live in the GPU buffers. Pass a fourth argument equal to cell spacing to sample the staggered pressure differences used by the solver.

For standalone effects, `downwashFootprint(hub, seconds)` evaluates the same model without a field. The returned centre includes a travel-time lag. Sample along the ring at the returned radius with radial variation proportional to its width.

## Model and verification

This is an actuator-disc approximation tuned for visual interaction. A nominal 30 m/s contracted slipstream spreads with height. Conserving approximate momentum flux makes the air speed decrease inversely with its width. Horizontal motion reduces the stagnation pressure and shifts the footprint behind the hub. The pressure gradient acts on the east and north faces of each cell. Its divergence produces a depression and an expanding wave without directly injecting water height. A weaker surface shear carries angular and radial gusts, with foam production increasing where local wind is strong. The model has no resolved air volume, blade geometry or reaction force on the aircraft.

The source adds two vec4 uniforms and arithmetic inside the water momentum pass, with no extra compute dispatches or storage. Without `downwash: true`, the shader omits the source.

Run `node --import tsx --test tests/downwash.test.ts` for the CPU profile and lifecycle checks. Run `CHROME=/path/to/chrome node tests/downwash-probe.mjs` to compare the first acceleration against GPU velocities, then verify the depression, ring, foam history, volume, moving origin and shutdown rebound.

## Hover study

Open `?scene=airlift&camera=follow&sky=day&flow=1.5` and choose **Controls**. Increasing Descent brings the rotor closer to the water. Toggle Rotor wash to cut the forcing and watch the waves relax. Toggle Spray separately to inspect the water. The 40-second course repeats. The craft is animated and carries a powered hoist. The rescue hook follows a planned trajectory above mean sea level and has no collision response.

For an airborne layer in your own scene, pass the same wind and interaction field to the surface and spray.

```ts
import { createBluewater, createRotorSpray } from 'three-waterworks'

const wind = { windSpeed: 7, direction: Math.PI/2 - 0.8 }
const sea = createBluewater(scene, { interaction: pool, ...wind })
const mist = createRotorSpray(scene, sea, { ...wind, interaction: pool })
// After pool.follow(), setDownwash() and step() on each simulation frame
sea.update(renderer, t, { spray: true })
mist.update(renderer, t, { enabled: true })
renderer.render(scene, camera)
// Release in reverse order when leaving this scene
mist.dispose()
sea.dispose()
pool.dispose()
```

The mist follows the committed hub footprint. Curved curtains wrap around the high-speed annulus. Wind moves billboards outward, and stretched ballistic droplets rise from the water. Wave-relative clearance fades the mist near the water even in the planar mirror. Depth testing still occludes it at opaque surfaces. Sprites infer launch positions from the current velocity, so teleporting the emitter can visibly displace older spray. Cutting power hides the airborne layer immediately. The foam and momentum persist in the water grid.

The demo uses an approximate aircraft silhouette projected along the actual sun direction. Supply a custom `shadow(positionWorld)` TSL function returning zero for lit water or one for full occlusion in `createBluewater`. It darkens the underlying water and reflections. The foam has its own shading.

In a software WebGPU run the first-step velocity differed from the CPU prediction by less than 8e−9 m/s. After 1.5 seconds of forcing the central depression measured 2.435 cm and the integrated volume drift was 1.36e−8 m³. These checks exercise the discrete forcing model. They do not measure actual aircraft aerodynamics.
