import assert from 'node:assert/strict'
import {test} from 'node:test'
import {
  ACESFilmicToneMapping, BufferGeometry, Float32BufferAttribute, HalfFloatType, LinearSRGBColorSpace,
  NoToneMapping, PerspectiveCamera, SRGBColorSpace, Vector2, Vector3, RenderTarget, type WebGPURenderer,
} from 'three/webgpu'
import {createFinish} from '../demo/finish'
import {createRanges} from '../demo/ranges'
import {bakeTown,shadowOriginZ} from '../demo/town-light'
import {coveSun} from '../demo/tidal-bed'

test('the HDR frame preserves the display state on an interrupted draw',()=>{
  const targets:(RenderTarget|null)[]=[]
  let previous:RenderTarget|null=null
  let restored=[0,0]
  const renderer={
    toneMapping:ACESFilmicToneMapping,outputColorSpace:SRGBColorSpace,
    getRenderTarget(){return previous},
    getActiveCubeFace(){return previous?3:0},
    getActiveMipmapLevel(){return previous?1:0},
    setRenderTarget(target:RenderTarget|null,face=0,level=0){targets.push(target);restored=[face,level]},
    getDrawingBufferSize(size:Vector2){return size.set(769,433)},
    render(){},
  } as unknown as WebGPURenderer
  const finish=createFinish(renderer)
  const camera=new PerspectiveCamera(42,769/433,.1,800)
  const draw=()=>{
    const frame=targets.at(-1)!
    assert.equal(frame.texture.type,HalfFloatType)
    assert.equal(frame.samples,4)
    assert.ok(frame.depthTexture)
    assert.equal(renderer.toneMapping,NoToneMapping)
    assert.equal(renderer.outputColorSpace,LinearSRGBColorSpace)
  }
  assert.throws(()=>finish.render(camera,'sail','day',()=>{draw();throw Error('interrupt')}),/interrupt/)
  assert.equal(targets.at(-1),null)
  assert.equal(renderer.toneMapping,ACESFilmicToneMapping)
  assert.equal(renderer.outputColorSpace,SRGBColorSpace)
  targets.length=0
  finish.render(camera,'sail','day',draw)
  assert.deepEqual(targets.filter(t=>t!==null).map(t=>[t.width,t.height]),[[769,433],[385,217]])
  assert.equal(renderer.outputColorSpace,SRGBColorSpace)
  previous=new RenderTarget(8,8)
  finish.render(camera,'sail','day',draw)
  assert.equal(targets.at(-1),previous)
  assert.deepEqual(restored,[3,1])
  previous.dispose()
  finish.dispose()
})

test('the inlet shadow map takes the first rock towards the sun across mesh batches',()=>{
  const sun=new Vector3(-.45,.34,-.83)
  const parts=[4,7,2].map(y=>{
    const p=sun.clone().multiplyScalar(y/sun.y)
    const g=new BufferGeometry()
    g.setAttribute('position',new Float32BufferAttribute([
      p.x-1,y,p.z-1,p.x+1,y,p.z-1,p.x,y,p.z+1,
    ],3))
    return g
  })
  const map=bakeTown(parts,sun)
  const {width,data}=map.image
  assert.ok(data)
  const center=width*(26*width/64)+24*width/64
  assert.ok(Math.abs(data[center]*22/255-2-7)<.05)
  assert.equal(data[center+width/16],0)
  // The detailed meshes arrive later. Reuse the binding and discard
  // occluders that were present only in the provisional geometry.
  assert.equal(bakeTown(parts[2],sun,map),map)
  assert.ok(Math.abs(data[center]*22/255-2-2)<.05)
  map.dispose()
  for(const g of parts)g.dispose()
})

test('a low sun retains the arch silhouette over the entire mist layer',()=>{
  const sun=new Vector3(...coveSun)
  const roof=new BufferGeometry()
  roof.setAttribute('position',new Float32BufferAttribute([
    -2,6.8,-5,2,6.8,-5,0,6.8,-3,
  ],3))
  const map=bakeTown(roof,sun)
  const {width,data}=map.image
  const x=-6.8*sun.x/sun.y
  const z=-4-6.8*sun.z/sun.y
  assert.ok(z>38)
  const row=Math.floor((z-shadowOriginZ(sun))*width/64)
  const col=Math.floor((x+24)*width/64)
  assert.ok(data&&Math.abs(data[row*width+col]*22/255-2-6.8)<.05)
  map.dispose()
  roof.dispose()
})

test('headland erosion keeps finite normals and continuous submerged skirts outside the harbour',()=>{
  for(const id of ['tide','sail','sunset','reef','port','passage','race'] as const){
    const mesh=createRanges(id)
    const {position,normal,shelter,daylight}=mesh.geometry.attributes
    assert.equal(position.count,shelter.count)
    assert.ok(normal.array.every(Number.isFinite))
    assert.ok(shelter.array.every(v=>v>0&&v<=1))
    assert.equal(position.count,daylight.count)
    assert.ok(daylight.array.every(v=>v>=0&&v<=1))
    if(id==='port'||id==='reef'||id==='sunset'){
      assert.ok(daylight.array.some(v=>v<.1),id)
      assert.ok(daylight.array.some(v=>v>.9),id)
    }
    let minRadius=Infinity,low=Infinity,top=0
    for(let i=0;i<position.count;i++){
      minRadius=Math.min(minRadius,Math.hypot(position.getX(i),position.getZ(i)))
      low=Math.min(low,position.getY(i))
      top=Math.max(top,position.getY(i))
    }
    assert.ok(minRadius>50&&low<0&&top>6,id)
    mesh.material.dispose()
    mesh.geometry.dispose()
  }
})
