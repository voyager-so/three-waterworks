# Solid boundaries from scene geometry

Use `bakeWaterline` to prepare static barriers for waves, wakes, shoreline foam and [impact spray](ROCKS.md). Provide a group of closed meshes such as piers, breakwaters or terrain proxies. The helper intersects the triangle surfaces with a horizontal plane in world coordinates. A bridge deck above the cut leaves water underneath. Its posts obstruct the current.

```ts
import { BoxGeometry, Group, Mesh } from 'three/webgpu'
import { createOcean, bakeWaterline } from 'three-waterworks'

const pier = new Group()
for (const z of [-2, 2]) {
  const post = new Mesh(new BoxGeometry(.6, 4, .6))
  post.position.set(-4, 0, z)
  pier.add(post)
}
scene.add(pier)
const size = 257
const waterline = bakeWaterline([pier], size)
const ocean = createOcean(scene, {size, waterline})
// Replace the obstacles after editing the pier.
pier.position.x -= 1
ocean.simulation.setRocks([], { waterline: bakeWaterline([pier], size) })
```

## Contract

- XZ spans −32 to +32 m including both boundary nodes. Y is up. The third argument is world elevation in metres, default 0. A changed slice height does not move the ocean renderer.
- Supply the solver size explicitly when working directly with `InteractionField`. Its default is 256. Both `createOcean` and `bakeWaterline` default to 257. A row-major Float32Array has one distance per node with X advancing fastest. Negative is solid.
- Indexed and non-indexed triangles, nested groups and InstancedMesh transforms work. Invisible proxies count. All geometry is included regardless of draw range or material. Use static proxies for skinning, active morphs or BatchedMesh.
- Crossings use half-open intervals. The slice considers a flat face at the waterline to be on the lower side. Odd crossing counts raise an error. Even counts alone cannot certify that a mesh is watertight. Avoid open, coincident and self-intersecting shells. Nested contours in one mesh form holes by parity. Different meshes and instances form a union.
- Sign is sampled on the lattice. Distances to the closest opposite sample are reduced by half a cell and clipped to 2.5 m. This is a discrete approximation. Prefer obstacles at least two cells across. For a narrow post use a finer grid or a slightly larger proxy.
- Bake once on load or after structural edits. `setRocks(circles, { waterline })` copies the distances and combines them with circles. Omitting the second argument clears the mesh mask. Neither the background swell nor visual water geometry is cut away inside a collider. Use matching opaque meshes. Navigation and rigid-body contacts remain the game's responsibility.

## Check a spawn point

```ts
const clearance = ocean.simulation.shoreDistanceAt(x, z)
const canSpawn = clearance !== null && clearance > hullRadius + margin
```

This CPU query uses the current obstacle grid after `setRocks`, including the combined shoreline and circles. Bilinear interpolation returns negative metres inside a solid, positive in water and null outside the grid. Distances from baked terrain, slices and rocks saturate at 2.5 m on the water side. Use a margin for cell resolution. For a large vessel, sample multiple points or use your physics geometry. The query has no depth, tide, moving hull or dynamic wave information.
