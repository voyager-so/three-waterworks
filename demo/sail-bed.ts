import {RepeatWrapping,SRGBColorSpace,TextureLoader,Matrix4,type MeshBasicNodeMaterial,type Node} from 'three/webgpu'
import {cameraPosition,positionWorld,texture,uniform,varying,wgsl,wgslFn} from 'three/tsl'
import {swellWGSL} from '../src/waves'

// The shoal extends past the edge of the viewport, especially when
// looking down over the transom. Trace that long path in world space.
// Intersect the same ray with the underwater body in the moving frame.
const slope=wgslFn(`fn shoalSlope(p:vec2f,t:f32)->vec2f{
  var swell=vec3f(0.);
  ${swellWGSL('reef')}
  return swell.yz;
}`)
// Ellipsoid intersections approximate the rounded bilge and the
// elliptical foil sections of sloop-yard. Unlike a viewport lookup,
// these can refract the silhouette into previously empty pixels.
const body=wgsl(`
fn foilHit(p:vec3f,d:vec3f,center:vec3f,radius:vec3f)->f32{
  let v=d/radius;
  let q=(p-center)/radius;
  let a=dot(v,v);
  let b=dot(v,q);
  let delta=b*b-a*(dot(q,q)-1.);
  let root=sqrt(max(0.,delta));
  return select(20.,max(0.,(-b-root)/a),delta>0.&&root>b);
}`)
const bed=wgslFn(`fn shoalLight(p:vec3f,eye:vec3f,s:vec2f,t:f32,boat:mat4x4f,sea:vec3f,map:texture_2d<f32>,smp:sampler)->vec3f{
  let view=normalize(eye-p);
  let n=cross(dpdy(p),dpdx(p));
  let detail=waterNoiseGrad(p.xz*2.8+vec2f(t*.7,-t)).yz;
  let gradient=.72*s-.15*n.xz*sign(n.y)/max(1.e-8,abs(n.y))+.042*detail;
  let normal=normalize(vec3f(-gradient.x,1.,-gradient.y));
  let ray=refract(-view,normal,1./1.333);
  let bank=sin(.48*p.x+.28*p.z+cos(.61*p.z))+.41*sin(.83*p.z-.73*p.x);
  let travel=(3.42-.57*bank+p.y)/max(.2,-ray.y);
  let hit=p.xz+ray.xz*travel;
  let gravel=textureSample(map,smp,hit*.31).rgb;
  let stones=textureSample(map,smp,hit.yx*.054).rgb;
  let visibility=smoothstep(.13,.56,view.y)*smoothstep(.05,.61,dot(normal,view))
    *(1.-smoothstep(17.,28.,length(hit)));
  let beer=exp(-vec3f(.57,.35,.39)*travel);
  let sand=gravel*(stones*4.+.21);
  var color=sea+visibility*beer*sand;
  let local=(boat*vec4f(p,1.)).xyz;
  if(abs(local.x)<2.8&&abs(local.z)<5.){
    let d=(boat*vec4f(ray,0.)).xyz;
    // Clip the stern at the square transom.
    let bilge=foilHit(local,d,vec3f(0.,.085,-.45),vec3f(.953,.464,3.57));
    let hull=select(20.,bilge,local.z+bilge*d.z>=-3.5);
    let fin=foilHit(local,d,vec3f(0.,-.81,-.31),vec3f(.084,.81,.39));
    let bulb=foilHit(local,d,vec3f(0.,-1.48,-.41),vec3f(.168,.097,.65));
    let blade=foilHit(local,d,vec3f(0.,-.36,-3.59),vec3f(.049,.62,.155));
    let dist=min(min(hull,blade),min(fin,bulb));
    if(dist<4.){
      let q=local+d*dist;
      let skin=mix(vec3f(.018,.034,.046),vec3f(.18,.029,.016),smoothstep(-.18,-.025,q.y));
      let keel=select(vec3f(.024,.057,.069),vec3f(.25,.34,.31),dist==blade);
      let pigment=select(keel,skin,dist==hull);
      let light=.71+.19*sin(17.*q.z+9.*q.y+2.*t+detail.x);
      let attenuation=exp(-vec3f(1.16,.61,.51)*dist);
      let cover=smoothstep(.06,.42,dot(normal,view));
      color=sea*(1.-.61*cover)+pigment*light*cover*attenuation;
    }
  }
  return color;
}`,[body])

export function sailBed(material:MeshBasicNodeMaterial,scale:number){
  const t=uniform(0),boat=uniform(new Matrix4())
  const url=new URL('./assets/bay-pebbles.webp',import.meta.url)
  const map=new TextureLoader().load(url.href)
  map.colorSpace=SRGBColorSpace
  map.wrapS=map.wrapT=RepeatWrapping
  const image=texture(map)
  const swell=slope(positionWorld.xz,t) as Node<'vec2'>
  material.colorNode=bed(positionWorld,cameraPosition,varying(swell.mul(scale)),t,boat,material.colorNode!,image,image) as Node<'vec3'>
  return {
    update(time:number,pose:Matrix4){
      t.value=time
      boat.value.copy(pose).invert()
    },
    dispose(){map.dispose()},
  }
}
