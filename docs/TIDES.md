# Changing water level

Open [the demo](README.md#run-the-demos) with `?scene=flats`. Follow a dinghy as it settles on a bar and floats again. Use `&camera=aerial` for the channels or `&camera=low` for the waterline. One cycle takes 60 simulation seconds. Add `&realtime` for an illustrative 12 h 25 min 12 s cycle, or `&fixed` for the coast at mean sea level.

## Drive the open boundary

[Copy a beach that uses a tide](FIRST-SCENES.md#your-own-beach-with-tides-and-hollow-waves).

Supply `level` when creating a [coast](COAST.md). Heights are world Y in metres. Keep the bed fixed and render it with the same heights as the solver.

```ts
import { createCoast } from 'three-waterworks'

const bed = (x: number, z: number) => .14 * z + .18 * Math.sin(.5 * x)
const coast = createCoast(scene, bed, {
  level: { range: 2, period: 120, phase: 0 },
  swellScale: .25,
})

await renderer.init()
function frame(dt: number) {
  coast.step(renderer, dt)
  renderer.render(scene, camera)
}

// Change the forcing without resetting the water or the clock.
function hold() {
  coast.setLevel(coast.level)
}
function surge() {
  coast.setLevel(t => .4 + .6 * Math.sin(t / 30))
}
function springAndNeap() {
  coast.setLevel({
    range: 2, period: 44712,
    second: { range: .6, period: 43200, phase: 0 },
  })
}
```

- A number holds the boundary at that height. A function receives elapsed solver seconds, starting at zero. Return a finite number in [−1.5, 1.5].
- Each constituent contributes `0.5 * range * cos(2π * t / period + phase)`. Range is the nonnegative distance between high and low water. Period is in seconds, at least one. Phase is in radians, default zero for high water. Two close periods give alternating larger and smaller tides. The combined ranges must be at most 3 m.
- The initial surface fills all depressions up to the starting level, including disconnected hollows. Each subsequent 1/60 s tick limits change to 0.25 m/s and interpolates the midpoint for the first fluid substep. Rapid signals can lose amplitude or lag. Read `coast.level` for the applied offshore level before waves. `update` controls display time only. As with other coasts, `step` accepts up to 50 ms per call.
- Omit `level` to keep deep-water relaxation and the six-metre edge strip. To enable later changes from still water, pass `level: 0` at construction. Calling `setLevel` without supplying `level` at construction throws.

## Where the water goes

All four outside rows act as reservoirs. Leave an open approach below low water. Build banks higher than high water plus wave run-up wherever inflow would be unwanted. Keep the shoreline of interest several metres inside the square. At the perimeter the solver prescribes stage plus analytic or spectral waves, blending the adjacent normal velocity 16% toward incident velocity. The interior exchanges water through face fluxes alone. Cutting off a depression with a sill can leave water there until the next flood. Resolve the sill and gaps with several grid cells.

The horizon follows the boundary. Inside, travel time, drag and flow over the bed determine local depth, breaking and foam. Wet sand continues drying for up to 13 seconds after exposure. Use [depth and wetness nodes](COAST.md#hook-up-the-beach-material) for terrain. Float objects with [local samples](COAST.md#boat-and-swimmer-probes), allowing for draft and bottom contact. The [dinghy](../demo/flats.ts) uses vertex-stage depth at a fixed mooring and four nearby points for tilt. It does not displace water.

## Limits

This is a visual shallow-water simulation with prescribed forcing. It cannot predict tides. Shortening the period speeds the boundary alone. A fast cycle can produce large currents, delayed flooding, reflected waves and bores. Start with gentle swell and a period much longer than the crossing time of the bay. The solver floors the bed at −3.2 m, caps depth at 5.5 m and speed at 4.4 m/s. Extreme forcing can lose volume at these limits. Incident dispersion still assumes a 3.2 m reference depth. Spray and roller emission thresholds retain their original world-height calibration.
