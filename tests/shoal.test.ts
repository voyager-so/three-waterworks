import {test} from 'node:test'
import assert from 'node:assert/strict'
import {BufferGeometry,Float32BufferAttribute,InstancedBufferAttribute,Vector3} from 'three/webgpu'
import {reefChannel,createShoal} from '../demo/shoal'

const eye=new Vector3(0,5,15)
function school(){
  const geometry=new BufferGeometry()
  const seed=new InstancedBufferAttribute(new Float32Array(4*129),4)
  for(let i=0;i<129;i++)seed.setXYZW(i,(i*.618)%1,(i*.317)%1,(i*.749)%1,i<78?0:i<116?1:2)
  geometry.setAttribute('fishSeed',seed)
  const coral=new BufferGeometry(),kelp=new BufferGeometry()
  // A downward-facing shelf on the right and a tall swaying plant on the left.
  coral.setAttribute('position',new Float32BufferAttribute([2,-1,-7,2,-3,3,3,-4,1],3))
  kelp.setAttribute('position',new Float32BufferAttribute([-3,-5,-8,-3,-2,-1,-3,-3,4],3))
  kelp.setAttribute('sway',new Float32BufferAttribute([1,4,3],1))
  const advance=createShoal(geometry,reefChannel(coral,kelp))
  const p=geometry.getAttribute('fishPose').array,h=geometry.getAttribute('fishHeading').array
  return {advance,p,h}
}

test('the same scene and camera give identical fixed steps at 30 and 120 Hz, including rewind',()=>{
  const a=school(),b=school()
  for(let k=0;k<=120;k++){
    if(k%4===0)a.advance(k/120,eye)
    b.advance(k/120,eye)
  }
  assert.deepEqual(a.p,b.p)
  assert.deepEqual(a.h,b.h)
  const first=a.p.slice()
  a.advance(500,eye)
  a.advance(0,eye)
  for(let k=1;k<=30;k++)a.advance(k/30,eye)
  assert.deepEqual(a.p,first)
  assert.throws(()=>a.advance(NaN,eye),RangeError)
})

test('all fish retain clearance from walls and swept kelp while darting around the swimmer and ray',()=>{
  const {advance,p,h}=school()
  const swimmer=new Vector3(),ray=new Vector3(),heading=new Vector3(0,0,1)
  let eyeGap=Infinity,rayGap=Infinity,fastest=0
  const previous=p.slice()
  for(let k=0;k<=600;k++){
    const t=k/60
    swimmer.set(.36*Math.sin(.6*t),-2.8,4*Math.sin(.54*t))
    ray.set(-.6,-3.25,-9+1.22*t)
    advance(t,swimmer,ray,heading)
    for(let j=0;j<p.length;j+=4){
      const x=p[j],y=p[j+1],z=p[j+2]
      assert.ok(x>=-2.851&&x<=2.851&&y>=-5.451&&y<=-1.089)
      if(z>=-7&&z<=3)assert.ok(x<=1.501&&x>=-1.625)
      assert.ok(Math.abs(Math.hypot(h[j],h[j+1],h[j+2])-1)<1e-5&&Math.abs(h[j+1])<.9)
      if(k>30){
        eyeGap=Math.min(eyeGap,Math.hypot(x-swimmer.x,y-swimmer.y,z-swimmer.z))
        rayGap=Math.min(rayGap,Math.hypot(x-ray.x,y-ray.y,z-ray.z))
        fastest=Math.max(fastest,60*Math.hypot(x-previous[j],y-previous[j+1],z-previous[j+2]))
      }
    }
    previous.set(p)
  }
  assert.ok(eyeGap>.75&&rayGap>.59,JSON.stringify({eyeGap,rayGap}))
  assert.ok(fastest>2.1&&fastest<5.4,String(fastest))
})
