# Ocean optics

The library defaults to procedural sky reflections and a colored water column. Two independent options add scene interaction. The reef showcase enables both.

```ts
import { createOcean } from 'three-waterworks'

const ocean = createOcean(scene, {
  style: 'reef',
  reflections: true,
  transmission: true,
})
```

Use an above-water perspective camera with a far plane of at least 850 m, world +Y up and mean water level at zero. Add opaque seabed geometry to the scene for shallow water. The demo's [seabed](../demo/assets-seabed.ts) places most visible detail within four meters of the surface. Use linear lighting and apply tone mapping at output. The showcase uses ACES filmic.

## What the renderer evaluates

1. [Swell](../src/waves.ts) produces height and two derivatives from the same dispersive spectrum used for the CPU probes. The [mesh](../src/surface.ts) is densest in the 64 m interaction patch. It adds local displacement, field slopes and foam, then attenuates the background spectrum in the outer, coarser grid. CPU probes represent the background swell at full strength and are intended for near-field use.
2. [Optics](../src/optics.ts) adds short-wave noise to the interpolated slopes. A pixel-footprint filter removes unresolved detail and broadens highlights with distance. Per-style linear colors control water, sky, whitecaps and sunlight. The procedural sky and glints use the preset sun direction by default. Pass shared [lighting](LIGHTING.md) to use the scene's sun.
3. With reflections enabled, a Three.js reflector renders the scene once more at half width and height across the mean plane. View-space slope perturbs the lookup. Offscreen samples and steep crests fade toward the analytic sky. A mask behind the moving hull suppresses displaced duplicates of the launch.
4. With [transmission](../src/transmission.ts) enabled, the surface draws after opaque geometry and samples copies of viewport color and depth. It estimates a horizontal receiving plane from depth, projects a refracted ray with index 1.333, compresses large UV offsets and rejects foreground samples. Separate exponential attenuation along the refracted sunlight and viewing paths colors visible geometry. Without wind ripples, a small filtered slope still bends both scene lookups. Two crossing groups of four short waves approximate light concentration using the area change of a refracted ray bundle. The projected footprint on the bed softens unresolved bright folds. With a shoreline profile, the reflection and tint fade over the last 12 cm of optical travel into the beach. These caustics affect the water composite only.
5. The shader mixes reflection and transmission according to the view angle. Thin foam picks up the water color and brightens in backlight. Dense foam masks glints with a more diffuse surface. Set `ocean.foam.value = 0` to isolate the optical passes. The foam field keeps evolving.

## Refraction at silhouettes

Color filtering may draw from four neighboring texels, even though each depth read uses one. A single depth check can miss a hull or an exposed ledge in the same footprint. The transmission shader reconstructs the four neighbors along their own perspective rays. It checks their clearance beneath the local surface tangent and limits slope extrapolation to 11 cm. A sharp depth jump, an exposed corner, or a sample far beyond the estimated bed reduces confidence. The shader blends back to the original pixel color instead of moving the lookup through untested pixels. Thin submerged details near cliffs can therefore show less distortion.

## Limits

Screen-space refraction cannot reveal hidden surfaces, offscreen geometry or transparent objects drawn later. Watch for stretching at vertical cliffs and depth discontinuities. Mean-plane reflections can miss objects below crests or produce dark patches at the distant horizon. Both passes are designed for views from above the surface. Dynamic caustics use a separate short-wave approximation and do not project into the rest of the scene.

## Coastal atmosphere and contact

Enable `volumetricSky: true` to use the offshore cloud volume on the analytic sea. The style selects the weather and the analytic sun vector controls the disc, cloud lighting and glints. When the planar pass is active it captures the clouds, with the atmospheric haze model at the edge of its field of view. Without that pass the water evaluates a shorter cloud march along the reflected swell ray. The compact default path uses no cloud volume.

### Matching a local reflection to the waves

Use `ocean.opticalNormal` in a fragment node on `ocean.mesh.material`. This world-space unit vector includes the interaction field and the resolved short waves. A custom hull reflection can use `reflect(normalize(positionWorld.sub(cameraPosition)), ocean.opticalNormal)` from `three/tsl` to follow the same facets as the sun glints. The node uses mesh varyings and screen derivatives. For buoyancy or CPU queries use `ocean.sample(x, z)`.

### Filtered short waves

With swell enabled, `createOcean` adds two FFT tiles at grid sizes ≥193 and mesh densities ≥3, including medium, high and ultra. Set `windRipples: false` to disable them or `ripples: true` to force them on. The analytic swell still supplies all background displacement, shoaling and probe heights. Below its shortest 1.1 m wave, two rotated tiles cover 10 cm–1.1 m and 5 mm–10 cm. They integrate the [Elfouhaily spectrum](OCEAN.md#short-waves) at a fixed 100 km fetch and add their independent slope variances. The tile grids are 256², or 512² at interaction size ≥385. Wind is fixed by style at 6, 8 or 15 m/s for reef, sunset or storm. A gust field, surface slope and foam modulate the strength, including the disturbance around a hull. Reflection, scattering and glints share the resolved slope. Transmission samples the broader FFT tile over a 4.5 cm patch. This limits the motion of the refracted hit without blurring the bed colour. Caustics use the same filtered ray to estimate the receiver footprint. Filtered variance widens the glints.

For the analytic fallback set `windRipples: true, ripples: false`. Twenty components span 1.037 to 0.041 m below the shortest geometric swell. A moving gust field changes their strength and bends the pattern. Each component advances with deep-water dispersion and a small correction for surface tension. These waves change the surface normal only. Geometry, buoyancy queries and the interaction grid keep their existing wave scales.

The shader projects each wavevector onto both screen-space footprint axes. A Gaussian attenuates unresolved modes. Their missing slope variance broadens the sunlight highlight. Scene and sky reflections, transmission and Fresnel use the same filtered slope. This avoids filtering a wave parallel to a long, thin footprint as heavily as one crossing it. The component mixture is deterministic and directional. It is an artistic model without a measured wind spectrum or a calibrated roughness distribution.
