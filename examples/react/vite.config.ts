import { defineConfig } from 'vite'

export default defineConfig({
  resolve: { dedupe: ['three', 'react', 'react-dom', '@react-three/fiber'] },
  optimizeDeps: { include: ['three', 'three/webgpu', 'three/tsl'] },
})
