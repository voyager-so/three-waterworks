import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'

const three=(name:string)=>`import('three/webgpu').${name}`
const api=(name:string)=>`import('three-waterworks').${name}`
const fromFactory=(name:string)=>`ReturnType<typeof ${api(name)}>`
const ocean=fromFactory('createOcean'),river=api('RiverField'),particle=fromFactory('createParticleField')
const grid=`Pick<${api('RiverOptions')}, 'width' | 'height' | 'dx'>`

// Scene and engine objects supplied by the host, plus per-snippet values
// supplied by earlier examples in the guide. All library types use its entry point.
const host={
  renderer:three('WebGPURenderer'),scene:three('Scene'),camera:three('PerspectiveCamera'),
  boat:three('Object3D'),dt:'number',
}
const context:Record<string,Record<string,string>>={
  'BUOYANCY.md:1':{gltf:`{ scene: ${three('Object3D')} }`},
  'BUOYANCY.md:2':{ocean,boat:fromFactory('createFloat'),fixedDt:'number',
    rapierBody:`{ linvel(): ${api('BuoyancyVector')}; angvel(): ${api('BuoyancyVector')};
      applyImpulseAtPoint(impulse: ${api('BuoyancyVector')}, point: ${api('BuoyancyVector')}, wakeUp: boolean): void }`},
  'BUOYANCY.md:4':{ocean,shoreline:api('Shoreline'),acceptSamples:`(time: number, water: ${api('SurfaceSample')}[]) => void`},
  'BUOYANCY.md:5':{ocean,proxy:three('Mesh'),localCentreOfMass:three('Vector3'),
    applyForceAtCentre:`(force: ${api('BuoyancyVector')}) => void`,applyWorldTorque:`(torque: ${api('BuoyancyVector')}) => void`},
  'BUOYANCY.md:6':{lines:api('HullSections'),hull:three('Object3D'),x:'number',z:'number',vx:'number',vz:'number'},
  'COAST.md:1':{beachAndRocks:api('CoastTerrain')},
  'COAST.md:2':{coast:fromFactory('createCoast'),beachMaterial:three('MeshStandardNodeMaterial')},
  'COAST.md:3':{coast:fromFactory('createCoast')},
  'DIVE.md:2':{sea:ocean,caustics:fromFactory('createCaustics'),createDivePass:`typeof ${api('createDivePass')}`},
  'GAMEPLAY.md:2':{terrain:three('Object3D')},
  'HELM.md:1':{hull:three('Object3D')},
  'ICE.md:1':{ocean},
  'MESH-BED.md:1':{levelCollision:three('Object3D')},
  'MESH-BED.md:2':{wallGroup:three('Object3D'),grid,bed:'Float32Array'},
  'PADDLE.md:1':{ocean,blade:three('Object3D'),hull:api('BoatState')},
  'PARTICLE-REACTION.md:1':{ballMesh:three('Mesh'),surface:fromFactory('createParticleRenderer')},
  'PARTICLE-REACTION.md:2':{field:particle,rigidBody:'{ applyCentralImpulse(x: number, y: number, z: number): void }',
    reportReadbackError:'(error: unknown) => void'},
  'PARTICLES.md:1':{ball:three('Object3D')},
  'PARTICLES.md:3':{field:particle},
  'PARTICLES.md:5':{field:particle,floor:three('MeshBasicNodeMaterial'),ambient:three("Node<'vec3'>"),direct:three("Node<'vec3'>"),
    domain:api('TankBox'),surface:fromFactory('createParticleRenderer'),sun:three('Vector3')},
  'PLANKTON.md:1':{boat:api('BoatState')},
  'PLUMES.md:1':{field:river,layout:api('RiverLayout'),elapsedSeconds:'number',foamAmount:'number'},
  'PORT.md:1':{lantern:three('Object3D')},
  'RIVER-QUERIES.md:1':{field:river,width:'number',height:'number',dx:'number',player:three('Object3D')},
  'RIVER.md:3':{river,grid},
  'RIVER.md:4':{field:river},
  'SHOALING.md:2':{level:three('Object3D')},
  'SHOALING.md:3':{seabed:three('Object3D')},
  'WATERLINE.md:2':{ocean,x:'number',z:'number',hullRadius:'number',margin:'number'},
  'WHEEL-SPRAY.md:1':{field:river,grid,vehicle:three('Object3D'),simulationSeconds:'number',
    signedForwardMetresPerSecond:'number',showSpray:'boolean'},
  'WHEEL-SPRAY.md:2':{river,grid,spray:fromFactory('createWheelSpray'),x:'number',y:'number',z:'number',
    heading:'number',vx:'number',vz:'number',turnRate:'number',speed:'number',time:'number'},
  'downwash.md:2':{pool:api('InteractionField'),t:'number'},
  'flood-spray.md:1':{field:river,town:`{ sunAt(p: ${three("Node<'vec3'>")}): ${three("Node<'float'>")} }`,
    simulationTime:'number',enabled:'boolean'},
}

test('all README and guide TypeScript blocks compile against the public entry point',async()=>{
  const root=resolve(import.meta.dirname,'..')
  const dir=await mkdtemp(join(root,'.doc-snippets-'))
  try{
    const guides=(await readdir(join(root,'docs'))).filter(file=>file.endsWith('.md')).map(file=>'docs/'+file)
    const paths=['README.md','examples/starter/README.md',...guides]
    const seen=new Set<string>()
    let blocks=0
    await writeFile(join(dir,'host.d.ts'),Object.entries(host).map(([name,type])=>`declare const ${name}: ${type}`).join('\n'))
    for(const path of paths){
      const markdown=await readFile(join(root,path),'utf8')
      const snippets=markdown.matchAll(/^```(?:ts|tsx|typescript)[ \t]*\r?\n([\s\S]*?)^```[ \t]*$/gm)
      let index=0
      for(const block of snippets){
        const key=`${path.split('/').at(-1)}:${++index}`
        seen.add(key)
        const declarations=Object.entries(context[key]??{}).map(([name,type])=>`declare const ${name}: ${type}`)
        const line=markdown.slice(0,block.index).split('\n').length
        const filename=path.replaceAll('/','-')+`-line-${line}`+(block[0].startsWith('```tsx')?'.tsx':'.ts')
        await writeFile(join(dir,filename),block[1]+'\nexport {}\n'+declarations.join('\n'))
        blocks++
      }
    }
    assert.ok(blocks>0,'Expected TypeScript snippets')
    assert.deepEqual(Object.keys(context).filter(key=>!seen.has(key)),[],'Remove stale snippet context')
    await writeFile(join(dir,'tsconfig.json'),JSON.stringify({
      extends:'../tsconfig.json',
      compilerOptions:{
        noUnusedLocals:false,noUnusedParameters:false,
        paths:{'three-waterworks':['../src/index.ts'],'three-waterworks/react':['../src/react/index.ts']},
      },
      include:['*.ts','*.tsx'],
    }))
    const result=spawnSync(process.execPath,[join(root,'node_modules/typescript/bin/tsc'),'-p',dir,'--pretty','false'],
      {cwd:root,encoding:'utf8'})
    if(result.error)throw result.error
    assert.equal(result.status,0,result.stdout+result.stderr)
  }finally{
    await rm(dir,{recursive:true,force:true})
  }
})
