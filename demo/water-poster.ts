const posters=import.meta.glob<string>(
  '../site/public/thumbs/{airlift,ballast,bath,beacon,cargo,cascade,coast,dive,flats,flood,flume,ford,galleon,ice,night,offshore,passage,port,race,reef,rescue,river,sail,storm,sunset,surf,tank,tide}.webp',
  {eager:true,import:'default',query:'?url'},
)
export function showWaterPoster(id:string,name:string){
  const image=document.querySelector<HTMLImageElement>('#preview')!
  image.src=posters['../site/public/thumbs/'+id+'.webp']??posters['../site/public/thumbs/coast.webp']
  image.alt=name+' water study'
  image.hidden=false
}
