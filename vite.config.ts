import {defineConfig} from 'vite'
import {fileURLToPath} from 'node:url'

// The starter is a separate npm project and may not have its local tarball
// yet. Prebundle both Three entry points together to share one TSL stack.
export default defineConfig({
  resolve:{alias:[
    {find:'three-waterworks/react',replacement:fileURLToPath(new URL('./src/react/index.ts',import.meta.url))},
    {find:'three-waterworks',replacement:fileURLToPath(new URL('./src/index.ts',import.meta.url))},
  ]},
  optimizeDeps:{
    entries:['index.html'],
    include:['three/webgpu','three/tsl'],
  },
})
