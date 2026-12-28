# Point Break whitewater

The breaker, overlay and swash all use the same eight-second peeling wave. Pass absolute seconds to `surf.update(renderer, t, { spray, foam, swellTime })`. The local crest and swash use `t`, while `swellTime` keeps the underlying water aligned when scrubbing. Leave `swellTime` out to run both clocks together.

- The foam setting controls the thickness of the visible waterline and roller. Zero hides the roller completely.
- The spray toggle controls windblown droplets, mist and pockets of entrained air. Switch this off to isolate the geometry and whitewater surface.
- The two new draws use a shared 80³ RGBA8 volume of periodic noise, about 1.95 MiB per resident texture. The same CPU data supplies the marine sky. Each scene releases its own texture.

At each impact a cluster of foam pockets inherits the local position and phase of the falling lip. Ballistic and windblown paths are sampled from time in the vertex shader. The renderer integrates density across three segments of a spherical chord per dense pocket. A single sample suffices for the thin windblown veil. Separately, a deforming strip follows the aerated water downstream and merges with the swash. The two layers are visual approximations. They neither simulate entrained gas nor feed momentum into the interaction field.

## Visual comparison

Run from the repository root with the same WebGPU browser and machine for both revisions. Set `CHROME` to an executable path if using a standalone Chromium. For a software validation run, add `SOFTWARE=1` to the command. Keep software results separate from hardware performance measurements.

```sh
TAKE=first node tests/surf-sequence.mjs
TAKE=second node tests/surf-sequence.mjs
SURF_FRAMES=impact,eject,bore TAKE=short node tests/surf-sequence.mjs
```

The default saves eight 512×288 frames to each take directory under `artifacts/`. Compare the follow view in plunge, impact, eject and bore order. Check that the foam follows the lip through the impact, with no rectangular cards or white line across the full beach. Compare impact with rewind to check deterministic seeking. Spread and shore show the transition to the run-up. Reflections are disabled and the background solver stays at zero for this diagnostic.

## Local contact

The fold pattern now advances or delays each local strike within phases 0.638–0.667. At that phase, the mesh column has descended to 9.2% of its crest height. The same clock starts the roller, wind jet and entrained pockets. Wind can detach smaller ribbons earlier. Detail displacement fades near the tip to keep that point tied to the emitter. Contact is a prescribed low toe. Changing the underlying swell can still reveal a gap.

The first velocity-aligned revision produced long white streaks below the lip. The next revision increased the number of small falling ribbons from 1,600 to 3,450 while cutting their size, anisotropy and opacity. The 512 × 288 plunge and impact views showed more turquoise openings between strands. Rewinding from bore to impact reproduced the same image bytes.

## Jet fans and swell contact

The peeling front has 640 release sites distributed along 50 metres of crest. Each site samples the lip at its local strike plus a delay of up to 296 ms. Its initial jet speed is bounded by the free-fall speed from that local wave height. Three dense pockets and a fan of 28 ballistic drops share each release point and direction. A broad windblown veil detaches from every third site to limit overdraw. The remaining 14,080 spray instances shed directly from the lip before contact. These are deterministic, visual emitters. The speed bound applies to the bulk jet, while individual fragments include jitter.

The foam skirt starts gathering 135 ms before local impact. Signed ages prevent a wrapped texture coordinate seam between adjacent columns as the lip strikes. The base follows the attenuated analytic reef swell at `swellTime`, while the crown rises toward the toe even above a trough. The skirt does not sample local interaction ripples or change where the procedural lip lands.

The spray and air draws have 32,000 and 5,584 instances respectively. Relative to the previous 4,650 air pockets, this adds 29,888 bytes of static instance attributes without another draw. The roller samples a second octave of volume noise and computes the reef swell in the vertex shader. Run `node --import tsx --test tests/surf*.test.ts` for the common-clock, initial speed and direction checks.
