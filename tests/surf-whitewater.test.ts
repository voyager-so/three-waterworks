import assert from 'node:assert/strict'
import test from 'node:test'
import { Data3DTexture, Mesh, type Node, Scene } from 'three/webgpu'
import { BREAKER_PERIOD, breakerLip, breakerClock, strikePhase } from '../src/breaker-profile.js'
import { createSurfEffects } from '../src/surf-effects.js'

test('impact pockets and bore inherit the local unwrapped lip clock',()=>{
  const scene=new Scene(),effects=createSurfEffects(scene)
  const plume=scene.getObjectByName('Entrained air')
  const roller=scene.getObjectByName('Breaking foam roller')
  assert.ok(plume instanceof Mesh && roller instanceof Mesh)
  const birth=plume.geometry.getAttribute('pocketOrigin')
  const kick=plume.geometry.getAttribute('pocketLaunch')
  let wind=0,ribbons=0
  for(let i=0;i<birth.count;i++){
    const tip=breakerLip(birth.getX(i),-BREAKER_PERIOD*birth.getW(i))
    assert.ok(tip.phase>=.5199&&tip.phase<.706)
    assert.ok(Math.abs(tip.y-birth.getY(i))<.00001)
    assert.ok(Math.abs(tip.z-birth.getZ(i))<.00001)
    if(kick.getY(i)<0){
      assert.ok(tip.phase<=strikePhase(birth.getX(i))+.00001&&kick.getW(i)>0)
      ribbons++
    }else {
      assert.ok(tip.phase>=strikePhase(birth.getX(i))-.00001&&kick.getY(i)>0)
      assert.ok(tip.y<=tip.height*.093)
    }
    assert.ok(kick.getZ(i)>0)
    if(kick.getW(i)<0)wind++
  }
  assert.ok(wind>0&&ribbons>0&&wind+ribbons<birth.count)
  const column=roller.geometry.getAttribute('borePhase')
  const p=roller.geometry.getAttribute('position')
  for(let i=0;i<p.count;i++){
    const tip=breakerLip(p.getX(i),-BREAKER_PERIOD*column.getZ(i))
    assert.ok(Math.abs(tip.phase-strikePhase(p.getX(i)))<1e-6)
    assert.ok(Math.abs(tip.z-column.getX(i))<.00001)
    assert.ok(Math.abs(tip.height-column.getY(i))<.00001)
  }
  effects.dispose()
})

test('the roller pools adjacent strikes without averaging across row boundaries',()=>{
  const scene=new Scene(),effects=createSurfEffects(scene)
  const roller=scene.getObjectByName('Breaking foam roller')
  assert.ok(roller instanceof Mesh)
  const raw=roller.geometry.getAttribute('borePhase')
  const pool=roller.geometry.getAttribute('poolStrike')
  const position=roller.geometry.getAttribute('position')
  let rough=0,smoothed=0
  for(let i=1;i<raw.count;i++){
    if(position.getX(i)<position.getX(i-1))continue
    const step=raw.getZ(i)-raw.getZ(i-1)
    const pooled=pool.getY(i)-pool.getY(i-1)
    rough+=step*step
    smoothed+=pooled*pooled
    assert.ok(Math.abs(pool.getX(i)-raw.getX(i))<.4)
    assert.ok(Math.abs(pool.getY(i)-raw.getZ(i))*BREAKER_PERIOD<.16)
  }
  assert.ok(smoothed>0&&smoothed<rough*.5)
  effects.dispose()
})

test('spray and shoreline foam are independent and seek without geometry uploads',()=>{
  const scene=new Scene(),effects=createSurfEffects(scene)
  const plume=scene.getObjectByName('Entrained air')
  const roller=scene.getObjectByName('Breaking foam roller')
  assert.ok(plume instanceof Mesh && roller instanceof Mesh)
  const origin=plume.geometry.getAttribute('pocketOrigin')
  const phases=roller.geometry.getAttribute('borePhase')
  const releases=new Set()
  for(const m of [plume,roller])for(const resource of [m.geometry,m.material]){
    resource.addEventListener('dispose',()=>releases.add(resource))
  }
  for(const time of [.832,1.38,-.232,8.832,.832]){
    effects.update(time,true,0)
    assert.ok(!roller.visible&&plume.visible)
    effects.update(time,false,1)
    assert.ok(roller.visible&&!plume.visible)
  }
  assert.equal(origin.version,0)
  assert.equal(phases.version,0)
  effects.dispose()
  assert.equal(releases.size,4)
  assert.equal(scene.children.length,0)
})

test('swash, roller and pockets share a single noise volume with one owner',()=>{
  const scene=new Scene(),effects=createSurfEffects(scene)
  const volumes=new Set<Data3DTexture>()
  for(const name of ['Entrained air','Breaking foam roller','Swash and backwash']){
    const mesh=scene.getObjectByName(name)
    assert.ok(mesh instanceof Mesh)
    let found=false
    mesh.material.colorNode.traverse((node:Node)=>{
      if('value' in node&&node.value instanceof Data3DTexture){
        volumes.add(node.value)
        found=true
      }
    })
    assert.ok(found,name)
  }
  assert.equal(volumes.size,1)
  let releases=0
  for(const volume of volumes)volume.addEventListener('dispose',()=>releases++)
  effects.dispose()
  assert.equal(releases,1)
})

test('the ocean sky and whitewater share noise data but own separate GPU textures',async()=>{
  const {noiseVolume}=await import('../src/noise-volume.js')
  const a=noiseVolume(),b=noiseVolume()
  assert.notEqual(a,b)
  assert.equal(a.image.data,b.image.data)
  assert.equal(a.image.data?.length,80*80*80*4)
  assert.equal(a.image.width,a.image.depth)
  let released=0
  for(const tex of [a,b])tex.addEventListener('dispose',()=>released++)
  a.dispose()
  assert.equal(released,1)
  b.dispose()
  assert.equal(released,2)
})

test('spent lip stays low while the roller advances to the swash',()=>{
  for(let x=-24;x<=24;x++){
    const start=(.68-breakerClock(x,0))*BREAKER_PERIOD
    let old=breakerLip(x,start)
    for(let i=1;i<=96;i++){
      const tip=breakerLip(x,start+i/60)
      assert.ok(tip.y<=old.y+1e-6)
      assert.ok(tip.z>old.z)
      old=tip
    }
    assert.ok(old.z>3.4)
  }
})

test('droplet fans follow dense jets from the same clock and stay within the plunge energy budget', async ()=>{
  const { strikeJets }=await import('../src/surf-jets.js')
  const scene=new Scene(),effects=createSurfEffects(scene)
  const spray=scene.getObjectByName('Windblown crest spray')
  const pockets=scene.getObjectByName('Entrained air')
  assert.ok(spray instanceof Mesh && pockets instanceof Mesh)
  const air=pockets.geometry.getAttribute('pocketOrigin')
  const birth=spray.geometry.getAttribute('lipBirth')
  const kick=spray.geometry.getAttribute('lipKick')
  const jets=strikeJets()
  assert.deepEqual(jets,strikeJets())
  let high=0,low=0
  for(const [i,jet] of jets.entries()){
    const tip=breakerLip(jet.x,-jet.offset*BREAKER_PERIOD)
    const speed=Math.hypot(jet.vx,jet.vy,jet.vz)
    const delay=(tip.phase-strikePhase(jet.x))*BREAKER_PERIOD
    assert.ok(delay>=0&&delay<.3)
    assert.ok(speed*speed<=2*9.81*tip.height)
    assert.ok(jet.vz>0&&jet.vy>0)
    if(jet.vy>3)high++
    if(jet.vz>2.5)low++
    // The secondary fan rises above the heavy fragments but must
    // still fit the gravitational potential of the same falling lip.
    const first=jets.length*28+22*i
    for(let j=first;j<first+22;j++){
      assert.ok(Math.abs(birth.getX(j)-jet.x)<.00001)
      assert.ok(Math.abs(birth.getW(j)-jet.offset)<.00001)
      const speed=Math.hypot(kick.getX(j),kick.getY(j),kick.getZ(j))
      assert.ok(speed*speed<=19.62*tip.height)
      assert.ok(kick.getY(j)>=speed*.7)
    }
    const origin=3*i+Math.ceil(i/3)
    for(let j=28*i;j<28*(i+1);j++){
      assert.equal(air.getX(origin),birth.getX(j))
      assert.equal(air.getY(origin),birth.getY(j))
      assert.equal(air.getZ(origin),birth.getZ(j))
      assert.equal(air.getW(origin),birth.getW(j))
      const v=Math.hypot(kick.getX(j),kick.getY(j),kick.getZ(j))
      const projection=jet.vx*kick.getX(j)+jet.vy*kick.getY(j)+jet.vz*kick.getZ(j)
      if(v>1.5)assert.ok(projection>speed*v*.66)
    }
  }
  assert.ok(high>40&&low>40)
  effects.dispose()
})

test('each aerated pocket spans its own optical chord without a shared surface',()=>{
  for(const high of [false,true]){
    const scene=new Scene(),effects=createSurfEffects(scene,undefined,high)
    const roller=scene.getObjectByName('Breaking foam roller')
    assert.ok(roller instanceof Mesh)
    assert.equal(roller.material.depthWrite,false)
    const geo=roller.geometry,p=geo.getAttribute('position'),parcel=geo.getAttribute('parcel')
    assert.equal(geo.index.count,6*p.count/4)
    for(let k=0;k<p.count;k+=4){
      for(let j=0;j<6;j++)assert.equal(geo.index.getX(6*k/4+j)>>2,k/4)
      for(let j=k;j<k+4;j++){
        assert.equal(p.getX(j),p.getX(k))
        assert.equal(Math.abs(p.getY(j)),1)
        assert.equal(Math.abs(p.getZ(j)),1)
        assert.equal(parcel.getZ(j),parcel.getZ(k))
        assert.ok(parcel.getZ(j)>0)
      }
    }
    const before=parcel.array.slice()
    for(const t of [1.36,-7.2,41,1.36])effects.update(t,true)
    assert.deepEqual(parcel.array,before)
    effects.dispose()
  }
})
