import { makeTestRenderer } from './frame-fixtures'
import assert from 'node:assert/strict'
import test from 'node:test'
import {Scene,PerspectiveCamera,WebGPURenderer,WGSLNodeBuilder} from 'three/webgpu'
import {bakeShoaling,createOcean,createInteractionField,sampleWavesAt} from '../src/index'
import {DX,N,shoalDispersion,type Shoaling} from '../src/shoaling'
import {spectrum} from '../src/waves'

function near(a:number,b:number,eps=1e-5){
  assert.ok(Math.abs(a-b)<eps,a+' != '+b)
}

// Extract the additional phase gradient without unwrapping absolute phase.
function local(map:Shoaling,x:number,z:number,band=0){
  const a=map.atlas.array,p=8*((x+32)/DX+N*(z+32)/DX)+band
  const shift=(j:number)=>Math.atan2(a[p]*a[p+j*8+4]-a[p+4]*a[p+j*8],a[p]*a[p+j*8]+a[p+4]*a[p+j*8+4])
  const {kx,kz}=spectrum[band]
  return {
    x:kx+(shift(1)-shift(-1))/(2*DX),z:kz+(shift(N)-shift(-N))/(2*DX),
    gain:Math.hypot(a[p],a[p+4]),
  }
}

test('dispersion preserves frequency and group flux through changing depths',()=>{
  for(const {kx,kz,omega} of spectrum.slice(0,3)){
    const k0=Math.hypot(kx,kz)
    for(const h of [.18,.42,.8,1,2,5,30,1e6]){
      const {k,amplitude}=shoalDispersion(k0,h)
      near(k*Math.tanh(k*h),k0)
      const frequency=(w:number)=>Math.sqrt(9.81*w*Math.tanh(w*h))
      near(frequency(k),omega)
      const group=(frequency(k+.00001)-frequency(k-.00001))/.00002
      near(amplitude**2*group,omega/(2*k0))
    }
  }
})

test('straight shelf preserves the alongshore wavenumber and turns crests shoreward',()=>{
  const map=bakeShoaling((_x,z)=>z<0?80:1)
  try{
    const a=local(map,1,-5),b=local(map,1,5)
    near(b.x,a.x)
    const k0=Math.hypot(a.x,a.z)
    const {k,amplitude}=shoalDispersion(k0,1)
    near(Math.hypot(b.x,b.z),k)
    near(b.gain,amplitude)
    assert.ok(b.z>a.z*1.5)
    assert.equal(map.atlas.array.byteLength,532512)
    for(const [x,z] of [[-8,-9],[0,32],[90,51]]){
      const q=map.sample(x,z,7,'reef'),base=sampleWavesAt(x,z,7,'reef')
      near(q.height,base.height)
      near(q.velocity.x,base.velocity.x)
      near(q.normal.z,base.normal.z)
    }
  }finally{map.dispose()}
})

test('dry islands attenuate incident waves and cast a finite lee',()=>{
  const map=bakeShoaling((x,z)=>x*x+z*z<16?0:60)
  try{
    near(map.sample(0,0,1,'storm').height,0)
    near(local(map,-3,-6).gain,1)
    assert.ok(local(map,2,5).gain<.65)
    assert.ok(local(map,6,13).gain>.8)
    assert.ok(map.atlas.array.every(Number.isFinite))
  }finally{map.dispose()}
})

test('probe derivatives include changing depth, amplitude and spatial taper',()=>{
  const map=bakeShoaling((x,z)=>Math.hypot(x+3,z-2)*.24-.5)
  const ocean=createOcean(new Scene(),{size:33,shoaling:map,style:'sunset',swellScale:1.3,shoreline:{start:1,end:10}})
  let released=0
  map.atlas.addEventListener('dispose',()=>released++)
  const d=.00001
  for(const [x,z] of [[-3.21,-1.23],[3.42,2.72],[-3.1,2.18],[26.77,3.31],[48.4,.14]]){
    const {normal:n,height}=ocean.sample(x,z)
    const e=ocean.elevation
    near(height,e(x,z))
    near(-n.x/n.y,(e(x+d,z)-e(x-d,z))/(2*d))
    near(-n.z/n.y,(e(x,z+d)-e(x,z-d))/(2*d))
    const sample=(t:number)=>map.sample(x,z,t,'reef')
    near(sample(1).velocity.y,(sample(1+d).height-sample(1-d).height)/(2*d))
  }
  assert.throws(()=>createInteractionField({moving:true,shoaling:map,size:33,style:'reef',swellScale:1}),RangeError)
  assert.throws(()=>bakeShoaling(()=>Infinity),RangeError)
  ocean.dispose()
  assert.equal(released,0)
  map.dispose()
  assert.equal(released,1)
})

test('depth atlas is absent from the default vertex shader',()=>{
  const canvas={width:320,height:200,style:{},addEventListener(){},removeEventListener(){}} as unknown as HTMLCanvasElement
  const renderer=new WebGPURenderer({canvas})
  Object.assign(renderer.backend,{renderer})
  Object.assign(renderer,{_bindings:{getSharedBindGroup:(g:unknown)=>g}})
  const scene=new Scene(),map=bakeShoaling(()=>3)
  for(const [shoaling,swellScale] of [[undefined,1],[map,1],[map,0]] as const){
    const ocean=createOcean(scene,{size:129,shoaling,swellScale,meshDensity:1,windRipples:true,foamHistory:true,transmission:true})
    const b=new WGSLNodeBuilder(ocean.mesh,renderer) as WGSLNodeBuilder&{build():void;vertexShader:string}
    b.scene=scene
    b.camera=new PerspectiveCamera()
    b.build()
    assert.equal(b.vertexShader.includes('fn shoreSwell'),!!shoaling&&!!swellScale)
    ocean.dispose()
  }
  map.dispose()
})

test('no rock spray from dry shoals, paused time or zero swell on arbitrary grids',()=>{
  const rock={x:0,z:0,radius:3}
  const dry=bakeShoaling(()=>0),wet=bakeShoaling(()=>1.5)
  let calls=0
  const renderer=makeTestRenderer(()=>{calls++})
  for(const [shoaling,swellScale,size] of [[dry,1,257],[wet,0,33],[wet,1,128]] as const){
    const ocean=createOcean(new Scene(),{shoaling,swellScale,size,style:'storm',rocks:[rock],meshDensity:1})
    try{
      const h=ocean.sample(2,1)
      const before=calls
      ocean.step(renderer,0,{boat:{x:1,z:1,vx:4,vz:1}})
      assert.equal(before,calls)
      assert.equal(ocean.time,0)
      assert.deepEqual(ocean.sample(2,1),h)
      assert.equal(ocean.spray.geometry.instanceCount,0)
      for(let i=0;i<32;i++)ocean.step(renderer,1/60)
      assert.equal(ocean.spray.geometry.instanceCount>0,shoaling===wet&&!!swellScale)
      if(!swellScale){
        const s=ocean.sample(1,1)
        assert.equal(Math.hypot(s.velocity.x,s.velocity.y,s.velocity.z,s.height,s.normal.x,s.normal.z),0)
        assert.equal(s.normal.y,1)
        ocean.splash(1,-6,1)
        assert.ok(ocean.spray.geometry.instanceCount>0)
      }
    }finally{ocean.dispose()}
  }
  dry.dispose();wet.dispose()
})

test('fast contact elevation agrees with full motion samples across patch seams',()=>{
  const shoaling=bakeShoaling((x,z)=>Math.hypot(x,z)*.25-.8)
  const renderer=makeTestRenderer()
  const ocean=createOcean(new Scene(),{size:96,shoaling,style:'storm',meshDensity:2,swellScale:1.6,shoreline:{start:8,end:23}})
  try{
    for(let tick=0;tick<9;tick++){
      ocean.step(renderer,.033)
      for(let j=-23;j<=23;j++){
        const x=j/23*42,z=Math.sin(j*.73)*18
        near(ocean.elevation(x,z),ocean.sample(x,z).height,1e-12)
      }
    }
  }finally{ocean.dispose();shoaling.dispose()}
})
