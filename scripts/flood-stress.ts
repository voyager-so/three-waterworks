// Optional full-size CPU stress, independent of renderer or adapter.
import {floodInitial,GATE_RADIUS,nextOpening} from '../demo/flood-field'
import {stepRiver,riverTimeStep} from '../src/river-solver'

const {initial,options}=floodInitial()
const {width,height,dx,sluice}=options
let src=initial,dst=initial.slice()
let opening=0,worst=0,peak=0,front=0
const solids:number[]=[]
for(let i=0;i<initial.length;i+=4)if(initial[i+3]>4)solids.push(i)
const corners=[[5.14,-19.1],[-6,-6.5],[6,2],[9.23,8],[-6,17.6],[0,-18.75]]
for(let tick=0;tick<1800;tick++){
  const target=tick<60?0:tick<720?1:tick<900?0:
    [1,.17,0,.88,.45,0][Math.floor((tick-900)/60)%6]
  opening=nextOpening(opening,target)
  sluice.right=GATE_RADIUS*opening
  sluice.left=-sluice.right
  for(let pass=0;pass<2;pass++){
    const cfl=1/(120*riverTimeStep(src,options))
    worst=Math.max(cfl,worst)
    if(!(cfl<=1))throw Error('Unstable at tick '+tick+' CFL '+cfl)
    stepRiver(src,dst,1/120,options)
    for(const i of solids)if(dst[i]!==0)throw Error('Entered building at tick '+tick)
    // Reproduce the two-substep GPU tap impulse after friction.
    if(tick>=360&&tick%17===0){
      const [x,z]=corners[tick/17%corners.length]
      for(let i=0;i<dst.length;i+=4)if(dst[i]>.0001){
        const u=(i/4%width+.5-width*.5)*dx-x
        const v=(Math.floor(i/4/width)+.5-height*.5)*dx-z
        const kick=2*dst[i]*Math.exp(-2.5*(u*u+v*v))
        dst[i+1]+=kick*u
        dst[i+2]+=kick*v
      }
    }
    ;[src,dst]=[dst,src]
  }
  if(tick%60===59){
    let maxZ=-24
    for(let i=4*width*sluice.row;i<src.length;i+=4){
      if(src[i]>.04)maxZ=(Math.floor(i/4/width)+.5-height*.5)*dx
      peak=Math.max(peak,src[i])
    }
    if(tick===59&&maxZ>-24)throw Error('Closed sluice leaked')
    if(tick===719)front=maxZ
    console.log({second:(tick+1)/60,opening,worst,maxZ,peak})
  }
}
if(front<23||peak<1)throw Error('Expected a flood reaching the city outlet')
