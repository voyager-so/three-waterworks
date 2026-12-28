import {test} from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,mkdirSync,writeFileSync,rmSync} from 'node:fs'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
// @ts-expect-error The Node CLI is plain JavaScript.
import {buildReel} from '../scripts/reel.mjs'

test('build matched offline wipes, escape captions and reject mismatched runs',t=>{
  const root=mkdtempSync(join(tmpdir(),'water-reel-test-'))
  t.after(()=>rmSync(root,{recursive:true,force:true}))
  const spec=join(root,'review.json')
  const row={name:'A </script><script> caption',tech:'A/B',text:'Foam',before:'a',after:'b',frame:1}
  const manifest={scene:'reef',preset:'scene=reef',viewport:{width:1,height:1},fps:24,ticks:[0,3]}
  const save=(path:string,data:unknown)=>writeFileSync(join(root,path),JSON.stringify(data))
  save('review.json',[row])
  for(const dir of ['a','b']){
    mkdirSync(join(root,dir))
    save(dir+'/capture.json',manifest)
    writeFileSync(join(root,dir,'0001.png'),Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=','base64'))
  }
  const page=buildReel(spec)
  assert.ok(!page.includes(row.name))
  assert.equal(page.split('data:image/png;base64,').length,3)
  assert.equal(page.split('</script>').length,2)
  save('b/capture.json',{...manifest,ticks:[1,3]})
  assert.throws(()=>buildReel(spec),/tick history/)
  save('b/capture.json',{...manifest,preset:'scene=reef&camera=low'})
  assert.throws(()=>buildReel(spec),/camera/)
  save('b/capture.json',manifest)
  save('review.json',[{...row,frame:2}])
  assert.throws(()=>buildReel(spec),/outside capture/)
})
