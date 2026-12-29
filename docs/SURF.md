# Point Break

Open `?scene=surf`. Orbit starts on the shoulder. Choose Low for the view from the water in front, Alongshore to follow the peel or Overhead to see the wash cross the sandbar. Drag Breaker phase in Controls to pause and scrub. The cycle starts at phase 0 offshore, is most curled at 0.56, strikes around 0.67 and washes up the shore as the next crest forms. Space resumes the full simulation after leaving the slider.

## Composition

```ts
import { createOcean, createSurf } from 'three-waterworks'

const ocean=createOcean(scene,{
  style:'reef', shoreline:{start:-3,end:5.5},
  reflections:true, transmission:true
})
const surf=createSurf(scene,{quality:'high'})
function tick(dt:number){
  ocean.step(renderer,dt)
  surf.update(renderer,ocean.time)
  renderer.render(scene,camera)
}
// When leaving the scene, call surf.dispose() and ocean.dispose().
```

Provide an opaque sand plane rising at 0.16 m per metre toward +Z, with sea level at z=6. The breaker spans ±26 m in X and is designed for this slope. Place the camera above mean water looking toward negative Z. In the interactive example the ground shader also uses `swashFront(x,t)` to compute a drying film.

- The 8-second clock includes local delay and curvature along the crest. `breakerProfile(x,t)` returns crest height, horizontal location, phase and curl. `breakerLip(x,t)` locates the tip.
- Two strips let successive wave fronts coexist across the cycle seam. The vertex shader evaluates the sections, including the overhang. The ocean draws before the translucent crest so submerged geometry cannot contaminate the copied color and depth.
- `surf.update(renderer, t, { spray, foam, swellTime })` allows independent seeking. Keep swellTime tied to the actual ocean clock while previewing a wave at a different t. The slider changes the crest, airborne spray, run-up and damp sand. It leaves the interaction field and background swell alone.
- This is a prescribed trajectory with ballistic effects. A click disturbs the underlying water, but the breaker does not respond to changes in bathymetry or collide with arbitrary obstacles. Spray and run-up do not conserve volume. The analytic ocean attenuation is separate from the local wave solver.

The phase and lip repeat every eight seconds. Each section starts to pitch and reaches the water on a local schedule shared with the drop emitters. Slower modulation changes the crown and the vault from one wave to the next. Surface labels travel up the face and under the fold, stretching bubble streaks along the flow. The shader measures the distance between paired faces of the fold to control how much light passes through it. At high and ultra quality a second refraction uses the opposite face normal to estimate where the ray leaves the sheet. A filtered transition around the critical angle blends the view through the lip into internal reflection. This approximates the light from the hollow without tracing scene geometry. The roller, entrained air and swash sample the same noise texture. Close to the camera the projected size of individual crest drops is limited so they do not fill the barrel view.

At impact, overlapping pockets of aerated water expand from the line of strikes. Each pocket integrates density along a view chord, with light attenuation estimated toward the sun. At high and ultra quality, neighbouring billows share a moving density field for shadows. Fine drops fan out above the roller with launch speeds bounded by the falling height of the lip. The ocean depth hides submerged fragments. The pockets blend in draw order, so intersecting plumes approximate extinction. The roller follows the local swell even when airborne spray is disabled.

The spray switch controls the airborne layers. At `quality: 'high'` (the default) or `'ultra'`, successive rows released from the lip stretch under gravity into a torn curtain. Offshore wind lifts fine spray from the crown. At impact, mist blows along the hollow while heavier drops land near the roller. The roller leaves patches of foam on the background swell. They drift through the cycle boundary as the older bubbles drain. Use `'low'` or `'medium'` to omit the extra sheet, trailing foam and mist layers and reduce the drop count. Foam strength controls the sheet pattern, roller and wash.

## Inside the curl

Open `?scene=surf&camera=barrel&phase=.55`. The camera follows a periodic path along the inside of the wave looking out toward the open shoulder and pulls out toward shore. It uses the same eight-second clock as the phase slider. Scrubbing the camera leaves the interactive solver clock unchanged. Phase 1 wraps to 0. The camera path assumes this beach and breaker profile. A sampled sweep checks distances to the local parametric section. It does not guarantee clearance from arbitrary meshes or user disturbances.

## Filming the landing

Open `?scene=surf&camera=follow&speed=.25` for a quarter-speed view along the falling curtain. The camera stays shoreward of the lip as it tracks the strike. Use `?scene=surf&camera=orbit` for the shoulder or `?scene=surf&camera=barrel` to ride through the opening at normal speed.
