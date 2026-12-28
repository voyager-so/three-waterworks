# Launch starter

Drive an orange motorboat on a WebGPU sea. This is a standalone Vite
project using the public TypeScript API. It needs Node 24 and a browser
with WebGPU enabled.

From a fresh repository checkout, build the local package into this directory.

```sh
npm ci
npm pack --pack-destination examples/starter
cd examples/starter
npm install
npm run dev
```

Open the printed localhost URL. The boat starts on a circular course.
Use W or ↑ to accelerate, S or ↓ to brake, and A/D or ←/→ to steer.
The first drive key takes over from cruise control. Tap the water to
splash. Reload to reset.

You can copy this entire directory anywhere after packing. Keep
`three-waterworks-0.2.0.tgz` beside `package.json`. The archive is ignored
by Git. For a production build, run `npm run build` here, then serve
`dist/` over HTTPS or try `npm run preview` on localhost.

## Put it in a game

- Keep a single copy of Three r188. Check `npm ls three` if shader setup fails.
- The hull faces +Z. Its origin sits at the waterline, in metres.
- Advance steering and water with the same elapsed seconds capped at 0.05.
  Pass the pose as `{ boat: pose }` to `ocean.step(renderer, dt, inputs)` before sampling the new wave heights.
- Four height samples tilt the hull over the background swell. Wakes and
  taps perturb the GPU surface only. Splash picking uses a flat plane at Y=0.
- When replacing this scene, stop the animation loop, unregister inputs,
  call `ocean.dispose()` and release your own geometry and materials.
