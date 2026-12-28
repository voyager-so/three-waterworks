# Using the library in a game

Once a release is available on npm, install Three Waterworks and its Three.js peer with the command below. Use the local tarball steps to try this checkout.

```sh
npm install three@0.188.0 three-waterworks
```

Build a local tarball on Node 24 in a fresh checkout.

```sh
npm ci
mkdir -p artifacts
npm pack --pack-destination artifacts
```

Copy the resulting archive into your application. From that directory run

```sh
npm install three@0.188.0 ./three-waterworks-0.1.0.tgz
npm install -D @types/three@0.188.0  # TypeScript projects
npm ls three
```

Use the ESM entry point with a bundler like Vite. Keep one Three installation. Import rendering classes from `three/webgpu`, shader nodes from `three/tsl` and water functions from `three-waterworks`. Mixing instances can break shader node identity. Start with [the integration example](../README.md#integrate).

The archive contains emitted JavaScript, declarations, the README and both licenses. The lab, scenery, CSS and controls stay in the checkout. Build the standalone lab separately with `npm run standalone`. Water rendering requires a WebGPU adapter and a secure context such as localhost or HTTPS.

## Try the standalone starter

From a fresh checkout with dependencies installed, run the following commands.

```sh
npm pack --pack-destination examples/starter
cd examples/starter
npm install
npm run dev
```

The project includes the renderer, camera, steering and a wave-following
boat. Its only runtime dependencies are the archive and Three. After packing,
copy the entire directory anywhere, including the ignored tarball. To check
the build, run `npm run build` inside the starter. From the repository root,
run `CHROME=/path/to/chromium node tests/starter.mjs` for a WebGPU smoke test.
The test also accepts a path to a separately built starter directory.

## Checking a change

Run `npm run check:package` after installing the repository dependencies. This packs the library and installs the archive and Three peer in a temporary consumer, typechecks with strict NodeNext settings, and constructs and disposes water systems. It also exercises steering without a renderer, checks the starter tarball filename and builds all six standalone examples from the same local archive. The plain consumer checks that React and React Three Fiber stay optional. Browser rendering has separate [GPU checks](LAB.md#validate).

The compiler writes into ignored `lib/`. If you remove or rename a source file, pack from a fresh checkout to avoid stale build output.

## Portable visual index

From the repository root, build the standalone and run the smoke suite to collect the PNGs. Set `CHROME` to a Chromium executable if needed.

```sh
npm run standalone
npm run smoke:isolated
npm run gallery
npm run check:gallery
```

This creates `dist/water-studies.html` with 24 preview cards and the standalone lab. Use the live Study menu to choose from all 25 scenes. To supply a different set of smoke images use `npm run gallery -- path/to/captures`. Keep the original capture filenames and 960 × 576 framing. The cards crop out controls. Select a card for the full screenshot with its UI, or Run to enter the live study. The presets may differ from the screenshot in time and camera. Use browser Back to return to the index.

The index starts without a GPU. The gallery test disables WebGPU to check image decoding, the modal, narrow layouts and launch into the missing-adapter message. Set CHROME to use an existing Chromium executable. Live study validation uses the browser suite.

The offline catalog filters scenes by game setting. A single study can appear in several filters. Inspect a still and press the left or right arrow to browse just the filtered scenes. Use the alternate launch button for a different camera or experiment, including reef shoaling, the tank ball drop, ellipsoid reconstruction and an underwater surface crossing. The previews are fixed PNGs. Running a study requires WebGPU.

From the lab root, Vite scans the main HTML and prebundles the two Three entry points together. Keep the independent starter out of the lab dependency scan. Otherwise a fresh checkout without the starter tarball can produce a split TSL stack and fail when compiling compute passes.
