import { StorageBufferAttribute, type Node, type WebGPURenderer } from 'three/webgpu'
import { Fn, invocationLocalIndex, storage, uint, wgsl, wgslFn, workgroupId } from 'three/tsl'

export type FFTSize = 128 | 256 | 512

/** One workgroup per row, four input samples per thread. Stockham autosort
 * moves one radix digit each stage, so both input and result are in natural
 * order. At N=512 the two scratch banks use exactly 16 KiB per workgroup. */
function rowKernel(n:FFTSize){
  const quarter=n/4
  const shared=wgsl(`
var<workgroup> bankA: array<vec4f, ${n}>;
var<workgroup> bankB: array<vec4f, ${n}>;

fn rotatePair(v:vec4f,w:vec2f)->vec4f{
  return v*w.x+v.yxwz*vec4f(-w.y,w.y,-w.y,w.y);
}
fn radixFour(a:vec4f,b:vec4f,c:vec4f,d:vec4f)->mat4x4f{
  let ac=a+c;
  let bd=b+d;
  let twist=(b-d).yxwz*vec4f(-1.,1.,-1.,1.);
  return mat4x4f(ac+bd,a-c+twist,ac-bd,a-c-twist);
}
`)
  // For an odd number of bits, begin with two independent radix-2
  // butterflies. All subsequent stages are uniformly radix-4.
  let body=''
  const roots:number[]=[]
  let source='bankA',target='bankB'
  let m=1
  if(Math.log2(n)%2===1){
    body=`
      bankA[2u*i]=a+c;
      bankA[2u*i+1u]=a-c;
      bankA[2u*i+${2*quarter}u]=b+d;
      bankA[2u*i+${2*quarter+1}u]=b-d;
    `
    m=2
  }else{
    body=`
      let first=radixFour(a,b,c,d);
      bankA[4u*i]=first[0];
      bankA[4u*i+1u]=first[1];
      bankA[4u*i+2u]=first[2];
      bankA[4u*i+3u]=first[3];
    `
    m=4
  }
  // Emit fixed-size stages. Each synchronization is uniform and separates
  // reads of the previous bank from writes to the next one.
  for(;m<=quarter;m*=4){
    roots.push(m)
    body+=`
    workgroupBarrier();
    {
      let j=i%${m}u;
      let w=root${m};
      let w2=vec2f(w.x*w.x-w.y*w.y,2.*w.x*w.y);
      let w3=vec2f(w2.x*w.x-w2.y*w.y,w2.y*w.x+w2.x*w.y);
      let y=radixFour(${source}[i],
        rotatePair(${source}[i+${quarter}u],w),
        rotatePair(${source}[i+${quarter*2}u],w2),
        rotatePair(${source}[i+${quarter*3}u],w3));
    `
    if(m===quarter){
      body+=`return y*(1./${n}.);\n}`
    }else{
      body+=`
        let k=4u*(i-j)+j;
        ${target}[k]=y[0];
        ${target}[k+${m}u]=y[1];
        ${target}[k+${2*m}u]=y[2];
        ${target}[k+${3*m}u]=y[3];
      }
      `
    }
    const prev=source
    source=target
    target=prev
  }
  const params=roots.map(m=>'root'+m+':vec2f').join(',')
  const transform=wgslFn(`fn inverseRow(i:u32,a:vec4f,b:vec4f,c:vec4f,d:vec4f,${params})->mat4x4f{
    ${body}
  }`,[shared])
  return {transform,roots}
}

/** Normalized two-dimensional inverse FFT of two complex signals packed as
 * (Re A, Im A, Re B, Im B). DC is (0,0), X varies fastest. Each axis
 * applies exp(+2πikx/N) and divides by N. Input and output are borrowed.
 * Optional scratch is also borrowed, fully overwritten on every row pass.
 * Share it only between non-interleaved pairs of dispatches. */
export function createInverseFFT(n:FFTSize,input:StorageBufferAttribute,output=input,workspace?:StorageBufferAttribute){
  if(![128,256,512].includes(n))throw new RangeError('FFT size must be 128, 256 or 512')
  if(workspace===input||workspace===output)throw RangeError('FFT scratch must not alias input or output')
  for(const buffer of workspace?[input,output,workspace]:[input,output]){
    if(buffer.itemSize!==4||buffer.count!==n*n||!(buffer.array instanceof Float32Array)){
      throw new RangeError('Expected one float32 vec4 per FFT sample')
    }
  }
  const scratch=workspace??new StorageBufferAttribute(n*n,4)
  const {transform,roots}=rowKernel(n)
  // WebGPU's relaxed trig precision can introduce visible amplitude drift
  // over repeated stages. This quarter-circle table is at most 1 KiB.
  const twiddles=new StorageBufferAttribute(n/4,2)
  for(let k=0;k<n/4;k++){
    const angle=2*Math.PI*k/n
    twiddles.setXY(k,Math.cos(angle),Math.sin(angle))
  }
  const table=storage(twiddles,'vec2').toReadOnly()
  const column=wgslFn(`fn radixColumn(y:mat4x4f,k:u32)->vec4f{return y[k];}`)
  function pass(src:StorageBufferAttribute,dst:StorageBufferAttribute,name:string){
    const data=storage(src,'vec4').toReadOnly()
    const result=storage(dst,'vec4')
    const row=workgroupId.x
    const lane=invocationLocalIndex
    return Fn(()=>{
      const x=(k:number)=>lane.add(uint(k*n/4))
      const sample=(k:number)=>data.element(row.mul(uint(n)).add(x(k)))
      const weights=roots.map(m=>table.element(lane.mod(uint(m)).mul(uint(n/(4*m)))))
      const y=(transform(lane,sample(0),sample(1),sample(2),sample(3),...weights) as Node<'mat4'>).toVar()
      for(let k=0;k<4;k++){
        result.element(x(k).mul(uint(n)).add(row)).assign(column(y,uint(k)) as Node<'vec4'>)
      }
    })().compute([n,1,1],[n/4]).setName(name)
  }
  const passes=[pass(input,scratch,'Inverse FFT rows'),pass(scratch,output,'Inverse FFT columns')]
  let disposed=false
  return {
    passes,
    run(renderer:WebGPURenderer){
      if(disposed)throw new Error('Inverse FFT disposed')
      renderer.compute(passes)
    },
    dispose(){
      if(disposed)return
      disposed=true
      for(const p of passes)p.dispose()
      if(!workspace)scratch.dispose()
      twiddles.dispose()
    },
  }
}
