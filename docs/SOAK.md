# Long-run WebGPU check

Start `npm run dev`, open the URL with `?manual` appended, and run this in the browser console.

```js
const { runSoak } = await import('/tests/soak.ts')
const result = await runSoak()
console.table(result.samples)
console.log(result)
```

The test creates a separate 320 × 180 renderer and device. The first storm run drives the launch for 600 updates at 1/60 second with a fresh 1.4-strength impact every 11 ticks. Five shorter runs rebuild the demo and ocean across all three styles. The defaults include the optional reflection pass and a 257 × 257 interaction grid.

Each run renders before the first compute dispatch to exercise a paused cold start. The test renders and reads every cell once per simulated second and at the end of each run. It rejects invalid heights, velocities, foam, missing activity, clock drift, residual scene objects, retained simulation storage and increases in tracked GPU resources across repeated visits to the same scene. The returned samples record counts **after** disposal and an empty render.

For a different grid, a longer run or a comparison without mirrored geometry, pass options.

```js
await runSoak({ size: 513, ticks: 1800, cycles: 3, reflections: false })
```

The readbacks stall the GPU and only periodic frames are rendered. Use this check to find stability or resource regressions. It cannot measure game frame rates, catch every transient, or prove the absence of driver or JS heap leaks. The simulation deliberately clamps height to ±0.95 m and velocity components to ±2 m/s. A peak at those limits can indicate clipping. The mean height is a diagnostic for drift in an open, damped domain.

## Reference run

Chromium 158.0.8127.0 on Linux using the SwiftShader software WebGPU adapter and Three.js r188 completed both the default run and the same workload with reflections off. Each run covered 640 ticks, 60 impacts, 15 full readbacks and six scene lifetimes. We observed the same sampled peaks in both runs.

| Measurement | Observed |
| --- | ---: |
| Absolute local height | 0.9485 m |
| Absolute domain-mean local height | 0.000115 m |
| Absolute face velocity | 2.0 m/s |
| Foam | 1.0 |
| Live storage attributes after each disposal | 0 |
| Three.js tracked bytes after each disposal | 694,223 |

An earlier headless invocation lost its WebGPU device during mapAsync. The successful software runs explicitly selected SwiftShader for Vulkan with `--use-vulkan=swiftshader`, along with the other software flags in `tests/browser.mjs`. Hardware verification remains open.

## Repeated device reuse

Run `COLD=1 npm run smoke:turnover` to alternate a small dam-break lab with a coastal ocean on the same WebGPU device. The harness captures three cycles by default. Supply `CHROME` and `SOFTWARE=1` for a local SwiftShader build. The cold path draws before the first step. `TANK_ONLY=1` isolates the liquid renderer.

Read `artifacts/turnover.json` to compare live resources, counts immediately after disposal, and counts after rendering an empty scene and waiting for the queue. The empty scene on a warmed renderer is the comparison point. Renderer counters do not measure browser heap, process memory or all GPU driver allocations. Stable counts alone cannot rule out transient pressure.
