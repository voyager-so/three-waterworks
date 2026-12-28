# Renderer compatibility

For automatic selection, use [`startOcean` from `three-waterworks/start`](FIRST-SCENES.md#an-ocean-with-a-webgl-2-fallback). The compute-based water entry points require WebGPU. Use `WebGLRenderer` from `three` with `three-waterworks/webgl` for the simplified ocean.

Use Three.js r188 on both paths. The root entry needs native WGSL, storage buffers and compute operations that Three's WebGL fallback cannot supply. Setting `forceWebGL: true` on `WebGPURenderer` will not run those solvers.

`startOcean({ look, quality, antialias })` defaults to tropical, high and antialiasing on. It returns a promise for a new scene, renderer, backend, base `sample` function, `update(dt)` in seconds and async `dispose()`. It tries WebGL 2 if WebGPU initialization fails and rejects if neither renderer can start.

## Choose a renderer

```ts
import { detectWaterCapabilities } from 'three-waterworks/webgl'

const support = await detectWaterCapabilities()
console.info(support.reason, support.missing)
// support.backend is 'webgpu', 'webgl2', or 'static'.
```

The probe checks for a core WebGPU adapter first. Compatibility-only WebGPU
can expose fewer storage bindings and texture operations. It routes to
WebGL 2 when that context can be created. The probe leaves device and
renderer creation to the caller. Handle renderer startup and device loss
in the application as well, since a probe cannot guarantee later
allocation or shader compilation. Run on HTTPS or localhost for WebGPU.

For recovery after startup, assign `renderer.onDeviceLost` on the WebGPU
renderer. Stop its animation loop, dispose the simulation and renderer,
then start the WebGL 2 path on a fresh canvas. Keep a still or message
available in case the second renderer cannot start.

| Capability | Water path | What runs |
| --- | --- | --- |
| Core WebGPU adapter | Root entry with `WebGPURenderer` | Existing Waterworks scenes and simulations |
| WebGPU disabled, unavailable or compatibility-only, WebGL 2 available | `three-waterworks/webgl` with `WebGLRenderer` | Analytic swell, sky, depth tint, shore foam and CPU surface queries |
| Neither renderer can start | Static presentation | Demo stills and navigation |

## Render the WebGL 2 ocean

```ts
import { PerspectiveCamera, Scene, WebGLRenderer } from 'three'
import { createOcean, oceanPreset } from 'three-waterworks/webgl'

const renderer = new WebGLRenderer({ antialias: true })
renderer.setSize(800, 450)
document.body.append(renderer.domElement)

const scene = new Scene()
const camera = new PerspectiveCamera(46, 800 / 450, 0.1, 8000)
camera.position.set(8, 3, 12)
camera.lookAt(0, 0.6, 0)

const ocean = createOcean(scene, oceanPreset('sunset', 'high'))
renderer.setAnimationLoop((ms) => {
  ocean.update(ms * 0.001)
  renderer.render(scene, camera)
})
// To tear down, stop the animation loop, then dispose the ocean and renderer.
```

The two entries share the `tropical`, `atlantic`, `storm`, `sunset` and
`lake` look names. The WebGL tiers change the resolution of the central
64 m square. `style`, `swellScale`, `meshDensity`, `windRipples` and
the supported `lighting` fields use the same names as `createOcean`
from the root entry. `sky: false` hides the dome while retaining the
procedural sky reflection. The ocean mesh is fixed at world origin.
Keep the boat and close camera inside the central mesh for the best
agreement between probes and interpolated triangles. Swell fades smoothly
outside a 32 m radius as the mesh coarsens. Rotate boats to
the upward normal from `ocean.sample(x, z)` and use `ocean.elevation(x, z)`
when you only need the height. Queries follow the geometric swell at the
last `update(seconds)`. Fine ripples contribute to shading.

For shore foam and depth tint, pass `terrain: { heights, width, height,
bounds }`. The row-major `Float32Array` contains bed **elevations** in
metres with X changing fastest. Include both endpoints of
`[minX, minZ, maxX, maxZ]`; positive elevation is above mean sea level.
Render your own terrain mesh alongside the water. Match the edge of the
grid to `-bedDepth` if it enters the visible water. The ocean copies
grid values at creation.

This path omits interactive wakes, splashes, pressure, spectral waves,
breaking surf, river and basin solvers, particle water, spray, scene
reflections and refraction. In the demo, Azure passage, Northern swell,
Last light, Open Atlantic and Breakwater Bay have simplified live scenes.
All other scenes show their own stills when WebGPU is unavailable.
