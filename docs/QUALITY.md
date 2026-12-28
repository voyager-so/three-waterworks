# Quality tiers at 1080p

Calling a preset helper without a tier chooses **high**. Calling the factories directly uses a different mix of settings.

- `createOcean(scene)` has high mesh density (4 cells/m), a 257² wake grid and 8,192 spray slots. Like medium, it skips planar reflections, transmission, wind ripples, foam history and volumetric clouds.
- `createBluewater(scene)` uses high geometry and FFT resolution (8 cells/m and three 256² bands), with spray enabled and vessel reflections and wave shadows off.

These GPU times include the water update and draw at 1920 × 1080 with one moving hull, pixel ratio 1 and antialiasing off. The control uses the untiered settings with the same look as the corresponding presets (tropical Ocean and Atlantic Bluewater). Ocean drives the wake and Bluewater updates the spectrum, vessel footprint and camera culling.

| Settings | Ocean median A / B (ms) | Ocean p95 (ms) | Bluewater median A / B (ms) | Bluewater p95 (ms) |
| --- | ---: | ---: | ---: | ---: |
| Low | 1.25 / 1.31 | 1.55 | 2.56 / 2.28 | 2.78 |
| Medium | 1.58 / 1.61 | 1.88 | 2.74 / 2.81 | 3.16 |
| Untiered control | 1.62 / 1.79 | 2.01 | 3.32 / 2.85 | 3.68 |
| High | 4.25 / 4.23 | 4.72 | 4.34 / 4.01 | 4.75 |
| Ultra | 7.08 / 7.12 | 7.48 | 7.03 / 7.17 | 7.66 |

Three.js `GPUTimer` reads WebGPU timestamps spanning the first through last GPU passes, including gaps. Each round renders all five settings at the same simulated time, rotating the starting slot. Each pass warms 20 rounds and measures 100. Pass B reverses the order. For each tier, sort the 100 samples in each pass from fastest to slowest. The table reports the slower of the two 95th samples. The Apple M5 Max ran headless Chrome on Metal 3 with an exclusive GPU lock. One-minute load averages went from 2.91 to 2.74 for Ocean and 2.74 to 3.51 for Bluewater. The tier order held in both passes.

To repeat the measurements, install dependencies with `npm ci` and set `CHROME` to the path of a Chrome executable with hardware WebGPU and timestamp queries. Run each command separately with other GPU workloads idle. The reports in `artifacts/onboarding/` include individual samples, medians, p90s and load readings.

```sh
node scripts/quality-bench.mjs ocean
node scripts/quality-bench.mjs bluewater
```

See [Getting Started](GETTING-STARTED.md#choose-a-look-and-a-quality-tier) for the switches behind each tier.
