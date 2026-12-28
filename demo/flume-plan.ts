import {Vector3} from 'three/webgpu'
import type {ParticleOptions,Triple} from '../src/particles/model'

export const flumeLayouts=[
  {id:'sill',label:'Crossbar'},
  {id:'piles',label:'Pile array'},
  {id:'sluice',label:'Slotted gate'},
] as const
export type FlumeLayout=(typeof flumeLayouts)[number]['id']
export const flumeSun=new Vector3(-.56,.72,-.43).normalize()
type Solid=NonNullable<ParticleOptions['solids']>[number]
const box=(min:Triple,max:Triple):Solid=>({type:'box',min,max})
const round=(a:Triple,b:Triple,radius:number):Solid=>({type:'capsule',a,b,radius})
const view=(eye:Triple,target:Triple)=>({eye,target})

/** Full world metres, +X downstream. An unobstructed upstream head
 * launches the same incident column in each of the three experiments. */
export function flumePlan(layout:FlumeLayout='sill',spacing=.11){
  if(!flumeLayouts.some(v=>v.id===layout))throw RangeError('Unknown flume layout')
  if(!Number.isFinite(spacing)||spacing<.09||spacing>.25)throw RangeError('Flume spacing must be between .09 and .25 metres')
  const domain={min:[-4,0,-1.7] as Triple,max:[4,4,1.7] as Triple}
  const fill=[{min:domain.min,max:[-.99,3.43,1.7] as Triple,velocity:[2.25,0,0] as Triple}]
  const solids:Solid[]=layout==='sill'?[
    // A submerged transverse spar with room for a jet both above and
    // below. The downstream sill pitches the underflow back into the air.
    round([-.29,.88,-.97],[-.29,.88,.97],.41),
    box([1.47,0,-1.7],[1.85,.53,1.7]),
  ]:layout==='piles'?[
    round([-.29,.69,-.77],[-.29,2.06,-.77],.40),
    round([-.29,.69,.77],[-.29,1.46,.77],.40),
    round([1.08,.78,0],[1.08,2.16,0],.47),
    {type:'sphere',center:[2.62,.89,-.41],radius:.58},
  ]:[
    box([-.11,0,-1.7],[.23,2.54,-.84]),
    box([-.11,0,-.32],[.23,2.94,.32]),
    box([-.11,0,.84],[.23,2.54,1.7]),
    box([1.65,0,-.92],[2.08,.71,.92]),
  ]
  const target:Triple=[0,1.17,0]
  const cameras={
    orbit:view(layout==='sluice'?[-4.77,3.81,6.72]:[4.51,3.56,6.98],target),
    low:view(layout==='piles'?[3.66,1.35,3.47]:[-2.31,1.39,4.21],[.12,.97,0]),
    follow:view([5.68,2.64,1.33],[.45,1.02,0]),
    aerial:view([.01,9.65,.63],[0,.12,0]),
  }
  return {layout,cameras,spacing,domain,solids,fill,aeration:true,impactor:false}
}
export type FlumePlan=ReturnType<typeof flumePlan>
