import {defineConfig} from 'vite'
import {fileURLToPath} from 'node:url'

// The starter is a separate npm project and may not have its local tarball
// yet. Prebundle the Three renderers together so they share three.core.
export default defineConfig({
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
