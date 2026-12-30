import {defineConfig} from 'vite'
import {fileURLToPath} from 'node:url'

// The starter is a separate npm project and may not have its local tarball
// yet. Prebundle the Three renderers together so they share three.core.
export default defineConfig({
  plugins:[{
    name:'preload-renderer',
    // Start the large shared chunk directly from the document. In a
    // standalone build the renderer is already part of the entry.
    transformIndexHtml(_html,{bundle}){
      const renderer=Object.values(bundle??{}).find(chunk=>chunk.type==='chunk'&&chunk.name==='three.webgpu')
      if(!renderer)return
      return [{tag:'link',attrs:{rel:'modulepreload',crossorigin:'',href:'./'+renderer.fileName},injectTo:'head-prepend'}]
    },
  }],
  resolve:{alias:[
    {find:'three-waterworks/start',replacement:fileURLToPath(new URL('./src/start.ts',import.meta.url))},
    {find:'three-waterworks/webgl',replacement:fileURLToPath(new URL('./src/webgl/index.ts',import.meta.url))},
    {find:'three-waterworks/react',replacement:fileURLToPath(new URL('./src/react/index.ts',import.meta.url))},
    {find:'three-waterworks',replacement:fileURLToPath(new URL('./src/index.ts',import.meta.url))},
  ]},
  optimizeDeps:{
    entries:['index.html'],
    include:['three','three/webgpu','three/tsl'],
  },
})
