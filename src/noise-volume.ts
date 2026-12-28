import { Data3DTexture, LinearFilter, RepeatWrapping } from 'three/webgpu'

// One tileable 2 MiB volume. Pack octave bands, from broad billows to
// fine ridges. Each owner manages its own GPU lifetime.
let noise:Uint8Array|undefined
export function noiseVolume() {
  const n=80
  if(!noise){
    noise=new Uint8Array(n**3*4)
    let state=8537
    const random=()=> (state=Math.imul(state,1664525)+1013904223>>>0)/4294967296
    function octave(m:number) {
      const cells=Float32Array.from({length:m**3},random)
      const output=new Float32Array(n**3)
      const lo=new Uint16Array(n),hi=new Uint16Array(n),weight=new Float32Array(n)
      for(let i=0;i<n;i++) {
        const p=i*m/n, t=p%1
        lo[i]=Math.floor(p)
        hi[i]=(lo[i]+1)%m
        weight[i]=t*t*(3-2*t)
      }
      let at=0
      for(let z=0;z<n;z++)for(let y=0;y<n;y++){
        const a=(lo[z]*m+lo[y])*m,b=(lo[z]*m+hi[y])*m
        const c=(hi[z]*m+lo[y])*m,d=(hi[z]*m+hi[y])*m
        const u=weight[y],v=weight[z]
        for(let x=0;x<n;x++){
          const i=lo[x],j=hi[x],t=weight[x],s=1-t
          const top=(cells[a+i]*s+cells[a+j]*t)*(1-u)+(cells[b+i]*s+cells[b+j]*t)*u
          const bottom=(cells[c+i]*s+cells[c+j]*t)*(1-u)+(cells[d+i]*s+cells[d+j]*t)*u
          output[at++]=top+(bottom-top)*v
        }
      }
      return output
    }
    const [a,b,c,d,e]=[3,6,12,24,40].map(octave)
    for(let i=0;i<n**3;i++){
      noise[4*i]=255*(.56*b[i]+.27*c[i]+.12*d[i]+.05*e[i])
      noise[4*i+1]=255*(.49*c[i]+.31*d[i]+.20*e[i])
      noise[4*i+2]=255*(1-Math.abs(2*(.62*d[i]+.38*e[i])-1))
      noise[4*i+3]=255*(.7*a[i]+.3*b[i])
    }
  }
  const texture=new Data3DTexture(noise,n,n,n)
  texture.wrapS=texture.wrapT=texture.wrapR=RepeatWrapping
  texture.minFilter=texture.magFilter=LinearFilter
  texture.needsUpdate=true
  return texture
}
