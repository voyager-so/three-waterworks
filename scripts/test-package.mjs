// Verify the packed distribution and every standalone example in separate projects.
import { execFileSync } from 'node:child_process'
import { access, readdir, copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { pathToFileURL } from 'node:url'
import { gzipSync } from 'node:zlib'
import assert from 'node:assert/strict'

const [packed,...extra]=process.argv.slice(2)
assert.equal(extra.length,0,'Usage: npm run check:package -- [tarball]')
const {name,version}=JSON.parse(await readFile('package.json','utf8'))
const lock=JSON.parse(await readFile('package-lock.json','utf8'))
const tarName=name+'-'+version+'.tgz'
const project=await mkdtemp(join(tmpdir(),'three-waterworks-consumer-'))
const npm=(args,cwd)=>execFileSync('npm',args,{cwd,stdio:'inherit'})
try{
  const original=await readFile('README.md','utf8')
  if(packed)await copyFile(resolve(packed),join(project,tarName))
  else npm(['pack','--foreground-scripts','--loglevel=error','--pack-destination',project],process.cwd())
  const starter=resolve('examples/starter')
  assert.equal(await readFile('README.md','utf8'),original)
  console.log('Tarball bytes:',(await readFile(join(project,tarName))).length)
  const app=JSON.parse(await readFile(join(starter,'package.json'),'utf8'))
  assert.equal(app.dependencies[name],'file:./'+tarName)
  app.devDependencies['@types/node']=lock.packages['node_modules/@types/node'].version
  await writeFile(join(project,'package.json'),JSON.stringify(app))
  for(const file of ['index.html','main.ts','tsconfig.json']){
    await copyFile(join(starter,file),join(project,file))
  }
  npm(['install','--prefer-offline','--no-audit','--no-fund','--ignore-scripts','--include=dev'],project)
  const pkg=join(project,'node_modules',name)
  const manifest=JSON.parse(await readFile(join(pkg,'package.json'),'utf8'))
  assert.equal(manifest.private,undefined)
  const readme=await readFile(join(pkg,'README.md'),'utf8')
  const root='https://github.com/voyager-so/three-waterworks'
  const raw='https://raw.githubusercontent.com/voyager-so/three-waterworks'
  assert.ok(readme.includes(root+'/blob/v'+version+'/docs/FIRST-SCENES.md'))
  for(const image of ['hero.webp','flume.webp'])assert.ok(readme.includes(raw+'/v'+version+'/media/'+image))
  assert.ok(readme.includes('scenes/?scene=beacon&camera=orbit'))
  assert.ok(!readme.includes(raw+'/main/'))
  for(const [,url] of readme.matchAll(/(?:\]\(|(?:srcset|src|href)=")([^)"\s]+)/g)){
    assert.ok(url.startsWith('https://'),url)
    if(url.startsWith(root+'/')||url.startsWith(raw+'/'))assert.ok(url.includes('/v'+version+'/'),url)
  }
  assert.equal(manifest.name,name)
  assert.equal(manifest.version,version)
  assert.equal(manifest.repository.url,'git+https://github.com/voyager-so/three-waterworks.git')
  assert.equal(manifest.scripts.prepublishOnly,'node scripts/guard-publish.mjs')
  for(const peer of ['react','@react-three/fiber']){
    assert.equal(manifest.peerDependenciesMeta[peer].optional,true)
    await assert.rejects(access(join(project,'node_modules',peer)),{code:'ENOENT'})
  }
  npm(['ls','three'],project)
  assert.deepEqual((await readdir(pkg)).sort(),['LICENSE-APACHE','LICENSE-MIT','README.md','lib','package.json'])
  assert.ok((await readdir(join(pkg,'lib'),{recursive:true,withFileTypes:true})).every(
    f=>f.isDirectory()||(f.isFile()&&/\.(js|d\.ts)$/.test(f.name))))
  for(const filename of ['LICENSE-APACHE','LICENSE-MIT']){
    assert.equal(await readFile(join(pkg,filename),'utf8'),await readFile(filename,'utf8'))
  }
  await writeFile(join(project,'api.ts'),`
    import assert from 'node:assert/strict'
    import { Scene, Mesh, BoxGeometry, type WebGPURenderer } from 'three/webgpu'
    import { vec3 } from 'three/tsl'
    import { Scene as WebGLScene } from 'three'
    import { createOcean as createWebGLOcean, oceanPreset } from 'three-waterworks/webgl'
    import {
      bakeCoastalTerrain, encodeCoastalTerrain, decodeCoastalTerrain, createOcean, createCoast, createBasinField, createBasinSurface, createBluewater,
      createParticleField, createParticleRenderer, createParticleCaustics,
      createRotorSpray, createInteractionField, sampleDownwash, downwashFootprint,
      createHelm, type BasinOptics, type OceanOptions,
    } from 'three-waterworks'

    const glScene=new WebGLScene()
    const glOcean=createWebGLOcean(glScene,oceanPreset('sunset','low'))
    glOcean.update(5)
    assert.ok(Number.isFinite(glOcean.elevation(2,3)))
    glOcean.dispose()
    assert.equal(glScene.children.length,0)

    const scene=new Scene()
    const island=new Mesh(new BoxGeometry(4,2,4))
    const terrain=bakeCoastalTerrain(island,{size:129})
    assert.ok(terrain.waterline[64*129+64]<0)
    const bytes=encodeCoastalTerrain(terrain)
    const loaded=decodeCoastalTerrain(bytes)
    assert.deepEqual(loaded.waterline,terrain.waterline)
    terrain.dispose()
    const options:OceanOptions={...loaded,style:'storm'}
    const ocean=createOcean(scene,options)
    assert.ok(ocean.mesh instanceof Mesh)
    ocean.dispose()
    loaded.dispose()
    island.geometry.dispose()
    const field=createInteractionField({size:129,style:"storm",swellScale:0,downwash:true})
    const pose={x:0,z:1,vx:0,vz:0,height:8}
    field.setDownwash(pose)
    const ring=downwashFootprint(pose,1)
    assert.ok(sampleDownwash(ring,ring.radius,1).airSpeed>0)
    const waves=createBluewater(scene,{size:128,interaction:field})
    const mist=createRotorSpray(scene,waves,{interaction:field})
    mist.dispose()
    field.dispose()
    waves.dispose()
    const basin=createBasinField({columns:17,rows:17})
    const optics:BasinOptics={bedDepth:1.2,receiver:()=>vec3(.3,.7,.8)}
    const surface=createBasinSurface(basin,optics)
    assert.ok(surface.mesh instanceof Mesh)
    surface.dispose()
    basin.dispose()
    const coast=createCoast(scene,()=>-2,{quality:'low',swellScale:0})
    assert.ok(coast.mesh instanceof Mesh)
    coast.dispose()
    assert.equal(scene.children.length,0)
    const tank=createParticleField({spacing:.2,anisotropy:true,gpuBody:{mass:610}})
    assert.equal(tank.gpuBody?.count,3)
    const fluid=createParticleRenderer(tank.positions,{spacing:tank.spacing,ellipsoids:tank.ellipsoids})
    assert.ok(tank.count>1000)
    const rays=createParticleCaustics(tank.positions,{spacing:tank.spacing,min:[-4,0,-2],max:[4,4,2]})
    rays.dispose()
    fluid.dispose()
    tank.dispose()
    const helm=createHelm({x:0,z:0,speed:1,heading:0})
    assert.ok(helm.step({} as WebGPURenderer,.1,{throttle:1,rudder:0}).z>0)
  `)
  await writeFile(join(project,'tsconfig.api.json'),JSON.stringify({compilerOptions:{
    module:'NodeNext',target:'ES2022',strict:true,skipLibCheck:false,types:['node'],
  },include:['api.ts']}))
  execFileSync(join(project,'node_modules/.bin/tsc'),['-p','tsconfig.api.json'],{cwd:project,stdio:'inherit'})
  execFileSync(process.execPath,['api.js'],{cwd:project,stdio:'inherit'})
  npm(['run','build'],project)
  const {build}=await import(pathToFileURL(join(project,'node_modules/vite/dist/node/index.js')).href)
  for(const subpath of ['', '/webgl', '/start']){
    const entry=join(project,'bundle-entry.js')
    await writeFile(entry,`export {${subpath==='/start'?'startOcean':'createOcean'}} from '${name}${subpath}'`)
    const bundle=await build({root:project,configFile:false,logLevel:'silent',build:{
      write:false,lib:{entry,formats:['es']},
      rolldownOptions:{external:['three','three/webgpu','three/tsl']},
    }})
    const chunks=(Array.isArray(bundle)?bundle:[bundle]).flatMap(result=>result.output)
      .filter(item=>item.type==='chunk')
    const modules=chunks.flatMap(chunk=>Object.keys(chunk.modules))
    if(subpath==='/start'){
      const main=chunks.find(chunk=>chunk.isEntry)
      const eager=new Set([main])
      for(const chunk of eager){
        for(const id of chunk.imports){
          const dependency=chunks.find(c=>c.fileName===id)
          assert.ok(dependency,'Unexpected eager dependency '+id)
          eager.add(dependency)
        }
        for(const id of Object.keys(chunk.modules))
          if(id!==main.facadeModuleId)assert.match(id,/\/lib\/(start|webgl\/capabilities)\.js$/)
      }
      assert.ok(main.dynamicImports.length>=2)
      for(const path of ['/lib/index.js','/lib/webgl/index.js']){
        assert.ok(chunks.some(chunk=>!chunk.isEntry&&Object.keys(chunk.modules).some(id=>id.endsWith(path))))
      }
      continue
    }
    assert.equal(modules.some(id=>id.includes('/lib/webgl/')),!!subpath)
    if(subpath){
      assert.ok(chunks.every(chunk=>!chunk.imports.some(id=>id==='three/webgpu'||id==='three/tsl')))
      console.log('Optional WebGL ocean code, with Three external:',chunks.reduce(
        (bytes,chunk)=>bytes+gzipSync(chunk.code).length,0),'bytes gzip')
    }
  }
  for(const example of ['basic','react','boat','coast','lighting']){
    const source=resolve('examples',example)
    const target=join(project,example)
    const manifest=JSON.parse(await readFile(join(source,'package.json'),'utf8'))
    assert.equal(manifest.dependencies[name],'file:./'+tarName)
    await mkdir(target)
    await copyFile(join(project,tarName),join(target,tarName))
    const sourceFiles=example==='react'?['main.tsx','vite.config.ts']:['main.ts']
    for(const entry of ['package.json','index.html','tsconfig.json',...sourceFiles]){
      await copyFile(join(source,entry),join(target,entry))
    }
    npm(['install','--prefer-offline','--no-audit','--no-fund','--ignore-scripts','--include=dev'],target)
    npm(['ls','three'],target)
    npm(['run','build'],target)
  }
  console.log('Verified packed ESM, declarations, shared Three peer and all six example builds.')
} finally {
  await rm(project,{recursive:true,force:true})
}
