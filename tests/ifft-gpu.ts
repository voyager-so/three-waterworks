import { StorageBufferAttribute, type WebGPURenderer } from 'three/webgpu'
import { createInverseFFT, type FFTSize } from '../src/spectral/ifft'

/** Verify two packed complex fields independently from the analytic inverse
 * of sparse oblique modes. Check every pixel, including wrap and Nyquist. */
export async function checkInverseFFT(renderer:WebGPURenderer,sizes:FFTSize[]=[128,256,512]){
  const report=[]
  for(const n of sizes){
    let seed=381746
    const rand=()=> (seed=Math.imul(seed,1664525)+1013904223>>>0)/4294967296
    // Start with separate x and y phase ramps, then mix random signed
    // frequencies, Nyquist and DC, with complex amplitudes on both lanes.
    for(const sparse of [true,false]){
      const input=new StorageBufferAttribute(n*n,4)
      const output=sparse?input:new StorageBufferAttribute(n*n,4)
      const modes=sparse?[[3,-5,.8,-.3,0,0],[-11,7,0,0,-.2,1]]:
        [[0,0,1,.1,-.25,.4],[n/2,-n/2,0,.42,-.5,.83],
         ...Array.from({length:15},()=>[Math.floor(n*rand())-n/2,Math.floor(n*rand())-n/2,
           ...Array.from({length:4},()=>rand()-.5)])]
      for(const [kx,ky,...a] of modes){
        const off=4*((ky+n)%n*n+(kx+n)%n)
        for(let j=0;j<4;j++)input.array[off+j]+=a[j]*n*n
      }
      const fft=createInverseFFT(n,input,output)
      try{
        fft.run(renderer)
        const actual=new Float32Array(await renderer.getArrayBufferAsync(output))
        const sine=Float64Array.from({length:n},(_,i)=>Math.sin(i*2*Math.PI/n))
        const cosine=Float64Array.from({length:n},(_,i)=>Math.cos(i*2*Math.PI/n))
        let maxError=0,rmsError=0
        const ref=new Float64Array(4)
        for(let y=0;y<n;y++)for(let x=0;x<n;x++){
          ref.fill(0)
          for(const [kx,ky,ar,ai,br,bi] of modes){
            const i=(kx*x+ky*y)&(n-1)
            const c=cosine[i],s=sine[i]
            ref[0]+=ar*c-ai*s
            ref[1]+=ai*c+ar*s
            ref[2]+=br*c-bi*s
            ref[3]+=bi*c+br*s
          }
          for(let j=0;j<4;j++){
            const v=actual[4*(x+n*y)+j]
            const error=Math.abs(v-ref[j])
            if(!(error<.00001))throw new Error('FFT '+n+' mismatch at '+[x,y,j]+' actual='+v+' expected='+ref[j])
            maxError=Math.max(error,maxError)
            rmsError+=error*error
          }
        }
        report.push({n,inPlace:sparse,maxError,rmsError:Math.sqrt(rmsError/actual.length)})
      }finally{
        fft.dispose()
        input.dispose()
        if(output!==input)output.dispose()
      }
    }
  }
  return report
}
