<picture>
  <source media="(prefers-color-scheme: dark)" srcset="media/header-dark.jpg">
  <img src="media/header-light.jpg" width="100%" alt="three-waterworks">
</picture>

[![npm version](https://img.shields.io/npm/v/three-waterworks?label=npm&color=black)](https://www.npmjs.com/package/three-waterworks) [![MIT or Apache-2.0](media/license.svg)](#license) [![Three.js r188](media/three.svg)](docs/COMPATIBILITY.md) [![WebGPU](media/webgpu.svg)](docs/GETTING-STARTED.md#diagnose-startup)

**three-waterworks is a real-time water library for Three.js. Waves curl and break on your beach, ships plunge through storm seas, rivers flood streets, and it all keeps going below the surface.**

[![A wave strikes the lighthouse, throws spray up to the lantern and drains off the stone platform](media/hero.webp)](https://voyager-so.github.io/three-waterworks/scenes/?scene=beacon&camera=orbit)

**[Live demo](https://voyager-so.github.io/three-waterworks/) · [Playground](https://voyager-so.github.io/three-waterworks/play/) · [Get started](https://voyager-so.github.io/three-waterworks/learn/)**

Across 28 scenes on an Apple M5 Max, **95th-percentile GPU frame times ranged from 3.6 to 14.9 ms** at 1080p High. The [benchmark](docs/PROFILE.md#1080p-hardware-baseline) pools two passes of 120 frames per scene.

## Features

- Combine long [spectral swells](docs/OCEAN.md) with short ripples, breaking crests and windblown foam. Choose a sea state and [quality tier](docs/GETTING-STARTED.md#choose-a-look-and-a-quality-tier) separately.
- Give the [coast](docs/COAST.md) a mesh or height function for breaking waves, foam carried by the swash and wet sand. Move the shoreline with [tides](docs/TIDES.md), or use a [scripted breaker](docs/SURF.md) for a camera inside the barrel.
- [Float boats and props](docs/BUOYANCY.md#float-your-own-model) using pontoons or a closed hull mesh. Sample water under the hull and feed its motion into the wake.
- Render [underwater light and refraction](docs/DIVE.md), including sun shafts over a reef and split views at the waterline.
- Simulate [river rapids and floods](docs/RIVER.md) with foam that stretches along the current, and sample local depth and velocity. Add [waterfalls](docs/FOAM.md#waterfalls) or model [particle water](docs/PARTICLES.md) with submerged props and runoff on glass.
- Step the simulation in your Three.js render loop or mount [Ocean, Coast, Bluewater or River](docs/GETTING-STARTED.md#add-water-to-react-three-fiber-9) in React Three Fiber.

[![One camera and five ocean presets, from left to right, tropical, atlantic, storm, sunset and lake](media/looks.jpg)](https://voyager-so.github.io/three-waterworks/play/)

`tropical` · `atlantic` · `storm` · `sunset` · `lake`

## Gallery

Select an image to open the live scene.

<table>
  <tr>
    <td width="50%" align="center"><a href="https://voyager-so.github.io/three-waterworks/scenes/?scene=galleon&amp;camera=deckside&amp;sky=storm"><img src="media/galleon.webp" width="480" alt="The bow of a square-rigged ship plunges into a swell and throws spray past the deck"><br>Square-rigged ship deckside</a></td>
    <td width="50%" align="center"><a href="https://voyager-so.github.io/three-waterworks/scenes/?scene=galleon&amp;camera=follow&amp;sky=sunset"><img src="media/galleon-sunset.webp" width="480" alt="Low sunlight shines through the sails of a square-rigged ship as it crests a wave"><br>Square-rigged ship at sunset</a></td>
  </tr>
  <tr>
    <td width="50%" align="center"><a href="https://voyager-so.github.io/three-waterworks/scenes/?scene=surf&amp;camera=barrel"><img src="media/surf.webp" width="480" alt="Spray blows through the green barrel of a wave as its lip curls overhead"><br>Inside the barrel</a></td>
    <td width="50%" align="center"><a href="https://voyager-so.github.io/three-waterworks/scenes/?scene=coast&amp;camera=orbit"><img src="media/coast.webp" width="480" alt="A foam roller runs onto the pebble beach below a rocky headland"><br>Breakwater Bay</a></td>
  </tr>
  <tr>
    <td width="50%" align="center"><a href="https://voyager-so.github.io/three-waterworks/scenes/?scene=dive&amp;camera=orbit"><img src="media/dive.webp" width="480" alt="A manta ray passes overhead between coral outcrops and shafts of sunlight"><br>Manta over the reef</a></td>
    <td width="50%" align="center"><a href="https://voyager-so.github.io/three-waterworks/scenes/?scene=dive&amp;camera=breach"><img src="media/split.webp" width="480" alt="A trawler rocks above the waterline with its keel and the reef visible below"><br>At the waterline</a></td>
  </tr>
  <tr>
    <td width="50%" align="center"><a href="https://voyager-so.github.io/three-waterworks/scenes/?scene=storm&amp;camera=follow"><img src="media/storm.webp" width="480" alt="A red and white boat climbs a dark swell near a lighthouse"><br>Storm chase</a></td>
    <td width="50%" align="center"><a href="https://voyager-so.github.io/three-waterworks/scenes/?scene=flume&amp;camera=orbit"><img src="media/flume.webp" width="480" alt="Water surges past an orange cylinder and splashes against the glass walls of the flume"><br>Impact flume</a></td>
  </tr>
  <tr>
    <td width="50%" align="center"><a href="https://voyager-so.github.io/three-waterworks/scenes/?scene=race&amp;camera=low"><img src="media/race.webp" width="480" alt="A yellow powerboat crosses a wake beside checkered course markers"><br>Powerboat race</a></td>
    <td width="50%" align="center"><a href="https://voyager-so.github.io/three-waterworks/scenes/?scene=sail&amp;camera=follow"><img src="media/sail.webp" width="480" alt="A red-hulled sloop heels under a white sail near a hillside town"><br>Sea trial</a></td>
  </tr>
  <tr>
    <td width="50%" align="center"><a href="https://voyager-so.github.io/three-waterworks/scenes/?scene=cascade&amp;camera=orbit"><img src="media/cascade.webp" width="480" alt="A falling sheet tears into strands above a misty pool"><br>Basalt falls</a></td>
    <td width="50%" align="center"><a href="https://voyager-so.github.io/three-waterworks/scenes/?scene=river&amp;camera=orbit"><img src="media/river.webp" width="480" alt="Foam threads between boulders below gold and red trees"><br>Amber rapids</a></td>
  </tr>
  <tr>
    <td width="50%" align="center"><a href="https://voyager-so.github.io/three-waterworks/scenes/?scene=ford&amp;camera=follow"><img src="media/ford.webp" width="480" alt="A truck throws spray as it drives through a shallow river"><br>Truck crossing</a></td>
    <td width="50%" align="center"><a href="https://voyager-so.github.io/three-waterworks/scenes/?scene=flood&amp;camera=orbit"><img src="media/flood.webp" width="480" alt="A surge rushes through a stone arch into a market street"><br>Market flood</a></td>
  </tr>
  <tr>
    <td width="50%" align="center"><a href="https://voyager-so.github.io/three-waterworks/scenes/?scene=night&amp;camera=follow&amp;glow=1.4"><img src="media/night.webp" width="480" alt="A kayaker leaves streaks of glowing blue water with each paddle stroke"><br>Glowing night paddle</a></td>
    <td width="50%" align="center"><a href="https://voyager-so.github.io/three-waterworks/scenes/?scene=port&amp;camera=orbit"><img src="media/port.webp" width="480" alt="A launch leaves a foamy wake between lamplit piers under a full moon"><br>Moonlit harbor</a></td>
  </tr>
</table>

Also see [drift ice](https://voyager-so.github.io/three-waterworks/scenes/?scene=ice&camera=orbit), [helicopter rescue](https://voyager-so.github.io/three-waterworks/scenes/?scene=airlift&camera=orbit), [water tanks](https://voyager-so.github.io/three-waterworks/scenes/?scene=tank&camera=orbit), [spilled cargo](https://voyager-so.github.io/three-waterworks/scenes/?scene=cargo&camera=low), [a stone arch](https://voyager-so.github.io/three-waterworks/scenes/?scene=tide&camera=orbit), and [the open sea at sunset](https://voyager-so.github.io/three-waterworks/scenes/?scene=offshore&camera=low&sky=sunset&waveShadows=on).

## Get started

```sh
npm i three@0.188 three-waterworks
```

Use a WebGPU browser on localhost or HTTPS. Sea level is Y = 0. Set the camera a few meters above it.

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

## Limits

- **WebGPU for simulation.** On WebGL 2, use the [separate ocean entry point](docs/COMPATIBILITY.md#choose-a-renderer). Both paths use Three.js r188.
- The [simulated coast](docs/COAST.md#plunging-breakers) can draw a hollow lip. Height queries and collisions follow the solver surface. Use scripted surf for a ride inside a wave.
- **Measured in Chrome on one Apple M5 Max.** The scenes also run at High on one recent iPhone. We haven't tested Android phones, desktop Safari or Firefox yet. Measure on your target devices.

## Documentation

[Setup and examples](docs/GETTING-STARTED.md) · [Boat starter](examples/starter) · [API index](docs/API.md) · [Run the demos](docs/README.md#run-the-demos) · [Profiling](docs/PROFILE.md)

## License

Choose [MIT](LICENSE-MIT) or [Apache 2.0](LICENSE-APACHE).
