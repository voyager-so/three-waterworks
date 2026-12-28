# Bake a riverbed from a Three.js level

Use this when the ground, embankments and hydraulic obstacles already exist as meshes. Pass a subtree containing only solids that should affect flow. Bake once, before constructing the river.

```ts
import { meshBed, createRiverState, createRiverField } from 'three-waterworks'

const grid = { width: 160, height: 240, dx: .25 }
const bed = meshBed(levelCollision, {
  ...grid,
  fallback: -2,
  ceiling: 3,
})
const field = createRiverField(createRiverState(bed, 0), grid)
```

All coordinates are in world metres, with +Y up and +Z downstream. This example covers X from −20 to 20 and Z from −30 to 30. A cell at column i and row j stores its highest bed elevation at `bed[j * width + i]`. Its centre is `((i + .5 - width/2) * dx, (j + .5 - height/2) * dx)` in XZ. Move the level into the solver frame before baking if it is offset. The returned Float32Array is CPU data and can also initialize the reference solver.

- **fallback** fills only cells with no surface. Geometry below this elevation still wins. Uncovered cells below the water level become water, so choose an elevated fallback for sealed boundaries.
- **ceiling** ignores hits above that elevation. A bridge can leave room for water underneath while its supports still obstruct flow. A sloped ramp crossing the ceiling is clipped there. Remove roofed objects from the collision subtree if their undersides should also be ignored.
- **conservative** defaults to false. Ordinary sampling tests cell centres against projected triangles and interpolates height. A vertical wall has no projected area and a narrow bank may pass between samples. Set this option to true to clip triangles to each closed cell footprint and take the highest contact, including vertical faces. A wall on a cell boundary occupies both adjacent cells. This raises slopes and can seal narrow channels.

For smooth terrain with thin barriers, bake the barriers separately and combine by maximum. Choose a barrier fallback below the lowest terrain elevation.

```ts
import { meshBed } from 'three-waterworks'

const walls = meshBed(wallGroup, { ...grid, fallback: -100, conservative: true })
for (let i = 0; i < bed.length; i++) bed[i] = Math.max(bed[i], walls[i])
```

Combine before calling `createRiverState`. A high bed step blocks water only until it is overtopped. For an operable gate use the solver's sluice boundary.

## Scope

The helper refreshes world matrices, visits visible meshes, honors indexed or nonindexed triangle lists, active instances, draw ranges and material-array groups. It reads CPU vertex positions and takes both face orientations. Transparent surfaces still count. Lights, points, lines, textures, alpha cutouts, shader displacement, camera layers and LOD selection do not determine solid geometry. Supply static equivalents for skinning, active morph targets or batched meshes.

The grid supports up to 4,194,304 cells with at least two per dimension. The bake runs synchronously on the CPU. It uses triangle bounding boxes for centre sampling and clipped row spans for conservative sampling. Complex scene geometry or large numbers of overlapping surfaces can slow startup. A simplified collision mesh can substantially reduce work. This is one bed elevation per cell and cannot simulate multiple stacked streams. Rebuild a changed bed and account for displaced water separately.

Run `node --import tsx --test tests/mesh-bed.test.ts` to check transforms, clipping, overlapping surfaces and a still-water test behind a subcell wall.
