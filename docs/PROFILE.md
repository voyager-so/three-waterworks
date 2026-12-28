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

The README benchmark used headless Chrome on one Apple M5 Max at 1920 × 1080. Each scene ran twice in reverse orders with 30 warmup frames and 360 measured frames per metric. The table shows the higher p95 from the two runs. Wall time includes waiting for GPU completion. GPU timestamps measure the span of GPU passes. Neither measures display presentation.

| Scene | Measured frames per metric | Wall p95 (ms) | GPU p95 (ms) |
| --- | ---: | ---: | ---: |
| Reef | 360 | 6.8 | 7.2 |
| Surf | 360 | 7.3 | 9.2 |
| Coast | 360 | 8.2 | 9.8 |
| Offshore | 360 | 6.7 | 6.8 |
| Passage | 360 | 8.8 | 7.7 |
| Cargo | 360 | 14.1 | 12.9 |
| River | 360 | 4.1 | 5.1 |
| Tank | 360 | 9.0 | 10.4 |
