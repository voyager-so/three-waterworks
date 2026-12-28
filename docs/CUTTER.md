# Rescue run

In `?scene=rescue`, orbit tracks the vessel without rotating with its heading. Chase shows the wake from the aft quarter. Waterline rides beside the hull. Overhead shows the turn and the distribution of the wash. Switch the sky between Squall, Daylight and Sunset without regenerating the waves. Turn off Boat wake to suppress new momentum and foam from the hull. Existing waves and whitewater dissipate. Spray controls the separate chine sheet, mist, airborne drops and spindrift.

## Coupling

The example is in `demo/offshore.ts`. The 14 m cutter uses a prescribed heading and speed with a radius of 13 m to stay inside the local 64 m square. The dynamics sample the displaced spectral ocean at the bow, stern, amidships and both sides. Three damped spring modes convert those samples into heave, pitch and roll at 30 Hz with interpolation. The bow entry speed drives a decaying impact signal. The pilot follows an authored path. Local waves do not feed back into the rigid body's heading or buoyancy.

For your own hull, set `InteractionField.setHullScale` to resize both shoulders and jets relative to the default 4.8 by 1.6 m footprint. The cutter uses 2.7. Pass position and velocity as `{ boat }` to `field.step(renderer, dt, inputs)`. Omit `boat` to disable the source. Share the field through `createBluewater(scene, { interaction: field, reflections: true })`.

Call `sea.setVessel(x, z, heading, heave, length, beam)` before rendering. Heading is in radians from +Z toward +X. Length and beam are full waterline dimensions, and heave is the current waterline height in metres. The call moves the reflection plane and the approximate contact shadow. Set length and beam to zero to clear the footprint. It does not manipulate the boat mesh or advance the interaction field.

A half-resolution planar pass uses its depth buffer to reject empty sky. The normal field warps valid taps. The blend attenuates on the far side of the boat and near the edges of the screen. The demo's camera stays above the moving plane. Steep seas can still produce a displaced or truncated reflection. The plume describes the current hull and nearby water, so a fast pose change can shift airborne drops. Hull geometry, spray and pilot are example code rather than a generic naval architecture model.

## Validation

`BENCH_VESSEL=1 node --import tsx --test tests/vessel.test.ts` samples one minute at 30 Hz with 4,096 spectral modes. A local run measured 13.4 cm RMS heave difference from the centre wave sample, 10.8° peak pitch and 19.7° peak roll. The maximum horizontal extent of the hull box on either axis was 26.81 m. These describe the motion of the example. They do not establish physical accuracy against a real vessel.

## Contact with local waves

The two ribbons of whitewater along the cutter interpolate the displaced corners of the same 12.5 cm triangles as the dense ocean grid, including the local interaction height. Sampling the wake after horizontal displacement keeps the shoulder sheet attached through chop and turns. Beyond the fine grid the rendered surface becomes coarser and the two can separate. This contact correction is visual. It does not change the movement of the boat.
