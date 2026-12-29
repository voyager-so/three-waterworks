import {test} from 'node:test'
import assert from 'node:assert/strict'
import { PerspectiveCamera, Scene, Vector3, type WebGPURenderer } from 'three/webgpu'
import { createCaustics, reefPivot, reefSpan } from '../src/caustics'
import { createInteractionField } from '../src/interaction'
import { createDivePass } from '../src/submerged'
import { SUN } from '../src/waves'

test('the optional submerged projector stays owned by the caller',()=>{
  const field=createInteractionField({size:257,style:'reef'})
  const light=createCaustics(field)
  let releases=0
  light.irradianceMap.addEventListener('dispose',()=>releases++)
  const renderer={} as WebGPURenderer
  const scene=new Scene(),camera=new PerspectiveCamera()
  const legacy=createDivePass()
  const coupled=createDivePass({caustics:light})
  const clear=createDivePass({caustics:light,depthLighting:true,focusedShafts:true,meniscus:'dome'})
  legacy.dispose()
  coupled.dispose();coupled.dispose()
  clear.dispose();clear.dispose()
  assert.throws(()=>coupled.render(renderer,scene,camera),/disposed/)
  assert.equal(releases,0)
  light.dispose()
  assert.equal(releases,1)
  field.dispose()
})

test('sun-aligned samples agree with the receiver UV at all four depths',()=>{
  const sun=new Vector3(...SUN.reef).normalize()
  const light=new Vector3(-sun.x/1.333,-Math.sqrt(1-(1-sun.y**2)/1.333**2),-sun.z/1.333)
  const eye=new Vector3(.78,-3.75,5.3)
  for(const ray of [light,light.clone().negate(),new Vector3(.45,.32,-.91).normalize()]){
    for(const depth of [1.5,4.25,7,9.75]){
      const d=(-depth-eye.y)/ray.y
      for(const axis of ['x','z'] as const){
        const down=light[axis]/-light.y
        const start=.5+(eye[axis]+down*(eye.y+reefPivot))/reefSpan
        const drift=(ray[axis]+down*ray.y)/reefSpan
        const receiver=.5+(eye[axis]+ray[axis]*d-down*(depth-reefPivot))/reefSpan
        assert.ok(Math.abs(start+d*drift-receiver)<1e-12)
        if(ray===light)assert.ok(Math.abs(drift)<1e-12)
      }
    }
  }
})

test('optical quadrature integrates constant irradiance exactly over a clipped path',()=>{
  for(const steps of [16,32])for(const phase of [0,.5,.99])for(const length of [0,.001,.5,7,28]){
    const mass=(1-Math.exp(-.14*length))/steps
    let total=0
    for(let i=0;i<steps;i++){
      const tr=1-(i+(steps===16?.5:.12+.76*((phase+.618034*i)%1)))*mass
      const d=-Math.log(tr)/.14
      assert.ok(d>=0 && d<=length)
      total+=Math.exp(-.14*d)*mass/(.14*tr)
    }
    assert.ok(Math.abs(total+Math.expm1(-.14*length)/.14)<1e-12)
  }
})
