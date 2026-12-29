import assert from 'node:assert/strict'
import test from 'node:test'
import { Data3DTexture, Mesh, type Node, Scene } from 'three/webgpu'
import { BREAKER_PERIOD, breakerLip, breakerClock, strikePhase } from '../src/breaker-profile.js'
import { releases } from '../src/surf-spray.js'
import { createSurfEffects } from '../src/surf-effects.js'

test('ligaments hand position and momentum to drops and the bore follows the local impact clock',()=>{
  const scene=new Scene(),effects=createSurfEffects(scene)
  const {particles,rim}=effects.air
  const roller=scene.getObjectByName('Breaking foam roller')
  assert.ok(particles instanceof Mesh && roller instanceof Mesh && rim instanceof Mesh)
  const {root:birth,kick,shape}=releases(true)
  const drops=particles.geometry.getAttribute('lipBirth')
  const speed=particles.geometry.getAttribute('lipKick')
  const params=particles.geometry.getAttribute('sprayParams')
  const fringe=14
  const first=drops.count-fringe*birth.count
  let wind=0,falling=0
  for(let i=0;i<birth.count;i++){
    const tip=breakerLip(birth.getX(i),-BREAKER_PERIOD*birth.getW(i))
    assert.ok(tip.phase>=.5089&&tip.phase<strikePhase(birth.getX(i)))
    assert.ok(Math.abs(tip.y-birth.getY(i))<.00001)
    assert.ok(Math.abs(tip.z-birth.getZ(i))<.00001)
    const dt=shape.getX(i),j=first+i*fringe
    assert.ok(dt>0&&dt<.16)
    assert.ok(Math.abs(drops.getX(j)-birth.getX(i)-kick.getX(i)*dt)<.00001)
    assert.ok(Math.abs(drops.getY(j)-tip.y-dt*(kick.getY(i)-4.905*dt))<.00001)
    assert.ok(Math.abs(drops.getZ(j)-tip.z-dt*kick.getZ(i))<.00001)
    assert.ok(Math.abs((birth.getW(i)-drops.getW(j))*BREAKER_PERIOD-dt)<.00001)
    assert.ok(Math.abs(speed.getY(j)-(kick.getY(i)-9.81*dt))<.00001)
    if(speed.getY(j)<0&&speed.getW(j)>0)falling++
    if(params.getW(j+fringe-1)>0&&speed.getZ(j+fringe-1)<0)wind++
  }
  assert.ok(wind>1000&&falling>1000)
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

test('the splash returns within one second and keeps fine droplets small',()=>{
  for(const high of [false,true]){
    const {birth,velocity,params}=releases(high)
    assert.equal(birth.count,high?206848:71712)
    let fine=0,threads=0
    for(let i=0;i<birth.count;i++){
      if(params.getZ(i)>=0)continue
      const x=birth.getX(i)
      const delay=(breakerClock(x,0)-strikePhase(x)-birth.getW(i))*BREAKER_PERIOD
      assert.ok(delay>0&&delay+params.getY(i)<=1)
      if(params.getW(i)>0){
        assert.ok(velocity.getW(i)<.008)
        fine++
      }else threads++
    }
    assert.ok(fine>8000&&threads>8000)
  }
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
  const plume=effects.air.mesh
  const roller=scene.getObjectByName('Breaking foam roller')
  assert.ok(plume instanceof Mesh && roller instanceof Mesh)
  const origin=effects.air.particles.geometry.getAttribute('lipBirth')
  const phases=roller.geometry.getAttribute('borePhase')
  const releases=new Set()
  for(const m of [plume,roller,effects.air.particles,effects.air.rim])for(const resource of [m.geometry,m.material]){
    resource.addEventListener('dispose',()=>releases.add(resource))
  }
  for(const time of [.832,1.38,-.232,8.832,.832]){
    effects.update(time,true,0)
    assert.ok(!roller.visible&&plume.visible)
    effects.update(time,false,1)
    assert.ok(roller.visible&&!plume.visible)
  }
  assert.ok('version' in origin&&origin.version===0)
  assert.equal(phases.version,0)
  effects.dispose()
  assert.equal(releases.size,8)
  assert.equal(scene.children.length,0)
})

test('swash, roller and spray share a single noise volume with one owner',()=>{
  const scene=new Scene(),effects=createSurfEffects(scene)
  const volumes=new Set<Data3DTexture>()
  for(const name of ['Breaking spray','Breaking foam roller','Swash and backwash']){
    const mesh=name===effects.air.particles.name?effects.air.particles:scene.getObjectByName(name)
    assert.ok(mesh instanceof Mesh)
    let found=false
    ;(mesh.material.fragmentNode??mesh.material.colorNode).traverse((node:Node)=>{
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
  const spray=effects.air.particles
  assert.ok(spray instanceof Mesh)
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
    for(let j=28*i;j<28*(i+1);j++){
      assert.equal(Math.fround(jet.x),birth.getX(j))
      assert.equal(Math.fround(jet.y),birth.getY(j))
      assert.equal(Math.fround(jet.z),birth.getZ(j))
      assert.equal(Math.fround(jet.offset),birth.getW(j))
      const v=Math.hypot(kick.getX(j),kick.getY(j),kick.getZ(j))
      const projection=jet.vx*kick.getX(j)+jet.vy*kick.getY(j)+jet.vz*kick.getZ(j)
      if(v>1.5)assert.ok(projection>speed*v*.66)
    }
  }
  assert.ok(high>40&&low>40)
  effects.dispose()
})

test('the connected rebound shares one draw with independent optical pockets',()=>{
  for(const high of [false,true]){
    const scene=new Scene(),effects=createSurfEffects(scene,undefined,high)
    const roller=scene.getObjectByName('Breaking foam roller')
    assert.ok(roller instanceof Mesh)
    assert.equal(roller.material.depthWrite,false)
    const geo=roller.geometry,p=geo.getAttribute('position'),parcel=geo.getAttribute('parcel')
    assert.equal(roller.material.forceSinglePass,true)
    const columns=740,steps=high?16:10,pockets=columns*(high?8:5)*4
    const sheet=6*(columns-1)*steps
    assert.equal(p.count,pockets+(steps+1)*columns)
    assert.equal(geo.index.count,sheet+6*pockets/4)
    let highest=0
    for(let j=0;j<=steps;j++)for(let i=0;i<columns;i++){
      const k=pockets+j*columns+i
      const delay=-parcel.getW(k),life=parcel.getZ(k)
      assert.ok(delay>0&&life>0&&delay+life<=1)
      assert.ok(Math.abs(p.getY(k)-j/steps)<1e-6)
      if(j===0)assert.equal(p.getZ(k),0)
      else assert.ok(p.getZ(k)>=p.getZ(k-columns))
      highest=Math.max(highest,p.getZ(k))
      if(i===columns-1||j===steps)continue
      const start=6*(j*(columns-1)+i)
      const cell=[k,k+1,k+columns,k+1,k+columns+1,k+columns]
      for(let m=0;m<6;m++)assert.equal(geo.index.getX(start+m),cell[m])
    }
    assert.ok(highest>2&&highest<3.2)
    for(let k=0;k<pockets;k+=4){
      for(let j=0;j<6;j++)assert.equal(geo.index.getX(sheet+6*k/4+j)>>2,k/4)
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
