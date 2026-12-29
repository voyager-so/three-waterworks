import { wgsl, wgslFn } from 'three/tsl'
import { selfWeight, stepSeconds, type Triple } from './model.js'
import type { LocalSolid } from './solids.js'

// Return the outward unit normal and signed clearance together. Projection
// can start inside a face after prediction. Choose a nearest face there,
// breaking ties consistently. An exterior corner uses its radial normal.
const distanceCode=`
fn tankBlock(p:vec3f,lo:vec3f,hi:vec3f)->vec4f{
  let delta=p-clamp(p,lo,hi);
  let d=length(delta);
  if(d>1e-8){return vec4f(delta/d,d);}
  let near=min(p-lo,hi-p);
  let signOut=select(vec3f(-1.),vec3f(1.),p-lo>hi-p);
  if(near.x<=min(near.y,near.z)){return vec4f(signOut.x,0.,0.,-near.x);}
  if(near.y<=near.z){return vec4f(0.,signOut.y,0.,-near.y);}
  return vec4f(0.,0.,signOut.z,-near.z);
}
fn tankRound(p:vec3f,a:vec3f,b:vec3f,r:f32)->vec4f{
  let axis=b-a;
  let delta=p-a-axis*saturate(dot(p-a,axis)/max(dot(axis,axis),1e-18));
  let d=length(delta);
  return vec4f(select(vec3f(0.,1.,0.),delta/max(d,1e-8),d>1e-8),d-r);
}
`


// Immutable bounds specialize the shader once. Custom positions are solved
// relative to the box centre, so moving the entire box leaves the kernels
// unchanged. Only the acceleration needs to change between substeps.
export function tankKernels(half?:Triple,spacing=.11,solids:readonly LocalSolid[]=[],headroom=0){
  // Each node receives the same short list of immutable local distances.
  // No new storage bindings or per-neighbour loops in the solver.
  const visit=(point:string,body:string)=>solids.map(({a,b,radius})=>{
    const args=point+',vec3f('+a.join(',')+'),vec3f('+b.join(',')+')'
    const hit=radius?'tankRound('+args+','+radius+')':'tankBlock('+args+')'
    return `{let hit=${hit};${body}}`
  }).join('\n  ')
  const distance=solids.length?[wgsl(distanceCode)]:[]
  const extent=half?'vec3f('+half.join(',')+')':'vec3f(3.,2.,2.)'
  const lower=half?'-'+extent:'vec3f(-3.,0.,-2.)'
  const upper=half&&headroom?extent+'+vec3f(0.,'+headroom+',0.)':half?extent:'vec3f(3.,4.,2.)'
  const offset=half?extent:'vec3f(3.,0.,2.)'
  const center=half?'vec3f(0.)':'vec3f(0.,2.,0.)'
  const narrow=half?.some(h=>h<2*spacing)

  // Uniform grid of width 2s, the support of the kernel. IDs in each cell
  // are stored one-based so the zero-filled heads denote empty chains.
  const cell = wgslFn(`fn tankCell(p:vec3f,grid:vec3f)->u32{
  let xyz=vec3u((p+${offset})/(2.*grid.x))+1u;
  return xyz.x+u32(grid.y)*(xyz.y+u32(grid.z)*xyz.z);
}`)
  const adjacent = wgslFn(`fn adjacentTankCell(base:u32,j:i32,grid:vec3f)->u32{
  return u32(i32(base)+(j%3-1)+i32(grid.y)*((j/3)%3-1+i32(grid.z)*(j/9-1)));
}`)

  const shared = wgsl(`
  const tankDt=${stepSeconds};
  const tankWeight=${selfWeight};
fn bounded(p:vec3f,s:f32,ball:vec4f)->vec3f{
  var q=p;
  let r=ball.w+.5*s;
  if(ball.w>0.){
    let offset=p-ball.xyz;
    let d=length(offset);
    if(d<r){q=ball.xyz+r*select(vec3f(0.,1.,0.),offset/max(d,1e-6),d>1e-6);}
  }
  ${solids.length?`q=clamp(q,${lower}+.5*s,${upper}-.5*s);
  ${visit('q','q+=hit.xyz*max(0.,.5*s-hit.w);')}`:''}
  return clamp(q,${lower}+.5*s,${upper}-.5*s);
}
fn limited(v:vec3f,cap:f32)->vec3f{
  return v*min(1.,cap/max(1e-6,length(v)));
}
`,distance)

  const predict = wgslFn(`fn tankPredict(p:vec4f,v:vec4f,s:f32,ball:vec4f,dv:vec3f)->vec4f{
  let u=v.xyz+dv;
  return vec4f(bounded(p.xyz+u*tankDt,s,ball),p.w);
}`,[shared])

  // Compact support kernel and radial derivative divided by r. Using the
  // derivative of the same normalized kernel avoids mixed units in lambda.
  const contribution = wgslFn(`fn tankPair(d:vec3f)->vec4f{
  let r=length(d);
  let f=max(0.,1.-.5*r);
  let w=tankWeight*f*f*f;
  return vec4f(-5.*w*d,w*f*(1.+2.*r));
}`,[shared])

  // Half-space integral of the kernel at distance d. Calibrate to the
  // missing first lattice layer at d=.5, avoiding artificial wall suction.
  const walls=wgsl(`
fn tankCap(d:f32)->vec2f{
  let u=max(0.,2.-d);
  let w=.717*u*u*u*u*u/512.;
  return vec2f(u*(3.*d*d+6.*d+4.),-6.*(4.*d*d+5.*d+2.))*w;
}
fn tankWalls(p:vec3f,s:f32,ball:vec4f)->vec4f{
  let u=p-${center};
  let d=(${extent}-abs(u))/s;
  let a=tankCap(d.x);
  let b=tankCap(d.y);
  let c=tankCap(d.z);
  var wall=vec4f(-sign(u)*vec3f(a.y,b.y,c.y),a.x+b.x+c.x);
  ${narrow?`
  // A thin axis can put both opposite walls inside kernel support.
  let farSide=(${extent}+abs(u))/s;
  let e=tankCap(farSide.x);
  let f=tankCap(farSide.y);
  let g=tankCap(farSide.z);
  wall+=vec4f(sign(u)*vec3f(e.y,f.y,g.y),e.x+f.x+g.x);`:''}
  if(ball.w>0.){
    let delta=p-ball.xyz;
    let r=length(delta);
    let hit=tankCap((r-ball.w)/s);
    wall+=vec4f(delta*(hit.y/max(1e-6,r)),hit.x);
  }
  ${visit('p','if(hit.w<2.*s){let cap=tankCap(max(0.,hit.w)/s);wall+=vec4f(hit.xyz*cap.y,cap.x);}')}
  return wall;
}
`,distance)

  // Constraint is unilateral so isolated spray remains ballistic. The
  // final density estimate accompanies each particle in its fourth lane.
  const pressure = wgslFn(`fn tankPressure(p:vec3f,s:f32,ball:vec4f,sum:vec4f,g2:f32)->vec2f{
  let wall=tankWalls(p,s,ball);
  let total=sum+wall;
  let lambda=-max(0.,total.w-1.)/(dot(total.xyz,total.xyz)+g2+.018);
  return vec2f(lambda,total.w);
}`,[walls])

  // A one-layer axis may clamp *both* halves of a separation impulse
  // back onto the same point. Only choose axes that admit two centres.
  // An all-single-layer domain has just one possible lattice site.
  const free=[0,1,2].filter(i=>!half||half[i]>=spacing*(1-1e-9))
  const separation=free.length===1?free[0]+'u':free.length===2?
    'select('+free[0]+'u,'+free[1]+'u,(i+j)%2u==1u)':'(i+j)%3u'
  const correction = wgslFn(`fn tankCorrection(d:vec3f,pair:vec4f,l:f32,i:u32,j:u32)->vec3f{
  // A contact projection can collapse a pair onto exactly the same point.
  // Choose an axis symmetrically and a sign antisymmetrically so the pair
  // separates without adding net momentum. Exclude the self interaction.
  if(i!=j && dot(d,d)<1e-10){
    var axis=vec3f(0.);
    axis[${separation}]=select(-.12,.12,i<j);
    return axis;
  }
  // Gentle anti-clumping for nearly isolated pairs below rest separation.
  let r=length(d);
  return pair.xyz*l+d*(.19*max(0.,.77-r)/max(r,.01));
}`)

  const project = wgslFn(`fn tankProject(p:vec3f,delta:vec3f,s:f32,ball:vec4f,info:vec2f)->vec4f{
  let shift=delta+info.x*tankWalls(p,s,ball).xyz;
  return vec4f(bounded(p+s*limited(.61*shift,.21),s,ball),info.y);
}`,[shared,walls])

  const resolve = wgslFn(`fn tankResolve(p:vec3f,old:vec3f,s:f32,ball:vec4f,wallSpeed:vec3f,blend:vec3f)->vec4f{
  var v=(p-old+.043*blend)/tankDt;
  let tol=.5*s+.0001;
  if(ball.w>0.){
    let d=p-ball.xyz;
    let r=length(d);
    if(r<=ball.w+tol){
      let n=d/max(r,1e-6);
      v-=n*min(0.,dot(v-wallSpeed,n));
    }
  }
  ${visit('p','if(hit.w<=tol){v-=hit.xyz*min(0.,dot(v,hit.xyz));}')}
  let lower=p<=${lower}+tol;
  let upper=p>=${upper}-tol;
  v=select(v,max(v,vec3f(0.)),lower);
  v=select(v,min(v,vec3f(0.)),upper);
  return vec4f(limited(v,min(12.,.87*s/tankDt)),0.);
}`,[shared])

  // Passive entrainment tracer. The last Jacobi sweep has already gathered
  // relative displacement moments. Turn their variance into a local Froude
  // number so coherent translation, even ballistic flight, creates no bubbles.
  const entrain = wgslFn(`fn tankAir(
  p:vec3f,s:f32,ball:vec4f,rho:f32,stats:vec4f,mean:vec3f,old:f32,diffusion:f32,rise:f32,gravity:f32
)->f32{
  let gradient=stats.xyz+tankWalls(p,s,ball).xyz;
  let exposure=max(smoothstep(.15,.44,length(gradient)),1.-smoothstep(.64,.94,rho));
  let variance=max(0.,stats.w-dot(mean,mean));
  let froude=sqrt(variance/(gravity*s))/tankDt;
  let source=exposure*smoothstep(.26,.97,froude)*(1.+.38*smoothstep(.45,2.15,rise));
  // Exchange a little tracer with neighbours, then dissolve faster in
  // submerged water. Saturating birth is bounded even during strong shocks.
  let carry=saturate(old+.045*diffusion)*exp(-tankDt/(.45+.72*exposure));
  return saturate(1.-(1.-carry)*exp(-tankDt*29.*source));
}`,[shared,walls])
  // Only linked by the optional reaction meter. Attribute the same
  // limited projection to the ball as in tankProject. Wall clamping is
  // separate: sphere clearance is at least one whole lattice spacing.
  const push=wgsl(`
fn spherePush(q:vec3f,s:f32,ball:vec4f)->vec3f{
  let delta=q-ball.xyz;
  let r=length(delta);
  let n=select(vec3f(0.,1.,0.),delta/max(1e-6,r),r>1e-6);
  return n*max(0.,ball.w+.5*s-r);
}`,[shared])
  const predictionKick=wgslFn(`fn predictionKick(p:vec3f,v:vec3f,s:f32,ball:vec4f,dv:vec3f)->vec3f{
  return spherePush(p+(v+dv)*tankDt,s,ball)/tankDt;
}`,[push])
  const pressureKick=wgslFn(`fn pressureKick(p:vec3f,delta:vec3f,s:f32,ball:vec4f,lambda:f32)->vec3f{
  let offset=p-ball.xyz;
  let r=length(offset);
  if(r>=ball.w+2.*s){return vec3f(0.);}
  let gradient=offset*(tankCap((r-ball.w)/s).y/max(1e-6,r));
  let shift=.61*(delta+lambda*tankWalls(p,s,ball).xyz);
  let limiter=min(1.,.21/max(1e-6,length(shift)));
  let q=p+s*shift*limiter;
  return (spherePush(q,s,ball)+s*limiter*.61*lambda*gradient)/tankDt;
}`,[push,walls])
  const velocityKick=wgslFn(`fn velocityKick(p:vec3f,old:vec3f,s:f32,ball:vec4f,wallSpeed:vec3f,blend:vec3f)->vec3f{
  let delta=p-ball.xyz;
  let r=length(delta);
  if(r>ball.w+.5*s+.0001){return vec3f(0.);}
  let n=delta/max(r,1e-6);
  let v=(p-old+.043*blend)/tankDt;
  return -n*min(0.,dot(v-wallSpeed,n));
}`,[shared])
  return {shared,adjacent,cell,contribution,correction,entrain,predict,pressure,project,resolve,
    predictionKick,pressureKick,velocityKick}
}
