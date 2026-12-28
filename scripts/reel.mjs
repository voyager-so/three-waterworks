// A local, self-contained review page generated from capture directories.
import {readFileSync,writeFileSync,mkdtempSync,rmSync} from 'node:fs'
import {join,resolve,dirname} from 'node:path'
import {tmpdir} from 'node:os'
import {pathToFileURL} from 'node:url'
import {execFileSync} from 'node:child_process'
import assert from 'node:assert/strict'

function capture(root,dir){
  const path=resolve(root,dir)
  const {scene,preset,ticks,fps,viewport}=JSON.parse(readFileSync(join(path,'capture.json'),'utf8'))
  assert.ok(typeof scene==='string'&&typeof preset==='string','Missing scene or preset')
  assert.ok(Array.isArray(ticks)&&ticks.length>0&&ticks.length<=10000&&ticks.every(Number.isSafeInteger),'Invalid ticks')
  assert.ok(Number.isInteger(fps)&&fps>=1&&fps<=60,'Invalid frame rate')
  const {width,height}=viewport
  const camera=new URLSearchParams(preset).get('camera')
  function png(index,embed=true){
    assert.ok(Number.isInteger(index)&&index>=0&&index<ticks.length,'Frame outside capture')
    const bytes=readFileSync(join(path,String(index).padStart(4,'0')+'.png'))
    assert.ok(bytes.readUInt32BE(0)===0x89504e47&&bytes.readUInt32BE(16)===width&&bytes.readUInt32BE(20)===height,
      'PNG does not match viewport')
    if(embed)return 'data:image/png;base64,'+bytes.toString('base64')
  }
  return {path,scene,camera,ticks,fps,preset,width,height,png,size:width+' × '+height}
}

function movie(c){
  assert.ok(c.width%2===0&&c.height%2===0,'H.264 capture dimensions must be even')
  const tmp=mkdtempSync(join(tmpdir(),'water-reel-'))
  try{
    const file=join(tmp,'movie.mp4')
    execFileSync('ffmpeg',['-nostdin','-v','error','-framerate',String(c.fps),'-i','%04d.png',
      '-frames:v',String(c.ticks.length),'-an','-pix_fmt','yuv420p','-c:v','libx264','-crf','15','-threads','2',
      '-movflags','+faststart',file],{cwd:c.path})
    return 'data:video/mp4;base64,'+readFileSync(file).toString('base64')
  }finally{
    rmSync(tmp,{recursive:true,force:true})
  }
}

export function buildReel(spec){
  const rows=JSON.parse(readFileSync(spec,'utf8')),root=dirname(spec)
  assert.ok(Array.isArray(rows)&&rows.length,'Expected a nonempty array of studies')
  const content=rows.map(row=>{
    const {name,tech,text,note=''}=row
    assert.ok([name,tech,text,note].every(x=>typeof x==='string')&&name,'Expected a name, tech and text')
    const base={name,tech,text,note}
    if(row.clip){
      const c=capture(root,row.clip)
      const frames=c.ticks.length
      const poster=c.png(row.frame??Math.floor(frames/2))
      for(let i=0;i<frames;i++)c.png(i,false)
      return {...base,width:c.width,height:c.height,poster,frames,fps:c.fps,size:c.size,file:movie(c)}
    }
    const l=capture(root,row.before),r=capture(root,row.after)
    for(const key of ['size','scene','camera','fps'])assert.equal(l[key],r[key],'Mismatched '+key)
    const i=row.frame??0
    const before=l.png(i),after=r.png(i)
    assert.deepEqual(l.ticks.slice(0,i+1),r.ticks.slice(0,i+1),'Mismatched tick history')
    return {...base,width:l.width,height:l.height,before,after,size:l.size,a:String(row.a??'Before'),b:String(row.b??'After')}
  })
  const template=readFileSync(new URL('./reel.html',import.meta.url),'utf8')
  return template.replace('/*MANIFEST*/',()=>JSON.stringify(content).replaceAll('<','\\u003c'))
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  const [, ,spec,output]=process.argv
  assert.ok(spec&&output,'Expected manifest.json output.html')
  writeFileSync(output,buildReel(spec),{flag:'wx'})
}
