import {test} from 'node:test'
import assert from 'node:assert/strict'
import {mkdirSync,readFileSync,writeFileSync} from 'node:fs'
import {execFileSync} from 'node:child_process'
import {controls,defaults,decode,encode,names,ranges,tiers,types} from './play/settings.ts'
import {program} from './play/code.ts'

const kinds=Object.keys(types)
const files=Object.fromEntries([...kinds,'world'].map(key=>[key,readFileSync('site/play/scenes/'+key+'.ts','utf8')]))
test('hashes round trip every look and clamp malformed values',()=>{
  for(const kind of kinds)for(const look of names(kind)){
    const s=defaults(kind,look)
    assert.deepEqual(decode(encode(s)),s)
    s.color='#b2cfaf'
    s.quality='high'
    for(const key of controls(kind))s[key]=ranges[key][2]
    assert.deepEqual(decode(encode(s)),s)
  }
  assert.deepEqual(decode('#type=__proto__&look=constructor&quality=very&foam=NaN&height=Infinity&color=red&flow=3'),defaults('ocean'))
  assert.deepEqual(decode('#type=lagoon&height=-77&direction=900&waves=0.411'),{...defaults('lagoon'),height:3,direction:180,waves:.4})
})
test('standalone TypeScript resolves through the package exports',()=>{
  const out='artifacts/site-code'
  mkdirSync(out,{recursive:true})
  const inputs=[]
  for(const type of kinds)for(const [index,quality] of tiers.entries()){
    const s=defaults(type,names(type)[index],quality)
    if(index===1)for(const key of controls(type))s[key]=ranges[key][2]
    const file=out+'/'+type+'-'+quality+'.ts'
    const text=program(files,s,quality)
    if(type==='ocean'&&!index)assert.doesNotMatch(text,/windSpeed":|"fetch":/)
    writeFileSync(file,text)
    inputs.push(file)
  }
  execFileSync('node_modules/.bin/tsc',['--ignoreConfig','--noEmit','--strict','--skipLibCheck','--target','es2022','--module','esnext','--moduleResolution','bundler',...inputs],{stdio:'inherit'})
})
