# Profiling the water lab

Keep the serial benchmark for end-to-end latency. GPU timestamps identify where the adapter spends time. Use both and keep raw samples.

## Does it run at 60 fps?

Run the same six scenes on each target machine in a visible Chrome window. Set the display to 60 Hz for a direct 60 Hz cadence check, keep the test tab in front and leave the controls alone. Install dependencies with `npm ci`, then use a new output directory.

```sh
CHROME=/path/to/chrome npm run profile -- run-01 --suite1080
```

The suite locks the drawing buffer to 1920 × 1080 at device scale 1. Each scene gets 30 warmup frames and 360 measured frames per metric. It refuses software adapters and other CLI options. A successful process exit means the measurements completed. Check individual results in `run-01/report.json` before making performance claims.

| Scene | View and workload |
| --- | --- |
| Reef | Follow the boat over a shoaling depth map |
| Surf | Inside the animated barrel |
| Offshore | Waterline at sunset with wave shadows |
| Passage | Follow the cutter in a storm |
| River | Follow the rapids upstream |
| Tank | GPU ball drop and ellipsoid reconstruction |

Read each scene's three rows together.

1. **Cadence** submits one simulation step and draw per animation callback. The measured block runs without a per-frame fence. `summary.cadence.fps` divides the frame count by the elapsed time including any final GPU drain. `longIntervals` counts callbacks more than 1.5 target periods apart (over 25 ms at 60 Hz). Check p95 and long intervals even when the average looks good.
2. **Wall** waits for every frame to finish. The serial time includes the JavaScript work and the fence callback.
3. **GPU** records pass durations and frame spans. Compare p95 against 16.67 ms and leave room for the rest of the game.

Cadence measures the demo's callback throughput with fixed simulation steps. It cannot tell whether the compositor presented each frame. Report the GPU model, display refresh, driver, OS, browser, scene, viewport and results across repeated runs. A slower callback rate advances the simulation more slowly. A game with catch-up physics, additional objects or postprocessing needs its own test.

## 1080p hardware baseline

These headless Chrome runs used a 1920 × 1080 drawing buffer and a 60 Hz target on one Apple M5 Max. Headless callback cadence is capped at 60 fps. We ran each study twice with an exclusive GPU lock, reversing the order on the second run. Each column reports the higher p95 for that metric. The six suite scenes used 30 warmup frames each and the remaining four used 20. Other CPU work was running, with one-minute load averages of 2.91–4.79. All six suite scenes held 60 fps callback cadence with no long intervals. Wall p95 includes serial frame completion and the GPU queue fence.

| Study | Measured frames per metric | Wall p95 (ms) | GPU p95 (ms) |
| --- | ---: | ---: | ---: |
| Reef | 360 | 7.7 | 7.1 |
| Surf | 360 | 7.7 | 8.9 |
| Offshore | 360 | 4.7 | 5.7 |
| Passage | 360 | 5.8 | 7.0 |
| River | 360 | 3.1 | 4.4 |
| Tank | 360 | 9.3 | 10.4 |
| Coast low | 120 | 3.0 | 5.5 |
| Coast orbit | 120 | 3.1 | 5.7 |
| Race follow | 120 | 2.2 | 3.7 |
| Beacon orbit | 120 | 6.7 | 8.6 |

Beacon had no frames above 16.7 ms wall time in either 120-frame run.

## Repeatable hardware runs

Install the locked dependencies with `npm ci`. Use a WebGPU-capable Chromium executable on the test machine. Keep the window visible, stop other GPU workloads and use the same display, power settings, browser and drivers between runs. The command starts a local development server. Give each run a new output directory under an existing parent.

```sh
CHROME=/path/to/chrome npm run profile -- run-01 --headed \
  'scene=reef&camera=orbit' \
  'scene=surf&camera=follow' \
  'scene=rescue&camera=low&sky=day&reflections=on' \
  'scene=rescue&camera=low&sky=day&reflections=off' \
  --width 1920 --height 1080 --start 0 --warmup 20 --frames 120 --target 60
```

Without presets the suite runs reef orbit, surf follow, offshore low and tank orbit. Defaults are 1280 × 720 at device scale 1, 0 starting ticks, 8 warmup frames, 30 recorded frames and a 60 Hz comparison budget. Use `--headed` to display the browser. Quoted presets follow the lab capture syntax. The report validates the selected study, camera, requested settings and drawing dimensions. For example, a study without a requested reflection path cannot stand in for a reflections-on test.

Custom runs use `lab.benchmark` and then `lab.profile`. Add `--cadence` to run the callback test before both and use a visible window on hardware. Each metric starts in its own fresh browser context. The lab advances `--start` simulation ticks using `lab.capture` before warming up. This pre-roll renders only the final state. Warmup and sampled frames both advance at 1/60 s per frame. `--target` changes the comparison budget only.

### Reading run-01/report.json

The run records its CLI options, host and browser versions, adapter information, timestamp support and a SHA-256 fingerprint of the lab, library, profiling scripts and lockfile. Each entry records its preset, metric, raw lab result and summary or error. For cadence, `result.samples` contains intervals in ms and `result.drainTailMs` records any additional time until the queue finishes. The elapsed time is their sum. Inspect the effective camera, grid, start time and settings before comparing two entries.

- `summary.p50` and `summary.p95` use nearest rank in milliseconds. `budget.over` counts samples strictly above 1000 divided by the target frequency. Negative `headroomP95` indicates the p95 exceeds that budget. All-zero frame samples retain their raw values with no budget verdict.
- GPU `passes` are sorted by descending p95. Compare expensive render levels against compute groups. Check `n` and raw `calls` for intermittent or repeated work. Render levels can overlap. Do not add them or subtract GPU time from the separate serial run to estimate CPU work.
- A slow render row is a reason to isolate layers or compare a controlled pair of feature settings. Repeat the runs with reversed preset order to check thermal and caching effects. The serial clock includes fence notification and the GPU span includes submission gaps. Neither measures sustained gameplay FPS.

The JSON is replaced atomically after each metric. A nonzero exit and `partial` or `failed` status indicate problems such as unavailable timestamps, an unapplied preset or a five-minute pass timeout. Completed samples survive. A file still marked `running` is incomplete. A rejected adapter stops the suite immediately.

### Validation only

Hardware mode requires an identified adapter reporting `isFallbackAdapter === false` without known software signatures. The `SOFTWARE` environment variable cannot enable fallback here. For an explicit SwiftShader wiring check use a new directory and the following command. The report is labeled `validation-only` and withholds FPS and budget judgments, even if the browser supplies hardware. Add `--cadence` for the callback wiring check.

```sh
CHROME=/path/to/chrome npm run profile -- profile-check 'scene=reef&camera=orbit&reflections=off' \
  --width 240 --height 136 --frames 1 --warmup 0 --software
node --import tsx --test tests/profile-report.test.ts tests/gpu-profile.test.ts
```

## Lab integration

Start `npm run dev` and open `/?scene=offshore&manual` in a visible tab. Leave the controls alone during measurement. In the developer console run these separately.

```js
await lab.benchmark({frames: 30, warmup: 8})
await lab.profile({frames: 30, warmup: 8})
await lab.profile({layers: true, frames: 12, warmup: 2})
```

The last command freezes the spectral field at its current time and replays the layers. Profile Open Atlantic first. Then measure Rescue Run both with reflection and with `&reflections=off`. Save the adapter, dimensions, settings, camera and time for comparisons.

## Reading the numbers

- The profiler uses the public r188 [GPUTimer](https://threejs.org/docs/pages/GPUTimer.html) and InspectorBase. The backend requests supported features during renderer initialization. Unsupported adapters return `{supported:false}` without advancing the scene. Avoid deprecated `trackTimestamp` and `resolveTimestampsAsync`.
- Times are in milliseconds. Each frame spans the first measured pass through the final measured pass, including gaps between queue submissions. Nested render levels overlap. Level one may include the canvas conversion pass and reflections. Summing these rows double counts work.
- Compute durations sum repeated calls with the same label within a frame. The spectral update submits one group of 18 dispatches across three bands. The group contains three evolution kernels, six dual-complex 2D inverse transforms (two axes each) and three packing kernels. Texture mip generation outside these passes may add cost to the frame span.
- The optional isolated comparison replays the same camera and prepared wave state in six variants on a matching linear half-float render target. It excludes simulation and the final canvas output conversion. `surfaceOnly` includes the reflected atmospheric shader and any configured planar reflector. `noParticles` hides spectral crest spray, bow effects and bow shoulders. One-off pointer impact spray is excluded from that group. Avoid introducing impacts during the run.
- Each paired delta subtracts the second render time from the first at the same sample index. Rotating variant order reduces ordering bias. Negative deltas can occur under noise or changed occlusion. Treat deltas as marginal costs and retain the absolute measurements. At high resolutions the replay target allocates another color and depth attachment with MSAA.
- Timestamp precision is adapter dependent. Small passes may measure zero. The sample summaries preserve zeros. A software adapter validates the tool but cannot establish a hardware performance claim.

## Resource regression checks

From a foreground Vite tab invoke the following. Each run uses a new device and awaits disposal.

```js
const {soakRuntimes} = await import('/tests/runtime-soak.ts')
await soakRuntimes({scenes:['fft']})
await soakRuntimes({scenes:['offshore','rescue','dive'],cycles:3})
```

The harness compares retired memory after the same position in successive scene cycles. It checks empty scene ownership and zero storage buffers, then compares all tracked resource counts and total bytes against the prior cycle. It reports resource names without retaining their scene references. Renderer counters exclude untracked JavaScript references, driver caches and some backend allocations.

The compute-only test uses the smallest supported transform size. Three cycles in local software WebGPU each allocated 27 storage buffers, released all 27, and returned the renderer to the same 176,616 tracked bytes. This does not establish full-scene stability.

## Optimization priorities to measure

1. Draw the spectral atmosphere after opaque water and hulls with far depth. Compare the direct atmospheric cost first. Surface reflections separately evaluate a seven-step version, while direct sky can take 28 march steps.
2. Measure the remaining mipmap generation separately from simulation. The six packed maps each have a mip chain. Keep reads in a separate submission from writes.
3. Compare the frozen particle delta to the four offshore spray preparation dispatches. The isolated replay omits preparation. Measure whole frames with and without the call to `prepare` on separately constructed oceans to quantify any win on a given adapter.

## Offshore spray

The demo calls `sea.prepare(renderer, camera)` after `sea.update` and camera placement. The default identity lists draw every site until the first preparation. After that call, prepare for every new time or camera XZ. Horizontal mirrors share a list. Distinct views with different horizontal positions need a preparation before each draw. Disabled spray skips preparation entirely.

One submission clears the bitset, evaluates crest activation, scans population counts, then scatters original emitter IDs in ascending order into two indirect draws. This preserves transparent blend order, per-emitter seeds and the layer names used above. The two ID ranges, bitset, word offsets and draw commands occupy 435,240 bytes. The largest workgroup has 100 threads and uses 400 bytes of shared memory. The implementation does no per-frame readback.

The unfiltered path submits 102,400 four-vertex quads with three displacement map samples per vertex. With culling the logical cost is two samples per emitter within the circular reach plus twelve per surviving quad per view. At 7,650 survivors that is roughly 246,000 samples for a single view or 338,000 for two, versus 1,228,800 or 2,457,600. These are shader work estimates. Issued fetches, early depth rejection, overdraw and device timings will vary.

Run `CHROME=/path/to/chrome node tests/drift-sequence.mjs` for a direct-versus-compacted image check, command and ID validation against CPU-decoded occupancy, rewind and three repeatable captures. Use `TAKE=after` to keep a second set.

## Ocean mesh and reflection budgets

Both `createOcean` and `createBluewater` accept `meshDensity` and
`reflectionScale` at construction. For example, this coastal setup keeps the default
257² interaction solver while halving the linear mesh and mirror resolutions.

```ts
import { createOcean } from 'three-waterworks'

const ocean = createOcean(scene, {
  meshDensity: 2, reflections: true, reflectionScale: 0.25,
})
const geometry = ocean.mesh.geometry
console.log(geometry.attributes.position.count, geometry.index!.count / 3)
```

For a spectral sea, inspect `sea.mesh.geometry`. Keep both meshes at
identity. `meshDensity` sets whole cells per metre from 1 through 12.
The coastal mesh stays dense within ±32 m and extends to ±560 m. The
spectral mesh stays dense within ±13 m and extends to ±707 m relative
to a camera anchor snapped to steps of `1 / meshDensity` metres in XZ.
Both outer regions stretch their cells continuously to the horizon.

| Ocean | Cells/m | Central spacing | Vertices | Triangles per draw |
|---|---:|---:|---:|---:|
| Coastal | 2 | 0.5 m | 37,249 | 73,728 |
| Coastal default | 4 | 0.25 m | 148,225 | 294,912 |
| Spectral | 4 | 0.25 m | 66,049 | 131,072 |
| Spectral default | 8 | 0.125 m | 263,169 | 524,288 |

For any density, multiply by 96 for the coastal grid or 64 offshore to
get the number of segments per axis. Each cell contributes two triangles.
Three uses 32-bit indices when needed. Lower density can miss short waves,
thin wakes and crest silhouettes. Changing it leaves solver spacing, FFT
resolution, physics samples and fragment shading unchanged. Large grids
also increase geometry creation time and memory.

`reflectionScale` sets both axes of enabled planar mirrors, including
underwater internal reflections. The range is 0.125 to 1 and the default
is 0.5. The scale alone does not enable any mirror. At 1920 × 1080, the
default target is 960 × 540 and 0.25 gives 480 × 270. This reduces pixel
count while retaining the reflected scene draw calls. Measure GPU time
on your target adapter before inferring frame-time savings from counts.

## Matched surface budgets

The capture and profile commands share the same options. The profiler rejects measurements whose recorded mesh settings differ from the requested ones. Keep the solver fixed when measuring the contribution of surface resolution.

```sh
CHROME=/path/to/chrome npm run profile -- shadow-cost --headed \
  'scene=offshore&camera=low&sky=sunset&meshDensity=8&waveShadows=on' \
  'scene=offshore&camera=low&sky=sunset&meshDensity=8&waveShadows=off' \
  'scene=offshore&camera=low&sky=sunset&meshDensity=4&waveShadows=on' \
  --width 1920 --height 1080 --warmup 60 --frames 240
```

- `meshDensity` takes whole cells per metre from 1 to 12. Use it on reef, sunset, storm, cascade, surf, rescue, passage or offshore.
- `reflectionScale` takes a fraction from 0.125 through 1. Use the same scenes except offshore, with the mirror enabled. Halving the scale reduces mirror pixels by 75% before rounding. It does not reduce the number of reflected objects.
- `waveShadows=on|off` controls wave self-shadowing for offshore, rescue and passage. It leaves vessel shadows intact.
- `anisotropy=0|1` compares spherical and ellipsoidal surfaces for tank and flume. `bounce=0|1|gpu` switches between the dam break, a sphere controlled by the host, and a [sphere controlled by the GPU](GPU-SPHERE.md). Compare 1 and gpu for the same initial fill. Their trajectories will differ. Use the [matched launch](GPU-SPHERE.md#comparing-feedback-cadence) to measure sensitivity to tick grouping.

Check both the GPU and wall-time rows. The latter includes submission and synchronization. Time the steady section separately from initial shader compilation. For repeatable force feedback in a movie, use `capture`. Benchmarks exercise the asynchronous real-time controller, which need not follow the same trajectory.
