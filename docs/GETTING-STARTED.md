# Add Three Waterworks to a game

Use Node 24 or later to run the examples, Three.js r188, and a WebGPU browser on localhost or HTTPS. Water geometry uses metres, +Y up, and a mean ocean level of Y = 0.

[Start with a complete page](FIRST-SCENES.md) for a boat, beach, crate, React ocean or WebGL 2 fallback. Those examples work with an installed package and a fresh Vite app.

## Run an example

From the checkout, pack the library into the example you want to try.

```sh
npm ci
npm pack --pack-destination examples/basic
cd examples/basic
npm install
npm run dev
```

Open the localhost URL printed by Vite. Substitute `coast`, `react`, `boat`, `starter`, or `lighting` for `basic` in both paths.

| Example | What to try |
| --- | --- |
| [Basic](../examples/basic/main.ts) | Put an animated ocean in a scene. |
| [Coast](../examples/coast/main.ts) | Watch waves break on a beach built from one height function. |
| [React](../examples/react/main.tsx) | Switch between ocean, spectral ocean, beach and river. Unload the water and load it again in the same canvas. |
| [Boat](../examples/boat/main.ts) | Watch a launch and a cargo crate float in the same wake. |
| [Starter](../examples/starter/README.md) | Steer a motorboat and click the water to splash. |
| [Lighting](../examples/lighting/main.ts) | Share a moving sun and HDR environment between sky, haze and water. |

## Add water to an existing Three.js scene

Run this from your app's directory. To test local changes, [pack an archive](#run-an-example).

```sh
npm install three@0.188 three-waterworks
```

```ts
import { WebGPURenderer } from 'three/webgpu'
import { createOcean, initWaterRenderer, oceanPreset } from 'three-waterworks'

const renderer = await initWaterRenderer(new WebGPURenderer({ antialias: true }))
renderer.setSize(innerWidth, innerHeight)
document.body.append(renderer.domElement)
const ocean = createOcean(scene, oceanPreset('tropical', 'medium'))

// In your existing frame loop, dt is elapsed seconds.
ocean.step(renderer, Math.min(dt, .05))
renderer.render(scene, camera)
```

Use a camera above Y = 0 with a far plane around 1,000 m to see the horizon. If the app owns the sky, set `sky: false` and pass the scene environment or a shared lighting object. When leaving the scene, stop stepping the ocean and call `ocean.dispose()`.

## Add water to React Three Fiber 9

For a fresh app, copy the [React entry point and HTML](FIRST-SCENES.md#a-react-three-fiber-ocean). If Canvas stays blank, check that its parent has a nonzero height and that it uses `gl={createWaterRenderer}`.

With the library and Three installed, add the React dependencies in your app's directory. React is optional for the plain Three.js entry point.

```sh
npm install react@19 react-dom@19 @react-three/fiber@^9.8.2
```

```tsx
import { Canvas } from '@react-three/fiber'
import { Float, Ocean, createWaterRenderer } from 'three-waterworks/react'

export function WaterScene() {
  return (
    <Canvas gl={createWaterRenderer} camera={{ position: [0, 3, 9], far: 1000 }}>
      <Ocean look="tropical" quality="medium">
        <Float position={[0, .2, 0]}>
          <mesh><boxGeometry /><meshBasicMaterial color="coral" /></mesh>
        </Float>
      </Ocean>
    </Canvas>
  )
}
```

- `createWaterRenderer` is an async Canvas factory. An existing async factory can instead call `await initWaterRenderer(renderer)`. Put an error boundary around Canvas to show startup errors.
- `Ocean`, `Bluewater`, `Coast` and `River` create and dispose their water on mount and unmount. Each accepts a typed `options` prop. Keep structural options in a module constant or `useMemo` so React can preserve the simulation across renders.
- `WaterLightingProvider` passes one live lighting object to all four kinds. Mutate its sun, colors or scalar values when animating the lighting. Set `sky: false` in the ocean component's `options` to use the existing scene sky.
- `useWater()` returns the closest water's `kind`, `water` and `lighting`, or `null` while it starts. `useWater('ocean')` gives you the typed ocean API. Place consumers inside the water component. `Float` samples the nearest `Ocean` or `Bluewater` and accepts a loaded `Object3D` through its `object` prop.
- Bluewater floats share a 512-mode spectral probe. This approximates the displaced surface and omits local wake offsets.
- Use `<Coast terrain={bed} quality="high" />` for breaking waves. Pass a stable height function or static mesh, and supply the matching visible terrain and sky. Coast has its own low, medium, high and ultra settings. [Coast guide](COAST.md)
- Water steps at frame priority −0.5, and `Float` follows at −0.25. Set camera controls and wake inputs at −1 or earlier if they must be seen by water that frame. Fiber owns rendering. If your Canvas uses demand mode, invalidate it as needed to animate.
- `Ocean` and `Bluewater` accept a live `boat` object, wake slots, or a callback. `Bluewater` steps an optional borrowed `options.interaction` field before updating the spectrum. Callers own that field. `River` uses `initial` for the starting state, `simulation` for solver settings and `options` for surface optics. It owns its field and surface.

## Choose a look and a quality tier

`oceanPreset(look, quality)` and `bluewaterPreset(look, quality)` return fresh options. Choose `tropical`, `atlantic`, `storm`, `sunset`, or `lake` and spread explicit overrides afterwards. The look sets wave and lighting character. The tier sets the workload. Start with `medium` in water-only scenes or `low` while budgeting for the rest of the game.

| Ocean | Cells/m | Wake grid side | Mirror scale | Spray capacity | Disabled |
| --- | ---: | ---: | ---: | ---: | --- |
| Low | 1 | 65 | Off | Off | Planar reflection, transmission, spray, foam history, wind ripples, cloud volume |
| Medium | 3 | 193 | Off | 4,096 | Planar reflection, transmission, foam history, wind ripples, cloud volume |
| High | 4 | 257 | 50% | 8,192 | Cloud volume |
| Ultra | 6 | 385 | 75% | 16,384 | All six features above are enabled |

| Bluewater | Cells/m | FFT side per band | Mirror scale | Disabled |
| --- | ---: | ---: | ---: | --- |
| Low | 2 | 128 | Off | Vessel reflection, spectral spray, wave shadows |
| Medium | 4 | 128 | Off | Vessel reflection, wave shadows |
| High | 8 | 256 | 50% | Wave shadows |
| Ultra | 10 | 512 | 75% | All three features above are enabled |

Reflection scale applies to each dimension. Bluewater vessel reflections also need a call to `setVessel` with the hull pose and footprint. The preset helpers default to high. Both untiered factories use high resolution with fewer rendering passes. See [quality and profiling](PROFILE.md) for tuning advice and 1080p results.

## Diagnose startup

In the WebGPU demo, open `?scene=galleon&quality=high&timing` and take a screenshot once **Full** appears. Set `quality` to `low`, `medium` or `high` to start directly at that tier. Omit it for Auto. The optional timing panel shows the active tier and drawing buffer size in pixels. It measures locally and resets on scene and quality changes. It sends no measurements or device identifiers.

Times are in milliseconds and overlap. Network counts concurrent resource requests once, including cache reads. JS estimates startup after the last entry script arrives, so it misses parsing during download. Device includes initialization and reads zero on switches that reuse the device. Build covers synchronous scene construction, including terrain, meshes and procedural textures. Worker measures procedural generation off the main thread when available. Warm covers the first simulation update and camera setup, including any shader work inside them. TSL + WGSL times node builds. Shader, pipeline and upload times measure WebGPU calls on the CPU. Async pipeline times sum overlapping waits. The browser does not expose all driver compilation time.

Slowest identifies the longest measured stage. Picture estimates when the thumbnail can paint. Live measures through GPU queue completion for the first water frame. At high quality the viewer loads opening maps, geometry and scene code first. Once those responses, the worker script and the poster finish downloading, up to six full-detail requests can run together while the first frame is prepared. The poster can stay up for up to 700 ms after Live to reveal the finished scene directly. Later detail fades in over 320 ms. Full includes that fade and ends when the GPU finishes the detailed frame. Both times start at navigation or the start of a switch. Screen presentation can be later.

After a production build, run `node tests/first-water.mjs` to check the 1.2 MB first-frame dependency budget. The test holds detail requests until Live, counts the complete response bodies of all other requests up to that point and checks that detail never starts before the last opening response ends. On an unrestricted connection, background transfers can bring more bytes in before Live.

| Error | What to check |
| --- | --- |
| WebGPU unavailable or initialization failed | Serve from localhost or HTTPS. Check graphics acceleration and adapter availability, or [select a WebGL 2 fallback](FIRST-SCENES.md#an-ocean-with-a-webgl-2-fallback). |
| WebGL backend or wrong renderer | Import `WebGPURenderer` from `three/webgpu`, or use `<Canvas gl={createWaterRenderer}>`. Remove `forceWebGL`. |
| Different Three.js copies | Run `npm ls three` and deduplicate. In linked Vite projects, include `three` in `resolve.dedupe` and prebundle `three`, `three/webgpu` and `three/tsl` together. |
| Unsupported Three.js revision | Install `three@0.188` in the host app and align other packages to that peer. |
| Uninitialized renderer | Await `renderer.init()` or `initWaterRenderer(renderer)` before stepping water. |

For a boat hull or GLTF, continue with [floating models](BUOYANCY.md#float-your-own-model). For world lighting and custom sky, see [Lighting](LIGHTING.md).
