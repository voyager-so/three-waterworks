import type { HullContactShape } from '../src'

type Section=readonly (readonly [number,number])[]
/** Reuse the rendered positive-X ribs. A horizontal slice takes the
 * outermost crossing, including horizontal spray rails and transoms. */
export function hullProfile(stations:readonly number[],sections:readonly Section[]):HullContactShape{
  let halfBeam=0,low=Infinity,high=-Infinity
  for(const section of sections)for(const [x,y] of section){
    halfBeam=Math.max(halfBeam,x)
    low=Math.min(low,y)
    high=Math.max(high,y)
  }
  function slice(section:Section,y:number){
    let width=0
    for(let i=1;i<section.length;i++){
      const [a,u]=section[i-1],[b,v]=section[i]
      if(y<Math.min(u,v)||y>Math.max(u,v))continue
      width=Math.max(width,v===u?Math.max(a,b):a+(b-a)*(y-u)/(v-u))
    }
    return width
  }
  return {
    kind:'hull',halfBeam,y:[low,high],z:[stations[0],stations.at(-1)!],
    breadth(y,z){
      const k=stations.findIndex(s=>s>=z)
      if(k<1)return slice(sections[k===0?0:sections.length-1],y)
      const x=(z-stations[k-1])/(stations[k]-stations[k-1])
      return (1-x)*slice(sections[k-1],y)+x*slice(sections[k],y)
    },
  }
}
