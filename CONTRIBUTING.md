# Contributing

Use Node.js 24. Run `npm ci` and `npm run dev` to try a change. Include the
scene URL, browser, graphics adapter and a screenshot in rendering reports.

Run `npm run check`, `npm test`, `npm run build` and `npm run check:package`
before sending a change. The package check builds all six examples against
the packed archive.

For site changes, run `npm run test:site` and then `npm run build:site`.
Serve `dist/site/` at `/three-waterworks/`. To exercise the built pages,
set `CHROME` to a WebGPU-capable Chrome executable and run `npm run smoke:site`.
