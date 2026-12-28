# Point Break

Open `?scene=surf`. Choose Alongshore for a traveling view or Overhead to see the sheet of foam cross the beach. Drag Breaker phase in Controls to pause and scrub. The cycle starts at phase 0 offshore, is most curled at 0.56, strikes around 0.67 and washes up the shore as the next crest forms. Space resumes the full simulation after leaving the slider.

## Composition

```ts
import { createOcean, createSurf } from 'three-waterworks'

const ocean=createOcean(scene,{
  style:'reef', shoreline:{start:-3,end:5.5},
  reflections:true, transmission:true
})
const surf=createSurf(scene)
function tick(dt:number){
  ocean.step(renderer,dt)
  surf.update(renderer,ocean.time)
  renderer.render(scene,camera)
}
// When removing the study, call surf.dispose() and ocean.dispose().
```

Provide an opaque sand plane rising at 0.16 m per metre toward +Z, with sea level at z=6. The breaker spans ±26 m in X and is designed for this slope. Place the camera above mean water looking toward negative Z. In the interactive example the ground shader also uses `swashFront(x,t)` to compute a drying film.

- The 8-second clock includes local delay and curvature along the crest. `breakerProfile(x,t)` returns crest height, horizontal location, phase and curl. `breakerLip(x,t)` locates the tip.
- Two strips let successive wave fronts coexist across the cycle seam. The vertex shader evaluates the sections, including the overhang. The ocean draws before the translucent crest so submerged geometry cannot contaminate the copied color and depth.
- `surf.update(renderer, t, { spray, foam, swellTime })` allows independent seeking. Keep swellTime tied to the actual ocean clock while previewing a wave at a different t. The slider changes the crest, airborne spray, run-up and damp sand. It leaves the interaction field and background swell alone.
- This is a prescribed trajectory with ballistic effects. A click disturbs the underlying water, but the breaker does not respond to changes in bathymetry or collide with arbitrary obstacles. Spray and run-up do not conserve volume. The analytic ocean attenuation is separate from the local wave solver.

The foam shader stretches streaks along the curling sheet and breaks them into smaller pockets near the lip and impact. The roller, entrained air and swash sample the same noise texture. Close to the camera the projected size of individual crest drops is limited so they do not fill the barrel view. The spray switch controls the airborne layers. Foam strength controls the sheet pattern, roller and wash.

## Inside the curl

Open `?scene=surf&camera=barrel&phase=.55`. The camera follows a periodic path down the inside of the wave and pulls out toward shore. It uses the same eight-second clock as the phase slider. Scrubbing the camera leaves the interactive solver clock unchanged. Phase 1 wraps to 0. The camera path assumes this beach and breaker profile. A sampled sweep checks distances to the local parametric section. It does not guarantee clearance from arbitrary meshes or user disturbances.

```sh
npm run capture -- curl 'scene=surf&camera=barrel&phase=.50&reflections=off' 54 0 30 768 432
TAKE=crest SURF_FRAMES=barrel-entry,barrel,barrel-run,barrel-exit,impact,rewind node tests/surf-sequence.mjs
```

Six cubic arcs form a continuous section. Two short arcs round the edge so particles can leave a common point on the folds without a cut in the glints. The CPU writes a column every 4.17 cm, including its lateral derivative. The shader evaluates exact tangents along each arc. The finite strip still represents a prescribed wave shape, independent of the water field underneath it. Foam and spray follow the release curve. They cannot respond to an obstacle the breaker profile does not know about.
