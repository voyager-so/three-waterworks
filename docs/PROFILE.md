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

We measured all 28 scenes on December 29, 2026, on an Apple M5 Max with WebGPU in headless Chrome 159.0.8154.113. Other programs were running, so expect a few milliseconds of variation between runs, most of all in Point Break.

The baseline uses the opening cameras at 1920 × 1080 and High quality. Each pass starts in a fresh tab and advances by 1/60 second per frame. After 10 warm-up frames, pool two passes of 120 measured frames per scene and calculate nearest-rank percentiles. GPU frame time spans the first to last GPU timestamp in each frame.

| Scene | GPU p50 (ms) | GPU p95 (ms) |
|---|---:|---:|
| reef | 8.12 | 9.38 |
| storm | 7.17 | 8.23 |
| sunset | 5.14 | 6.02 |
| surf | 11.24 | 14.87 |
| cascade | 7.45 | 9.01 |
| river | 9.67 | 12.35 |
| offshore | 6.21 | 7.04 |
| rescue | 8.18 | 10.19 |
| dive | 7.91 | 9.47 |
| bath | 2.39 | 3.60 |
| port | 4.74 | 6.01 |
| ice | 6.83 | 8.89 |
| race | 5.18 | 8.56 |
| tank | 7.02 | 8.39 |
| passage | 10.81 | 12.57 |
| tide | 9.39 | 11.24 |
| ballast | 5.85 | 7.86 |
| airlift | 8.36 | 9.90 |
| flood | 8.36 | 11.42 |
| beacon | 7.45 | 9.58 |
| ford | 7.50 | 11.93 |
| flume | 6.10 | 9.26 |
| night | 5.78 | 7.38 |
| sail | 8.14 | 10.80 |
| coast | 11.70 | 13.80 |
| flats | 7.78 | 9.51 |
| cargo | 9.78 | 12.49 |
| galleon | 7.64 | 14.70 |
