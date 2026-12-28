# Lighting water in an existing scene

Use `sky: false` when the scene already draws a sky. Share one
`WaterLightingOptions` object between the water and its effects. All colors
are linear RGB. World space is Y up, distances are metres, and the sun vector
points **toward** the light.

```ts
import { Color, DirectionalLight, FogExp2 } from 'three/webgpu'
import { createOcean, type WaterLightingOptions } from 'three-waterworks'

// Assume the application already assigned scene.background and scene.environment.
const sun = new DirectionalLight(0xffe0b4, 1.2)
sun.position.set(-4, 2, -6)
scene.add(sun, sun.target)
scene.fog = new FogExp2(0xc5d6df, .009)

const lighting: WaterLightingOptions = {
  sun,
  deepColor: new Color(.004, .035, .06),
  scattering: new Color(.024, .35, .31),
  absorption: new Color(.52, .21, .17),
  foam: .75,
  roughness: .035,
}
const ocean = createOcean(scene, { sky: false, lighting, windRipples: true })

function draw(seconds: number, dt: number) {
  sun.position.y = 2 + 3 * Math.sin(seconds * .1)
  sun.intensity = Math.max(0, Math.min(1, sun.position.y)) * 1.2
  lighting.foam = .75 + .2 * Math.sin(.8 * seconds)
  ocean.step(renderer, dt)
  renderer.render(scene, camera)
}
```

For spectral water use `createBluewater(scene, { sky: false, lighting })`
and call `sea.update(renderer, seconds)` with **absolute** time. Both ocean
factories keep a detached sky and dispose it with the water. Neither changes
the scene's background, environment, fog or lights. Textures and lights you
supply remain yours. Without these options, the coastal lighting names
and offshore sky styles still select the lighting presets.

Run `npm run dev` in the checkout and open
[`/examples/lighting/`](../examples/lighting/index.html). The
[example](../examples/lighting/main.ts) uses the same procedural HDR sky for
the background, reflections and directional haze. The solar disk travels with
the glint. No downloaded assets are needed.

## Live controls

Set up the light, color objects and environment when creating surfaces. Update
the same objects before simulation and drawing. Changes to numbers or the
contents of a `Color` or `Vector3` use uniforms. Recreate surfaces to change
the environment source or add or remove optional inputs. No lighting-specific
tick or disposal call is required.

| Field | Meaning |
| --- | --- |
| `sun` | A `DirectionalLight` uses world position minus world target position. Alternatively use `{ direction: new Vector3(-1, 1, 0), color: new Color(1, .8, .5), intensity: 1 }`. Direction must be finite and nonzero. Color defaults to white and intensity to 1. |
| `deepColor` | Body color at depth. In `createOcean` it also sets the shelf tint unless you supply `shallowColor`. |
| `shallowColor` | Shelf tint for `createOcean` only. It blends into the body color near the world origin and fades out between 6 and 28 metres in the XZ plane. Omit both colors to keep the preset pair. |
| `scattering` | Light escaping a crest, a thin sheet or the water column. River, basin and particles have one bulk scattering color and use `deepColor` as its fallback. |
| `absorption` | Per-channel extinction per metre. A path of length d transmits exp(−absorption × d). Use nonnegative coefficients. The shader estimates the path through water, for example through a steep coast wave, a surf sheet or an offshore crest with wave shadows enabled. |
| `foam` | Nonnegative multiplier on existing local amounts, default 1. Zero hides surface foam without resetting the simulation. Spray visibility is separate. |
| `roughness` | Extra slope width from 0 to 1, default 0. Try .02 to .08. Broadens glints and filters PMREM reflections. Wave motion and the solver stay unchanged. |

The directional term uses color times intensity. Fade intensity as the sun sets
and adjust ambient water colors for night. Shadow maps, light layers and
occlusion are separate. Existing visibility hooks such as `sunAt`, `sunlight`
and `shadow` still apply. A shared sun overrides legacy direction inputs,
including particle `setSun` and the marine sky's optional update direction.

## Reflections and fog

Set `lighting.environment` to an equirectangular texture, a cube texture, a
Three r188 PMREM texture, or a TSL function taking a normalized world direction
and returning a linear `Node<'vec3'>`. Assign the texture's color space when
loading it. Supply the texture itself for a render target. With `sky: false`
the ocean factories fall back in order to `scene.environment`, a texture or
color in `scene.background`, then the preset atmosphere. A custom sky mesh or
`backgroundNode` needs an explicit sampler or map. For instance,

```ts
import { mix, vec3 } from 'three/tsl'
import type { WaterEnvironment } from 'three-waterworks'

const environment: WaterEnvironment = ray =>
  mix(vec3(.78, .82, .94), vec3(.04, .2, .56), ray.y.max(0).sqrt())
```

The sampler runs when constructing the graph. Use TSL uniforms inside it for
animation. It also supplies horizon color and the view through Snell's window.
Omit the resolved disk in a procedural reflection if you want only one solar
highlight. Planar mirrors still capture nearby objects. The environment fills
misses and off-screen rays. Set `reflections: false` on a basin to use its
environment instead of the full planar capture.

Three applies `scene.fog` or `scene.fogNode` to mesh surfaces. Either disables
the two oceans' built-in distance haze. Match the background at the horizon
to the fog color, or derive both from the same view ray as in the example.
Rain and underwater attenuation are additional media. The particle composite
uses reconstructed view depth for Fog, FogExp2 and TSL fog factors using
`getViewZ`. Arbitrary world-position fog graphs there see the fullscreen quad.

## Sharing across systems

Pass `{ lighting }` in the options for `createCoast`, `createRiverSurface`, `createBasinSurface`,
`createParticleRenderer`, `createSurf`, `createCascade`, `createFeeder`,
`createCrowns`, `createRain`, `createSpindrift` and the river, flood, wheel and impact spray
effects. Give these systems an explicit environment to share one with the ocean.
Use the same options field for `createOceanSky` and `createRockSpray`. The
ocean factories pass their lighting through to their own spray.
Use `contacts.shade(color, { lighting })` with a shared sun for moving contact shadows.

For a dive, use `createOcean(scene, { underwater: true, sky: false, lighting })`,
`createCaustics(ocean.simulation, { lighting })` and
`createDivePass({ caustics, lighting })`.
Update caustics before drawing. The reef projector assumes the reef swell.
Both caustic projectors produce a relative irradiance multiplier for your
receiver material. Apply the light's color and intensity there. With a shared
sun in `createParticleCaustics`, `update(renderer)` follows it and an explicit
direction passed to `update` overrides it for that call.

## Add local lights to a scene

```ts
import { Color, Vector3 } from 'three/webgpu'
import { createOcean } from 'three-waterworks'

const deck = new Vector3(2, 3, -1)
const amber = new Color(13, 5.7, 1.4)
const ocean = createOcean(scene, {
  style: 'sunset', swellScale: 0.23,
  lighting: 'twilight',
  lamps: [{ position: deck, intensity: amber }],
  reflections: true
})
// Each frame, before rendering
lantern.getWorldPosition(deck)
ocean.step(renderer, dt)
```

Supply world positions in meters and linear RGB intensities. Move the existing vectors or change color components in place. The shader captures these objects when built. Changing the number of lamps requires a new surface. The twilight sky uses the analytic sky path. Leave volumetricSky disabled.

## Rain and sheet lightning

```ts
import { createOcean, createRain } from 'three-waterworks'

const rain = createRain({ wind: [4.8, 1.6], intensity: .84 })
scene.add(rain.mesh)
const ocean = createOcean(scene, {style: 'storm', rain, volumetricSky: true})

function frame(dt: number) {
  ocean.step(renderer, dt)
  rain.update(renderer, ocean.time)
  renderer.render(scene, camera)
}

function dispose() {
  ocean.dispose()
  rain.dispose()
}
```

The ocean borrows the field. One caller updates its clock. Attach the mesh directly to an untransformed scene. The horizontal wind vector is in metres per second. With custom receiving materials, use the scalar uniforms `rain.wetness` and `rain.flash` in your TSL graph. Call `rain.setIntensity(0)` to stop precipitation, or `rain.setLightning(true)` to opt in to flashes. Wetness tracks the square root of intensity instantaneously. No drying time is modeled.

## Bioluminescent wakes

`createPlankton` turns local interaction energy into a flash and an afterglow. A quiet interaction field stays completely dark even when the underlying analytic swell moves. Boat wakes, reflected flows around rocks, spray and paddle impacts can all excite the light.

```ts
import { createInteractionField, createPlankton } from 'three-waterworks'
import { storage } from 'three/tsl'

const field = createInteractionField({ size: 257, foamHistory: true })
const plankton = createPlankton(field)
const light = storage(plankton.light, 'vec4').toReadOnly()

function tick(dt: number) {
  field.step(renderer, dt, { boat })
  plankton.step(renderer, dt)
}

// In a TSL material, sample at the same grid indices as the wake.
// light.element(i).x is the combined brightness for grid site i.

// Dispose materials first, then plankton.dispose(), then field.dispose().
```

Use an initialized WebGPU renderer and the same delta in seconds for both calls. A zero delta skips work. Both layers cap long intervals at 50 ms. Run once per simulation tick before drawing any camera. The 64 m grid must be stationary. The storage attribute remains stable and contains one vec4 per site, indexed by `ix + iz * field.size`. Map X and Z to floating grid coordinates with `(metres + 32) * (field.size - 1) / 64`. Sample four neighbours and interpolate for smooth light. Mask outside the patch. The outermost sites and negative rock distances emit zero.

| Channel | Range | Suggested use |
| --- | --- | --- |
| R | 0–1 | Combined intensity, G + 0.57 B (1 − G) |
| G | 0–1 | Rapid flash, white-blue highlights |
| B | 0–1 | Slower afterglow, diffuse teal trails |
| A | 0–1 | Current excitation, high-frequency spark mask |

### Built-in ocean material

```ts
import { createOcean } from 'three-waterworks'

const ocean = createOcean(scene, {
  lighting: 'moonlight',
  swellScale: .26,
  foamHistory: true,
  plankton: true,
})
ocean.splash(0, 0, .8)
ocean.step(renderer, 1 / 60)
ocean.glow.value = 1.2
```

The ocean owns the tracer and advances it after water motion. Do not advance it again by hand. Set glow to zero to compare the same surface without emission. Omit the plankton option to avoid its buffers and compute work entirely. The analytic moonlit sky can be used separately. Bright colonies respond only to the interaction field within its 64 m patch. They have no effect on the height or velocity of the water.
