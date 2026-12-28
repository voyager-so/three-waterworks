# Changelog

## 0.2.0

### New

- Turn on [plunging breakers](docs/COAST.md#plunging-breakers) with `createCoast` and `barrel: true` at high, full or ultra quality. Height queries still follow the underlying water surface.
- Drive [tides](docs/TIDES.md) with a fixed `level`, a function of time or two tidal constituents. Start with `level: 0` to enable `setLevel` during play.
- Pass a closed displacement mesh's geometry as `hull` to `createFloat` to simulate draft, trim and heel.
- Call `float.applyImpulse(point, impulse)` in world space to react to collisions.
- Use [`createHullContact`](docs/HULL-CONTACT.md) for wet paint, contact foam and open hull cutouts. Set `hullDrainage: true` on the ocean to catch drips.
- Import `createOcean` from `three-waterworks/webgl` for analytic waves, CPU queries and shore foam with a WebGL 2 renderer.
- Call [`startOcean`](docs/FIRST-SCENES.md#an-ocean-with-a-webgl-2-fallback) from `three-waterworks/start` to select WebGPU or WebGL 2 and create a scene and renderer.
- Explore tidal flats and spilled cargo in the gallery. Scenery includes CC0 assets from Poly Haven — [cliffs](https://polyhaven.com/a/coastal_cliff_02), [rocks](https://polyhaven.com/a/coast_rocks_05), [pebbles](https://polyhaven.com/a/dry_river_pebbles), [sand](https://polyhaven.com/a/aerial_beach_01), [barrels](https://polyhaven.com/a/wooden_barrels_01), [crates](https://polyhaven.com/a/wooden_crate_01) and a [lifebuoy](https://polyhaven.com/a/lifebuoy).

### Improved

- Bluewater distributes wave energy across swell and ripples using a spectrum fitted to measured seas. Surface probes include optional crossing `swell`.
- Short waves focus moving caustics on shallow beds. Reef shelves cast shadows on the projected light.
- Enable `depthLighting` on `createDivePass` for depth-dependent colour and `meniscus` for a refracting edge in split views.
- Wind carries fading whitecaps into streaks. Coastal foam spreads into sheets and casts soft shadows on the bed.
- Set `microbubbles: 'spray'` on `createParticleRenderer` with aeration enabled to separate airborne drops from the liquid surface.
- The coast shares FFT scratch buffers and skips caustic passes at zero contrast. Surf skips empty parts of the breaker mesh.

### Changed

- `bluewaterPreset('storm')` uses a 20 km fetch, crossing swell, `seaAge: 'young'` and `lowOvercast: true`. Override the last two independently to change breaking and cloud cover.
- Ocean enables two short-wave FFTs from medium quality and Bluewater from high. Set `ripples: false` to use analytic detail.

## 0.1.0

- First release for Three.js r188 and WebGPU. Simulate waves breaking over
  coastal terrain, analytic and spectral oceans, rivers and floods, basins,
  and bounded 3D particle water. Includes an authored surf breaker.
- Use the TypeScript API or React Three Fiber components for oceans, coasts
  and rivers. Ocean presets combine named looks and quality tiers.
- Float scene objects with buoyancy, sample the water under hulls, and drive
  local wakes and splashes. Share sun and environment lighting across water
  and sky. In `createOcean`, `deepColor` covers the whole surface unless you
  supply a separate `shallowColor` for the shelf near the origin.
- Explore 25 interactive scenes and six integration examples, including a
  standalone TypeScript boat starter.
