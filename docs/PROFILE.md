# Quality and profiling

Choose a [look and quality tier](GETTING-STARTED.md#choose-a-look-and-a-quality-tier) as a starting point. Both preset helpers default to `high`. Calling the factories without presets selects a different combination of options.

- `createOcean(scene)` uses four mesh cells per metre, a 257² wake grid and 8,192 spray slots. Planar reflections, transmission, foam history and volumetric clouds are off.
- `createBluewater(scene)` uses eight cells per metre and three 256² bands. Spray is on. Vessel reflections and wave shadows are off.

## Tune frame time

Measure a representative scene on each target device at its intended drawing-buffer size. Warm up shader compilation first. Compare the same camera path and water settings, alternate the order of runs and record median and 95th percentile frame times. At 60 Hz the entire game has 16.7 ms per frame.

- If geometry dominates, lower `meshDensity` or turn off Bluewater `waveShadows`.
- If reflected scenery dominates, lower `reflectionScale`. Halving it cuts the mirror pixel count to a quarter. Set `reflections: false` to skip that scene pass.
- For simulation cost, try a smaller `size`. Ocean changes the wake grid and Bluewater changes the FFT resolution. Check close views for gaps between sampled and rendered heights.
- Compare `spray: false` and `ripples: false` separately to isolate particle draws and short-wave transforms.

## 1080p hardware baseline

We measured all 28 scenes on December 29, 2026, on an Apple M5 Max with WebGPU in headless Chrome 159.0.8154.113. Each scene used its opening camera at 1920 × 1080 and High quality.

Each pass started in a fresh tab and advanced the simulation by 1/60 second per frame. After 10 warm-up frames per pass, we pooled two passes of 120 measured frames per scene and calculated nearest-rank percentiles. GPU frame time spans the first to last GPU timestamp in a frame. Display presentation falls outside that interval.

| Scene | GPU p50 (ms) | GPU p95 (ms) |
|---|---:|---:|
| reef | 4.09 | 8.58 |
| storm | 6.52 | 9.81 |
| sunset | 4.59 | 6.35 |
| surf | 8.56 | 12.96 |
| cascade | 11.39 | 13.92 |
| river | 7.05 | 10.74 |
| offshore | 5.42 | 7.07 |
| rescue | 7.83 | 10.06 |
| dive | 6.80 | 9.15 |
| bath | 1.66 | 3.13 |
| port | 3.09 | 5.63 |
| ice | 4.31 | 5.30 |
| race | 3.20 | 5.80 |
| tank | 10.32 | 12.90 |
| passage | 7.34 | 9.24 |
| tide | 6.32 | 8.62 |
| ballast | 5.11 | 6.79 |
| airlift | 8.03 | 10.50 |
| flood | 3.98 | 9.78 |
| beacon | 4.53 | 7.68 |
| ford | 3.99 | 9.35 |
| flume | 6.63 | 8.82 |
| night | 5.19 | 7.22 |
| sail | 6.64 | 12.55 |
| coast | 7.17 | 9.36 |
| flats | 4.47 | 7.33 |
| cargo | 8.84 | 11.28 |
| galleon | 4.25 | 8.05 |
