<picture>
  <source media="(prefers-color-scheme: dark)" srcset="media/header-dark.jpg">
  <img src="media/header-light.jpg" width="100%" alt="three-waterworks by Voyager">
</picture>

[![npm version](https://img.shields.io/npm/v/three-waterworks?label=npm&color=black)](https://www.npmjs.com/package/three-waterworks) [![MIT or Apache-2.0](media/license.svg)](#license) [![Three.js r188](media/three.svg)](https://github.com/mrdoob/three.js/releases/tag/r188) [![WebGPU](media/webgpu.svg)](docs/GETTING-STARTED.md#diagnose-startup)

**three-waterworks is a real-time water library for Three.js with oceans, coasts, rivers and pools. Waves break on your terrain and boats leave wakes.**

[![A turquoise wave curls around a rock, breaks and washes over wet sand at Breakwater Bay](media/coast.webp)](https://voyager-so.github.io/three-waterworks/scenes/?scene=coast&camera=low)

**[Live demo](https://voyager-so.github.io/three-waterworks/) · [Playground](https://voyager-so.github.io/three-waterworks/play/) · [Get started](https://voyager-so.github.io/three-waterworks/learn/)**

At 1080p on one **Apple M5 Max**, 95th-percentile GPU frame times ranged from **4.4 to 10.4 ms** across six scenes. The [headless Chrome benchmark](docs/PROFILE.md#1080p-hardware-baseline) reports the higher p95 of two runs per scene, with 360 measured frames per run.

## Why three-waterworks

- **Use your terrain.** Give the [coast](docs/COAST.md) a mesh or height function. Waves break in shallow water and leave a wetness map for your sand material.
- **Float a glTF model.** [Generate pontoons](docs/BUOYANCY.md#float-your-own-model) from its bounds, mask water inside the hull and feed its motion back into the wake.
- **Read the current.** [Sample river depth and velocity](docs/RIVER-QUERIES.md) at a crossing to decide when a character should start swimming.
- **Keep your render loop.** Step water before drawing in Three.js, or mount [Ocean, Coast, Bluewater or River](docs/GETTING-STARTED.md#add-water-to-react-three-fiber-9) in React Three Fiber.
- **Tune the look and cost separately.** Pick a sea state, then choose among [four quality tiers](docs/GETTING-STARTED.md#choose-a-look-and-a-quality-tier) for mesh density, reflections and spray.

[![One camera and five ocean presets, from left to right, tropical, atlantic, storm, sunset and lake](media/looks.jpg)](https://voyager-so.github.io/three-waterworks/play/)

`tropical` · `atlantic` · `storm` · `sunset` · `lake`

## Gallery

Select a clip to open its scene. We captured the loops frame by frame.

### Boats and wakes

<p>
  <a href="https://voyager-so.github.io/three-waterworks/scenes/?scene=storm&amp;camera=follow"><img src="media/storm.webp" width="49%" alt="A motorboat pitches over dark swells, trailing a white wake between buoys"></a>
  <a href="https://voyager-so.github.io/three-waterworks/scenes/?scene=sail&amp;camera=orbit"><img src="media/sail.webp" width="49%" alt="A red sloop heels under white sails off a cliffside village"></a>
</p>

[Storm chase](https://voyager-so.github.io/three-waterworks/scenes/?scene=storm&camera=follow) · [Sailing](https://voyager-so.github.io/three-waterworks/scenes/?scene=sail&camera=orbit)

### Open sea and harbour

<p>
  <a href="https://voyager-so.github.io/three-waterworks/scenes/?scene=offshore&amp;camera=low&amp;sky=sunset&amp;waveShadows=on"><img src="media/offshore.webp" width="49%" alt="A swell rises into the sun’s reflection and sheds spray at its crest"></a>
  <a href="https://voyager-so.github.io/three-waterworks/scenes/?scene=port&amp;camera=low"><img src="media/port.webp" width="49%" alt="Pier lamps cast moving reflections across a harbour entrance at dusk"></a>
</p>

[Atlantic sunset](https://voyager-so.github.io/three-waterworks/scenes/?scene=offshore&camera=low&sky=sunset&waveShadows=on) · [Harbour lights](https://voyager-so.github.io/three-waterworks/scenes/?scene=port&camera=low)

### Rivers and floods

<p>
  <a href="https://voyager-so.github.io/three-waterworks/scenes/?scene=river&amp;camera=orbit"><img src="media/river.webp" width="49%" alt="Fast turquoise water splits around boulders in a wooded gorge"></a>
  <a href="https://voyager-so.github.io/three-waterworks/scenes/?scene=flood&amp;camera=orbit"><img src="media/flood.webp" width="49%" alt="A surge pours through open gates and races down a market street"></a>
</p>

[Amber Rapids](https://voyager-so.github.io/three-waterworks/scenes/?scene=river&camera=orbit) · [Floodgate](https://voyager-so.github.io/three-waterworks/scenes/?scene=flood&camera=orbit)

### Life in the water

<p>
  <a href="https://voyager-so.github.io/three-waterworks/scenes/?scene=night&amp;camera=follow&amp;glow=1.4"><img src="media/night.webp" width="49%" alt="Each paddle stroke lights up a blue trail behind a kayak at night"></a>
  <a href="https://voyager-so.github.io/three-waterworks/scenes/?scene=dive&amp;camera=manta"><img src="media/dive.webp" width="49%" alt="A manta ray glides over rippling patterns of sunlight on the seabed"></a>
</p>

[Glowing plankton](https://voyager-so.github.io/three-waterworks/scenes/?scene=night&camera=follow&glow=1.4) · [Below the reef](https://voyager-so.github.io/three-waterworks/scenes/?scene=dive&camera=manta)

## Get started

```sh
npm i three@0.188 three-waterworks
```

Use a WebGPU browser on localhost or HTTPS. Sea level is Y = 0. Set the camera a few metres above it.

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
| [`createOcean`](docs/GAMEPLAY.md) | Boats on analytic swell, with a 64 × 64 m wake grid that can [follow one](docs/wake-window.md) |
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

- **WebGPU only.** No WebGL fallback. Use Three.js r188.
- The [simulated coast](docs/COAST.md) has no hollow barrels. Use scripted surf for a ride inside a wave.
- The [1080p baseline](docs/PROFILE.md#1080p-hardware-baseline) covers one Apple M5 Max so far. Measure on your target devices.

## Documentation

[Setup and examples](docs/GETTING-STARTED.md) · [Boat starter](examples/starter) · [API index](docs/API.md) · [Run the demos](docs/LAB.md#run-the-lab) · [Profiling](docs/PROFILE.md)

## License

Choose [MIT](LICENSE-MIT) or [Apache 2.0](LICENSE-APACHE).
