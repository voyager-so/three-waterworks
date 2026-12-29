import { test } from 'node:test'
import assert from 'node:assert/strict'
import { PerspectiveCamera, Scene, type Node, WebGPURenderer, WGSLNodeBuilder } from 'three/webgpu'
import { createOcean } from '../src/index.js'
import { windBands } from '../src/wind-ripples.js'

function footprint(dx:number,dy:number,angle=0){
  const cx=Math.cos(angle),sx=Math.sin(angle)
  let resolved=0,lost=0
  for(const {kx,kz,slope,omega} of windBands){
    const du=(kx*cx+kz*sx)*dx,dv=(-kx*sx+kz*cx)*dy
    const gain=Math.exp(-.13*(du*du+dv*dv)-(omega*.02)**2/24)
    resolved+=slope*slope*gain*gain*.5
    lost+=slope*slope*(1-gain*gain)*.5
  }
  return {resolved,lost}
}

test('directional ripple filtering preserves total phase-averaged variance and favours resolved directions',()=>{
  const exposure=footprint(0,0)
  assert.ok(exposure.lost>0&&exposure.lost<.0002)
  const total=windBands.reduce((sum,b)=>sum+.5*b.slope*b.slope,0)
  assert.ok(total>.008&&total<.011)
  let previous=Infinity
  for(const metres of [0,.001,.01,.02,.04,.1,.3,1]){
    const {resolved,lost}=footprint(metres,metres)
    assert.ok(resolved<previous)
    assert.ok(Math.abs(resolved+lost-total)<1e-14)
    previous=resolved
  }
  assert.ok(previous<total*1e-5)
  const across=footprint(.14,.01,Math.PI*.8)
  const along=footprint(.14,.01,Math.PI*.3)
  assert.ok(across.resolved>along.resolved*1.2)
})

test('phase speeds follow gravity and surface tension across the sub-metre gap',()=>{
  let previous=Infinity
  for(const {kx,kz,omega} of windBands){
    const k=Math.hypot(kx,kz)
    const speed=omega/k
    assert.ok(speed<previous)
    assert.ok(Math.abs(omega*omega/k-9.81-.000073*k*k)<1e-10)
    assert.ok(omega<Math.PI*24)
    previous=speed
  }
})

test('ocean shaders share one resolved slope for reflection, refraction and local lighting',()=>{
  const canvas={width:960,height:576,style:{},addEventListener(){},removeEventListener(){}} as unknown as HTMLCanvasElement
  const renderer=new WebGPURenderer({canvas})
  Object.assign(renderer.backend,{renderer})
  Object.assign(renderer,{_bindings:{getSharedBindGroup:(g:unknown)=>g}})
  const scene=new Scene()
  for(const enabled of [false,true]){
    const ocean=createOcean(scene,{size:129,windRipples:enabled,reflections:true,transmission:true,foamHistory:true,volumetricSky:true})
    const builder=new WGSLNodeBuilder(ocean.mesh,renderer) as WGSLNodeBuilder & {
      build():void;fragmentShader:string
    }
    builder.scene=scene
    builder.camera=new PerspectiveCamera()
    builder.build()
    const shader=builder.fragmentShader
    assert.equal(shader.includes('fn windRipples'),enabled)
    assert.equal(shader.includes('0.70*variance'),enabled)
    assert.equal(shader.includes('let detail = 0.082'),!enabled)
    assert.equal(shader.match(/= windRipples\(/g)?.length??0,enabled?1:0)
    assert.equal(shader.match(/sceneRipple\(/g)?.length??0,enabled?0:1)
    for(const name of ['mirrorCoords','oceanRefract','oceanColor'])assert.ok(shader.includes('fn '+name))
    ocean.dispose()
  }
})

test('coastal FFT tiles replace the analytic packet only at the requested quality',()=>{
  const canvas={width:960,height:576,style:{},addEventListener(){},removeEventListener(){}} as unknown as HTMLCanvasElement
  const renderer=new WebGPURenderer({canvas})
  Object.assign(renderer.backend,{renderer})
  Object.assign(renderer,{_bindings:{getSharedBindGroup:(g:unknown)=>g}})
  const scene=new Scene()
  for(const options of [
    {size:129,ripples:true,windRipples:false},
    {size:193,meshDensity:3},
    {size:257,windRipples:true},
    {size:257,windRipples:true,ripples:false},
  ]){
    const ocean=createOcean(scene,{...options,reflections:true,transmission:true})
    const builder=new WGSLNodeBuilder(ocean.mesh,renderer) as WGSLNodeBuilder & {
      build():void;fragmentShader:string
    }
    builder.scene=scene
    builder.camera=new PerspectiveCamera()
    builder.build()
    const shader=builder.fragmentShader
    const fft=options.ripples!==false
    assert.equal(shader.includes('fn coastalRipples'),fft)
    assert.ok(shader.includes('refract(-view,bedNormal'))
    assert.ok(shader.includes('normalize(vec3f(-bedSlope.x,1.,-bedSlope.y))'))
    assert.equal(shader.includes('contrast*1.26'),fft)
    assert.equal(shader.includes('fn windRipples'),!fft)
    assert.equal(shader.match(/= coastalRipples\(/g)?.length??0,fft?1:0)
    assert.ok(shader.includes('0.70*variance'))
    for(const name of ['mirrorCoords','oceanRefract','oceanColor'])assert.ok(shader.includes('fn '+name))
    ocean.dispose()
  }
})

test('a hull overlay can reuse the resolved fragment normal at every ripple setting',()=>{
  const renderer=new WebGPURenderer({canvas:{width:960,height:540} as HTMLCanvasElement})
  Object.assign(renderer.backend,{renderer})
  Object.assign(renderer,{_bindings:{getSharedBindGroup:(g:unknown)=>g}})
  const scene=new Scene()
  for(const options of [{windRipples:false},{windRipples:true,ripples:false},{ripples:true}]){
    const ocean=createOcean(scene,{size:129,...options})
    const material=ocean.mesh.material
    material.colorNode=ocean.opticalNormal.mul(.25).add(material.colorNode as Node<'vec3'>)
    const builder=new WGSLNodeBuilder(ocean.mesh,renderer) as WGSLNodeBuilder & {
      build():void;fragmentShader:string
    }
    builder.scene=scene
    builder.camera=new PerspectiveCamera()
    builder.build()
    const method=options.ripples?'coastalRipples':options.windRipples?'windRipples':'reflectedNormal'
    assert.equal(builder.fragmentShader.split(method+'(').length-1,1)
    ocean.dispose()
  }
})
