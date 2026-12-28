import {DataTexture,LinearFilter,LinearMipmapLinearFilter,RepeatWrapping} from 'three'

const size=256,mask=size-1
const cosine=new Float32Array(size/2),sine=new Float32Array(size/2)
const reversed=new Uint8Array(size)
for(let i=0;i<size;i++){
  reversed[i]=(reversed[i>>1]>>1)|((i&1)<<7)
  if(i<size/2){
    cosine[i]=Math.cos(2*Math.PI*i/size)
    sine[i]=Math.sin(2*Math.PI*i/size)
  }
}

// Radix-2 inverse transform. The spectrum is written in bit-reversed order
// on both axes. We normalize by measured RMS after taking the gradient.
function inverse(real:Float32Array,imag:Float32Array,stride:number){
  for(let width=2;width<=size;width*=2){
    const half=width/2
    for(let j=0;j<half;j++){
      const c=cosine[j*size/width],s=sine[j*size/width]
      for(let base=j;base<size;base+=width){
        for(let row=0;row<size;row++){
          const a=base*stride+row*(size/stride),b=a+half*stride
          const x=c*real[b]-s*imag[b],y=s*real[b]+c*imag[b]
          real[b]=real[a]-x
          imag[b]=imag[a]-y
          real[a]+=x
          imag[a]+=y
        }
      }
    }
  }
}

// A complex spectrum with independent random components yields two real
// fields. The first is wave height, the second supplies foam filaments.
function patch(seed:number,peak:number){
  const real=new Float32Array(size*size),imag=new Float32Array(size*size)
  function random(){
    seed=(Math.imul(1664525,seed)+1013904223)>>>0
    return seed/4294967296-.5
  }
  for(let y=0;y<size;y++)for(let x=0;x<size;x++){
    const kx=x<128?x:x-size,ky=y<128?y:y-size
    const k2=kx*kx+ky*ky
    if(!k2)continue
    // Directional k^-4 height power with a smooth long-wave cutoff.
    const amplitude=Math.exp(-peak*peak/k2-k2/12000)*(.35+.65*kx*kx/k2)/k2
    const i=reversed[y]*size+reversed[x]
    real[i]=amplitude*random()
    imag[i]=amplitude*random()
  }
  inverse(real,imag,1)
  inverse(real,imag,size)
  const dx=new Float32Array(real.length),dz=new Float32Array(real.length)
  let power=0,foamPower=0
  for(let i=0;i<real.length;i++){
    const row=i&~mask
    dx[i]=real[row+((i+1)&mask)]-real[row+((i-1)&mask)]
    dz[i]=real[(i+size)&65535]-real[(i-size)&65535]
    power+=dx[i]**2+dz[i]**2
    foamPower+=imag[i]**2
  }
  const scale=.30*Math.sqrt(real.length/power),foamScale=.16*Math.sqrt(real.length/foamPower)
  const pixels=new Uint8ClampedArray(real.length*4)
  for(let i=0;i<real.length;i++){
    const x=dx[i]*scale,z=dz[i]*scale
    pixels[4*i]=127.5*(1+x)
    pixels[4*i+1]=127.5*(1+z)
    pixels[4*i+2]=255*(x*x+z*z)
    pixels[4*i+3]=255*(.5+imag[i]*foamScale)
  }
  return new Uint8Array(pixels.buffer)
}

let tiles:Uint8Array[]|undefined

export function createDetail(){
  // Share the immutable CPU data across studies. Each ocean owns its GPU textures.
  tiles??=[patch(379,6),patch(12491,11)]
  return tiles.map(data=>{
    const texture=new DataTexture(data,size,size)
    texture.wrapS=texture.wrapT=RepeatWrapping
    texture.magFilter=LinearFilter
    texture.minFilter=LinearMipmapLinearFilter
    texture.generateMipmaps=true
    texture.needsUpdate=true
    return texture
  })
}
