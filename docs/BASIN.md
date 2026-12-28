# Rectangular pools

Open `?scene=bath` for a 12 × 18 m indoor pool. The light patch comes from a roof opening, with one projected map for the floor and all four walls. Tap inside the pool and watch the wave return from the walls. The overhead camera shows wavefronts and projected light. The lower camera makes reflections easier to inspect.

## Add a basin

```ts
import { vec3 } from 'three/tsl'
import { createBasinField, createBasinSurface } from 'three-waterworks'

const basin = createBasinField({ width: 6, depth: 10, columns: 129, rows: 201 })
const water = createBasinSurface(basin, {
  bedDepth: 1.4,
  sun: [-.42, .86, -.29],
  receiver: (point, normal) => vec3(.42, .61, .65).mul(normal.y.mul(.55).add(.45)),
})
scene.add(water.mesh)
basin.splash(1, 0, 1.25, .28)

function frame(deltaSeconds: number) {
  basin.step(renderer, deltaSeconds)
  renderer.render(scene, camera)
}

function release() {
  water.dispose()
  basin.dispose()
}
```

Place the pool at the origin, with mean elevation zero. Width spans X, depth spans Z and bedDepth measures the vertical drop in metres. Use an above-water camera. Supply your own surrounding architecture for the planar reflection. Pass `reflections: false` to substitute constant sky radiance. The water owns its mesh and reflection resources and borrows the field. Dispose the surface before the field.

## Dynamics

The grid includes both walls in each direction. +X varies fastest, then +Z. The public vec4 storage field holds height, the two slopes and a decaying whitewater signal. The field integrates a damped linear wave equation at a fixed rate determined by grid spacing and wave speed. Default settings use 120 Hz. Each step call consumes at most 100 ms. The second dispatch observes the whole updated height field to reconstruct slopes. Ghost cells mirror the interior and produce zero normal derivatives at the walls.

A tap adds a localized velocity impulse with a compensating ring. Impulses can overlap. `setPressure(x, z, headMetres, radius)` replaces the single held load. A zero head releases it. The solver redistributes the water already in the tank. It does not fill or drain, carry a current or simulate overturning waves. The matching CPU implementation is `createBasinReference`. Its packed array is useful for numerical checks and deterministic gameplay experiments.

## Optical model

For each visible fragment, the shader computes the first exit of the refracted ray through the bottom or one of four walls. The `receiver` callback takes that world point and an inward normal as TSL nodes. Return linear radiance, with incident illumination and texture already applied, before water attenuation. An analytic material or an atlas can shade points missing from the main camera image. Interior objects and irregular walls do not affect the ray. Polarized Fresnel terms are averaged, with path-dependent attenuation applied to the transmitted component. The planar mirror uses normal-dependent offsets, so reflection parallax remains approximate.

The optional `ripples(xz)` node supplies height and two derivatives. The cistern uses identical short waves for geometry, optical normals and light projection. The [projector](../demo/pool-light.ts) is specific to the demonstration's size, grid and sun. It traces refracted rays onto an unfolded atlas with half-resolution walls. The [gallery](../demo/cistern.ts) supplies a shared sunlight mask for an elliptical oculus and the material used at each refracted hit. The optical light path is independent of camera position. A change of viewpoint alone does not dispatch the light solver.

## Spouts and taps

For custom sources, `basin.setPressures([{x, z, head, radius}, ...])` replaces all sustained loads. `setPressures([])` releases every load. A positive head in metres applies pressure downwards. An invalid value leaves the previous loads intact.

`createCrowns(scene)` adds instanced tap crowns around y = 0. Call `crowns.splash(x, z, basin.time, strength)` alongside the physical impulse. Call `crowns.update(renderer, basin.time, { enabled: true })` before drawing. The active pool holds the latest 12 impacts and goes dormant between events. Its returning jet, droplets and sheet are procedural additions with no feedback into the wave equation. Release with `crowns.dispose()`.
