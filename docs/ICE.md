# Drift ice

Open `?scene=ice`, select a large plate in the foreground and tap its upper face. A fracture travels over the snow before the two pieces rotate apart. Tap adjacent open water to shove nearby plates. The low camera shows the layers at the edge, and the overhead view makes it easier to follow the collisions.

## Simulation

[The pack](../demo/floes.ts) starts with 44 large plates and six loose pieces. Each body has a convex outline, thickness, planar momentum and yaw. Horizontal motion uses a 60 Hz fixed tick. Candidate pairs first pass a bounding circle check. The contact solver tests edge normals from both bodies, applies angular impulses and iteratively removes penetration. The confined patch and body limit keep the pair loop small.

A tap intersects the visible ice mesh before trying the ocean surface. When a sufficiently large plate is hit, a cut starts near the impact. After about 0.63 seconds, opposite half-plane clips replace its polygon with two new ones. Both inherit the parent velocity at their centroids, then receive equal and opposite impulses. The demo caps the pack at 60 pieces, including pending fractures. Reload the study to try another break after reaching that limit.

Swell samples drive vertical motion and tilt. Strong impacts kick the water and launch spray. The horizontal solver does not read back the local GPU waves. The ice does not dam water or solve three-dimensional contact. Fracture timing and direction are procedural. A single static light is baked into the distant glacier and mountains at setup.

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

Use [baked waterlines](WATERLINE.md) for static walls that should reflect waves. The [pack runtime](../demo/pack.ts) illustrates how to combine an optical mask with separate impact forcing.

## Brash and wind

Small fragments ride in the leads between floes. The fixed-step drift uses a spatial index to test the packets against nearby plates. A split emits fragments along the new edge and hard contact can chip the rim. Two instanced draws share the ice shader. These pieces are visual, so they do not alter the conserved area of the large plates, carry reaction forces or intercept picking.

The glacier and snowy ridges use baked slope and exposure. Summit snow follows the absolute simulation clock and the spray control. Only the nearby floes respond to impacts. The distant glacier does not calve.
