import { PerspectiveCamera, WebGPURenderer } from 'three/webgpu'

export function makeTestRenderer(compute:WebGPURenderer['compute']=()=>{}):WebGPURenderer{
  return Object.assign(Object.create(WebGPURenderer.prototype),{
    compute,hasInitialized:()=>true,backend:{isWebGPUBackend:true},
  })
}
export const testRenderer=makeTestRenderer()
export const testCamera=new PerspectiveCamera()
