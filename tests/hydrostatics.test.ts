import test from 'node:test'
import assert from 'node:assert/strict'
import {BoxGeometry,BufferGeometry,Matrix4,PlaneGeometry,Vector3} from 'three/webgpu'
import {createHydrostatics} from '../src/index.js'

const unit={density:1,gravity:1}
const identity=new Matrix4(),zero=new Vector3(),flat=()=>0
function near(a:number,b:number,eps=2e-10){
  assert.ok(Math.abs(a-b)<=eps*Math.max(1,Math.abs(b)),a+' != '+b)
}
function vector(a:Vector3,b:Vector3,eps?:number){
  near(a.x,b.x,eps)
  near(a.y,b.y,eps)
  near(a.z,b.z,eps)
}

test('welded box displaces rectangular slices, reuses output and samples once per vertex',()=>{
  for(const g of [new BoxGeometry(4,2,3),new BoxGeometry(4,2,3).toNonIndexed()]){
    const hull=createHydrostatics(g)
    assert.equal(hull.vertexCount,8)
    assert.equal(hull.triangleCount,12)
    near(hull.localVolume,24)
    g.scale(7,1,1)
    g.dispose()
    const com=new Vector3(.2,-.7,-.4)
    const out=hull.evaluate(identity,com,()=>-1)
    vector(out.force,zero)
    vector(out.wetCentroid,com)
    near(out.wetArea,0)
    const force=out.force
    for(const h of [-.999999,-.4,0,.7,1,1.1,1e17]){
      let calls=0
      const r=hull.evaluate(identity,com,()=>{calls++;return h})
      assert.equal(calls,8)
      assert.equal(r,out)
      assert.equal(r.force,force)
      const draft=Math.min(2,h+1),lift=12*draft*9810
      near(r.volume,12*draft)
      near(r.wetArea,12+14*draft+(h>1?12:0))
      vector(r.force,new Vector3(0,lift,0))
      vector(r.torque,new Vector3(-.4*lift,0,-.2*lift))
      near(r.wetCentroid.y,h>1?0:(-12+14*draft*(draft/2-1))/r.wetArea)
    }
  }
})

test('affine surface exact pressure integral agrees with tilted column centre of buoyancy',()=>{
  const hull=createHydrostatics(new BoxGeometry(4,2,3))
  for(const [sx,sz] of [[.25,.1],[-.16,.3],[.02,-.3]]){
    const origin=new Vector3(.23,.41,.12)
    const r=hull.evaluate(identity,origin,(x,z)=>sx*x+sz*z,unit)
    const force=new Vector3(-sx,1,-sz).multiplyScalar(12)
    // The column heights are 1+sx*x+sz*z. Mean x²=4/3, mean z²=3/4.
    const centre=new Vector3(sx*4/3,.5*(sx*sx*4/3+sz*sz*3/4-1),sz*3/4)
    near(r.volume,12)
    vector(r.force,force)
    vector(r.torque,centre.sub(origin).cross(force))
  }
})

test('roll righting moment, mirror scaling and large translations',()=>{
  const hull=createHydrostatics(new BoxGeometry(4,2,3))
  const angle=.00001
  for(const sign of [-1,1]){
    const m=new Matrix4().makeRotationZ(sign*angle)
    const r=hull.evaluate(m,zero,flat,unit)
    // GM = waterplane I / displacement − BG = 4/3 − 1/2.
    near(r.torque.z/angle,-sign*10,2e-9)
    const p=new Vector3(1e12,-1e12,1e12)
    m.setPosition(p)
    const far=hull.evaluate(m,p,()=>p.y,unit)
    near(far.torque.z/angle,-sign*10,2e-9)
    near(far.volume,12)
  }
  const reflected=hull.evaluate(new Matrix4().makeScale(-2,.5,3),zero,flat,unit)
  near(reflected.volume,36)
  vector(reflected.force,new Vector3(0,36,0))
})

test('nonlinear waves rotate with a yawed heeled hull',()=>{
  const hull=createHydrostatics(new BoxGeometry(4,2,3,8,3,6))
  const m=new Matrix4().makeRotationZ(.27),rot=new Matrix4().makeRotationY(1.33)
  const inv=rot.clone().invert(),com=new Vector3(.1,.25,.18)
  const wave=(x:number,z:number)=>.58*Math.sin(x+z*.3)+.32*Math.cos(1.46*z)
  const a=hull.evaluate(m,com,wave,unit)
  const f=a.force.clone().applyMatrix4(rot),t=a.torque.clone().applyMatrix4(rot)
  const c=a.wetCentroid.clone().applyMatrix4(rot),v=a.volume,area=a.wetArea
  const b=hull.evaluate(m.premultiply(rot),com.applyMatrix4(rot),(x,z)=>{
    const p=new Vector3(x,0,z).applyMatrix4(inv)
    return wave(p.x,p.z)
  },unit)
  vector(b.force,f)
  vector(b.torque,t)
  vector(b.wetCentroid,c)
  near(b.volume,v)
  near(b.wetArea,area)
})

test('reject bad meshes, transforms, water heights and fluid parameters',()=>{
  for(const g of [new BufferGeometry(),new PlaneGeometry(2,2,2,2),new BoxGeometry(-1,1,1)]){
    assert.throws(()=>createHydrostatics(g),RangeError)
  }
  const g=new BoxGeometry()
  g.index!.setX(0,999)
  assert.throws(()=>createHydrostatics(g),RangeError)
  const hull=createHydrostatics(new BoxGeometry())
  assert.throws(()=>hull.evaluate(new Matrix4().makeScale(0,1,1),zero,flat),RangeError)
  assert.throws(()=>hull.evaluate(new Matrix4().makePerspective(-1,1,1,-1,1,30),zero,flat),RangeError)
  assert.throws(()=>hull.evaluate(identity,zero,()=>NaN),RangeError)
  assert.throws(()=>hull.evaluate(identity,new Vector3(0,0,Infinity),flat),RangeError)
  assert.throws(()=>hull.evaluate(identity,zero,flat,{density:0}),RangeError)
  assert.throws(()=>hull.evaluate(identity,zero,flat,{gravity:-1}),RangeError)
  const r=hull.evaluate(identity,zero,flat,{gravity:0})
  near(r.volume,.5)
  vector(r.force,zero)
})
