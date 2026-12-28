# Rain and sheet lightning

Choose **Northern swell** and open Controls. Drag Rain between zero and one. Switch to Waterline for impacts or Chase for the cabin glass. Sheet lightning is off by default. Enabling it adds a single soft pulse every 17 simulation seconds, centered at 6.2 seconds. Rain intensity also controls the flash strength.

```ts
import { createOcean, createRain } from 'three-waterworks'

const rain = createRain({ wind: [4.8, 1.6], intensity: .84 })
scene.add(rain.mesh)
const ocean = createOcean(scene, {style: 'storm', rain, volumetricSky: true})

function frame(dt: number) {
  ocean.step(renderer, dt)
  rain.update(renderer, ocean.time)
  renderer.render(scene, camera)
}

function dispose() {
  ocean.dispose()
  rain.dispose()
}
```

The ocean borrows the field. One caller updates its clock. Attach the mesh directly to an untransformed scene. The horizontal wind vector is in metres per second. With custom receiving materials, use the scalar uniforms `rain.wetness` and `rain.flash` in your TSL graph. Call `rain.setIntensity(0)` to stop precipitation, or `rain.setLightning(true)` to opt in to flashes. Wetness tracks the square root of intensity instantaneously. No drying time is modeled.

The camera follows a world-locked lattice of streaks in a 36 m cube. Trails fade around its boundaries, at the eye and below mean sea level. Projected widths have a lower bound with corresponding opacity compensation. The default capacity is 32,768. Intensity adjusts the draw count without replacing the seed buffer. Scene depth occludes streaks but roofs do not block births beneath them.

Near the camera the shader evaluates ring slopes from four jittered sites per fragment and filters them by projected footprint. Hits and streaks share a rate and clock. They are independent statistical fields, so a particular streak has no guaranteed matching ring. The disturbance changes reflections and specular highlights without changing CPU buoyancy, foam, flow or the interaction queue. A wind-sheared curtain attenuates the horizon, sea, headlands and launch. Two sample distances approximate the rain density along each sightline. Call `rain.haze(linearColor)` for matching visibility on custom opaque TSL materials. This function assumes Three's current world position. Sheet lightning brightens the clouds, sea and the example launch. Custom terrain needs its own lighting response.
