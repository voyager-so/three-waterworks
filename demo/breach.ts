/** Eight-second sweep along the open reef lane. Base the vertical path on
 * clearance so choppy swell can't cause a second incidental submersion. */
export function breachView(time:number,elevation:(x:number,z:number)=>number){
  const a=(time%8)*Math.PI/4
  const x=1.17*Math.sin(a+.1)
  const z=4.2+2.52*Math.cos(a)
  const lift=Math.sin(a-Math.PI*.375)
  const y=elevation(x,z)+lift*(1.92-.52*lift)
  return {x,y,z,tx:x-1.35,ty:y-.71-.62*lift,tz:z-6.7}
}
