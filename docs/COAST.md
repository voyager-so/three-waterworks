# Waves on a beach

Start the [demo](README.md#run-the-demos) and open `?scene=coast` for Breakwater Bay. Try `camera=aerial` to see waves bend around the outcrop, `camera=follow` for a view from the sand and `camera=orbit` to watch the foam run up the beach. Add `&medium` to disable local reflections and screen-space refraction, or `&spectrum` for a three-band spectral sea. On the Vite development server, `&coarse` selects the lower-resolution grid.

## Add a coast

[Copy a complete height-function beach](FIRST-SCENES.md#your-own-beach-with-tides-and-hollow-waves) with a tide and hollow waves.

Use metres, +Y up and still water at world Y = 0. The coast adds its own water, rollers and spray to the scene. Leave these meshes at identity. Keep the terrain in the scene for visibility through the shallows.

```ts
import { Vector3 } from 'three/webgpu'
import { createCoast, createOceanSky } from 'three-waterworks'

const lighting = { sun: { direction: new Vector3(-.82, .65, -.38) } }
const sky = createOceanSky(scene, { style: 'day', lighting })
const coast = createCoast(scene, beachAndRocks, {
  direction: Math.PI / 2,
  swellScale: 1,
  quality: 'high',
  lighting: { ...lighting, environment: sky.haze },
})

await renderer.init()
function frame(secondsSinceLastFrame: number) {
  coast.step(renderer, secondsSinceLastFrame)
  sky.update(renderer, coast.time)
  renderer.render(scene, camera)
}
```

Pass a static Object3D subtree or a function `(x, z) => heightInMetres`. For example, `(x, z) => .15 * (z - 8) + .12 * Math.sin(x)` defines a sandy slope. Use the same heights for the visible ground. Mesh input uses [meshBed](../src/mesh-bed.ts) to sample the highest visible triangle, including world transforms and instances. Holes default to open sea. Bake deformation first. The solver represents one water column per point, so exclude bridges, overhangs and boats. Recreate it if the terrain changes.

* The active square is centred at the world origin. Set `span` to a whole number from 64 to 192 metres. The default is 64, from −32 through +32 in X and Z. Keep important contacts at least 6 m inside the edges. Doubling the width quadruples the cell count. Leave an incoming strip deeper than 3.2 m. The outer mesh continues the incident waves to about 700 m. Shorelines crossing the grid boundary have no run-up simulation beyond it.
* Direction points **along travel**, in radians from +X toward +Z. Default +Z. `swellScale` scales incident amplitude from 0 to 1.5, default 1. Both are construction options. Set `windSpeed` in m/s to drive the local ripples independently of swell. It defaults to 7.5 with analytic forcing or borrowed bands. With a sea state it inherits the spectrum wind (10 if omitted). Zero flattens the ripple maps. The offshore mesh is part of this coast. Do not overlay a second ocean.
* At the default span, `high` (default, also `full`) samples 321 × 321 points at 20 cm. A viewport copy of the opaque scene supplies refracted bed colour and local reflections. Keep rocks and sand opaque. A ray march against the baked bed falls back to the environment off screen. `medium` keeps 20 cm cells, blends the visible bed directly and skips the viewport copy and roller geometry. `low` uses 193 × 193 at 33⅓ cm. Launch limits are 512, 224 and 128 groups per tick respectively. Resolve thin obstacles with at least two cells.
* High uses two rotated short-wave tiles (256² each) with gravity and capillary dispersion, filtered slopes and roughness from unresolved slope variance. `ultra` keeps the high grid but uses 512² tiles and higher resolution light maps. Medium uses one 128² ripple tile. Low uses scrolling normals without FFT detail or local wind control. The maps update in the coast mesh's `onBeforeRender` callback. Preserve it if adding your own hook.
* Call `step` before the draw with the same initialized WebGPU renderer. Time accumulates in 1/60 s ticks, with two fluid substeps each. Each call accepts at most 50 ms of elapsed time. The grid starts at rest. Allow several seconds for the first wave to travel inland or advance before showing the scene.
* `coast.splash(x, z, strength)` adds a radial momentum impulse on the next tick. Last tap wins, strength clamps to 0–2. Set visual controls with `coast.update(renderer, coast.time, { spray, foam })`. See [lighting](LIGHTING.md) for live sun, environment, roughness, absorption, scattering, deep color and foam controls.
* Call `coast.dispose()` and `sky.dispose()` on teardown. The terrain and lighting resources remain yours.

## Plunging breakers

Try `?scene=coast&camera=orbit` in the demo. Breakwater Bay enables barrels
on high and ultra. Add `&ultra` for the larger ripple tiles or `&barrel=0`
to compare the unfolded surface. In the library the effect defaults to
off. Set `barrel: true` in `createCoast` on `high`, `full` or `ultra`.
The other quality levels keep the standard surface.

For Breakwater Bay's rolling bores and swash that drains into the beach, set `shorebreak: true` at medium quality or above and leave `level` unset. This opt-in uses a separate roller and near-shore spray. The launch limits are 256 groups per tick at high and above and 160 at medium. The option defaults to `false`.

A fast, steep wave running up a moderately sloping bed can throw a lip.
The renderer follows the moving drop in water level, bends the existing
surface over the trough and feeds spray and rollers from that fold. For a
starting point, try a 15% slope and the default swell. Small waves, flat
shelves and abrupt banks favour a leaning crest. Refinement fades near
dry land, cliffs, grid borders and fronts with conflicting directions.
A crossing sea can still break where one direction dominates.
On steep banks the forward throw tapers off to avoid pulling water
over exposed rock. Aerated water can leave short white streaks there.
Seen from above, the last few centimetres of moving film reflect less
sky so the bed stays visible. At grazing angles the reflection returns.

The lip peels along the crest. A round rim joins the descending face
to the inner wall and narrows as the crest falls. Thin strips of water
fall from that rim under gravity in the moving frame of the wave.
The strips break up as they stretch. The spray particles keep their
launch momentum after the wave passes.

After impact, the surface spreads the peak
into the trough and carries a lower, foamy front towards the beach. The
bubbles left behind disperse more slowly. Local wind ripples and the
shore foam textures also shade the fold. Use `foam` and `spray` in
`coast.update` to adjust the bubbles and droplets.

The effect adds GPU work even between sets. Active tiles use 4 cm spacing
before deformation, with the same material and mesh as their 20 cm
neighbours. The fluid grid, probes and collisions stay single-valued.
The cavity and lip are visual approximations. The core stays attached,
and a narrow obstacle between solver samples can intersect it.

## Hook up the beach material

The simulation remembers the wet footprint. Use the TSL nodes on a terrain material to darken the sand, tighten the highlight and break up the residue. For a finely tessellated beach, interpolate these values from vertices with `varying`. For sparse geometry, read in the fragment stage.

```ts
import { float, mix, positionWorld, vec3 } from 'three/tsl'

const wet = coast.wetnessAt(positionWorld.xz)
const exposed = coast.depthAt(positionWorld.xz).smoothstep(.002, .025).oneMinus()
const air = coast.residueAt(positionWorld.xz).mul(exposed)
const sand = mix(vec3(.82, .58, .34), vec3(.25, .14, .08), wet)
beachMaterial.colorNode = mix(sand, vec3(.84, .89, .92), air.mul(wet).saturate())
beachMaterial.roughnessNode = mix(float(.95), float(.14), wet.mul(exposed))
```

Wetness goes from 0 to 1 and dries over 13 seconds after full inundation. Residue fades faster. `depthAt` bilinearly interpolates water thickness in metres. Fade exposed highlights below the surface to avoid reflecting the sky twice. These nodes use horizontal projection. On cliffs, restrict them to faces near the contact height. [The bay](../demo/bay.ts) uses a noise mask and an explicit sky highlight.

## Boat and swimmer probes

```ts
const [bow, stern] = await coast.sample(renderer, [{ x: 0, z: -6 }, { x: 0, z: -4 }])
if (bow && stern) boat.position.y = (bow.height + stern.height) / 2
```

Submit up to 64 XZ points in one batch after stepping. Allow only one outstanding batch. Use the last completed batch during rendering to avoid blocking on GPU readback. The result describes the submitted tick. Each entry is null outside the active square or below 18 mm of water, otherwise it contains world height, local depth, an upward triangle normal and depth-averaged velocity in m/s with Y = 0. This is the solver surface before cosmetic crest lean, aeration lift and spray. Avoid using the visible lip for collision.

## Share a spectral sea

Set `spectrum` to a `SeaState` to own three FFT bands, or pass the `waves` from an existing Bluewater ocean to borrow its textures. Set `direction` to the same angle as the borrowed sea for the incident velocity approximation (default 0.7 radians). With a sea state, the coast inherits its direction unless overridden. Spectral amplitude comes from the bands and ignores `swellScale`.

```ts
import { createBluewater, createCoast } from 'three-waterworks'

const direction = 1.43
const sea = createBluewater(scene, { direction, windSpeed: 9, size: 128 })
sea.mesh.visible = false
const coast = createCoast(scene, (x, z) => .15 * (z - 8), {
  spectrum: sea.waves, direction, span: 96,
  lighting: { environment: sea.sky.haze },
})
coast.step(renderer, dt)
sea.update(renderer, coast.time, { spray: false })
renderer.render(scene, camera)
```

One mesh blends the solver into the spectral displacement and slopes across the deep strip. Hide the overlapping Bluewater mesh. Let the coast advance the maps on its fixed clock and pass the same time to Bluewater to reuse its cached update. Keep both on the same renderer. Dispose the coast before the owner of borrowed bands. Use this setup from the start of the simulation since attaching starts the clock at zero.

Offshore probes report stage at the original grid coordinates before horizontal spectral displacement. For precise deep-water queries use `createSpectralProbe` with `coast.waves.bands.map(b => b.spectrum)` when bands are present. The incident velocity uses the mean travel direction and a 3.2 m reference depth. Large open-ocean swells can exceed the solver caps.

## Natural colour

Compare `?scene=coast&camera=orbit` with `?scene=coast&camera=orbit&look=natural`. The second link uses a cooler, less saturated sea, a softer key light and more neutral sand. To reproduce the water and sky lighting, use these linear RGB values for the `lighting` object in [Add a coast](#add-a-coast).

```ts
import { Color, Vector3 } from 'three/webgpu'

const lighting = {
  sun: { direction: new Vector3(-.82, .65, -.38), intensity: .83 },
  deepColor: new Color(.021, .062, .088),
  scattering: new Color(.102, .243, .24),
  absorption: new Color(.84, .5, .38),
  roughness: .013,
}
```

The sand belongs to the terrain material. The demo uses linear RGB `(.56, .472, .375)` dry and `(.215, .175, .139)` wet with ACES filmic tone mapping.

## Limits

This is a forced visual model. Depth is truncated offshore, and extreme depths and speeds are limited for stability. Deep pockets are forced even behind islands. There is numerical diffusion, no frequency dispersion inside the shallow band, no closed mass budget and no overturned fluid columns. The optional barrel deforms only the rendered surface. Spray does not feed momentum back. On high, advancing fronts drive overlapping displaced foam lobes that fade between 17 and 32 metres from the camera. Sunward noise samples approximate self-shadowing on those lobes. On steep wave faces, three samples toward the sun estimate how far light travels through water before the cosmetic lean is applied.

On medium and above, the solver advects foam patches through the moving fronts and backwash. Compression concentrates them and shear stretches them. The view uses the same [patch budgets](RIVER.md#standing-waves-and-foam) as the river surface. Thick patches shade the bed. On high and ultra the shoreline uses a cubic reconstruction of the sampled bed near the wet edge. A moving sheet can lift the visible surface by up to 3 cm at its leading edge. With `barrel` enabled, the adaptive mesh also refines around moving shallow water. It selects tiles for the current camera at draw time, including while simulation time is paused. These details leave the hydraulic depth, wetness and probe results unchanged. The foam follows each column through the cosmetic lean. With a tidal `level`, the backwash drains between scattered clots that stay with their columns. Otherwise, at a breaking front the shader also projects the patches over the height of the face along the incident wave direction. The raised lip and the foot of the wave gather whitewater while thinner gaps reveal the water between them.

In the shallows the refracted view ray locates the sand. A short trace from the hit towards the eye checks for dry bars that would obscure it. Where a bar blocks the view, the shader falls back to the colour behind the original surface pixel. Screen-space refraction and reflection can still miss narrow obstacles or pick up foreground colour.

Each ripple tile refracts bundles of sun rays onto receivers 12, 27, 51 and 88 cm below the surface. The solver slope shifts the lookup at the bed. The shader blends these independent light maps by depth, so folds within a tile can overlap but interactions between tiles are approximate. Focus fades in between 1.2 and 13 cm of water. Deeper receivers favour the longer ripple tile. Filtering the incident slopes and the receiver footprint reduces shimmer. A short terrain trace estimates sun visibility. Foam thickness and the shadows of nearby patches darken the bed and reduce caustic contrast.
