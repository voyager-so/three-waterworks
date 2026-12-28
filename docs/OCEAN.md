# Open Atlantic

Use `?scene=offshore`. The horizon follows the camera. Drift moves along the wind axis. Waterline includes a clearance guard driven by a sparse surface query. Use the Sky control to compare daylight, squall and sunset over the same geometry. The demo uses 14 m/s wind and 140 km fetch. Its expected significant wave height is about 3.48 m. Changing the sky only affects lighting, clouds and spray tint.

## Integration

Use one initialized Three.js WebGPU renderer with ACES filmic tone mapping and exposure 1. Y is up and distances are in metres. The library adds the sky, water and airborne spray to your scene.

```ts
import { createBluewater, createSpectralProbe, createInteractionField } from 'three-waterworks'

const patch = createInteractionField({ size: 257, style: 'storm', swellScale: 0 })
const ocean = createBluewater(scene, {
  size: 256, seed: 1, windSpeed: 14, direction: 1.04, fetch: 140000,
  depth: 100, choppiness: 1.35, sky: 'storm', interaction: patch,
})
const probe = createSpectralProbe(ocean.waves.bands.map(b => b.spectrum))

let t = 0
function frame(dt: number) {
  t += Math.min(.05, dt)
  patch.step(renderer, dt)
  ocean.update(renderer, t)
  const sample = probe.sample(4, 2, t)
  ocean.prepare(renderer, camera)
  renderer.render(scene, camera)
  return sample.height
}
function dispose() {
  ocean.dispose()
  patch.dispose()
}
```

The interaction patch is optional and separately owned. It covers ±32 m around the origin. Call `patch.splash(x,z,strength)` to enqueue a disturbance. The local solver adds height, gradients and foam at displaced world positions. It does not modify the underlying wind spectrum. Set whitewater and spindrift with `ocean.update(renderer, t, { foam: .8, spray: false })`. Change weather with `ocean.sky.update(renderer, t, { style: 'sunset' })`. Wind direction in radians rotates from +X toward +Z. Recreate the ocean for new spectrum parameters.

## What runs on the GPU

- Three seeded periodic patches of side 512, 64 and 8 m partition waves by wavelength at 8 and 1 m. The energy law uses a directional JONSWAP spectrum with depth attenuation, a dispersion Jacobian, gravity and capillary restoring forces. Capillary dispersion does not supply an independent short-wave energy model. Finite depth is constant, without shoaling or terrain refraction.
- A frequency evolution pass writes two packed vec4 buffers. Each holds two complex fields. Packing combines Hermitian fields in pairs to recover eight real fields with four complex inverse transforms. Each pair takes two transposing passes. One workgroup transforms a row using mixed radix 2 and 4. Roots of unity use a small precomputed table. Transform sizes are 128, 256 or 512 per axis.
- A resolve pass packs horizontal displacement, height and the determinant of the horizontal deformation into a half-float texture. A second texture carries normal gradients, determinant and decaying compression history. The displacement grid follows the camera in 12.5 cm increments and stretches in the distance. Fine normals persist beyond the geometric detail. Distant lighting blends to atmospheric haze.
- Compression and crest height drive dense whitecaps. As the stored compression decays, openings grow between wind-stretched patches. A generated 256² texture supplies turbulent ridges and bubble relief at several mip-filtered scales. These details travel with the displaced mesh plus a small downwind slip. A blue-green tint approximates air below the surface.
- Spindrift reconstructs its launch points from the current wave maps. The three wave tiles can repeat. The model does not simulate detached sheets or transport individual bubbles. Seeking to an earlier time clears the persistent foam history. Forward skips decay history without replaying intermediate births. Repeated calls at identical time skip the wave dispatches.
- The sky integrates through a periodic 3D cloud texture. The water uses a cheaper march for reflections plus a separate sun-glint term. Arbitrary scene geometry does not appear in this sky reflection.

## CPU gameplay queries

The probe samples a selected set of travelling modes, then iteratively inverts horizontal displacement. It returns height, an upward normal, the water particle velocity and the remaining horizontal error in metres. Inspect `residual` near a fold where several material points can map to the same horizontal coordinates. Queries exclude the local patch, mesh interpolation and mip filtering.

A seeded 128-point check against an independent sum of the default spectrum gave the following results. Run `BENCH_PROBE=1 node --import tsx --test tests/spectral-probe.test.ts` to repeat. These measurements use the default 10 m/s wind, not the demo's stronger wind.

| Maximum modes | RMS height error | Use |
| --- | ---: | --- |
| 1,024 | 11.5 cm | Coarse clearance checks |
| 4,096 | 3.57 cm | Default for buoyancy |
| Infinity | Under 1 μm | Numerical reference |

Normal and velocity errors can be much larger relative to the signal because differentiation weights short waves strongly. At 4,096 modes the same test measured 8.21° RMS normal error and 0.245 m/s RMS velocity error.

## Checks

`npm test` verifies the variance estimate, energy integration, analytical modes, inversion, wavelength bands and resource ownership. The WebGPU smoke path checks oblique modes, deterministic random signed modes, DC, Nyquist and both in-place and separate output buffers at all three sizes. SwiftShader measured worst absolute transform error below 1.7e-6. A separate 128-square end-to-end check at 0 and 3.25 s directly summed the complex modes at four locations, with maximum error below 1.13e-5. For full-scene hardware timings, see the [1080p baseline](PROFILE.md#1080p-hardware-baseline).

### Reusing the probe

For several consumers at different fidelity levels, build one probe at the highest desired mode count. Use `probe.sample(x, z, t, { modeLimit: 1024 })` to select a shorter prefix of that ranking for camera clearance. The returned `retainedVariance` on the probe describes its full ranking. A smaller per-call limit changes the sample only. Construction keeps a bounded heap of the most energetic modes and orders equal energies by input position.

For the rescue study this replaces independent 1,024 and 4,096 component builds. On the development CPU, seven trials of the 256² three-band state gave median thread CPU times of 109.3 ms before and 4.9 ms after for the combined ranking step. This excludes spectrum generation, vessel pre-roll and all GPU work. Exact sample comparisons passed at both limits for 128², 256² and 512².

### Submission order

The three cascades reuse an ordered array of 18 dispatches, submitted with one `renderer.compute` call instead of 12. All per-band times are set before recording. Individual bands and the standalone spectrum still work independently. Simulation and map consumption must stay in separate submissions. In r188 a first sampled binding may cause Three to submit mip generation before the current compute encoder is submitted. A 4² texture test writing and reading inside one batch returned the new base level but the previous value at mip 2. The next separate write and read correctly updated both.

An A/B comparison on SwiftShader checked raw spatial results, foam history and all six maps including every mip. At times 1, 0 and 0.3 seconds, 60,899,256 32-bit words across 128², 256² and 512² matched bit for bit. The smoke suite compares both schedules at 128² using a test-only r188 binding lookup. Dispatch count, bandwidth and mip work are unchanged. A hardware timing delta has not been established.

## Temporal glints

The short-wave normal uses an extra texture sample. Its footprint combines screen derivatives with an estimated 20 ms exposure. The exposure term uses orbital velocity and ripple phase speed from the actual spectrum. It is fixed to avoid changing roughness when paused or changing framerate. The shader leaves large projected footprints alone and returns a small amount of filtered slope variance to GGX. Wave displacement and foam use their original samples. This is an antialiasing approximation, without reprojection or a history buffer.

For repeatable comparisons, record 640 × 360 lossless PNGs named 0000.png onward at 24 fps from a fixed orbit with the sunset sky. On the Vite server open `?scene=offshore&sky=sunset&manual&clean`. Start at tick zero and capture frame i at `Math.round(60*i/24)`. Advance by the difference from the preceding tick with `await lab.capture(delta)` before reading each frame. Compare identical camera, viewport, seed and timestamps.

```sh
node scripts/temporal.mjs artifacts/before 10
node scripts/temporal.mjs artifacts/after 10
```

When a [capture manifest](CAPTURE.md) is present, the tool reads its exact simulation ticks, scales the original normalized regions to the recorded viewport and checks every decoded frame size. Omit the count to measure the whole sequence. Manually collected frames without a manifest use the original 640 × 360, 24 fps clock and default to ten frames. Never compare different cadences or camera framings directly. The named horizon and sun windows describe the sunset view and do not track features as the camera moves.

The tool streams decoded frames through a CPU canvas on Chromium. Set CHROME as for the smoke suite. It reports luma in display code values, standard deviation, frame-to-frame RMS difference, RMS residual from a time-weighted interpolation of adjacent frames, and percentage of transitions larger than 100 codes. These include true movement. A blurred sea can score well, so inspect the frames and contrast too.

Ten matched SwiftShader frames of the Atlantic sunset gave these results. The crop labels assume the fixed framing above. This brief sequence is neither a timing benchmark nor evidence for every lighting condition.

| Region | RMS step before → after | Contrast before → after | Large jumps before → after |
| --- | ---: | ---: | ---: |
| Water | 21.62 → 18.83 | 46.23 → 46.26 | 0.62% → 0.44% |
| Near | 21.78 → 19.99 | 35.14 → 34.77 | 0.97% → 0.86% |
| Sun path | 30.08 → 23.66 | 64.48 → 64.58 | 2.00% → 0.86% |
| Horizon | 9.05 → 9.04 | 34.55 → 34.55 | 0.033% → 0.032% |

See [mesh and reflection budgets](PROFILE.md#ocean-mesh-and-reflection-budgets)
to vary `meshDensity` and `reflectionScale` independently of FFT size.

## Wave shadows and reflected sky

Set `waveShadows: true` on `createBluewater` for a low sun or waterline camera. This is enabled in the offshore, rescue and passage studies. It reuses the displacement textures without a shadow map. It costs up to 15 pairs of vertex texture samples. Disable it or reduce mesh density first if vertex throughput is a concern. There is no change to the FFT.

At each vertex the shader traces along the solar azimuth on the 512 m and 64 m grids. It projects the difference in horizontal displacement onto the ray and compares the heights after correcting for solar elevation. The receiver and trace share a minimum mip level. A soft transition hides gaps between increasingly distant taps. The visibility term modulates direct glints, scattering and whitecaps. It fades back to full visibility from 96 to 240 m. A folded surface can hide a point from this trace. Local wakes, the shortest band and geometry outside the wave field do not cast shadows here.

The same taps estimate the distance that sunlight travels through water. The shader integrates submerged intervals along the displaced ray, skips backwards spans at folds and caps the path at 12 m. Short paths through backlit crests scatter blue-green light. Deep troughs absorb most of it. This is an optical approximation without another render pass or texture. A fully shadowed vertex may now need to keep tracing beyond its first blocker to estimate thickness. The shadow fade scales the scattered light without shortening the path.

Below-horizon reflected rays now approximate a second bounce from a nearby face, including water colour and a broadened sky. This avoids a duplicate sun below the horizon. It does not trace actual scene geometry. The separate vessel reflector remains available.

Run `node tests/horizon-probe.mjs` and `node tests/reflected-probe.mjs` with `CHROME` set. The probes check visibility on both sides of a ridge, horizontal displacement, a high sun, periodicity, distance fade and the reflected sky on either side of the horizon. They also compare wet lengths through narrow and broad ridges, a folded crest and an opaque wall.
