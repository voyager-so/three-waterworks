import {resolve} from 'node:path'
import {defineConfig} from 'vite'
import shared from '../vite.config.ts'

export default defineConfig({
  root:'site',
  base:'/three-waterworks/',
  resolve:{...shared.resolve,dedupe:['three','react','react-dom','@react-three/fiber']},
  build:{
    target:'es2022',
    outDir:'../dist/site',
    emptyOutDir:true,
    rollupOptions:{input:['index','play/index','learn/index','learn/frame'].map(page=>resolve('site',page+'.html'))},
  },
})
