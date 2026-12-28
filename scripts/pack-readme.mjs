// npm includes the root README automatically, but the guides and images
// live in the tagged source tree. Keep the checkout's relative links.
import { mkdir, readFile, rename, unlink, writeFile } from 'node:fs/promises'

const {version}=JSON.parse(await readFile('package.json','utf8'))
const repo='https://github.com/voyager-so/three-waterworks'
const raw='https://raw.githubusercontent.com/voyager-so/three-waterworks'
const tag='v'+version
const backup='artifacts/pack-readme.original'
const current=await readFile('README.md','utf8')

function packed(source){
  return source.replaceAll(raw+'/main/',raw+'/'+tag+'/')
    .replace(/(\]\(|(?:srcset|src|href)=")([^)"\s]+)/g,(match,prefix,path)=>{
      if(path.startsWith('https://'))return match
      if(path.startsWith('media/'))return prefix+raw+'/'+tag+'/'+path
      const kind=path==='examples/starter'?'tree':'blob'
      if(path.startsWith('#'))path='README.md'+path
      return prefix+repo+'/'+kind+'/'+tag+'/'+path
    })
}

if(process.argv[2]==='prepare'){
  await mkdir('artifacts',{recursive:true})
  // Refuse concurrent packs and preserve the original on interruption.
  await writeFile(backup,current,{flag:'wx'})
  await writeFile(backup+'.tmp',packed(current))
  await rename(backup+'.tmp','README.md')
}else if(process.argv[2]==='restore'){
  const original=await readFile(backup,'utf8')
  if(current===packed(original))await rename(backup,'README.md')
  else if(current===original)await unlink(backup)
  else throw Error('README.md changed during pack. Recover the original from '+backup)
}else throw Error('Expected prepare or restore')
