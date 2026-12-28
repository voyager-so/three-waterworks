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
supply remain yours. Without these options, the existing coastal lighting names
and offshore sky styles still select their original presets.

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
