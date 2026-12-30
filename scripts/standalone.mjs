// Package our single-entry Vite build for local offline review. Fail when a
// future asset or dynamic chunk would silently make the file non-portable.
import { readFile, readdir, writeFile } from 'node:fs/promises'
import assert from 'node:assert/strict'
import {build} from 'vite'

// Only the single-file build needs to create the worker from an embedded script.
const inlineWorker={find:/^\.\/(terrain|surf|download)-worker\?worker$/,replacement:'./$1-worker?worker&inline'}
await build({base:'./',resolve:{alias:[inlineWorker]},build:{
  assetsInlineLimit:2000000,
  rolldownOptions:{output:{codeSplitting:false}},
}})

const assets=await readdir('dist/assets')
const js=assets.filter(name=>name.endsWith('.js'))
const css=assets.filter(name=>name.endsWith('.css'))
assert.ok(js.length===1 && css.length===1 && assets.length===2,'Expected one JS module and one stylesheet')
const read=path=>readFile(path,'utf8')
const script=await read('dist/assets/'+js[0])
const styles=await read('dist/assets/'+css[0])
const notices=await Promise.all(['LICENSE-MIT','node_modules/three/LICENSE'].map(read))
const html=(await read('dist/index.html'))
  .replace(/<script type="module"[^>]+><\/script>/,()=>'<script type="module">'+script.replace(/<\/script/gi,'<\\/script')+'</script>')
  .replace(/<link rel="stylesheet"[^>]+>/,()=>'<style>'+styles+'</style>')
  .replace('</body>',()=>'<!-- three-waterworks and Three.js licenses\n'+notices.join('\n')+'-->\n</body>')
assert.ok(html.length>script.length && !html.includes('src="./assets/'))
await writeFile('dist/three-waterworks.html',html)
