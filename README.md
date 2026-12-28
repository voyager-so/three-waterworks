<picture>
  <source media="(prefers-color-scheme: dark)" srcset="media/header-dark.jpg">
  <img src="media/header-light.jpg" width="100%" alt="three-waterworks by Voyager">
</picture>

[![npm version](https://img.shields.io/npm/v/three-waterworks?label=npm&color=black)](https://www.npmjs.com/package/three-waterworks) [![MIT or Apache-2.0](media/license.svg)](#license) [![Three.js r188](media/three.svg)](https://github.com/mrdoob/three.js/releases/tag/r188) [![WebGPU](media/webgpu.svg)](docs/GETTING-STARTED.md#diagnose-startup)

**three-waterworks is a real-time water library for Three.js. Waves curl and break on your beach, boats float and leave wakes, rivers flood streets and tides come in.**

[![A turquoise wave curls beside the rocky headland at Breakwater Bay and breaks into white foam at eye level](media/coast.webp)](https://voyager-so.github.io/three-waterworks/scenes/?scene=coast&camera=low)

**[Live demo](https://voyager-so.github.io/three-waterworks/) · [Playground](https://voyager-so.github.io/three-waterworks/play/) · [Get started](https://voyager-so.github.io/three-waterworks/learn/)**

At 1080p on one **Apple M5 Max**, 95th-percentile GPU frame times ranged from **5.1 to 12.9 ms** across eight scenes. The [headless Chrome benchmark](docs/PROFILE.md#1080p-hardware-baseline) reports the higher p95 of two runs per scene, with 360 measured frames per run.

## Why three-waterworks

- **Use your terrain.** Give the [coast](docs/COAST.md) a mesh or height function. Waves break in shallow water, run up the beach and leave the sand wet. Turn on [hollow breakers](docs/COAST.md#plunging-breakers) with one option. [Tides](docs/TIDES.md) move the shoreline.
- **Float a glTF model.** [Generate pontoons](docs/BUOYANCY.md#float-your-own-model) from its bounds, or pass a closed hull mesh to calculate how it sits, trims and heels. Keep water out of the hull and feed its motion back into the wake.
- **Get detail at every scale.** Open sea combines long swell with [ripples down to 5 mm](docs/OCEAN.md), using wave statistics fitted to measured seas.
- **Go below the surface.** Light fades and shifts blue with depth, and [split views](docs/DIVE.md) refract along the waterline.
- **Read the current.** [Sample river depth and velocity](docs/RIVER.md#current-queries) at a crossing to decide when a character should start swimming.
- **Keep your render loop.** Step water before drawing in Three.js, or mount [Ocean, Coast, Bluewater or River](docs/GETTING-STARTED.md#add-water-to-react-three-fiber-9) in React Three Fiber.
- **Tune the look and cost separately.** Pick a sea state, then choose among [four quality tiers](docs/GETTING-STARTED.md#choose-a-look-and-a-quality-tier) for mesh density, reflections and spray.

[![One camera and five ocean presets, from left to right, tropical, atlantic, storm, sunset and lake](media/looks.jpg)](https://voyager-so.github.io/three-waterworks/play/)

`tropical` · `atlantic` · `storm` · `sunset` · `lake`

## Gallery

Select a clip to open the live scene with the same camera.

<table>
  <tr>
    <td width="50%" align="center"><a href="https://voyager-so.github.io/three-waterworks/scenes/?scene=rescue&amp;camera=orbit"><img src="media/storm.webp" width="480" alt="A red rescue cutter leaves a long trail of white foam across dark swells"><br>Rescue cutter</a></td>
    <td width="50%" align="center"><a href="https://voyager-so.github.io/three-waterworks/scenes/?scene=sail&amp;camera=orbit"><img src="media/sail.webp" width="480" alt="The red sloop heels, revealing its rudder through the clear water"><br>Sea trial</a></td>
  </tr>
  <tr>
    <td width="50%" align="center"><a href="https://voyager-so.github.io/three-waterworks/scenes/?scene=cascade&amp;camera=orbit"><img src="media/cascade.webp" width="480" alt="Water tumbles down a basalt cliff into a turquoise pool ringed by fir trees"><br>Basalt falls</a></td>
    <td width="50%" align="center"><a href="https://voyager-so.github.io/three-waterworks/scenes/?scene=river&amp;camera=orbit"><img src="media/river.webp" width="480" alt="Sunlit rapids weave between boulders below red and gold trees"><br>Amber rapids</a></td>
  </tr>
  <tr>
    <td width="50%" align="center"><a href="https://voyager-so.github.io/three-waterworks/scenes/?scene=dive&amp;camera=manta"><img src="media/dive.webp" width="480" alt="A manta ray banks past a school of fish above a coral reef"><br>Manta over the reef</a></td>
    <td width="50%" align="center"><a href="https://voyager-so.github.io/three-waterworks/scenes/?scene=dive&amp;camera=breach"><img src="media/split.webp" width="480" alt="A fishing trawler rocks above the waterline with its keel and the reef visible below"><br>At the waterline</a></td>
  </tr>
  <tr>
    <td width="50%" align="center"><a href="https://voyager-so.github.io/three-waterworks/scenes/?scene=flood&amp;camera=orbit"><img src="media/flood.webp" width="480" alt="A surge rushes under a stone arch and spreads across a market street"><br>Floodgate</a></td>
    <td width="50%" align="center"><a href="https://voyager-so.github.io/three-waterworks/scenes/?scene=flume&amp;camera=orbit"><img src="media/flume.webp" width="480" alt="A wall of water hits an orange cylinder and sprays over the sides of a glass tank"><br>Impact flume</a></td>
  </tr>
  <tr>
    <td width="50%" align="center"><a href="https://voyager-so.github.io/three-waterworks/scenes/?scene=tide&amp;camera=orbit"><img src="media/tide.webp" width="480" alt="A wave runs under a dark rock arch and washes across sunlit sand"><br>Black arch</a></td>
    <td width="50%" align="center"><a href="https://voyager-so.github.io/three-waterworks/scenes/?scene=offshore&amp;camera=low&amp;sky=sunset&amp;waveShadows=on"><img src="media/offshore.webp" width="480" alt="The setting sun casts a copper path across the rolling ocean"><br>Atlantic sunset</a></td>
  </tr>
  <tr>
    <td width="50%" align="center"><a href="https://voyager-so.github.io/three-waterworks/scenes/?scene=port&amp;camera=orbit"><img src="media/port.webp" width="480" alt="A trawler heads out between lamplit piers towards the moon’s reflection"><br>Moonlit harbor</a></td>
    <td width="50%" align="center"><a href="https://voyager-so.github.io/three-waterworks/scenes/?scene=night&amp;camera=follow&amp;glow=1.4"><img src="media/night.webp" width="480" alt="A kayaker leaves streaks of glowing blue water with each paddle stroke"><br>Glowing plankton</a></td>
  </tr>
</table>

Watch [spilled cargo](media/cargo.webp) drift past, or [open the scene at water level](https://voyager-so.github.io/three-waterworks/scenes/?scene=cargo&camera=low).

## Get started

```sh
npm i three@0.188 three-waterworks
```

Use a WebGPU browser on localhost or HTTPS. Sea level is Y = 0. Set the camera a few metres above it.

For automatic WebGPU or WebGL 2 startup, use [`startOcean` from `three-waterworks/start`](docs/FIRST-SCENES.md#an-ocean-with-a-webgl-2-fallback).

[Copy a complete Vite scene](docs/FIRST-SCENES.md) for a sunset boat, a beach with a tide and hollow waves, a floating crate, a React ocean, or a WebGL 2 fallback.

### Integrate

For vanilla Three.js, start with a scene, camera and an initialized `WebGPURenderer` from `three/webgpu`. [Complete example](examples/basic/main.ts)

```ts
import { createOcean } from 'three-waterworks'

const ocean = createOcean(scene)

// Each frame, with dt in seconds
ocean.step(renderer, dt)
renderer.render(scene, camera)
```

Stop stepping and call `ocean.dispose()` when leaving the scene.

### React Three Fiber

With [React 19 and Fiber 9](docs/GETTING-STARTED.md#add-water-to-react-three-fiber-9) installed, the component handles updates and cleanup.

```tsx
import { Canvas } from '@react-three/fiber'
import {
  Ocean, createWaterRenderer,
} from 'three-waterworks/react'

export function WaterScene() {
  return (
    <Canvas
      gl={createWaterRenderer}
      camera={{ position: [0, 3, 9] }}
    >
      <Ocean />
    </Canvas>
  )
}
```

### Paste this into your coding agent

> In my project, run `npm install three@0.188 three-waterworks`. Read the integration skill at https://raw.githubusercontent.com/voyager-so/three-waterworks/main/skills/three-waterworks/SKILL.md and follow it to build **[describe your scene, for example a red fishing boat leaving a wake across a bay at sunset]**. Start the app locally, open it in a WebGPU browser and inspect the scene in motion. Fix any rendering or console errors and check it again after reloading.

## Choose a water model

| Use this model | For |
| --- | --- |
| [`createCoast`](docs/COAST.md) | Breaking waves, run-up and drying sand |
| [`createOcean`](docs/OCEAN.md#analytic-ocean) | Boats on analytic swell, with a 64 × 64 m wake grid that can [follow one](docs/WAKE-WINDOW.md) |
| [`createBluewater`](docs/OCEAN.md) | Open ocean with three FFT bands and a mesh that follows the camera |
| [`createRiverField`](docs/RIVER.md) | Rapids and floods over terrain |
| [`createBasinField`](docs/BASIN.md) | Pool ripples from jets and impacts |
| [`createParticleField`](docs/PARTICLES.md) | Tanks and spills with detached drops |
| [`createSurf`](docs/SURF.md) | A scripted, repeating barrel |

## How it compares

| Option | What you get |
| --- | --- |
| Three.js [Water](https://threejs.org/docs/pages/Water.html) / [WaterMesh](https://threejs.org/docs/pages/WaterMesh.html) | Flat reflections on your geometry with a normal map. Water uses WebGLRenderer and WaterMesh uses WebGPURenderer. |
| FFT ocean demo | A working example of spectral waves. [fft-ocean](https://github.com/jbouny/fft-ocean#features) applies displacement and normal maps to a screen-space grid. |
| three-waterworks | A WebGPU library for Three.js and [React Three Fiber](#react-three-fiber). Combine [spectral waves](docs/OCEAN.md) with [buoyancy](docs/BUOYANCY.md) and wakes, or simulate [surf on terrain](docs/COAST.md), [rivers](docs/RIVER.md) and [pools](docs/BASIN.md). |

## Limits

- **WebGPU for simulation.** On WebGL 2, use the [separate ocean entry point](docs/COMPATIBILITY.md#choose-a-renderer). Both paths use Three.js r188.
- The [simulated coast](docs/COAST.md#plunging-breakers) can draw a hollow lip. Height queries and collisions follow the solver surface. Use scripted surf for a ride inside a wave.
- **Tested in Chrome on one Apple M5 Max.** We haven't tested phones, Safari or Firefox yet. Measure on your target devices.

## Documentation

[Setup and examples](docs/GETTING-STARTED.md) · [Boat starter](examples/starter) · [API index](docs/API.md) · [Run the demos](docs/README.md#run-the-demos) · [Profiling](docs/PROFILE.md)

## License

Choose [MIT](LICENSE-MIT) or [Apache 2.0](LICENSE-APACHE).
