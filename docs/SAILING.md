# Sea trial

Open `?scene=sail`. The seven-metre sloop follows a circular training course. **Wind speed** scales the nominal 8 m/s crosswind from 2 to 12 m/s before gusts. Watch the heel and displacement readout from **Waterline**. Try `?scene=sail&flow=1.4&camera=aerial` to see the water move along the hull. Disable **Boat wake** to compare against undisturbed waves.

Press B or **Take helm** to release the heading and speed controller without teleporting the hull. A and D turn, W powers the auxiliary and S brakes. Releasing the accelerator lets the wind drive the boat. The boom and jib are trimmed automatically. The circular boundary removes the outward component of motion to keep the hull inside the local simulation. Use B again to restart.

## Which forces drive the boat?

The demo steps at 60 Hz. A 110-vertex [closed hull](BUOYANCY.md#pressure-on-a-closed-hull) samples the same analytic swell as the ocean. Each intersected triangle is clipped against its local water heights. Integrating the resulting pressure gives world-space forces and moments about the centre of mass. At rest the hull displaces 1.8722 m³ in seawater of density 1,025 kg/m³. The 1,919 kg mass includes the skipper. The ballast keel affects the centre of mass but has no separate displacement mesh.

After each tick the simulation samples the new hull pose at the new wave time. The readout and pressure footprint use that same phase. The next tick reuses the integrated load, so the hull needs one new hydrostatic solve per tick after initialization.

The demonstration adds a simplified polar lift and drag model, lateral keel resistance, speed-dependent hull drag, heave damping and a turning moment. Sail and keel loads act along the horizontal wind and leeway axes. Their lever arms rotate with the hull, so heel reduces the height of the sail's centre of effort. The integrator projects moments onto the yaw-aligned pitch axis and the pitched roll axis. The electric auxiliary prevents the automatic course stalling head to wind. Height, pitch and heel remain free throughout a turn. The boom crosses the centreline at a bounded rate and sail camber drops during the transition. An approximate shadow projects each sail onto the displaced water.

The [wake](BUOYANCY.md#a-displacement-wake-from-hull-sections) is driven by the submerged sections in the actual hull frame. It can travel sideways when the boat slips. The same pressure footprint replaces the default twin motor jets. The boat samples the background waves, excluding its own wake. This is a one-way approximation to radiation and drag. The controls use a reduced-order yaw-aligned model with diagonal added mass. It omits rig dynamics, ballast motion, rudder stall, capsize recovery and breaking-wave loads.

## Reproduce the checks

```sh
node --import tsx --test tests/hydrostatics.test.ts tests/sailing.test.ts tests/sloop.test.ts tests/hull-pressure.test.ts
CHROME=/path/to/chromium SOFTWARE=1 node tests/hull-pressure-probe.mjs
CHROME=/path/to/chromium SOFTWARE=1 npm run smoke:isolated -- sail
```

The static check balances the hull at its design waterline. A second test applies a four-second gust and checks recovery in calm water. The course test runs more than two circuits before handing off to the player. The tests also check long boundary contact, compare individual moment components against world-space cross products, and verify that the readout and wake stay synchronized under irregular frame intervals.

The GPU pressure test checks peak elevations against stored CPU finite-difference values. With a 0.5 m grid, a 3 m/s tow, and a 7 cm heave oscillation, the trough and crest following the first step are −0.001883899 m and +0.001119678 m. After another 120 steps at 60 Hz they reach −0.246051678 m and +0.079339390 m. The test allows an absolute tolerance of 0.00001 m for floating-point differences. These runs validate the implementation, without calibrating a particular real vessel.

## Exposed shore

A 512 × 512 coastal mask derived from the cliff geometry locates the foam line. One instanced spray draw places bursts on exposed stretches and carries the mist downwind. Turning spray off keeps the foam line. The burst clock uses analytic reef swell, so alignment becomes approximate at the distant edge where mesh displacement tapers off. The rocks do not obstruct the local sailing solver.
