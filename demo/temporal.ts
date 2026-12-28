/** Streaming display-space measurements for matched camera sequences. These
 * include desired motion. Read them together with contrast and actual frames. */
export interface Region { x:number; y:number; width:number; height:number }

export function temporalStats(frameWidth:number,frameHeight:number,region:Region){
  const {x,y,width,height}=region
  if(![frameWidth,frameHeight,x,y,width,height].every(Number.isSafeInteger)||
    x<0||y<0||width<1||height<1||x+width>frameWidth||y+height>frameHeight)
    throw RangeError('Invalid image region')
  const size=width*height
  let older=new Float32Array(size),previous=new Float32Array(size)
  let count=0,last=-Infinity,before=-Infinity
  let total=0,squared=0,delta2=0,high2=0,jumps=0
  return {
    push(data:Uint8ClampedArray,tick:number){
      if(data.length!==frameWidth*frameHeight*4||!Number.isFinite(tick)||tick<=last)
        throw RangeError('Expected a complete RGBA frame and increasing time')
      const w=count>1?(last-before)/(tick-before):0
      let p=0
      for(let j=y;j<y+height;j++){
        let i=4*(frameWidth*j+x)
        for(let k=0;k<width;k++,i+=4,p++){
          const l=.2126*data[i]+.7152*data[i+1]+.0722*data[i+2]
          total+=l
          squared+=l*l
          if(count){
            const diff=l-previous[p]
            delta2+=diff*diff
            if(Math.abs(diff)>100)jumps++
          }
          if(count>1){
            const high=previous[p]-((1-w)*older[p]+w*l)
            high2+=high*high
          }
          older[p]=l
        }
      }
      const tmp=older
      older=previous
      previous=tmp
      before=last
      last=tick
      count++
    },
    read(){
      if(count<3)throw Error('Need at least three frames')
      const mean=total/(count*size)
      return {mean,contrast:Math.sqrt(Math.max(0,squared/(count*size)-mean*mean)),
        rmsStep:Math.sqrt(delta2/((count-1)*size)),
        rmsResidual:Math.sqrt(high2/((count-2)*size)),
        jumpPercent:100*jumps/((count-1)*size)}
    },
  }
}
