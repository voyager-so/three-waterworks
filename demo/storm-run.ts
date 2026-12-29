import {Color,FrontSide,Vector3,type Scene,type Node} from 'three/webgpu'
import {cameraPosition,mix,positionWorld,texture,uniform,varying,vec3,wgslFn} from 'three/tsl'
import {bluewaterPreset,createBluewater,createInteractionField,createSpectralProbe} from '../src'
import {frothTexture} from '../src/spectral/froth'
import {createRain} from '../src/rain'
import {createSpray} from '../src/spray'
import {createLaunch} from './assets-launch'
import {createLighthouse} from './lighthouse'
import {createLighthouseBeam} from './lighthouse-beam'
import {rockBatch,shape} from './materials/bay-rock'
import {loadShore} from './materials/bay-maps'
import {weatherSkies} from './panorama'
import {createPilot} from './pilot'
import type {OceanSettings} from './ocean-settings'
import type {Runtime} from './runtime'

// The inbound leg passes between the reef and a low outer breakwater.
// Tangent velocity keeps a handover to the helm continuous.
export function harbourRun(time:number){
  const rate=.086,a=rate*time-.98
  return {x:45-33*Math.cos(a),z:-64*Math.sin(a),vx:33*rate*Math.sin(a),vz:-64*rate*Math.cos(a)}
}
const reefs=[[-2,0,6.1],[1,6,2.8],[3,14,2.9],[6,28,3.4],[12,41,2.8],
  [31,40,3.6],[25,27,3],[23,19,2.1],[24,10,4.2],[27,-7,5.8],
  [4,-24,4.7],[10,-42,3.5],[39,-48,5.4],[66,-22,4.3],[62,19,4.3]]
export const skerries=reefs.map(([x,z,r])=>({x,z,radius:r*.7}))

function harbour(scene:Scene,rain:ReturnType<typeof createRain>){
  return loadShore((meshes,maps)=>{
    const faces=Array.from({length:18},(_,i)=>{
      const a=2*Math.PI*i/18+.06*Math.sin(i*23)
      const h=.39+1.68*(.5+.5*Math.sin(i*2.47))**2
      return shape(meshes.farCliff,p=>{
        const u=p.x*(1.75+.47*Math.sin(i)),v=p.z*2.6+137+27*Math.sin(2*i)
        const ridge=.81+.27*Math.cos(.12*u+i*7)+.09*Math.sin(.42*u)+.04*Math.sin(1.68*u)
        const taper=Math.max(.02,1-(p.x/21)**2)
        p.y*=ridge*taper
        p.set(39+u*Math.cos(a)-v*Math.sin(a),p.y*h-2.7,u*Math.sin(a)+v*Math.cos(a))
      })
    })
    const stones=reefs.flatMap(([x,z,r],i)=>Array.from({length:6},(_,j)=>{
      const a=2.4*j+1.73*i,w=j?r*.26:r*.57
      return shape(j?meshes.farRock:meshes.rock,p=>{
        const u=p.x*w+r*(j?.76:0),v=p.z*w*(.81+.22*Math.sin(i+2*j))
        const y=w*(p.y*(1.12+.36*Math.cos(a))-.43)
        p.set(x+u*Math.cos(a)-v*Math.sin(a),y-(j?.14:0),z+u*Math.sin(a)+v*Math.cos(a))
      })
    }))
    // Bed the masonry in a continuous stack of granite. Wrap a full
    // turn plus overlap and draw the upper ledge inward under the sill.
    faces.push(shape(meshes.cliff,p=>{
      const a=p.x*.204
      const height=Math.min(2.57,p.y*.72-1.4)
      const r=3.81-.43*height+.16*p.z+.19*Math.sin(a*7)
      p.set(-2+r*Math.cos(a),height,r*Math.sin(a))
    }))
    const land=[rockBatch(faces,maps,0),rockBatch(stones,maps,2)]
    for(const mesh of land){
      mesh.material.colorNode=(mesh.material.colorNode as Node<'vec3'>).mul(vec3(.28,.39,.48))
      mesh.material.colorNode=mix(mesh.material.colorNode,rain.haze(mesh.material.colorNode),.31)
      scene.add(mesh)
    }
    for(const g of [...faces,...stones,...Object.values(meshes)])g?.dispose()
    return ()=>{for(const mesh of land){mesh.removeFromParent();mesh.geometry.dispose();mesh.material.dispose()}}
  })
}

// Measure the distance from the closest ledge at mesh vertices. A
// broken wash line follows the moving surface around exposed rock.
const ledge=wgslFn(`fn stormLedge(p:vec3f)->f32{
  var gap=100.;
  ${reefs.map(([x,z,r])=>`gap=min(gap,distance(p.xz,vec2f(${x}.,${z}.))-${(r*.79).toFixed(3)});`).join('\n')}
  return gap;
}`)
const surf=wgslFn(`fn stormSurf(sea:vec3f,p:vec3f,dist:f32,t:f32,foam:f32,
    tile:texture_2d<f32>,smp:sampler)->vec3f{
  let uv=(p.xz-vec2f(.13,.36)*t)*.23;
  let cells=textureSample(tile,smp,uv);
  let foamlet=textureSample(tile,smp,uv*2.9+cells.xy*.05);
  let lip=dist+.54*sin(t*2.67+dist*1.78+p.x*.75)+2.1*(cells.x-.5)-.91*p.y;
  let wall=1.-smoothstep(.12,2.86,lip);
  let air=wall*(cells.y+.56*foamlet.x-.36*foamlet.z+.19*foamlet.w);
  let color=mix(sea,vec3f(.09,.238,.253),.37*wall);
  return mix(sea,mix(color,vec3f(.49,.61,.66)*(.51+.78*foamlet.y),
    smoothstep(.21,.78,air)),saturate(foam));
}`)

export function createStormRun(scene:Scene,reflections:boolean,water:OceanSettings):Runtime{
  const clock=uniform(0),rain=createRain({wind:[2.6,6.1],capacity:23000})
  // Attenuate close streaks and preserve a finer second layer in the distance.
  const streak=rain.mesh.material
  const range=positionWorld.sub(cameraPosition).length()
  streak.opacityNode=(streak.opacityNode as Node<'float'>).mul(range.smoothstep(1.25,6).mul(.54).add(.22))
  scene.add(rain.mesh)
  const port=harbour(scene,rain),tower=createLighthouse(scene),beam=createLighthouseBeam(scene,5.4)
  const launch=createLaunch('storm',rain)
  const finish=launch.finish.colorNode as Node<'vec3'>
  launch.finish.colorNode=finish.mul(vec3(.61,.69,.73))
  scene.add(launch.boat)
  const pilot=createPilot(harbourRun,skerries,[],101)
  const skies=weatherSkies(true,true)
  const light=new Vector3(-.17,.15,-.98).normalize()
  const pool=createInteractionField({moving:true,size:257,foamHistory:true,style:'storm',swellScale:0})
  const sea=createBluewater(scene,{...bluewaterPreset('storm'),...water,interaction:pool,reflections,
    windSpeed:17.5,fetch:6400,direction:1.33,choppiness:1.71,breakingWaves:true,
    lighting:{environment:skies?.environment,deepColor:new Color(.011,.041,.054),scattering:new Color(.09,.23,.23)}})
  skies?.install(sea.sky)
  const sky=sea.sky.mesh.material
  const clouds=sky.colorNode as Node<'vec3'>
  sky.colorNode=mix(clouds,rain.haze(clouds,true),.19)
  sea.sky.mesh.geometry.scale(16,16,16)
  sea.sky.mesh.renderOrder=1000
  sea.mesh.material.side=FrontSide
  const froth=frothTexture(),tile=texture(froth)
  const dist=varying(ledge({p:positionWorld}) as Node<'float'>)
  sea.mesh.material.colorNode=surf({sea:sea.mesh.material.colorNode!,p:positionWorld,dist,t:clock,foam:sea.foam,tile,smp:tile}) as Node<'vec3'>
  const strikes=reefs.map(([x,z,r])=>({x:x-.23*r,z:z-.79*r,previous:1,next:0}))
  const probe=createSpectralProbe(sea.waves.bands.map(b=>b.spectrum),{maxModes:2048})
  const elevation=(x:number,z:number)=>probe.sample(x,z,clock.value,{modeLimit:512}).height
  const spray=createSpray(clock,{style:'storm',capacity:32768,elevation,swellScale:0})
  scene.add(spray.mesh)
  const boat=()=>pilot.pose??harbourRun(clock.value)
  const heading=()=>pilot.pose?.heading??Math.atan2(boat().vx,boat().vz)
  const floor=(x:number,z:number)=>{
    let y=Math.max(.87,elevation(x,z)+.61)
    for(const [u,v,r] of reefs)y=Math.max(y,1.13*r+1-Math.max(0,Math.hypot(x-u,z-v)-r))
    return y
  }
  let enabled=true
  return {
    ready:Promise.all([port.ready,skies?.ready]).then(()=>{}),
    pilot,rain,boat,heading,elevation,cameraFloor:floor,
    get time(){return clock.value},
    grid:[256,256],transmission:false,reflections,waterSettings:water,
    step(renderer,delta,wake){
      const dt=Math.min(delta,.05)
      pilot.step(renderer,dt)
      clock.value+=dt
      const b=boat()
      pool.follow(renderer,b.x,b.z)
      const input={boat:wake?b:null}
      pool.step(renderer,dt,input)
      spray.step(renderer,dt,input)
      for(const ledge of strikes){
        const {x,z,previous,next}=ledge
        if(Math.hypot(x-b.x,z-b.z)>49)continue
        const h=probe.sample(x,z,clock.value,{modeLimit:128}).height
        if(h>.19&&previous<=.19&&clock.value>=next){
          const force=Math.min(3.4,1.56+.87*(h-previous)/dt)
          spray.splash(x,z,force)
          spray.splash(x+1.07,z+.08,force*.55)
          ledge.next=clock.value+1.54
        }
        ledge.previous=h
      }
    },
    prepare(renderer,_camera,show){
      const t=clock.value
      const {x,z,vx,vz}=boat(),angle=heading(),s=Math.sin(angle),c=Math.cos(angle)
      const h=(u:number,v:number)=>probe.sample(x+s*u+c*v,z+c*u-s*v,t).height
      const bow=h(1.4,0),stern=h(-1.4,0),left=h(0,-.62),right=h(0,.62)
      const y=(bow+stern+left+right)*.25
      launch.boat.position.set(x,y-.064,z)
      launch.boat.rotation.set(-Math.atan2(bow-stern,2.8)-.04,angle,.76*Math.atan2(right-left,1.24),'YXZ')
      launch.update(t,Math.hypot(vx,vz),pilot.pose?.yawRate??.086)
      tower.update(t+.58)
      beam.update(t+.58)
      rain.update(renderer,t)
      sea.sky.update(renderer,t,{style:'storm',direction:light})
      skies?.update(renderer,t,'storm')
      sea.setVessel(x,z,angle,y,4.36,1.52)
      sea.update(renderer,t,{spray:show})
      skies?.key()
      enabled=show
    },
    update(_r,_offset,_show,foam){sea.foam.value=foam;spray.mesh.visible=enabled},
    render(renderer,camera){sea.prepare(renderer,camera);renderer.render(scene,camera)},
    splash(x,z,strength){pool.splash(x,z,strength);spray.splash(x,z,strength)},
    dispose(){
      launch.dispose();rain.dispose();beam.dispose();tower.dispose();port.dispose()
      froth.dispose();spray.dispose();sea.dispose();pool.dispose();skies?.dispose()
    },
  }
}
