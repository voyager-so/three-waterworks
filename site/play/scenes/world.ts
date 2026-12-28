import {Color, DirectionalLight, HemisphereLight, PerspectiveCamera, Scene} from 'three/webgpu'

export function world(color: string, height: number, direction: number, clarity = 1, foam = 1) {
  const scene = new Scene()
  const camera = new PerspectiveCamera(50, 1, .1, 1500)
  const sun = new DirectionalLight(0xffefdb, 2.2)
  scene.add(sun, new HemisphereLight(0xe9faff, 0xb4b9ad, 1.4))
  const lighting = {sun, scattering: new Color(), deepColor: new Color(), absorption: new Color(), foam}
  function update(color: string, height: number, direction: number, clarity: number, foam: number) {
    const angle = direction * Math.PI / 180
    sun.position.set(Math.sin(angle), Math.tan(height * Math.PI / 180), -Math.cos(angle))
    sun.color.set(0xffae71).lerp(new Color(0xfff4e2), Math.min(1, height / 30))
    lighting.scattering.set(color)
    lighting.deepColor.set(color).multiplyScalar(.19)
    lighting.absorption.setRGB(.8, .32, .23).multiplyScalar(1 / clarity)
    lighting.foam = foam
  }
  update(color, height, direction, clarity, foam)
  return {scene, camera, lighting, update}
}
