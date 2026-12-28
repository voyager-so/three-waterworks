import assert from 'node:assert/strict'
import test from 'node:test'
import { lipFromProfile, profileAtPhase } from '../src/breaker-profile'
import { profileColumn, segments, stride, stripGeometry, writeStrips } from '../src/breaker-shape'

test('the bead follows spray releases, turns back into the barrel and joins with continuous tangents',()=>{
  const a=new Float32Array(4*stride)
  for(let x=-20;x<=20;x+=.27)for(const phase of [.42,.51,.56,.61,.64,.68,.78]){
    const profile=profileAtPhase(x,phase)
    const tip=lipFromProfile(profile,x)
    profileColumn(a,0,x,profile)
    assert.ok(Math.hypot(a[40]-tip.z,a[41]-tip.y)<1e-6)
    for(let k=16;k<=64;k+=12){
      const az=a[k]-a[k-4],ay=a[k+1]-a[k-3]
      const bz=a[k+4]-a[k],by=a[k+5]-a[k+1]
      const alignment=(az*bz+ay*by)/(Math.hypot(az,ay)*Math.hypot(bz,by))
      assert.ok(alignment>.9999)
    }
    if(phase>=.56&&phase<=.64){
      const width=Math.hypot(a[28]-a[52],a[29]-a[53])/profile.height
      assert.ok(width>.016&&width<.028)
      assert.ok(a[52]>a[64]+.42*profile.height)
    }
  }
})

test('the advancing sheet does not pierce the inner wall as the tube drains',()=>{
  const a=new Float32Array(4*stride)
  const z=new Float64Array(61),y=new Float64Array(61)
  const cross=(i:number,j:number,k:number)=>(z[j]-z[i])*(y[k]-y[i])-(y[j]-y[i])*(z[k]-z[i])
  for(const x of [-19,-5.19,-.23,0,.69,6.3,11,20])for(let p=410;p<740;p+=3){
    profileColumn(a,0,x,profileAtPhase(x,p/1000))
    for(let j=0;j<=60;j++){
      const span=Math.min(5,Math.floor(j/10))
      const t=j/10-span,v=1-t
      const at=(i:number)=>v*v*v*a[i]+3*v*t*(v*a[i+4]+t*a[i+8])+t*t*t*a[i+12]
      z[j]=at(4+12*span)
      y[j]=at(5+12*span)
    }
    for(let i=0;i<60;i++)for(let j=i+2;j<60;j++){
      if(cross(i,i+1,j)*cross(i,i+1,j+1)>=0)continue
      assert.ok(cross(j,j+1,i)*cross(j,j+1,i+1)>=0,`crossing at x=${x}, phase=${p/1000}`)
    }
  }
})

test('strip indices cover both cycles and seeking restores every control and slope',()=>{
  const g=stripGeometry()
  const half=g.attributes.position.count/2
  const index=g.index!
  assert.ok(half*2>65535)
  assert.equal(index.getX(index.count-1),2*half-1)
  for(let i=0;i<index.count;i++){
    const j=index.getX(i)
    if(i<index.count/2?j>=half:j<half||j>=2*half)assert.fail('cross-cycle triangle')
  }
  g.dispose()
  const a=new Float32Array(8*stride*(segments+1))
  writeStrips(a,.372)
  const original=a.slice()
  writeStrips(a,-4.2)
  writeStrips(a,.372)
  assert.deepEqual(a,original)
  const center=(segments/2)*4*stride+40
  for(const i of [center,center+1]){
    const dz=(a[i+4*stride]-a[i-4*stride])*segments/(4*26)
    assert.ok(Math.abs(a[i+2]-dz)<1e-6)
  }
})
