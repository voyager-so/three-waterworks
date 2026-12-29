# Three Waterworks guides

Start with [installation and setup](GETTING-STARTED.md) or copy a [complete scene](FIRST-SCENES.md). Check [renderer compatibility](COMPATIBILITY.md) before choosing a backend.

| I want to… | Guides |
| --- | --- |
| Find a factory or type | [API](API.md) |
| Build an ocean or beach | [Ocean](OCEAN.md) · [Coast](COAST.md) · [Tides](TIDES.md) · [Scripted surf](SURF.md) |
| Simulate inland water | [Rivers and floods](RIVER.md) · [Basins](BASIN.md) · [Particle tanks](PARTICLES.md) |
| Float or steer a boat | [Buoyancy](BUOYANCY.md) · [Hull contact](HULL-CONTACT.md) · [Moving wakes](WAKE-WINDOW.md) |
| Shade the water | [Lighting](LIGHTING.md) · [Optics](OPTICS.md) · [Foam and spray](FOAM.md) · [Underwater views](DIVE.md) |
| Tune frame time | [Quality and profiling](PROFILE.md) |

## Run the demos

From the repository root, use Node.js 24 and run `npm ci` followed by `npm run dev`. Open the localhost URL Vite prints. Try `?scene=coast&camera=orbit` for breaking waves, `?scene=offshore&camera=low` for open sea or `?scene=cargo` for floating objects.

`npm run build` produces a static demo in `dist/`. To embed the assets and code in one file, run `npm run standalone` and use `dist/three-waterworks.html`.
