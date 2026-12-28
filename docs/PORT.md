# Evening harbor

Use `?scene=port` for the entrance view or `?scene=port&camera=follow` to keep the trawler in frame. Toggle wake to isolate the boat's contribution to the water. Click open water near a wall to see the returning disturbance.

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

Each source adds a GGX highlight to the water, with two ripple bands attenuated by the projected pixel footprint. Contributions fade from 15 to 30 meters. The list is limited to eight lights. Lamps work independently of the planar reflection pass. Add luminous geometry for the visible fixtures and light your own opaque materials separately. The highlights currently ignore occlusion by hulls and piers.

## Reproduce the harbor

The demo bakes the waterline of fixed quay walls and pilings into a 385 × 385 distance field across 64 meters. Include the parts touching water. A solid deck proxy extending to sea level would incorrectly dam the spaces between pilings.

The trawler follows a 42 second circuit. The wake uses analytic velocity, including through both turns. Four samples of the background swell set the boat's pitch, roll and heave. The cabin lights inherit this transform. The boat does not solve rigid-body contact or respond to its own wake.

Run `npm run smoke:isolated -- port` in the browser test environment for the entry, low, follow and aerial views and the transition back to the reef.
