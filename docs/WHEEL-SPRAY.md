# Wheel spray

`createWheelSpray` records the wake of a two-axle vehicle in a RiverField. Each tire samples local water depth, elevation and discharge near its leading shoulder. Signed speed selects the leading axle and current direction influences the launch. The surface sheet and the finer droplets share their launch velocity. Airborne drops keep moving after a stop.

```ts
import { createWheelSpray } from 'three-waterworks'

const spray = createWheelSpray(scene, field.state, {
  ...grid, // width and height in cells, dx in metres, matching the river
  track: 1.60,
  wheelbase: 2.60,
  radius: .42,
  tireWidth: .30,
})

// Each simulation tick, after stepping the river and before rendering
spray.update(renderer, simulationSeconds, {
  vehicle: {
    x: vehicle.position.x,
    z: vehicle.position.z,
    heading: vehicle.rotation.y,
    speed: signedForwardMetresPerSecond,
  },
  enabled: showSpray,
})
spray.prepare(renderer, camera)

// Before retiring the field
spray.dispose()
```

Use the centre between axles, with +Y up and local +Z forward. A heading of π/2 radians drives towards world +X at positive speed. Dimensions default to the example. The field is centred on the world origin. Keep the scene transform at identity.

Use the same initialized WebGPU renderer throughout the effect's lifetime. Sample at 60 simulation ticks per second, including ticks skipped for capture. A ring of 96 four-wheel records uses 12 KiB and receives at most 80 samples per second. Repeating an unchanged time reuses the stored contacts. Disabling the effect, moving time backwards, jumping the vehicle or advancing more than 120 ms between samples clears the visible history. Use a continuous clock for slow motion.

Two transparent draws produce the folded sheets and particles. Four GPU lanes record contact per sample and no readback is required. This is a visual effect tuned for shallow fords and road speeds up to about 10 m/s. It assumes the tires follow the bed. It does not detect suspension travel or impacts against scenery. Apply vehicle forces and water displacement through the gameplay and river solvers separately.

`node --import tsx --test tests/wheel-spray.test.ts` checks validation, lifecycle and cadence. `CHROME=/path/to/chrome SOFTWARE=1 node tests/wheel-probe.mjs` runs a small WebGPU readback with a half-wet road, a stop, a rewind and reverse gear.

## Moving a body through a river

For a physical wake call `createRiverDrag` separately. It forces horizontal momentum under a set of submerged elliptical sections. Changing velocity changes the impulse. Turning or reversing the object changes which side receives the push.

```ts
import { createRiverDrag } from 'three-waterworks'

const drag = createRiverDrag(river.state, { ...grid, sections: [
  { x: 0, z: 0, bottom: .37, width: 1.84, length: 3.8 },
  ...[-.8, .8].flatMap(x => [-1.3, 1.3].map(z =>
    ({ x, z, bottom: 0, width: .31, length: .79 }))),
] })

// Per 60 Hz tick. The caller owns the rigid body and the accumulator.
drag.apply(renderer, { body: { x, y, z, heading, vx, vz, turnRate } })
river.step(renderer, 1 / 60)
spray.update(renderer, time, { vehicle: { x, z, heading, speed } })
spray.prepare(renderer, camera)
```

Use world metres and seconds, local +Z forward, yaw in radians and yaw rate in radians per second. Section coordinates and bottom heights are relative to the body origin. Use full dimensions and one to sixteen sections. A single dispatch covers a bounding patch around the body. Sections below a cell in dry terrain produce no source. A body matching the current produces no impulse. Disable the forcing by skipping `apply` and dispose with `drag.dispose()` before releasing the river.

This is one-way forcing. The method preserves water depth at each impulse. The finite-volume step then pushes water across cell faces. It does not exclude all fluid from inside a hull, calculate the reaction on the driver or model suspension. Excessive velocities are limited locally. The caller must still check the [river stability condition](RIVER.md).

`CHROME=/path/to/chrome SOFTWARE=1 node tests/flood-probe.mjs drag` exercises an elevated body, matching velocity, reverse symmetry and one second in a closed basin. The 80 × 56 case reached 1.005 m peak depth from 0.5 m at rest. The maximum sampled volume error was below 0.000001 cubic metres.

## River crossing

Open `?scene=ford&camera=follow`. Press B or Drive to take over at the current speed. Use W to accelerate, S to brake and reverse, and A/D to steer within the lane. Touch controls work too. **Restart crossing** restores automatic crossings. Compare `&spray=off` with `&spray=off&wake=off` to isolate the bow wave.

A 320 × 224 grid samples the road and boulders every 12.5 cm. Four tire contact patches fit the chassis pitch and roll to the terrain. The wheels and undercarriage transfer momentum into the water through five drag sections. The vehicle follows prescribed motion and receives no reaction forces. The spray is visual and adds no mass to the river.
