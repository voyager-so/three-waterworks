# Directional strokes

Use `InteractionField.stroke(x, z, dx, dz, strength = 1)` for a paddle, swimming kick or short jet. Position is world XZ in metres. The vector points in the direction the blade pushes the **water**. Its length has no effect. A forward-moving kayak typically pushes water backwards.

```ts
// A blade moving towards -Z. Enqueue once at blade entry.
ocean.simulation.stroke(blade.position.x, blade.position.z, 0, -1, .9)
// Advance as usual. The stroke runs inside the existing two passes.
ocean.step(renderer, dt, { boat: hull })
```

For a pull lasting multiple simulation ticks, move the contact point along the blade path and divide the impulse over those ticks. Avoid sending a fixed-strength impulse on every display frame. Gameplay handles any reaction force on the vessel.

- Nonfinite inputs throw. A zero direction, nonpositive strength or centre outside a stationary patch is ignored. Strength is capped at 2.
- The field retains the newest 16 strokes and consumes one per internal tick. A separate queue allows a splash on the same tick. Use `splash` for radial displacement and `stroke` for directional motion.
- A moving window resolves queued positions against its centre at consumption time. Events that have left the patch are skipped.
- A compact cubic kernel acts on staggered velocity faces within 0.85 m, enlarged to 2.15 grid spacings on coarse meshes. Unit strength adds up to 1.45 m/s before drag and the solver's existing ±2 m/s component limits. The same footprint seeds foam.

The solver differentiates these velocities into a forward ridge and a trailing depression. Each internal face transfers water between neighbours. A stroke in calm open water therefore produces zero net change in integrated height up to roundoff. Outer damping, boundary clipping and the solver's height limiter can affect total volume later. The effect adds one uniform and no dispatch or storage buffers.

Run `node --import tsx --test tests/paddle.test.ts` for queue handling and validation. Run `CHROME=/path/to/chrome SOFTWARE=1 node tests/paddle-probe.mjs` to compare three GPU grid sizes against the discrete impulse formula and check direction, integrated height, recentering, simultaneous splashes and repeated hard strokes.
