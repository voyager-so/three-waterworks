# Hull contact

[Copy the floating crate](FIRST-SCENES.md#a-floating-crate-with-displacement-and-contact) for both displacement buoyancy and a visible contact line.

Use `createHullContact` when a boat or floating prop needs a local
meniscus, contact shadow, foam, or drying paint. The layer reads the world
position of the displayed water fragment. It works with the analytic
ocean and Bluewater, including their local wave fields. For actual
reflected hull images, enable the ocean's planar reflection pass.

```ts
import { createHullContact, createOcean } from 'three-waterworks'
import { Group, Scene } from 'three/webgpu'

const scene = new Scene()
const hull = new Group()
scene.add(hull)

const ocean = createOcean(scene, { reflections: true, hullDrainage: true })
const contact = createHullContact({ capacity: 24, quality: 'high' })
const crate = contact.add(hull, { kind: 'box', halfSize: [0.4, 0.32, 0.4] })
contact.apply(ocean.mesh.material)

// Physics tick, after moving the body and before ocean.step.
// Supply body velocity relative to the water, including vertical motion.
function disturb(dt: number, vx: number, vy: number, vz: number) {
  crate.motion({ x: vx, y: vy, z: vz })
  crate.disturb(ocean.simulation, dt, ocean.elevation(hull.position.x, hull.position.z))
}

function present(time: number) {
  contact.update(time, ocean.elevation, ocean.drip)
}
```

Call `apply` once before rendering, after installing any other water
color nodes. Its optional `sun` node points toward the light. Only the
sunward edge catches broken glints. Call `disturb` on bobbing objects to
seed short waves and trailing foam when they plunge. The interaction field
carries these away, consuming at most one splash and one stroke per tick.
Powered boats can use their existing swept wake instead. For the motor
wake, set `boat.bowLoad` to the two shoulder immersions in the range
0 (clear of the water) to 1 (fully engaged). Order them +X then −X,
taking +Z along the velocity. Measure against the unperturbed sea to
avoid feeding wake height back into the source. Omitting the pair keeps
both shoulders engaged. The stern jets are independent of bow load.

Start with the default 9 mm contact width. If you override
`add(object, shape, { width })`, use metres in the range `0 < width <= .15`.

For paint, wrap the hull material's existing color node with
`contact.paint(colorNode, crate.id)`. A shared material can pass a
per-object float node as the ID and use `-1` to bypass the effect. Call
`update` after posing the hull and before rendering. The height callback
is used for the wet film and drainage. When the waterline recedes,
a stored wet edge slides downward and can emit droplets through the
optional third callback. Call `ocean.update` after this to upload drops.
On disposal, release the contact pool along with the ocean. Remove
individual registrations with `crate.remove()`.

Shape dimensions are object-local metres. Cylinders point along local Y,
rings lie in XZ, and hull profiles are symmetric around the longitudinal Z
axis. A hull profile samples the supplied half-breadth across 16 stations
and eight heights. Supply a closed, conservative envelope for an open
boat and enable `{ clip: true }` on both its registration and `apply`.
The envelope cuts holes in the drawn surface. It does not block the wave
solver or simulate ingress over the gunwale.

Low and medium keep optional cavity clipping and skip the optical layer.
High and ultra also evaluate meniscus light, soft occlusion, and
motion-driven surface detail near each proxy. A spatial texture indexes
overlapping 4 m cells, so distant water does not scan the entire fleet.
The pool supports up to 512 registered shapes. Reserve enough capacity
for concurrent bodies and keep each transformed footprint within 96 cells.
Wetness uses six hull samples and the waterline of the selected probe.
Short GPU-only waves can reach farther than the wet film. For
physics or other wake forcing see [buoyancy](BUOYANCY.md).

## Moving contact shadows

For floating geometry, a visible contact shadow often helps without introducing a solid wall into the wave simulation. The [contact map](../src/contacts.ts) accepts convex outlines in world meters in either winding. This example wraps an existing water material once before rendering.

```ts
import {createContactMap} from 'three-waterworks'
import type {Node} from 'three/webgpu'

const contacts = createContactMap({ size: 256 })
const material = ocean.mesh.material
material.colorNode = contacts.shade(material.colorNode as Node<'vec3'>, { direction: [-.69, -.66] })

function update(outlines: {x:number, z:number}[][]) {
  contacts.clear()
  for (const outline of outlines) contacts.stamp(outline)
  contacts.upload()
}
```

Call update when objects move and before drawing. Dispose the map when the material stops using it. One 256² map uses 64 KiB of CPU pixel data and one single-channel GPU texture. Across the central 64 m, each texel spans 25 cm. Four vertical subrows and horizontal overlap approximate fractional coverage. The strongest footprint wins where objects overlap. Narrow gaps can merge. The shader samples coverage at the fragment and twice toward the horizontal light direction. Shadow length is fixed, independent of the height of the casting object.
