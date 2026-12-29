# Point Break

Open `?scene=surf`. Orbit starts on the shoulder. Choose Low for the view from the water in front, Alongshore to follow the peel or Overhead to see the wash cross the sandbar. Drag Breaker phase in Controls to pause and scrub. The cycle starts at phase 0 offshore, is most curled at 0.56, strikes around 0.67 and washes up the shore as the next crest forms. Space resumes the full simulation after leaving the slider.

## Composition

```ts
import { createOcean, createSurf } from 'three-waterworks'

const surf=createSurf(scene,{quality:'high'})
const ocean=createOcean(scene,{
  style:'reef', shoreline:surf.shoreline,
  reflections:true, transmission:true
})
function tick(dt:number){
  ocean.step(renderer,dt)
  surf.update(renderer,ocean.time)
  renderer.render(scene,camera)
}
// When leaving the scene, call surf.dispose() and ocean.dispose().
```

Provide an opaque sand plane rising at 0.16 m per metre toward +Z, with sea level at z=6. The breaker spans ±26 m in X and is designed for this slope. Place the camera above mean water looking toward negative Z. In the interactive example the ground shader also uses `swashFront(x,t)` to compute a drying film.

- The 8-second clock includes local delay and curvature along the crest. `breakerProfile(x,t)` returns crest height, horizontal location, phase and curl. `breakerLip(x,t)` locates the tip.
- Two strips let successive wave fronts coexist across the cycle seam. A compute pass resamples the sections by arc length and displaces them with crossing wave packets. The ocean draws before the translucent crest so submerged geometry cannot contaminate the copied color and depth.
- `surf.update(renderer, t, { spray, foam, swellTime })` allows independent seeking. Keep swellTime tied to the actual ocean clock while previewing a wave at a different t. The slider changes the crest, local drawdown and impact, airborne spray, run-up and damp sand. It leaves the interaction field and background swell alone.
- This is a prescribed trajectory with ballistic effects. A click disturbs the underlying water, but the breaker does not respond to changes in bathymetry or collide with arbitrary obstacles. Spray and run-up do not conserve volume. The analytic ocean attenuation is separate from the local wave solver.

Pass `surf.shoreline` to `createOcean` for a trough and a crater at impact. This adds a local height and slope correction to the rendered ocean. Ocean height queries and the interaction solver still describe the underlying sea. An ordinary `{start:-3,end:5.5}` shoreline still works without that correction. Call `surf.update` before drawing and dispose of the ocean before releasing its borrowed surf field.

### Edge sampling

`breakerEdge(x,t)` returns the tip position and velocity at fixed alongshore x, the width of the rounded turn in the vertical section, and the scheduled `impactTime` and `impactZ` for that section's local cycle. `impactEnergy` is incoming vertical kinetic energy per square metre of sheet, estimated just before contact using a density of 1000 kg/m³. Use SI units throughout. Use it as a source for newly released particles. Sample the half-open span `[-26,26)` with stable indices. For a drop of age `a`, query `breakerEdge(x,t-a)` at release.

### Light and whitewater

The phase and lip repeat every eight seconds. Slower modulation changes the crown and vault from one wave to the next. The free edge falls on a local schedule shared with the emitters. The moving surface carries oblique waves up the face. A filtered short-wave spectrum supplies slopes and residual roughness. The shader intersects the displaced opposite branch in each vertical section, then corrects the path against the exit tangent plane. Absorption, refraction at both interfaces and internal reflection use this local approximation. The transmitted view uses analytic sky and water light. It does not trace scene objects or distant folds.

Thin sections drain between thicker lobes. Short streams follow the mesh at their roots while their heads fall freely. At pinch-off a drop inherits the head position and velocity. The spray switch hides the particle cloud and leaves the streams on the wave.

At impact the crest moves forward and down while the pool rebounds. Overlapping pockets of entrained air rise and turn with the bore. Their density and lighting use a noise volume shared with the swash. Pockets blend in draw order, so intersecting plumes approximate extinction. A connected sheet rises along the impact line, then drains and returns within a second. It shares a draw with the roller. The same launch times and trajectories drive fine drops along the torn upper edge. The impact also feeds mist, forward boil and spray blown out of the tube. These particles accumulate in a shared density buffer. At high and ultra quality the roller leaves patches drifting across the shelf. Low and medium omit this trail and use fewer drops.

## Inside the curl

Open `?scene=surf&camera=barrel&phase=.55`. The camera follows a periodic path along the inside of the wave looking out toward the open shoulder and pulls out toward shore. It uses the same eight-second clock as the phase slider. Scrubbing the camera leaves the interactive solver clock unchanged. Phase 1 wraps to 0. The camera path assumes this beach and breaker profile. A sampled sweep checks distances to the local parametric section. It does not guarantee clearance from arbitrary meshes or user disturbances.

## Filming the landing

Open `?scene=surf&camera=follow&speed=.25` for a quarter-speed view along the falling lip. The camera stays shoreward of the lip as it tracks the strike. Use `?scene=surf&camera=orbit` for the shoulder or `?scene=surf&camera=barrel` to ride through the opening at normal speed.
