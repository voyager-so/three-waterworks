# Matched camera captures

Use a WebGPU build of Chromium. Run from a clean checkout after `npm ci`. The script starts and stops a loopback-only Vite server. No deployment or recording service is involved.

```sh
export CHROME=/path/to/chrome
npm run capture -- foam-on 'scene=offshore&camera=low&sky=sunset' 24 120 24 960 540
npm run capture -- foam-off 'scene=offshore&camera=low&sky=sunset&foam=0' 24 120 24 960 540
```

Arguments are the new output directory, a quoted lab query, frame count, start tick, playback frames per second, width and height. Only the first two are required. Defaults are one frame, tick zero, 24 fps and 640 × 360. The parent directory must exist. Captures hide the UI and keep the production particle spacing. Set `SOFTWARE=1` to exercise SwiftShader for correctness. Do not infer GPU frame times from capture duration.

The clock advances in 1/60 second ticks. Frame i uses `startTick + round(60 * i / fps)`. For 24 fps the increments alternate between 3 and 2. Each capture starts from the study's own time origin. When comparing history-dependent effects, keep every argument except the variable under test equal. Jumping straight to a tick simulates the elapsed time but skips intermediate draws, so render-time histories may differ. Some controls only apply to particular scenes. Time scale is unavailable in this fixed-step mode.

The command refuses an existing output directory. A successful run writes `0000.png` onward and a final `capture.json` listing the preset, tick sequence, viewport, adapter metadata and browser version. Keep the source revision alongside the manifest. Fixed input timing does not guarantee bitwise equality between drivers or identical atomic particle ordering.

For an optional movie, use the same rate as the capture. The following assumes even dimensions and a local FFmpeg installation.

```sh
ffmpeg -framerate 24 -i foam-on/%04d.png -c:v libx264 -crf 16 -pix_fmt yuv420p -movflags +faststart foam-on.mp4
```

## Compare particle reconstruction on one simulation

Append `--pair` for `tank` or `flume` and omit `anisotropy`. The flag works with the default timing or after all supplied positional arguments.

```sh
npm run capture -- compare 'scene=tank&camera=low' 1 57 24 768 432 --pair
npm run capture -- obstacles 'scene=flume&layout=piles' --pair
```

At each requested tick the script draws fitted ellipsoids first, then spheres. Both draws use the same frozen particle positions, aeration, camera and caustic lighting. The second draw requires an extra set of screen targets for the duration of the capture. The solver stays paused between the two draws.

Each subdirectory has numbered PNGs and its own `capture.json`. For a wipe in the review tool below, use `"before": "compare/spheres"` and `"after": "compare/ellipsoids"` with `"frame": 0`.

## Compare captures in one offline file

With the foam-on and foam-off directories from the first example, save this as `review.json` beside them.

```json
[
  {
    "name": "Open Atlantic", "tech": "Breaking waves",
    "clip": "foam-on", "text": "Follow the wind across the crest."
  },
  {
    "name": "Whitecaps", "tech": "Foam coverage", "frame": 12,
    "before": "foam-off", "after": "foam-on", "a": "Foam off", "b": "Foam on",
    "text": "Slide across the same wave.", "note": "Only foam amount changes."
  }
]
```

Run `npm run reel -- review.json review.html`. Choose a new output path each time. The file embeds its own images and videos. Open it locally in a browser with H.264 support. No GPU, server or package installation is required for viewing.

- A clip uses FFmpeg with libx264 on the local PATH. Its dimensions must be even. Set `frame` for a specific poster or omit it for the middle frame.
- A comparison needs only Node. The builder checks the scene, camera preset, viewport, frame rate and tick history through the selected frame. Frame numbers start at zero. Be sure to match manual camera movement, seed and code revision yourself.
- Use Page Up or Page Down to switch studies. Space toggles playback. Arrow keys step frames or move the divider. Home and End go to the extremes. F toggles fullscreen.
- Use short sequences. The builder reads the media into memory and embeds it as base64. Clips are lossy. Use the original PNGs for numerical comparisons.
