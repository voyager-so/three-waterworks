# A sphere coupled at every particle tick

Use `gpuBody` for a dynamic sphere whose pose stays on the GPU. The body advances at the same 120 Hz as the fluid. One display frame can submit several ticks without waiting for a reaction sample. The existing [CPU controller](PARTICLE-REACTION.md) is useful when a gameplay system needs the pose on the host.

```ts
import {createParticleField, createParticleRenderer} from 'three-waterworks'
import {Mesh, MeshBasicNodeMaterial, SphereGeometry} from 'three/webgpu'
import {positionGeometry, storage, uint} from 'three/tsl'

const field = createParticleField({
  fill: [{min: [-3, 0, -2], max: [3, 1.58, 2]}],
  gpuBody: {mass: 610, velocity: [-1.28, 0, .31]},
})
const water = createParticleRenderer(field.positions, {spacing: field.spacing})
const pose = storage(field.gpuBody!, 'vec4').toReadOnly().element(uint(0))
const paint = new MeshBasicNodeMaterial({color: 0xff5025})
paint.positionNode = positionGeometry.mul(pose.w).add(pose.xyz)
const ball = new Mesh(new SphereGeometry(1, 48, 24), paint)
ball.frustumCulled = false
scene.add(ball)

function launch() {
  field.applyImpactorImpulse(-1500, 1800, 0)
}
function frame(dt: number) {
  field.step(renderer, Math.min(.05, dt))
  water.render(renderer, scene, camera)
}

function dispose() {
  ball.removeFromParent()
  ball.geometry.dispose()
  paint.dispose()
  water.dispose()
  field.dispose()
}
```

Initialize the renderer before the first frame. The sphere mesh above should have an identity world transform. Its vertex shader places the sphere in world space. CPU frustum culling and raycasts still see a unit sphere at the origin. The lab also feeds the GPU pose to its deck lighting, so the shadow and visible ball move together.

## Storage and controls

The field owns `gpuBody`, a storage attribute with three vec4 entries. Consumers should bind it read-only. The CPU array only describes the starting state.

| Index | XYZ | W |
| --- | --- | --- |
| 0 | World position in metres | Radius in metres |
| 1 | Velocity in m/s after fluid feedback | Zero |
| 2 | Measured fluid impulse in N·s for the latest tick | Tick duration in seconds, initially zero |

`applyImpactorImpulse(x, y, z)` queues a world-space impulse in N·s. Multiple calls add together. A partial tick leaves it queued. The next completed tick consumes it once. The result of index 2 is measured before response limiting and excludes these external commands. It is one tick of telemetry, even when the frame spans multiple ticks.

The sphere starts at the same position as the scripted impactor and retains a radius of 0.62 m. Gravity from `setGravity` affects both sphere and water. Settings default to 650 kg, zero velocity, 0.36 s⁻¹ damping, 0.18 wall restitution and a 60 m/s² cap on acceleration from the liquid. The 5 m/s speed limit and one-spacing wall clearance of the scripted sphere still apply. A custom fill excludes the initial sphere.

GPU control is exclusive. It implies an active impactor and cannot be combined with static particle obstacles, `impactor: false`, or `reaction: true`. The host functions `impact`, `setImpactor`, and `releaseImpactor` reject calls. No host reaction history is accumulated. Calling `readReaction` gives null and `flushReaction` gives false. A diagnostic can inspect `renderer.getArrayBufferAsync(field.gpuBody!)` separately, but simulation and rendering never require that transfer.

## Coupling and cost

The predictor integrates external impulses and gravity, then enforces wall limits. Fluid contacts use the sphere's achieved displacement divided by tick time. After the last pressure sweep a two-pass reduction sums the water reaction and corrects the sphere velocity for the next tick. This explicit translation-only coupling has no torque or no-slip friction. Velocity and acceleration caps trade momentum conservation for stability. Collision order and floating-point rounding still preclude guaranteed bit-exact replay.

The default three projection iterations require 14 compute dispatches. The GPU body adds three per tick. Impulse history adds 16 bytes per particle, four vec2 slots for local pose and contact velocity, up to 4 KiB for reduction, and 48 bytes for the shared sphere. The existing pressure binding carries the extra history so the last aerated sweep still fits eight storage bindings. Rendering can reuse the same buffer for geometry and lighting.

## Verify

In the lab select **Dam break → Controls → Experiment → GPU ball drop**, or open `?scene=tank&bounce=gpu`. **Launch** alternates sides. Tap to steer in the direction from tank centre to the selected point on the still-water plane. GPU mode has no live CPU speed or force readout.

Run `node --import tsx --test tests/gpu-body.test.ts` to verify ownership, scheduling and storage bindings. Run `node tests/gpu-body-probe.mjs` with Chromium and WebGPU to check impulse exchange, translated coordinates, pose-driven rendering and equal tick counts grouped at different display rates.

### Comparing feedback cadence

Run `node tests/bounce-probe.mjs` and `node tests/gpu-body-probe.mjs --matched` for a two-second comparison. Set `SOFTWARE=1` for SwiftShader. Both use 600 particles at 40 cm spacing, a 610 kg ball, and a kick toward (−1.8, 0.77) on the water plane at tick 120 with launch power 0.86. The test harness inspects body poses every eight solver ticks. It also reads the one-second position to aim the same kick. Only the CPU controller reads back the reaction.

One Chromium SwiftShader run measured these maximum absolute X, Y or Z differences from each controller's own 60 Hz trajectory across 30 shared checkpoints.

| Tick grouping | CPU controller | GPU sphere |
| --- | ---: | ---: |
| 15 Hz | 280.36 mm | 0.244 mm |
| 30 Hz | 159.24 mm | 0.030 mm |
| 120 Hz | 26.41 mm | 0.043 mm |

These values measure sensitivity to tick grouping on one coarse fixture. They do not measure physical accuracy, real-time frame rates, or agreement between the two controllers. The CPU tests explicitly wait for each feedback packet to separate cadence effects from missed reads. The GPU tests can group steps differently without changing how often the body receives liquid impulses.
