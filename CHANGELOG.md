# Changelog

## 0.3.1

- Coastal breakers no longer push water sideways over steep banks, which could expose the seabed inside a wave.
- The bay's submerged rocks sit clear of the breaking wave.
- The website opens on a breaking crest and starts capable desktop GPUs at high quality.

## 0.3.0

### New

- Add [glass walls](docs/PARTICLES.md#glass-walls) to particle water with the `glass` option. Enable `glass.runoff` for sheets and drops that drain down the panes after an impact.
- Set `detailedRapids: true` on `createRiverSurface` for [standing waves and foam](docs/RIVER.md#standing-waves-and-foam). Set `sediment: true` with detailed rapids for silty foam and on [`createFloodSpray`](docs/RIVER.md#flood-spray) for backlit muddy spray.
- Set `detailedSwash: true` with a [backwash film](docs/RIVER.md#a-film-for-advancing-and-receding-water) for cellular foam at the shoreline.
- Try [`bluewaterPreset('gale')`](docs/OCEAN.md#sea-age) for a heavy crossing sea with windblown crests and foam streaks.
- Set [`windTorn: true`](docs/RIVER.md#impact-plumes) on `createImpactPlumes` for a shaded impact column that falls in ropes and sheds spray.
- Enable [`focusedShafts` or dome-port optics](docs/DIVE.md) on the underwater pass.
- Use [`ocean.opticalNormal`](docs/OPTICS.md#matching-a-local-reflection-to-the-waves) to align custom reflections with the short waves on the surface.
- Follow a square-rigged ship through a crossing sea from alongside the bow, or watch it sail at sunset.

### Improved

- Traced particle refraction separates a `submerged` object from its background. See the dam break, impact flume and ballast tank.
- Coastal breakers shed a falling sheet from a rounded rim. At the beach, a raised swash front carries foam and the returning film reveals grains and pebbles.
- [Point Break](docs/SURF.md) has a wider barrel, a tapered crest and a self-shadowed foam roller. At high quality, spray tears from the lip and mist crosses the hollow.
- Planing powerboats bank through crossing wakes. The sloop reflects its sails and casts rig shadows, and moving hulls shed bow spray at high quality.
- The reef has swaying fans, a passing manta and a split view alongside a trawler. Drift ice shows a glacier calving, and paddle strokes leave glowing vortices in Living Light.
- Waterfalls break into spray above a shaded impact plume. Forested banks and scanned cliffs frame the bay and falls at high quality.
- Leaves drift through the river rapids and the crossing truck throws spray from its tires. The market flood carries furniture and torn awnings along the street.
- The storm chase follows a boat past skerries and a lighthouse. Storm Watch shows waves striking the rock beneath a sweeping beam.

### Changed

- High-quality gallery scenes use multisampled HDR through contact shading and bloom, with a softer highlight roll-off. Water and sky share the same environment light.

Scenery uses CC0 scans and skies from Poly Haven ([cliffs](https://polyhaven.com/a/coastal_cliff_02), [sand](https://polyhaven.com/a/aerial_beach_01), [foliage](https://polyhaven.com/a/island_tree_02), [daylight](https://polyhaven.com/a/kloofendal_48d_partly_cloudy_puresky), [sunset](https://polyhaven.com/a/kloppenheim_06_puresky), [moonrise](https://polyhaven.com/a/qwantani_moonrise_puresky) and [overcast](https://polyhaven.com/a/kloofendal_overcast_puresky)).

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
