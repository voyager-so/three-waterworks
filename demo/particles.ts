import {
  InstancedBufferAttribute, InstancedBufferGeometry, Mesh, MeshBasicNodeMaterial,
  PlaneGeometry, type Node, type Scene,
} from 'three/webgpu'
import {
  attribute, cameraPosition, cameraWorldMatrix, float, positionGeometry,
  uniform, uv, varying, vec3, wgslFn,
} from 'three/tsl'
import { swellWGSL } from '../src/waves'

interface Illumination {
  sample(p: Node<'vec3'>): Node<'float'>
}

// Tiny suspended grains oscillate with the local water rather than falling.
// The slower, coherent horizontal sweep is shared by neighbouring particles.
const drift = wgslFn(`fn reefDrift(seed:vec4f,t:f32)->vec4f{
  let p=seed.xyz;
  let current=sin(p.z*.47+t*.49)+.52*sin(p.y*.85-t*.79);
  let sway=vec3f(.25*current,.053*cos(.59*p.x+.38*t),.19*sin(.37*t+.7*p.x));
  return vec4f(p+sway,seed.w);
}`)

// A few breathing vents in the coral. The last few centimetres of each
// trajectory fade below the analytic swell, including its second harmonic.
const rise = wgslFn(`fn reefBubble(seed:vec4f,t:f32)->vec4f{
  let speed=.235+seed.w*2.8;
  let h=8.84*fract(seed.z+t*(speed/8.84));
  let y=h-8.03;
  let sway=vec2f(sin(h*1.37+t*.66),cos(h*.73-t*.81));
  let wiggle=vec2f(sin(11.*t+seed.z*73.),cos(t*9.2+seed.z*45.));
  let p=seed.xy+vec2f(.12,.038)*h+(.055+.018*h)*sway+.035*wiggle;
  var swell=vec3f(0.);
  ${swellWGSL('reef')}
  let fade=smoothstep(.045,.24,swell.x-y);
  let width=seed.w*(1.+h*.024)*fade;
  return vec4f(p.x,y,p.y,width);
}`)

const billboard = wgslFn(`fn reefBillboard(q:vec2f,c:vec4f,eye:vec3f,cam:mat4x4f,
    bubble:f32,t:f32)->vec4f{
  let d=length(c.xyz-eye);
  let fade=smoothstep(.24,.87,d)*(1.-smoothstep(4.,10.+bubble*4.,d));
  let wobble=1.-bubble*(.12+.075*sin(10.*t+23.*c.y));
  let offset=(cam[0].xyz*q.x+cam[1].xyz*q.y*wobble)*c.w;
  return vec4f(c.xyz+offset,fade);
}`)

const film = wgslFn(`fn airFilm(q:vec2f)->vec4f{
  let p=q*2.-1.;
  let r=length(p);
  let edge=smoothstep(.54,.91,r);
  let rim=exp(-104.*(r-.81)*(r-.81));
  let catchlight=exp(-31.*dot(p-vec2f(-.34,.46),p-vec2f(-.34,.46)));
  let gleam=pow(saturate(.5+.54*p.y-.19*p.x),4.);
  let c=mix(vec3f(.016,.15,.18),vec3f(.37,.72,.81),rim*(.42+gleam));
  let coverage=(.14+.51*edge+.78*catchlight+.27*rim)*(1.-smoothstep(.85,1.,r));
  return vec4f(c+vec3f(1.6,1.84,1.94)*catchlight,coverage);
}`)

/** A thin suspended layer and isolated bubble streams for the reef dive.
 * Geometry is in world metres. Borrowed caustics light both particle types. */
export function createParticles(scene: Scene, caustics?: Illumination, detail = true) {
  const t = uniform(0)
  const vents = [[-3.25, 1.12], [2.09, -.69], [-4.16, -7.4], [3.06, 7.83]]
  function layer(bubbles: boolean) {
    const count = bubbles ? vents.length * (detail ? 54 : 31) : detail ? 10900 : 7700
    const base = new PlaneGeometry()
    const geometry = new InstancedBufferGeometry()
    geometry.setIndex(base.index)
    geometry.setAttribute('position', base.attributes.position)
    geometry.setAttribute('uv', base.attributes.uv)
    const seeds = new InstancedBufferAttribute(new Float32Array(count * 4), 4)
    let key = 82629 + count
    const random = () => (key = (Math.imul(key, 1664525) + 1013904223) >>> 0) / 4294967296
    for (let i = 0; i < count; i++) {
      if (bubbles) {
        const [x, z] = vents[i % vents.length]
        seeds.setXYZW(i, x + .12 * (random() - .5), z + .1 * (random() - .5),
          random(), .01 + .044 * random() ** 2)
      } else {
        seeds.setXYZW(i, random() * 20 - 10, -.68 - random() * 6.8,
          random() * 30 - 15, .004 + .019 * random() ** 3)
      }
    }
    geometry.setAttribute('reefSeed', seeds)
    geometry.instanceCount = count
    const seed = attribute('reefSeed', 'vec4')
    const c = (bubbles ? rise : drift)({ seed, t }) as Node<'vec4'>
    const particle = billboard({ q: positionGeometry.xy, c, eye: cameraPosition,
      cam: cameraWorldMatrix, bubble: uniform(Number(bubbles)), t }) as Node<'vec4'>
    const light = caustics ? varying(caustics.sample(c.xyz)) : float(1)
    const material = new MeshBasicNodeMaterial({ transparent: true, depthWrite: false, depthTest: true })
    material.positionNode = particle.xyz
    if (bubbles) {
      const skin = film({ q: uv() }) as Node<'vec4'>
      material.colorNode = skin.xyz.mul(light.mul(.41).add(1.09))
      material.opacityNode = skin.w.mul(varying(particle.w)).min(1)
    } else {
      const soft = uv().sub(.5).length().mul(2).oneMinus().max(0).pow(1.43)
      material.colorNode = vec3(.63, .93, .87).mul(light.mul(.96).add(.53))
      material.opacityNode = soft.mul(varying(particle.w)).mul(light.mul(.14).add(.28)).min(.75)
    }
    const mesh = new Mesh(geometry, material)
    mesh.name = bubbles ? 'Reef bubble streams' : 'Suspended grains'
    mesh.frustumCulled = false
    mesh.renderOrder = 2
    scene.add(mesh)
    return mesh
  }
  const objects = [layer(false), layer(true)]
  let disposed = false
  return {
    update(time: number, enabled = true) {
      if (disposed) throw Error('Dive particles have been disposed')
      if (!Number.isFinite(time)) throw RangeError('Invalid particle time')
      t.value = time
      for (const mesh of objects) mesh.visible = enabled
    },
    dispose() {
      if (disposed) return
      disposed = true
      for (const mesh of objects) {
        mesh.removeFromParent()
        mesh.geometry.dispose()
        mesh.material.dispose()
      }
    },
  }
}
