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

This uses five depth reads including the unshifted pixel and two color reads. They share the original two framebuffer copies. The CPU-only [transmission tests](../tests/transmission.test.ts) compare the geometric calculation to independent unprojection with camera roll and lens shift. They also check that the assembled r188 nodes request and release exactly one copy of each attachment.

## Validation and limits

Compare `?manual&scene=reef` with `&transmission=off` or `&reflections=off` appended. Keep the camera, viewport and simulation time fixed. Look at the hull outline, the submerged rock ledges and shallow sandbars from low and high angles. Compare the benchmark's full-frame timings on the same GPU. Planar reflections add a scene pass. Transmission adds framebuffer copies and shading work.

Screen-space refraction cannot reveal hidden surfaces, offscreen geometry or transparent objects drawn later. Watch for stretching at vertical cliffs and depth discontinuities. Mean-plane reflections can miss objects below crests or produce dark patches at the distant horizon. Both passes are designed for views from above the surface. Dynamic caustics use a separate short-wave approximation and do not project into the rest of the scene.

The [GPU probes](../tests/surface-gpu.ts) check height and slope agreement at 128 samples per preset and verify texture and render-target counts after surface disposal. They do not measure optical fidelity or hardware frame rate. Call `ocean.dispose()` before replacing an ocean.

## Coastal atmosphere and contact

Enable `volumetricSky: true` to use the offshore cloud volume on the analytic sea. The style selects the weather and the analytic sun vector controls the disc, cloud lighting and glints. When the planar pass is active it captures the clouds, with the atmospheric haze model at the edge of its field of view. Without that pass the water evaluates a shorter cloud march along the reflected swell ray. The compact default path uses no cloud volume.

The coastal launch follows the prescribed swell at the bow, stern, beam and center. A soft hull footprint darkens the contact region. In the reef, refracted sunlight is attenuated where it passes through the approximate waterline footprint on its way to the bed. This approximates a 4.7 m launch and assumes the velocity gives its heading. Full mesh shadowing and self-shadowing by local crests are still open.

### Filtered short waves

Enable `createOcean(scene, { windRipples: true })` for the short wave shading used by the three coastal launch studies. Sixteen components span 1.037 to 0.108 m below the shortest geometric swell. A moving gust field changes their strength and bends the pattern. Each component advances with deep-water dispersion and a small correction for surface tension. These waves change the surface normal only. Geometry, buoyancy queries and the interaction grid keep their existing wave scales.

The shader projects each wavevector onto both screen-space footprint axes. A Gaussian attenuates unresolved modes. Their missing slope variance broadens the sunlight highlight. Scene and sky reflections, transmission and Fresnel use the same filtered slope. This avoids filtering a wave parallel to a long, thin footprint as heavily as one crossing it. The component mixture is deterministic and directional. It is an artistic model without a measured wind spectrum or a calibrated roughness distribution.

This path shares existing rendering passes and requires no extra textures. Four packs of vector cosine and exponential operations replace several short noise bands. The library leaves it off by default. Run `node --import tsx --test tests/wind-ripples.test.ts` to check dispersion, footprint sensitivity, variance conservation and material assembly.
