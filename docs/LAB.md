# Water lab reference

Real-time oceans, rivers and small volumes of water for Three.js r188 and WebGPU. This is an ESM package with TypeScript declarations and an interactive showcase. No WebGL path. Choose either [MIT](../LICENSE-MIT) or [Apache-2.0](../LICENSE-APACHE).

[Start a game](../examples/starter/README.md) · [Run the lab](#run-the-lab) · [Capture a reel](CAPTURE.md) · [Profile a device](PROFILE.md)

## First experiments

After [starting the lab](#run-the-lab), append one of these queries to the local URL.

- `?scene=coast&camera=low` shows waves breaking around rocks and running across wet sand. Use `camera=aerial` to see how the waves bend around the outcrop.
- `?scene=reef&camera=aerial&shoaling=1&wake=off` shows incoming crests bending over the sandbar. Toggle `shoaling=0` to isolate the effect.
- `?scene=offshore&camera=low&sky=sunset&waveShadows=on` shows a backlit swell. Switch to `waveShadows=off` to see where sunlight would otherwise penetrate the troughs.
- `?scene=tank&bounce=gpu&anisotropy=1` drops a ball into the tank. Press **Launch** or tap the water to steer. Switch to `bounce=1` to inspect the CPU controller's force readout.

The [1080p hardware baseline](PROFILE.md#1080p-hardware-baseline) records cadence and serial frame times on an Apple M5 Max.

## Choose a water model

| Game situation | Starting point | What the model resolves |
| --- | --- | --- |
| Waves breaking on a beach | [`createCoast`](COAST.md) | Wave run-up, wet and dry terrain, foam and spray around rocks. |
| Small boats and islands | [`createOcean`](#integrate) | Analytic swell and local waves, hull wakes, shore contact and foam in a 64 m square. [Static depth](SHOALING.md) can bend incoming waves. |
| Long voyages | [`createBluewater`](OCEAN.md) | Three spectral bands with a camera-following mesh. Add a moving patch for local wakes. |
| A surfer inside a barrel | [`createSurf`](SURF.md) | An authored overturning profile and whitewater. The crest repeats on a clock. |
| A flooded street or a ford | [`createRiverField`](RIVER.md) | Depth and horizontal momentum over [terrain](MESH-BED.md), with wetting, drying and [current queries](RIVER-QUERIES.md). |
| A fountain or bath | [`createBasinField`](BASIN.md) | Surface waves under localized forcing, with separate jets and crowns. |
| A sloshing vessel or pouring water | [`createParticleField`](PARTICLES.md) | Three-dimensional particles in a bounded volume, detached drops, [solids](PARTICLE-SOLIDS.md) and [sphere reaction](PARTICLE-REACTION.md). |

For boat physics, choose [sphere or mesh buoyancy](BUOYANCY.md). The library supplies loads. Your integrator owns the rigid body. [Sea trial](SAILING.md) shows one way to connect them.

## Run the lab

Use Node 24 and a WebGPU-capable browser.

```sh
npm ci
npm run dev
```

Open the printed localhost URL to start in Breakwater Bay. Drag to orbit, scroll to zoom, and click the water to splash. The left and right arrows change the scene, space toggles playback, and H hides the interface. Controls include camera modes, spray, foam and time scale. The FPS display measures animation frames, including UI work.

- `?scene=reef` opens a bright lagoon. Try storm or sunset for different wave energy, sky, lighting and landforms.
- [Take helm](HELM.md) or press B in the three launch studies. W accelerates, S brakes and A / D steer. Press B again to restart the route.
- `?scene=storm` enables [wind-driven rain](RAIN.md) and [wave impacts on rocks](ROCKS.md). Adjust precipitation and opt in to sheet lightning in Controls. Try Chase for the wet glass.
- [Point Break](SURF.md) at `?scene=surf` adds an overturning crest. Try `?scene=surf&camera=barrel&phase=.55` and scrub the phase slider.
- [Basalt Falls](CASCADE.md) at `?scene=cascade` connects a falling sheet to a plunge pool. Change discharge or watch the flyby.
- [Amber Rapids](RIVER.md) at `?scene=river` simulates a winding channel over a rocky bed. Try Upriver and increase discharge.
- [Open Atlantic](OCEAN.md) at `?scene=offshore` uses wind spectra, camera-relative geometry and volumetric clouds. Switch skies or try Drift.
- [Rescue run](CUTTER.md) at `?scene=rescue` drives a 14 m cutter through the same sea. Try Chase with the sky set to Daylight.
- [Below the reef](DIVE.md) at `?scene=dive` follows a submerged camera. Try Manta ray to follow the animal, Surface swim to emerge through a draining film, or Look up to see the refracted sky.
- [The cistern](BASIN.md) at `?scene=bath` adds an enclosed reflecting pool. Tap the sunlit floor to disturb the caustics. Append `&jets=1` for twin fountains.
- [Evening harbor](PORT.md) at `?scene=port` follows a trawler past lit piers. Try `&camera=low` for a view from the water.
- [Drift ice](ICE.md) at `?scene=ice` lets you fracture a moving ice plate. Try Waterline to see the blue strata.
- [Sunset sprint](FLEET.md) at `?scene=race&camera=follow` follows the last boat through the leaders’ wakes.
- [Dam break](PARTICLES.md) at `?scene=tank` simulates a 3D water column. Drag the sphere into the wave or switch to [GPU ball drop](GPU-SPHERE.md) at `?scene=tank&bounce=gpu` to launch a floating 610 kg sphere.
- [Outer passage](wake-window.md) at `?scene=passage&camera=follow&sky=sunset` takes the cutter out to sea. Press B to steer through the channel.
- [Black arch](RIVER.md#black-arch) at `?scene=tide` sends a swell through basalt stacks onto sand that darkens and dries.
- [Ballast tank](PARTICLES.md#ballast-tank) at `?scene=ballast` lets you vary ship motion and inspect the sloshing water from four angles.
- [Rotor wash](downwash.md) at `?scene=airlift&sky=sunset&flow=1.5` drives an expanding ring of whitewater and spray from a hovering helicopter.
- [Floodgate](RIVER.md#floodgate) at `?scene=flood&flow=1.5&camera=follow` lets you flood a market street, close the sluice with G and watch floating cargo strand.
- [Storm watch](PLUMES.md#storm-watch) at `?scene=beacon&flow=1.5` drives a wave over a lighthouse platform. Turn down Swell and restart to compare impacts.
- [River crossing](WHEEL-SPRAY.md#river-crossing) at `?scene=ford&camera=follow` lets you drive a 4×4 through shallow water. Press B to take over.
- [Impact flume](PARTICLE-SOLIDS.md#impact-flume) at `?scene=flume&layout=piles` sends the same surge past a crossbar, suspended piles or a slotted gate.
- [Living light](PLANKTON.md#living-light) at `?scene=night&camera=low` follows a kayak through a moonlit inlet. Tap the water to excite the plankton.
- [Sea trial](SAILING.md) at `?scene=sail` uses measured water pressure to heel a seven-metre sloop. Adjust wind speed or press B to steer.
- `?scene=storm&clean` hides the UI. Append `&reflections=off` to remove the mirrored scene pass.
- `npm run build` writes a relative-path static site to dist. Serve on localhost or HTTPS. The repository does not auto-deploy.
- `npm run standalone` builds dist/three-waterworks.html with scripts, styles and notices embedded. Download and open in a WebGPU browser. The dev-only benchmark requires the Vite server.
- Build the [portable visual index](PACKAGE.md#portable-visual-index) with `npm run gallery` after capturing smoke images. Still previews work without WebGPU.
- Reef uses [screen-space transmission](OPTICS.md) to reveal the submerged environment. Add `&transmission=off` to a reef query to compare with the opaque ocean.

## Reopen a setup

On localhost or HTTPS, choose a study and change a control. Copy the browser URL to reopen its camera mode and active controls. File downloads accept query strings at startup and leave their own URL alone. A link starts a new simulation. It omits elapsed time, dragged orbit angles, breaker scrubbing, driving and GPU state.

| Try | Query |
| --- | --- |
| Fountain close-up | `?scene=bath&camera=jets&jets=1` |
| Cutter at golden hour | `?scene=rescue&camera=follow&sky=sunset` |
| Rainy crossing | `?scene=storm&camera=low&rain=1&speed=0.5` |
| Rapids from above | `?scene=river&camera=aerial&flow=1.5` |
| Clean underwater view | `?scene=dive&camera=low&clean` |

Use `camera=orbit|low|aerial|follow` in any scene. The cistern also accepts `jets`, Point Break accepts `barrel`, and Below the Reef accepts `breach` and `manta`. Sky choices are `day|storm|sunset` where the scene has a Sky control. Use `on` or `off` for `spray`, `wake` and `lightning`. The sliders clamp numeric parameters to their supported ranges.

## Integrate

[Drive a boat in the standalone TypeScript starter](../examples/starter/README.md). It builds from the packed library and runs without the lab.

Use [an imported beach mesh](SHOALING.md#import-a-beach-mesh) to drive both the shoreline and wave refraction, or [reef shoaling](SHOALING.md) to bend the incoming waves over a static depth map. Use [mesh waterlines](WATERLINE.md) to block interactions at piers and irregular shores.

[Install the local tarball](PACKAGE.md) and use one copy of Three r188. From this checkout the source entry is `./src/index.ts`. The example assumes a scene and perspective camera with a clear view from above the surface.

```ts
import { WebGPURenderer, ACESFilmicToneMapping } from 'three/webgpu'
import { createOcean } from 'three-waterworks'

const renderer = new WebGPURenderer({ antialias: true })
renderer.toneMapping = ACESFilmicToneMapping
await renderer.init()
if (!('isWebGPUBackend' in renderer.backend)) throw Error('WebGPU required')
renderer.setSize(innerWidth, innerHeight)
document.body.append(renderer.domElement)

const ocean = createOcean(scene, {
  style: 'storm',
  size: 257,
  reflections: true,
  rocks: [{ x: 5, z: -4, radius: 1.3 }]
})
let previous = performance.now()
renderer.setAnimationLoop(now => {
  const dt = Math.max(0, (now - previous) / 1000)
  previous = now
  ocean.step(renderer, dt) // optional third argument { boat: { x, z, vx, vz } } in m and m/s
  renderer.render(scene, camera)
})
```

The scene owns its lights, boat and obstacle geometry. The ocean adds the water, sky and spray. Use a far plane of at least 850 m, +Y up and sea level at zero. Keep the ocean meshes at identity. One ocean per renderer and scene is the tested configuration.

| Call | Contract |
| --- | --- |
| `ocean.step(renderer, dt, { boat })` | Seconds, once before drawing. At most 50 ms advances after a stall. One powered hull with a roughly 4.7 m length. |
| `ocean.splash(x, z, strength)` | Queue an impact within the 64 m square. Strength defaults to 1 and caps at 2. Spray starts immediately, the grid consumes one queued impulse per substep, keeping the latest 16. |
| `ocean.sample(x, z)` | Height, upward normal and estimated velocity for [buoyancy](BUOYANCY.md). |
| `ocean.elevation(x, z)` | CPU height of the background swell. Local GPU wakes and spray are excluded. |
| `ocean.simulation.setRocks(rocks)` | Replace all circular obstacles. The signed-distance mask and contact emitters update together. |
| `ocean.foam.value` | Foam multiplier, default 1. Zero hides foam without suppressing simulation. |
| `ocean.update(renderer, ocean.time, { spray })` | Toggle the droplet draw. |
| `ocean.dispose()` | Release ocean resources and remove objects from the scene. Stop calling step first. |

### Limits

The analytic ocean extends beyond the interactive patch. Wakes and local impacts fade near its edges at ±32 m. The simulation uses damped linear waves and clamped velocities, with advected foam. The sea cannot overturn, drain terrain or flood a dry valley. Spray is visual and does not transfer mass. The sky and sea share a procedural lighting model. Mirrored geometry is optional, approximate at high slopes and costs another scene pass. Scene assets are procedural, including the boat and vegetation.

## Validate

- `npm run check && npm test && npm run build` checks types, CPU contracts and the production build.
- `npx playwright-core install chromium` installs the test browser. Alternatively set CHROME to an existing executable. Run `npm run smoke` to probe live buffers, CPU/GPU wave agreement, release of mirrored targets and controls. Screenshots appear under artifacts. On Linux without hardware use `SOFTWARE=1 npm run smoke`.

`npm run sheet -- artifacts/studies` captures all 25 studies in one browser and writes `artifacts/studies/index.html` and full-size PNGs. Open the HTML locally and click an image to inspect it at capture resolution. The default is 1280 × 720 at simulation tick 120. Use a new output directory for each run.

Pass quoted presets to pick studies. `--compare` serves a second checkout with its own installed npm dependencies and places its frames on the left. Both checkouts receive the same presets, tick and viewport.

```sh
npm run sheet -- artifacts/ocean-review --compare ../baseline --tick 120 \
  'scene=offshore&camera=low' 'scene=surf&camera=barrel&phase=.30'
```
- `npm run smoke:isolated` runs each group in a fresh Chromium process, up to three at a time. Set `SMOKE_CONCURRENCY=1` to run sequentially on memory-constrained hosts. To focus on particular studies run `npm run smoke:isolated -- probes bath` or use `SMOKE_GROUP=bath npm run smoke`. Group names are in [study-groups.mjs](../tests/study-groups.mjs). The full `npm run smoke` checks every cross-study transition in a single session and supports SOAK.
- [Long-run stability and disposal check](SOAK.md).

For repeatable hardware comparisons, open the dev server with `?manual&scene=storm` and run `await window.lab.benchmark()` in the console. Keep the window visible, stationary and the same size. The benchmark steps a deterministic route at 60 Hz, discards 30 frames and reports 120 serial completion latencies including JS, the entire scene and GPU queue synchronization. Compare against a fresh reload with reflections disabled. This is neither an isolated water kernel timer nor an estimate of pipelined FPS. Do not quote software adapter timings as GPU performance.

For GPU pass timings, use `await lab.profile()` in the same manual dev session. Open Atlantic and Rescue Run also support a frozen comparison via `await lab.profile({layers:true})`. See [profiling and resource checks](PROFILE.md) for the scope of each measurement.
