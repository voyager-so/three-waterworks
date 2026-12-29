// Cache only source bytes. Each scene owns and releases its GPU resources.
export const texels:{foam?:Uint8Array,froth?:Uint8Array}={}
export const volumes=new Map<number,Uint8Array>()

// Pack circular voids in descending order on a torus. Allow the larger
// holes to merge. The smallest pores nest in the walls between them.
// RG store broad and fine cavities, BA bubble interiors and raised rims.
const size=1024
export function pack(){
  const data=new Uint8ClampedArray(size*size*4)
  let seed=3977
  const random=()=> (seed=Math.imul(seed,1664525)+1013904223>>>0)/4294967296
  const index=(x:number,y:number)=>4*((y&(size-1))*size+(x&(size-1)))
  function layer(channel:number,count:number,radius:number){
    for(let i=0;i<count;i++){
      const x=random()*size,y=random()*size,r=radius*(.48+.52*random())
      if(data[index(Math.floor(x),Math.floor(y))+channel]>54)continue
      const height=162+93*random()
      for(let j=Math.ceil(y-r);j<=y+r;j++)for(let k=Math.ceil(x-r);k<=x+r;k++){
        const d=((j-y)**2+(k-x)**2)/(r*r)
        if(d>=1)continue
        const p=index(k,j)+channel
        data[p]=Math.max(data[p],height*(1-d*d))
        if(channel===2)data[p+1]=Math.max(data[p+1],255*(1-Math.abs(d-.74)*4))
      }
    }
  }
  layer(0,88,94)
  layer(0,308,46)
  layer(0,890,24)
  layer(1,2400,19)
  layer(1,8700,10)
  layer(1,24000,5)
  layer(2,18500,6)
  layer(2,85000,3)
  layer(2,140000,1.7)
  return new Uint8Array(data.buffer)
}

// Scatter smooth, overlapping lobes across a torus. RG are independent
// turbulent fields. BA hold depressions and bright lips of individual pores.
// Keep the source bytes, but let each ocean own its mip chain and lifetime.
export function makeFroth(n:number){
  const field=new Float32Array(n*n*4)
  let seed=7321
  const random=()=> (seed=Math.imul(1664525,seed)+1013904223>>>0)/4294967296
  function scatter(count:number,radius:number,weight:number){
    for(let i=0;i<count;i++){
      const x=random()*n,y=random()*n,r=radius*(.35+.65*random())
      const a=(random()-.5)*weight,b=(random()-.5)*weight
      for(let v=Math.ceil(y-r);v<=y+r;v++)for(let u=Math.ceil(x-r);u<=x+r;u++){
        const d=((u-x)**2+(v-y)**2)/(r*r)
        if(d>=1)continue
        const j=4*((v&(n-1))*n+(u&(n-1)))
        if(weight){
          const k=(1-d)**2
          field[j]+=a*k
          field[j+1]+=b*k
        }else{
          field[j+2]=Math.max(field[j+2],1-d*d)
          field[j+3]=Math.max(field[j+3],1-Math.abs(d-.65)*3)
        }
      }
    }
  }
  scatter(160,32,.58)
  scatter(640,16,.38)
  scatter(2560,8,.26)
  scatter(10240,4,.18)
  scatter(1800,5,0)
  const bytes=new Uint8ClampedArray(field.length)
  for(let i=0;i<field.length;i++)bytes[i]=255*(field[i]+(i%4<2?.5:0))
  return new Uint8Array(bytes.buffer)
}

export function volume(n:48|80){
  let noise=volumes.get(n)
  if(!noise){
    noise=new Uint8Array(n**3*4)
    volumes.set(n,noise)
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
  return noise
}
