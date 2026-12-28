---
name: three-waterworks
description: Integrate Three Waterworks WebGPU water in a Three.js r188 or React Three Fiber 9 game, choose looks and quality tiers, and float boats or GLTF props with pontoons, wakes and hull masks.
---

## Get a scene working

Install from npm in the app directory with `npm install three@0.188 three-waterworks`. For a new TypeScript project, add `npm install -D @types/three@0.188`. Keep one Three.js r188 installation. Import `WebGPURenderer` from `three/webgpu` and `initWaterRenderer` and water factories from `three-waterworks`. Await `initWaterRenderer(renderer)` before stepping the water.

Serve the app on localhost or HTTPS. The coordinate system is metres, +Y up, with mean sea level Y = 0.

Choose `createOcean` for an analytic coastal ocean with local wakes and synchronous base samples. Choose `createBluewater` for a spectral sea with a camera-following grid. For breaking waves on a beach use `createCoast` with the visible terrain or its height function. For a river use `createRiverField` and `createRiverSurface` together. Start with `oceanPreset('tropical', 'medium')` or `bluewaterPreset('atlantic', 'medium')`. Override the returned options where the scene needs them. A quality tier changes workload independently of the look.

In plain Three.js, step water before drawing and release it with `dispose()`. In React Three Fiber 9, import the water components and renderer factory from `three-waterworks/react`. Use `<Canvas gl={createWaterRenderer}>` and put `<Ocean>`, `<Bluewater>`, `<Coast terrain={bed} quality="high" />` or `<River>` inside it. Keep structural options stable across renders. Use `useWater()` inside the water component. Nest `<Float>` in Ocean or Bluewater. Bluewater shares a 512-mode spectral probe across floats. Use `WaterLightingProvider` to share one live lighting object. For camera controls that should run before water, use frame priority −1 or earlier.

## Float a model

Use `createFloat(gltf.scene, { mass, pontoons, mask })`. Derive pontoons from rigid mesh bounds for a first pass. Use authored pontoons for irregular hulls, with object-local centers and radii in world metres. Feed a fixed-step physics engine via `loads(sample, motion, dt)`, or call `step(dt, ocean.sample)` for a simple float. Use `wake()` for the body's world XZ and velocity. Pass the float's `mask` to the sea when creating it and sync the mask after moving the hull externally.

For wake-driven forces, batch pontoon XZ positions through `createInteractionQueries` after stepping the sea. Only one sample may be in flight per query. Combine fresh offsets with analytic samples using `addInteraction`. Fall back to the analytic sample if a result is stale or the pontoon moved far from its query position.

## Verify and troubleshoot

Start with one visible frame, then verify motion and disposal across a scene reload. On missing WebGPU, check the browser and secure context. On split Three or shader stack errors, inspect `npm ls three` and the bundler's Three resolution. On a blank horizon, check camera height, far plane, and the order of water updates and rendering.

- [Five-minute integration and quality tiers](https://github.com/voyager-so/three-waterworks/blob/main/docs/GETTING-STARTED.md)
- [Physics adapter and hull examples](https://github.com/voyager-so/three-waterworks/blob/main/docs/BUOYANCY.md#float-your-own-model)
- [React example](https://github.com/voyager-so/three-waterworks/blob/main/examples/react/main.tsx) and [boat example](https://github.com/voyager-so/three-waterworks/blob/main/examples/boat/main.ts)
- [Package verification](https://github.com/voyager-so/three-waterworks/blob/main/docs/PACKAGE.md#checking-a-change)

## Working from source

Only when testing the library checkout itself, run `npm ci` and `npm pack --pack-destination examples/basic` at its root. Then run `npm install` and `npm run dev` in `examples/basic` to try that local build.
