# Advected coastal foam

## Audit

The original interaction solver stores height, two staggered horizontal velocities and an evolving foam fraction. Foam is already injected by the hull, plunge lines, taps, contact with rocks and compression. Continuity advances that fraction with an upwind scheme using the cell-centred velocity plus slow divergence-free eddies. Coverage decays with a baseline half-life of 1.58 seconds. Surface detail originally used noise carried by a uniform wind and warped by the instantaneous velocity. This could let the fine pattern slide across the wake. Fresh foam and old fragments used the same breakup response.

The river uses separate material labels that relax toward world coordinates. Spectral bands retain recent maximum fold strength. The breaker uses its own strip shading. This change only affects the local ocean interaction patch and explicitly opts the reef study in. It leaves the river, breaker, basin and spectral band solvers alone.

## Integration

Set `foamHistory: true` in `createOcean`. For custom shaders, `createInteractionField({ size, style, swellScale, foamHistory: true })` exposes the borrowed `foamHistory` attribute. The simulation owns that attribute. The fourth channel of the original water field remains unchanged.

The reusable tracer is an optional vec4 per grid node with the same coordinates and stride as the interaction field. X stores newly generated foam, YZ store material displacement in metres, W stores lingering suspended air. For custom shaders sample the history bilinearly at the same coordinates and subtract YZ from the surface position in XZ. Fade local contributions near the 64 m patch boundary. The fresh and suspended fractions are visual estimates with different residence times. They do not measure physical void fraction.

New coverage enters in the momentum pass and compression births enter during continuity. The secondary tracers use the same convex upwind weights as scalar foam. The fresh fraction halves every 0.32 s, the submerged component every 2.39 s. Material displacement relaxes at 0.65/s so even sustained velocity does not destroy the coordinate field. The material uses the ratio of fresh to existing coverage to preserve young patches and open gaps in older trails. Warped bubble rims fade below screen resolution.

The option uses two additional vec4 buffers, 32 bytes per grid point (2.02 MiB at 257²). It reuses both existing dispatches. The extra storage traffic and shading cost require hardware profiling. There is no CPU readback in the live feature.

## Validation

Run `npm run smoke:isolated -- probes` to compare one tick of advective transport with an independent reference. The original SwiftShader run had maximum error 1.27e-7 or less, zero cadence difference and zero change in the underlying water field. Fixed-time wake captures showed more open water between fresh strands. Actual timing needs a discrete adapter.
