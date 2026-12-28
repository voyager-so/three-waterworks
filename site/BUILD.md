# Building the site

Run `npm ci` and `npm run build:site` from the repository root. Mount
`dist/site/` at `/three-waterworks/`. The second Vite build puts the
existing viewer in `scenes/`. A regular `npm run build` clears `dist/`,
so run the site build last.

- `npm run test:site` checks hash parsing and compiles standalone playground
  programs against the package exports after building the declarations.
- `npm run smoke:site` serves the built files locally, exercises all three
  pages, checks the local links and writes PNGs under `artifacts/site/`.
- `node site/browser.mjs explore` follows all five home links on desktop and
  touch, tests the quality selector, and checks the return trip.
- `node site/browser.mjs water` captures river, pool and lagoon at both sizes.
- `node site/thumbs.mjs` captures the viewer studies, optionally limited to
  scene IDs supplied as arguments. Use `hero` for the opening wave.
- `node site/browser.mjs posters` captures the five playground and six Learn
  stills from the built site. Rebuild after updating either set of stills.

Browser commands use headless Chrome with WebGPU. Set `CHROME` to its
executable. Generating WebP files also needs `cwebp` on PATH.

The playground shares its simulation modules between preview and copy.
For the river and pool the preview supplies detailed demo scenery. Copied
programs use standalone three.js geometry instead. Learn
loads the example modules in an isolated frame and displays their raw
source. Its quality setting controls render resolution so each example
keeps the simulation settings shown in the source pane.
