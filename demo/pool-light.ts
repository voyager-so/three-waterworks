import {
  HalfFloatType, LinearFilter, LinearMipmapLinearFilter, StorageBufferAttribute,
  StorageTexture, type Node, type WebGPURenderer,
} from 'three/webgpu'
import {
  Fn, If, atomicAdd, atomicExchange, float, floor, fract, instanceIndex,
  storage, texture, textureStore, uint, uniform, uvec2, vec2, vec4, wgsl, wgslFn,
} from 'three/tsl'

/** Short ripples shared by the water normal and the sunlight projector.
 * p = world XZ in metres, t = seconds, result = height, dh/dx, dh/dz.
 * Small intersecting wave trains with gravity-wave dispersion. */
export const poolRippleWGSL=`
fn poolRipple(p:vec2f,t:f32)->vec3f{
  let kx=vec4f(11.56,-16.76,6.87,24.13);
  let kz=vec4f(7.39,4.28,-19.64,8.58);
  let amp=vec4f(.0022,.00185,.00162,.00145);
  let a=p.x*kx+p.y*kz-t*vec4f(11.60,13.03,14.29,15.85);
  let qx=vec4f(-23.34,8.2,33.51,-30.14);
  let qz=vec4f(-15.29,30.81,-11.02,29.15);
  let tiny=vec4f(.00124,.00102,.00082,.00053);
  let b=p.x*qx+p.y*qz-t*vec4f(16.54,17.69,18.60,20.28)+vec4f(.72,3.22,1.16,4.63);
  let h=dot(amp,sin(a))+dot(tiny,sin(b));
  let c=amp*cos(a);
  let d=tiny*cos(b);
  return .55*vec3f(h,dot(kx,c)+dot(qx,d),dot(kz,c)+dot(qz,d));
}`

const fixed=4096
const gridX=257,gridZ=385

/** Project sunlight onto a 12 x 18 m basin centered at (0,0,0), bed Y=-1.8.
 * Borrow a row-major 257 x 385 Float32 vec4(height,hx,hz,foam) grid. Index
 * zero is (-6,-9), X varies fastest, spacing 12/256 m, both ends included.
 * Sun mask, if present, defines WGSL fn cisternSun(p:vec3f)->f32 at the entry
 * point on the water. Lower resolutions are useful for probes or previews.
 * Receiver power is relative to flat horizontal irradiance. It includes the
 * sun mask and projected area (including wall incidence), without absorption.
 * The light() function is for the floor and four walls only, 1 above water. */
export function createPoolLight(field:StorageBufferAttribute,sunMask?:string,resolution:80|160|320|480=480){
  if(field.count!==gridX*gridZ||field.itemSize!==4||!(field.array instanceof Float32Array))
    throw RangeError('Pool light expects 257 × 385 Float32 vec4 samples')
  if(![80,160,320,480].includes(resolution))throw RangeError('Invalid pool light resolution')
  const n=resolution,h=n*1.5,m=n*.075
  const width=n+2*m,height=h+2*m
  const time=uniform(0)
  const water=storage(field,'vec4').toReadOnly()
  const bins=new StorageBufferAttribute(new Uint32Array(width*height),1)
  const energy=storage(bins,'uint').toAtomic()
  const map=new StorageTexture(width,height)
  map.type=HalfFloatType
  map.magFilter=LinearFilter
  map.minFilter=LinearMipmapLinearFilter
  map.generateMipmaps=true

  // Unfold walls into half-resolution strips around the floor. Clamp
  // within each receiver so grazing splats never leak across its edges.
  const atlas=wgsl(`
fn poolAtlas(p:vec3f,side:bool,end:bool)->vec2f{
  let n=${n}.;
  let m=${m}.;
  let floorSize=vec2f(n,1.5*n);
  var offset=vec2f(m);
  var span=floorSize;
  var q=p.xz/vec2f(12.,18.)+.5;
  if(side){
    q=vec2f(-p.y/1.8,q.y);
    offset.x=select(0.,m+n,p.x>0.);
    span=vec2f(m,.75*n);
  }else if(end){
    q=vec2f(q.x,-p.y/1.8);
    offset.y=select(0.,m+1.5*n,p.z>0.);
    span=vec2f(.5*n,m);
  }
  return offset+clamp(q*span,vec2f(.5),span-.501);
}`)
  const entry=wgsl(`
${poolRippleWGSL}
${sunMask??'fn cisternSun(p:vec3f)->f32{return 1.;}'}
fn poolWeights(x:f32)->vec3f{
  return vec3f(.5*(.5-x)*(.5-x),.75-x*x,.5*(.5+x)*(.5+x));
}`)
  const trace=wgslFn(`fn poolTrace(p:vec2f,t:f32,f:vec2f,
    a:vec4f,b:vec4f,c:vec4f,d:vec4f,e:vec4f,g:vec4f,j:vec4f,k:vec4f,l:vec4f)->vec3f{
    // Separable quadratic B-spline, C1 even at cell boundaries.
    let u=poolWeights(f.x);
    let v=poolWeights(f.y);
    let cell=(a*u.x+b*u.y+c*u.z)*v.x+(d*u.x+e*u.y+g*u.z)*v.y+(j*u.x+k*u.y+l*u.z)*v.z;
    let surface=cell.xyz+poolRipple(p,t);
    let point=vec3f(p.x,surface.x,p.y);
    let mask=saturate(cisternSun(point));
    if(mask<=0.){return vec3f(0.);}
    let normal=normalize(vec3f(-surface.y,1.,-surface.z));
    let sun=normalize(vec3f(-.42,.86,-.29));
    let ray=refract(-sun,normal,1./1.333);
    let cosine=saturate(dot(sun,normal));
    let power=mask*(cosine/(normal.y*sun.y))*(1.-pow(1.-cosine,5.))*(1.-.88*saturate(cell.w));
    let delta=vec2f(6.,9.)-p*sign(ray.xz);
    let wall=delta/max(abs(ray.xz),vec2f(1e-7));
    let bed=max(0.,point.y+1.8)/max(-ray.y,1e-6);
    let distance=min(bed,min(wall.x,wall.y));
    let side=wall.x<bed&&wall.x<=wall.y;
    let end=wall.y<bed&&wall.y<wall.x;
    let at=poolAtlas(point+ray*distance,side,end);
    // Each wall texel covers four times the area of one floor texel.
    return vec3f(at-.5,power*select(1.,.25,side||end));
  }`,[atlas,entry])

  const cast=Fn(()=>{
    const i=instanceIndex
    const tile=vec2(float(i.mod(uint(2*n))),float(i.div(uint(2*n))))
    const p=tile.add(.5).mul(6/n).sub(vec2(6,9)).toVar()
    const q=p.add(vec2(6,9)).mul(256/12).toVar()
    const center=floor(q.add(.5)).toVar()
    const cell=(x:number,z:number)=>{
      const col=uint(center.x.add(x).clamp(0,256))
      const row=uint(center.y.add(z).clamp(0,384))
      return water.element(row.mul(uint(gridX)).add(col))
    }
    const photon=(trace(p,time,q.sub(center),
      cell(-1,-1),cell(0,-1),cell(1,-1),
      cell(-1,0),cell(0,0),cell(1,0),
      cell(-1,1),cell(0,1),cell(1,1)) as Node<'vec3'>).toVar()
    If(photon.z.greaterThan(0),()=>{
      const pixel=floor(photon.xy)
      const k=uint(pixel.y.mul(width).add(pixel.x))
      const f=fract(photon.xy)
      const add=(offset:number,weight:Node<'float'>)=>{
        atomicAdd(energy.element(k.add(uint(offset))),uint(weight.mul(photon.z).mul(fixed).add(.5)))
      }
      add(0,f.x.oneMinus().mul(f.y.oneMinus()))
      add(1,f.x.mul(f.y.oneMinus()))
      add(width,f.x.oneMinus().mul(f.y))
      add(width+1,f.x.mul(f.y))
    })
  })().compute(4*n*h).setName('Refract pool sunlight')
  const resolve=Fn(()=>{
    const i=instanceIndex
    const value=float(atomicExchange(energy.element(i),uint(0))).div(4*fixed)
    textureStore(map,uvec2(i.mod(uint(width)),i.div(uint(width))),vec4(value)).toWriteOnly()
  })().compute(width*height).setName('Resolve pool irradiance')
  const passes=[cast,resolve]
  const lookup=wgslFn(`fn poolLookup(p:vec3f)->vec2f{
    let d=abs(vec3f(6.,-1.8,9.)-vec3f(abs(p.x),p.y,abs(p.z)));
    let side=d.x<d.y&&d.x<=d.z;
    let end=d.z<d.y&&d.z<d.x;
    return poolAtlas(p,side,end)/vec2f(${width}.,${height}.);
  }`,[atlas])
  let disposed=false
  return {
    light(p:Node<'vec3'>){
      const uv=lookup(p) as Node<'vec2'>
      return p.y.greaterThan(0).select(float(1),texture(map,uv).x)
    },
    update(renderer:WebGPURenderer,t:number){
      if(disposed)throw Error('Pool light disposed')
      if(!Number.isFinite(t))throw RangeError('Invalid pool light time')
      time.value=t
      renderer.compute(passes)
    },
    dispose(){
      if(disposed)return
      disposed=true
      cast.dispose()
      resolve.dispose()
      bins.dispose()
      map.dispose()
    },
  }
}
