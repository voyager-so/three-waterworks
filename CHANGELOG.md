# Changelog

## 0.1.0

- First release for Three.js r188 and WebGPU. Simulate waves breaking over
  coastal terrain, analytic and spectral oceans, rivers and floods, basins,
  and bounded 3D particle water. Includes an authored surf breaker.
- Use the TypeScript API or React Three Fiber components for oceans, coasts
  and rivers. Ocean presets combine named looks and quality tiers.
- Float scene objects with buoyancy, sample the water under hulls, and drive
  local wakes and splashes. Share sun and environment lighting across water
  and sky. In `createOcean`, `deepColor` covers the whole surface unless you
  supply a separate `shallowColor` for the shelf near the origin.
- Explore 25 interactive scenes and six integration examples, including a
  standalone TypeScript boat starter.
