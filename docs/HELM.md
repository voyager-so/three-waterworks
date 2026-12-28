# Driving the coastal launch

In Azure Passage, Northern Swell or Last Light, use **Take helm** or press **B**. The current launch continues from its position, speed and heading. The camera switches to Chase. Use **W** for throttle, **S** for brake and **A / D** for port and starboard. The corresponding on-screen buttons support simultaneous touches. Releasing the throttle lets the boat coast. Brake to a stop, then steer to pivot off a rock. **Restart route** or **B** reloads the study with the scripted loop. If paused, press Play to advance time.

```ts
import { createHelm, createOcean } from 'three-waterworks'

const rocks = [{x: 5, z: 6, radius: 2}]
const ocean = createOcean(scene, {rocks})
const helm = createHelm({x: 0, z: 0, heading: 0, speed: 0}, { rocks })
function update(dt: number, throttle: number, rudder: number) {
  const delta = Math.min(dt, .05)
  const boat = helm.step(renderer, delta, {throttle, rudder})
  ocean.step(renderer, delta, { boat })
  hull.position.set(boat.x, ocean.elevation(boat.x, boat.z), boat.z)
  hull.rotation.y = boat.heading
}
```

Coordinates and speed use metres and seconds. The `maxSpeed` option sets the full-throttle speed from 1 to 12 m/s and defaults to 8. The starting speed must be at most `maxSpeed`. The local bow points along +Z. Heading increases towards +X, in radians. Positive rudder turns to port. Throttle and rudder are clamped to [-1, 1]. A negative throttle applies brakes. The controller integrates at 120 Hz with quadratic drag and yaw response. It consumes at most one second per call. Keep the water and controller on the same timeline. The snippet limits both to the ocean's 50 ms step ceiling. This is a kinematic drive model. The demo samples five points for pitch, roll and heave separately.

The controller confines a capsule around the 4.77 m launch to a square with default half-width 22 m. Supply **navigation** obstacles, which can differ from the water's obstacle radii. For the demo we enlarge rock radii by 1.8 to account for overhangs and include three channel buoys. The controller snapshots the circles, rejects starts in contact and limits motion between checks. Oblique contacts can slide. The wake sees forward through-water velocity, excluding contact corrections. The returned collision flag describes the latest physics tick.

The driver camera checks a sampled line of sight against a conservative height grid and buoy envelope. In tight turns near palms the camera can rise to over 11 m. The test suite samples the actual stations, obstacles and buoy geometry, and checks frame-rate independence, braking, collisions, restart conditions and paused heading. The collision checks are discrete. Arbitrary imported shorelines need their own navigation data.
