import { Canvas, context as FiberContext, useFrame, useStore, useThree, type RootState, type RootStore } from '@react-three/fiber'
import { StrictMode, useCallback, useLayoutEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { BoxGeometry, Mesh, Vector3, type Object3DEventMap } from 'three/webgpu'
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { createFloat } from '../src/index.js'
import { Bluewater, Float, Ocean, WaterLightingProvider, createWaterRenderer, useWater } from '../src/react/index.js'

const lighting={sun:{direction:new Vector3(-1,1,-1)}}
const options={sky:false}
const floatOptions={mass:90}
const counts={attached:0,disposed:0,ordering:false,lighting:false,motion:false,spectral:false}
async function floatGLB(){
  const mesh=new Mesh(new BoxGeometry(1,.6,1))
  const bytes=await new GLTFExporter().parseAsync(mesh,{binary:true})
  if(!(bytes instanceof ArrayBuffer))throw Error('Expected GLB bytes')
  const url=URL.createObjectURL(new File([bytes],'hull.glb',{type:'model/gltf-binary'}))
  try{
    const {scene}=await new GLTFLoader().loadAsync(url)
    const body=createFloat(scene)
    const points=body.worldPontoons().map(p=>p.toArray())
    scene.position.y=.5
    body.step(.05,()=>({height:0}))
    return {points,y:scene.position.y}
  }finally{
    URL.revokeObjectURL(url)
    mesh.geometry.dispose()
  }
}
Object.assign(window,{counts,floatGLB})

function observe({camera}:RootState){
  camera.position.set(0,3,8)
  camera.lookAt(0,0,0)
}

function ObserveScene(){
  const scene=useThree(state=>state.scene)
  useLayoutEffect(()=>{
    function attached(event:Object3DEventMap['childadded']){
      if(!(event.child instanceof Mesh))return
      const material=event.child.material
      if(Array.isArray(material))return
      counts.attached++
      material.addEventListener('dispose',()=>counts.disposed++)
    }
    scene.addEventListener('childadded',attached)
    return ()=>scene.removeEventListener('childadded',attached)
  },[scene])
  return null
}

function ObserveWater(){
  const context=useWater()
  useFrame(({scene},dt)=>{
    if(context?.kind==='bluewater'){
      const float=scene.getObjectByName('spectral cargo')?.parent
      if(float&&float.position.y<.75)counts.spectral=true
    }
    if(context?.kind!=='ocean')return
    counts.lighting=context.lighting===lighting
    counts.ordering ||= dt>0&&context.water.time>0
    const body=scene.getObjectByName('cargo')
    if(body?.parent&&Math.abs(body.parent.position.y-.4)>.015)counts.motion=true
  })
  return null
}

function StoreBridge({ready}:{ready:(store:RootStore)=>void}){
  const store=useStore()
  useLayoutEffect(()=>ready(store),[ready,store])
  return null
}

function Fixture(){
  const [mounted,setMounted]=useState(true)
  const [store,setStore]=useState<RootStore|null>(null)
  const [strict,setStrict]=useState(false)
  const [spectral,setSpectral]=useState(false)
  const remember=useCallback((store:RootStore)=>setStore(()=>store),[])
  return <>
    <button onClick={()=>setMounted(!mounted)}>Toggle water</button>
    <button onClick={()=>setSpectral(!spectral)}>Toggle spectral</button>
    <button onClick={()=>setStrict(!strict)}>Toggle StrictMode replay</button>
    {strict&&store&&<FiberContext.Provider value={store}>
      <Ocean quality="low" options={options} />
    </FiberContext.Provider>}
    <Canvas gl={createWaterRenderer} onCreated={observe}>
      <StrictMode>
        <ObserveScene />
        <StoreBridge ready={remember} />
        <WaterLightingProvider lighting={lighting}>
          {spectral&&<Bluewater quality="low">
            <Float position={[0,.8,0]} options={floatOptions}>
              <mesh name="spectral cargo"><boxGeometry /><meshBasicMaterial color="orange" /></mesh>
            </Float>
            <ObserveWater />
          </Bluewater>}
          {mounted&&<Ocean quality="low" options={options}>
            <Float position={[0,.4,0]} options={floatOptions}>
              <mesh name="cargo"><boxGeometry /><meshBasicMaterial color="orange" /></mesh>
            </Float>
            <ObserveWater />
          </Ocean>}
        </WaterLightingProvider>
      </StrictMode>
    </Canvas>
  </>
}
createRoot(document.getElementById('root')!).render(<StrictMode><Fixture /></StrictMode>)
