# Water pushing back on a sphere

For a sphere integrated at every fluid tick without mapping a response to the host, see [GPU sphere coupling](GPU-SPHERE.md).

The tank can accumulate a reaction on its 62 cm radius sphere. This is a gameplay approximation to fluid loading. The sphere remains kinematic inside each GPU solve. A host physics engine can apply the measured impulse later, or a small built-in controller can handle the drop and rebound.

## Try the ball drop

Open **Ball drop** in the lab by appending `?scene=tank&bounce=1` to its URL. A 610 kg sphere falls into a calm tank. Click or tap a point on the water to kick the ball toward it. **Launch** sends it across the tank. Drag to orbit, press Space to pause, and use **Controls → Launch power** to change the next kick. **Repeat drop** resets the tank and the ball. Omit the query or set `bounce=0` to restore the scripted dam break and dragging.

The readout shows speed, signed vertical water force in kN, and the age of that sample in simulation milliseconds. Force is the measured interval mean before limiting. Gravity and wall contact are separate. Aiming uses the still water level. A splash can extend beyond that plane.

To reproduce the timing of a shot on the same adapter, run `npm run capture -- drop 'scene=tank&bounce=1' 1 38 24 768 432`. The capture waits for each 60 Hz feedback packet while advancing two 120 Hz physics ticks per packet. Live play keeps the simulation running while a readback is pending. Floating-point differences and parallel contact order can still change the trajectory.

## Drop a ball without stalling the render loop

```ts
import { createParticleField, createImpactorBody } from 'three-waterworks'

const field = createParticleField({
  domain: { min: [-3, 0, -2], max: [3, 4, 2] },
  fill: [{ min: [-3, 0, -2], max: [3, 1.65, 2] }],
  impactor: true,
  reaction: true,
  fluidDensity: 1000,
})
const body = createImpactorBody(field, {
  mass: 650,
  velocity: [-1.5, 0, 0],
  gravity: [0, -9.81, 0],
})

function frame(dt: number) {
  body.step(renderer, Math.min(.05, dt))
  const p = field.impact()
  ballMesh.position.set(p.x, p.y, p.z)
  surface.render(renderer, scene, camera)
}

// At teardown, release consumers before their source.
body.dispose()
surface.dispose()
field.dispose()
```

Use an initialized WebGPU renderer and the [particle surface](PARTICLES.md) bound to the field. Add an opaque sphere of radius `field.impact().radius` in the same scene. A fresh field starts at the usual scripted position, subject to tank clearance. For custom fills or domains request both `impactor: true` and `reaction: true`. Static tank solids remain incompatible with the moving sphere.

The controller owns field stepping, sphere targets and the initial gravity setting. It advances the body and fluid together at 120 Hz, including when a display frame spans several ticks. Use `body.applyImpulse(x, y, z)` in N·s for game events. Read `body.velocity` in m/s. Disposing the controller releases the sphere back to the built-in trajectory and leaves the field alive. The sphere speed limit remains 5 m/s. Tank walls stop the centre one radius plus one particle spacing from the wall.

Only one readback can be in flight. By default, each completed sample changes momentum once at the next simulation tick. Use `body.lastReaction` to inspect the last accepted interval before response limiting. The code never waits for a GPU fence during `step`. `body.pending` exposes the current promise for tests and offline stepping. A readback failure sets `body.error` and is reported on the next step. To reproduce a particular delay in tests, drive a fixed number of ticks and explicitly await each pending sample before continuing.

### Stability controls

- The demo uses `distribute: true` to spread a packet across the number of fixed ticks it covers. For example an 80 N·s packet from eight ticks contributes 10 N·s to each of the next eight ticks. This reduces vertical velocity jitter at low frame rates and adds lag. Overlapping releases add together and the speed cap still applies. Short impacts may feel sharper with the default instantaneous release.
- The default body weighs 650 kg. A fully submerged sphere displaces about one cubic metre. Very light bodies can oscillate when updates are delayed.
- `maxAge` defaults to 0.1 simulation seconds. Delay includes the duration of the sample. Late samples are discarded. Monitor `body.accepted` and `body.expired`. Frequent expiry means the controller may move almost ballistically.
- `maxAcceleration` bounds the change from fluid impulse divided by mass to 60 m/s² times the sample duration by default. `damping` applies exponential decay at 0.36 s⁻¹. `restitution` retains 18% of normal speed after a tank wall collision. These limits trade momentum conservation for stability.
- For stronger coupling, keep simulation intervals short and read every frame. Delayed feedback depends on GPU scheduling. It cannot guarantee identical trajectories across machines or a static float height.

## Use another physics engine

Create the field with `reaction: true` and drive it directly, omitting the controller. Call `field.setImpactor(x, y, z)` with each target, then advance the field normally. The source of truth for collisions is the sphere returned by `field.impact()`. If an external body exceeds the speed or tank limits, its pose can separate from the actual collider.

```ts
// After submitting the frame's simulation ticks.
void field.readReaction(renderer).then(sample => {
  if (!sample) return
  const age = field.time - sample.time + sample.duration
  if (age <= .1) rigidBody.applyCentralImpulse(...sample.impulse)
}).catch(reportReadbackError)
```

A sample contains a world-space impulse triple in N·s, an interval mean force triple in N, the end time and duration in simulation seconds. Each successful submission drains the accumulated ticks since the previous submission. Concurrent requests and requests with no new ticks resolve to `null`. A failed mapping after submission loses that interval. Later ticks continue accumulating separately. Treat the impulse as an integrated momentum change. Do not multiply it by frame time or additionally apply the mean force.

A GPU consumer can instead call `field.flushReaction(renderer)`. When it returns true, the one-element `field.reaction` storage buffer contains `vec4(impulseXYZ, duration)` for that interval. Consume it in queue order before the next flush. A false result means the buffer was unchanged. Flushing and reading drain the same accumulator. Disabled fields have no reaction buffer, return false from flush and null from read.

## What the estimate measures

For every particle the meter tracks velocity increments from direct sphere projection at prediction, the sphere term in the limited pressure correction, projection back outside the sphere after each pressure sweep, and the final removal of inward normal velocity relative to the sphere. The result is the negative sum of these increments times the particle mass, calibrated as `fluidDensity * spacing ** 3`. Density defaults to 1,000 kg/m³ and only scales this telemetry. Wall reactions, velocity limiting, numerical smoothing and solver dissipation are excluded. Contacts are frictionless and the sphere receives no torque.

Enabling the meter adds 16 bytes per particle to the pressure scratch buffer and at most 4,112 bytes for reduction and output buffers. It uses the original solver dispatch schedule and fits the existing eight-storage-binding limit with aeration. Extra sphere and pressure calculations run in those passes. A flush or read adds two reduction dispatches. CPU sampling transfers only 16 bytes. Sample regularly to bound floating-point accumulation error.

Run `node --import tsx --test tests/reaction.test.ts` for lifecycle and delayed-feedback checks. Run `node tests/reaction-probe.mjs` with WebGPU Chromium for independent momentum checks covering single impacts, a moving sphere, a pressure-only slab, and a free response. The reference checks measure local momentum exchange and do not establish high-accuracy fluid-structure interaction.


Use `node --import tsx --test tests/bounce.test.ts` to check feedback timing, the manual capture loop and low-cadence settling under a known restoring load. Run `node tests/bounce-probe.mjs` for synchronized 15, 30, 60 and 120 Hz trials with the real GPU solver. The latter uses 40 cm spacing to stress the controller quickly. The deliberately coarser lattice and readback waits make its timings unsuitable as a prediction of production frame rates.
