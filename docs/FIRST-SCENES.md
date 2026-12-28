# Five small water scenes

Each example is a separate Vite page. Install the local archive in place of `three-waterworks` when trying a checkout. Use localhost or HTTPS.

```sh
npm install three@0.188 three-waterworks
npm install -D vite typescript @types/three@0.188
```

Save this as `index.html`. Paste one example into `main.ts` and run `npx vite`. For React, use `main.tsx` and change the script URL to match.

```html
<!doctype html>
<html lang="en">
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Water scene</title>
  <style>
    html, body, #root { margin: 0; width: 100%; height: 100%; }
    canvas { display: block; }
  </style>
  <div id="root"></div>
  <script type="module" src='./main.ts'></script>
</html>
```

To typecheck the page, save this as `tsconfig.json` and run `npx tsc -p .` from the app directory. This loads your config and the entry files listed below.

```json
{
  "compilerOptions": {
    "target": "ES2022",
    "module": "ESNext",
    "moduleResolution": "Bundler",
    "jsx": "react-jsx",
    "strict": true,
    "skipLibCheck": true,
    "noEmit": true
  },
  "include": ["main.ts", "main.tsx"]
}
```

## Sunset with a floating boat

The group stands in for a loaded model. To use your own glTF, import `GLTFLoader` from `three/addons/loaders/GLTFLoader.js` and replace the group and its meshes with `(await new GLTFLoader().loadAsync('/boat.glb')).scene`. Set the model's scale in metres and place its origin at the centre of mass before creating the float. Light the boat with scene lights.

```ts
import {
  ACESFilmicToneMapping, BoxGeometry, Group, HemisphereLight, Mesh,
  MeshStandardMaterial, PerspectiveCamera, Scene, WebGPURenderer,
} from 'three/webgpu'
import { createFloat, createOcean, initWaterRenderer, oceanPreset } from 'three-waterworks'

const renderer = await initWaterRenderer(new WebGPURenderer({ antialias: true }))
renderer.toneMapping = ACESFilmicToneMapping
renderer.setSize(innerWidth, innerHeight)
document.getElementById('root')!.append(renderer.domElement)
const scene = new Scene()
const camera = new PerspectiveCamera(45, innerWidth / innerHeight, .1, 1500)
camera.position.set(4, 2.2, 7)
camera.lookAt(-1.5, .4, 0)

const model = new Group()
const hull = new Mesh(new BoxGeometry(1.4, .6, 3.6), new MeshStandardMaterial({ color: 0xbb3224 }))
const cabin = new Mesh(new BoxGeometry(.95, .65, 1.2), new MeshStandardMaterial({ color: 0xffeddd }))
cabin.position.set(0, .52, -.35)
model.add(hull, cabin)
model.position.y = .12
scene.add(model, new HemisphereLight(0xffe2bf, 0x344054, 2))

const boat = createFloat(model, {
  mask: true, // Fit the hull mesh around local Y = 0.
  mass: 600,
})
const ocean = createOcean(scene, { ...oceanPreset('sunset', 'high'), mask: boat.mask, swellScale: .55 })

let last = performance.now()
renderer.setAnimationLoop(now => {
  const dt = Math.min(.05, Math.max(0, (now - last) / 1000))
  ocean.step(renderer, dt, { boat: boat.wake() })
  boat.step(dt, ocean.sample)
  renderer.render(scene, camera)
  last = now
})
```

The wake input takes the previous pose and velocity. The float then samples the current base swell. For other hull shapes, tune the [pontoons or displacement mesh](BUOYANCY.md).

## Your own beach with tides and hollow waves

Feed the same height function to the rendered sand and the solver. The offshore side is at negative Z, so waves travel toward the beach along +Z. Give the simulation several seconds to bring the first waves ashore.

```ts
import {
  ACESFilmicToneMapping, HemisphereLight, Mesh, MeshStandardNodeMaterial, PerspectiveCamera,
  PlaneGeometry, Scene, Vector3, WebGPURenderer,
} from 'three/webgpu'
import { mix, positionWorld, vec3 } from 'three/tsl'
import { createCoast, createOceanSky, initWaterRenderer } from 'three-waterworks'

const renderer = await initWaterRenderer(new WebGPURenderer({ antialias: true }))
renderer.toneMapping = ACESFilmicToneMapping
renderer.setSize(innerWidth, innerHeight)
document.getElementById('root')!.append(renderer.domElement)
const scene = new Scene()
const camera = new PerspectiveCamera(51, innerWidth / innerHeight, .1, 1500)
camera.position.set(12, 3.1, 5.8)
camera.lookAt(0, .05, -3)

const bed = (x: number, z: number) => Math.max(-6, .16 * (z - 3) + .16 * Math.cos(x * .19))
const sand = new PlaneGeometry(140, 140, 140, 140).rotateX(-Math.PI / 2)
const p = sand.attributes.position
for (let i = 0; i < p.count; i++) p.setY(i, bed(p.getX(i), p.getZ(i)))
sand.computeVertexNormals()
const sandMaterial = new MeshStandardNodeMaterial({ roughness: .95 })
scene.add(
  new Mesh(sand, sandMaterial),
  new HemisphereLight(0xffeee0, 0xb59f87, 2),
)

const lighting = { sun: { direction: new Vector3(-.82, .65, -.38) } }
const sky = createOceanSky(scene, { style: 'day', lighting })
const coast = createCoast(scene, bed, {
  quality: 'high', direction: Math.PI / 2, swellScale: 1.1, barrel: true,
  windSpeed: 7,
  level: { range: 1.2, period: 80 },
  lighting: { ...lighting, environment: sky.haze },
})
sandMaterial.colorNode = mix(vec3(.56, .42, .29), vec3(.24, .17, .11), coast.wetnessAt(positionWorld.xz))

let last = performance.now()
renderer.setAnimationLoop(now => {
  const dt = Math.min(.05, Math.max(0, (now - last) / 1000))
  coast.step(renderer, dt)
  sky.update(renderer, coast.time)
  renderer.render(scene, camera)
  last = now
})
```

Let the simulation run for several seconds before taking a picture. Watch for the lip as a wave steepens over the sand. Three r188 removed `waitForGPU()`. Use the animation loop above.

`barrel: true` needs `high`, `full` or `ultra`. The fold appears on fast, steep fronts and leaves the physics and height queries single-valued. For a choreographed curl use [scripted surf](SURF.md). Pass `level: 0` at construction if you plan to enable a [tide](TIDES.md) later with `setLevel`.

## A floating crate with displacement and contact

Use the closed box geometry for pressure buoyancy. Register the same box's local **half sizes** for the visual waterline. The crate is 1.2 × 0.8 × 1 m, so at 400 kg in fresh water its calm-water draft is about 0.33 m.

```ts
import {
  BoxGeometry, HemisphereLight, Mesh, MeshStandardMaterial,
  PerspectiveCamera, Scene, WebGPURenderer,
} from 'three/webgpu'
import { createFloat, createHullContact, createOcean, initWaterRenderer, oceanPreset } from 'three-waterworks'

const renderer = await initWaterRenderer(new WebGPURenderer({ antialias: true }))
renderer.setSize(innerWidth, innerHeight)
document.getElementById('root')!.append(renderer.domElement)
const scene = new Scene()
const camera = new PerspectiveCamera(42, innerWidth / innerHeight, .05, 1500)
camera.position.set(2.4, 1.05, 3.5)
camera.lookAt(0, .22, 0)

const geometry = new BoxGeometry(1.2, .8, 1)
const crate = new Mesh(geometry, new MeshStandardMaterial({ color: 0xc87f37 }))
crate.position.y = .08
scene.add(crate, new HemisphereLight(0xffead8, 0x64676e, 2))
const body = createFloat(crate, {
  hull: geometry, mass: 400, density: 1000, hullDamping: { linear: 2, angular: 3 },
})
const sea = createOcean(scene, {
  ...oceanPreset('tropical', 'high'), swellScale: .24,
})
const contact = createHullContact({ quality: 'high' })
const seat = contact.add(crate, { kind: 'box', halfSize: [.6, .4, .5] })
contact.apply(sea.mesh.material)

let last = performance.now()
renderer.setAnimationLoop(now => {
  const dt = Math.min(.05, Math.max(0, (now - last) / 1000))
  seat.motion(body.velocity)
  seat.disturb(sea.simulation, dt, sea.elevation(crate.position.x, crate.position.z))
  sea.step(renderer, dt)
  body.step(dt, sea.sample)
  contact.update(sea.time, sea.elevation)
  renderer.render(scene, camera)
  last = now
})
```

Here the crate's velocity approximates its velocity relative to the nearby water. Subtract sampled fluid velocity for stronger currents. Start with the default 9 mm contact width. See [hull buoyancy](BUOYANCY.md#pressure-on-a-closed-hull) for other closed shapes and [hull contact](HULL-CONTACT.md) for clipping an open boat, drying paint and teardown.

## A React Three Fiber ocean

```sh
npm install react@19 react-dom@19 @react-three/fiber@^9.8.2
npm install -D @types/react@19 @types/react-dom@19
```

```tsx
import React from 'react'
import { createRoot } from 'react-dom/client'
import { Canvas } from '@react-three/fiber'
import { Float, Ocean, createWaterRenderer } from 'three-waterworks/react'

createRoot(document.getElementById('root')!).render(
  <Canvas gl={createWaterRenderer} camera={{ position: [2, 2, 7], far: 1500 }}
    onCreated={({ camera }) => camera.lookAt(0, .35, 0)}>
    <hemisphereLight args={[0xfff3dd, 0x62788b, 2]} />
    <Ocean look="tropical" quality="medium">
      <Float options={{ mass: 170 }}>
        <mesh>
          <boxGeometry args={[1, .6, 1]} />
          <meshStandardMaterial color="coral" />
        </mesh>
      </Float>
    </Ocean>
  </Canvas>,
)
```

The Canvas needs a parent with a nonzero height. `createWaterRenderer` initializes WebGPU. Fiber owns the draw loop. The water component steps and disposes its own simulation. For options, error handling and frame priorities see [the Fiber guide](GETTING-STARTED.md#add-water-to-react-three-fiber-9).

## An ocean with a WebGL 2 fallback

Use `startOcean` for a preset scene. It tries WebGPU first and falls back to WebGL 2 if the adapter or renderer cannot start. For a hull mask or interactive wake, use the [boat example](#sunset-with-a-floating-boat).

```ts
import { PerspectiveCamera } from 'three'
import { startOcean } from 'three-waterworks/start'

const host = document.getElementById('root')!
host.dataset.waterBackend = 'static'
async function start() {
  const ocean = await startOcean({ look: 'sunset', quality: 'medium' })
  const { renderer, scene } = ocean
  const camera = new PerspectiveCamera(45, innerWidth / innerHeight, .1, 8000)
  camera.position.set(2, 2.5, 8)
  camera.lookAt(-3, .35, 0)
  renderer.setSize(innerWidth, innerHeight)
  host.replaceChildren(renderer.domElement)
  host.dataset.waterBackend = ocean.backend
  let last = performance.now()
  renderer.setAnimationLoop((now: number) => {
    ocean.update(Math.max(0, now - last) / 1000)
    renderer.render(scene, camera)
    last = now
  })
}

start().catch(error => {
  host.textContent = 'This browser could not start the ocean.'
  console.error(error)
})
```

Check `#root`'s `data-water-backend` with and without WebGPU. Both paths take elapsed seconds per frame (capped at 0.05) and return base swell from `ocean.sample(x, z)`. Call `await ocean.dispose()` to stop the loop and release the ocean and renderer. Remove the canvas and dispose any resources you added.

WebGL 2 draws analytic waves and sky. It omits spectral waves, interactions, spray, surf, scene reflections and refraction. For a single backend, import [the matching entry point](COMPATIBILITY.md#choose-a-renderer) directly.
