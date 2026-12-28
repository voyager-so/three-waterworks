# Breaking waves against walls

`createImpactPlumes(scene, field.state, field.foam, { width, height, dx })` builds a sparse source list from tall upward steps in the original bed. Pass the two storage attributes from the same RiverField at construction. The bed must be static and present on the CPU. Rebuild this effect after changing the bed.

After advancing the river, call `plumes.update(renderer, simulationSeconds, { enabled })` then `plumes.prepare(renderer, camera)`. For repeatable fast-moving impacts, prepare after each water tick even when skipping displayed frames. A paused update at the same time reuses the existing history. A rewind or a disabled interval resets the history. Call `plumes.dispose()` before disposing the river.

A feeder sample behind each wall contact records incoming momentum that a velocity sample at the face can miss. The resulting burst remains in flight after the crest recedes. Transparent sheets and airborne drops share the same launch records. They add no hydraulic volume and exert no force. The spray trajectory, wind and lighting are tuned for a cold coast. The wall sampler skips gentle banks, while the separate [flood spray](flood-spray.md) responds to thinning water and smaller impacts.

Run `CHROME=/path/to/chrome SOFTWARE=1 node tests/impact-probe.mjs` for a synthetic wall test. A wave hitting the wall must launch a rising plume. Calm or receding flow must stay quiet, and both a finished burst and a rewind must clear the image.

## Storm watch

Open `?scene=beacon&flow=1.5` for the biggest first wave. Let the simulation run to 1.65 seconds or set a capture at tick 99. Try Waterline for the sheet breaking apart and Overhead for the two streams meeting behind the tower. Swell changes the incoming wave train. **Restart storm** seeds the first wave at the current setting. The boundary signal repeats every 11.6 seconds. The lamp rotates once every nine seconds.

The central 51.2 m square uses a 256 × 256 shallow-water grid with a 0.2 m pitch. The inlet at negative Z supplies a long-wave boundary characteristic, the positive Z end drains toward mean sea level, and side faces reflect. The surrounding sea borrows the height of the last physical cells and fades into procedural swell. An optional `shade(positionWorld, color)` callback on `createRiverSurface` blends the linear water color near this boundary. No waves propagate from that exterior mesh into the solver.

The platform stands 2.6 m above mean water. The tower occupies dry cells inside a radius of 2.51 m. The solver permits the platform to flood. The wetness field tracks drying. The lighthouse beam uses depth-tested transparent slices and does not light the sea or cast shadows. The shader approximates the tower's sun shadow with a tapered silhouette.

### Reproduction

- `node --import tsx scripts/beacon-stress.ts 1.5 1440` advances 12 seconds at maximum swell, checking the Courant number before each step. Peak CFL was 0.860 and maximum water over the deck was 2.1365 m at substep 154. The interior stayed dry.
- `CHROME=/path/to/chrome SOFTWARE=1 node tests/flood-probe.mjs beacon` compares GPU depths at ticks 30, 77 and 132. On SwiftShader, the maximum of the three mean absolute depth errors was 0.000000166 m, and the volume difference stayed below 0.00022 cubic metres. This tests implementation agreement with the finite-volume reference only.
- `npm run capture -- storm-watch 'scene=beacon&flow=1.5' 1 99 24 960 540` captures the first storm impact in an empty output directory.

### Dynamic breaker lines

`createSpindrift` adds a GPU foam tracer to `createRiverSurface`. Storm watch uses it for the advancing bore and whitewater left behind after impact. Strong local convergence combined with a steep, moving free surface produces fresh whitecaps. The history follows the water velocity plus an optional wind drift and has a half-life of about 0.86 seconds in deep water. Shallow water clears earlier. This models visible air coverage. It does not displace the surface or modify momentum.

```ts
import { createRiverSurface, createSpindrift } from 'three-waterworks'
import { Vector2 } from 'three/webgpu'

const caps = createSpindrift(field, {
  ...layout, drift: new Vector2(.21, .48),
})
const surface = createRiverSurface(scene, field, {
  ...layout, shade: caps.shade,
})
caps.step(renderer, 0) // Optional initial sample before the first tick
// Within the fixed simulation loop
field.step(renderer, 1 / 60)
caps.step(renderer, 1 / 60)
// Before drawing, using accumulated simulation time
caps.update(renderer, elapsedSeconds, { foam: foamAmount })
surface.update(renderer, elapsedSeconds, { foam: foamAmount })
```

Use the same layout and extension settings for both constructors. Supply `sunAt` to both for light occlusion. To fade into a separate horizon, compose the layers as `shade: (p, c) => horizon(p, caps.shade(p, c))`. The outer pass receives final control at the seam. Do not use the height of the constrained boundary as the outer whitecap signal. In Storm watch, a uniform incoming wave can elevate an entire grid row at once, producing a bright stripe. The outer shader uses phase and steepness of its own swell. Reflection normals come from the displaced surface tangents along the seam, then blend into smooth analytic gradients. This prevents full-height wave normals from reflecting a strip of sky across calm water.

Each tick adds one dispatch. The two vec2 buffers use 16 bytes per cell combined, or 1 MiB at 256 × 256. The material reads the current buffer and the solver's advected labels to resolve streaks and small bubble clusters. Use positive steps up to 0.05 seconds. A zero step after initialization is a no-op. For accuracy, keep combined horizontal travel below one grid cell per step. Larger displacements use bounded weights and the tracer falls behind. The stencil assumes open faces and does not know about subcell sluice apertures. Dispose the surface before `caps.dispose()` and keep the borrowed solver fields alive through both.

Run `node tests/spindrift-probe.mjs` with WebGPU to check still water, a steep breaking front, downstream advection and decay against a known velocity.
