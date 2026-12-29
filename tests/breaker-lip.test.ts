import assert from 'node:assert/strict'
import test from 'node:test'
import { lipWidth, lipFromProfile, profileAtPhase } from '../src/breaker-profile'
import { profileColumn, segments, steps, stride, stripGeometry, writeStrips } from '../src/breaker-shape'

test('the bead follows spray releases, turns back into the barrel and joins with continuous tangents',()=>{
  const a=new Float32Array(4*stride)
  let thinnest=1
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
      assert.ok(Math.abs(width*profile.height-lipWidth(profile,x))<1e-6)
      assert.ok(width>(phase>=.64?.016:.0048)&&width<.028)
      thinnest=Math.min(thinnest,width)
      assert.ok(a[52]>a[64]+.42*profile.height)
    }
  }
  assert.ok(thinnest<.008)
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
  // The inner wall, including the last vertex, now draws before the lip.
  const at=index.array.indexOf(2*half-1)
  assert.ok(at>=index.count/2&&at<index.count-1)
  const seen=new Set<number>()
  const cols=g.attributes.position.count/(2*(segments+1))
  for(let i=0;i<index.count;i+=6){
    const j=index.getX(i)
    assert.ok(j%cols<cols-1)
    assert.ok(!seen.has(j))
    seen.add(j)
    assert.equal(index.getX(i+5),j+cols+1)
  }
  assert.equal(seen.size,2*segments*(cols-1))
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

test('successive sets change the crown without detaching the lip from the spray',()=>{
  const a=new Float32Array(8*stride*(segments+1)),b=a.slice()
  writeStrips(a,.27)
  writeStrips(b,8.27)
  let variation=0
  for(let j=0;j<=segments;j++){
    const k=j*4*stride
    variation+=Math.abs(a[k+17]-b[k+17])
    assert.equal(a[k+40],b[k+40])
    assert.equal(a[k+41],b[k+41])
    assert.ok(a[k+17]-a[k+41]>=.148*a[k+1])
  }
  assert.ok(variation/segments>.012)
})

test('neighboring sections throw at different rates while sharing the same release clock',()=>{
  const phases=[]
  for(let i=-100;i<=100;i++){
    const x=i*.12
    let lo=.55,hi=.67
    for(let n=0;n<16;n++){
      const mid=(lo+hi)/2,profile=profileAtPhase(x,mid)
      if(lipFromProfile(profile,x).y>profile.height*.5)lo=mid
      else hi=mid
    }
    phases.push(lo)
  }
  assert.ok(Math.max(...phases)-Math.min(...phases)>.01)
  for(let i=1;i<phases.length;i++)assert.ok(Math.abs(phases[i]-phases[i-1])<.017)
})

test('the incident ridge tapers on both shoulders without following individual torn fingers',()=>{
  const a=new Float32Array(stride*4)
  for(const t of [0,7,13,17,24,36,41]){
    // Compare sections at the same local phase to remove the peel delay.
    const ridge=Array.from({length:121},(_,i)=>{
      const x=i*.25-15
      profileColumn(a,0,x,profileAtPhase(x,.56),t)
      return a[17]
    })
    assert.ok(ridge[60]>Math.max(ridge[0],ridge[120])+.18)
    const length=ridge.slice(1).reduce((sum,h,i)=>sum+Math.abs(h-ridge[i]),0)
    const rise=2*Math.max(...ridge)-ridge[0]-ridge[120]
    assert.ok(length<rise*1.8,'excess short crests at '+t)
  }
})

test('arc tables are monotone and resolve the pitching face in physical metres',()=>{
  const a=new Float32Array(4*stride)
  for(const x of [-10,-3,0,4,12])for(const phase of [.46,.51,.56,.61,.64]){
    profileColumn(a,0,x,profileAtPhase(x,phase))
    for(let j=0;j<6;j++){
      const base=80+j*8
      for(let i=1;i<8;i++)assert.ok(a[base+i]>a[base+i-1])
      // Independently integrate a dense reference for each span.
      const evalAt=(k:number,t:number)=>{
        const v=1-t
        return a[k]*v**3+3*a[k+4]*v*v*t+3*a[k+8]*v*t*t+a[k+12]*t**3
      }
      const k=4+j*12
      let length=0
      for(let i=1;i<=128;i++){
        const d=(axis:number)=>evalAt(k+axis,i/128)-evalAt(k+axis,(i-1)/128)
        length+=Math.hypot(d(0),d(1))
      }
      assert.ok(Math.abs(a[base+7]-length)<.012*length)
      if(j===1||j===4)assert.ok(length/steps[j]<.099)
    }
  }
})
