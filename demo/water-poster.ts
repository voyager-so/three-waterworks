const posters=import.meta.glob<string>(
  '../site/public/thumbs/{airlift,ballast,bath,beacon,cargo,cascade,coast,dive,flats,flood,flume,ford,galleon,ice,night,offshore,passage,port,race,reef,rescue,river,sail,storm,sunset,surf,tank,tide}.webp',
  {eager:true,import:'default',query:'?url'},
)
export function showWaterPoster(id:string,name:string){
  const image=document.querySelector<HTMLImageElement>('#preview')!
  const url=posters['../site/public/thumbs/'+id+'.webp']??posters['../site/public/thumbs/reef.webp']
  if(image.getAttribute('src')!==url)image.src=url
  image.onanimationend=null
  image.classList.remove('fading')
  image.alt=name+' water study'
  image.hidden=false
  return image
}

export function posterTime(image:HTMLImageElement){
  return image.decode().then(()=>
    new Promise<number>(resolve=>requestAnimationFrame(()=>resolve(performance.now()))),()=>0)
}

export function revealWater(){
  const image=document.querySelector<HTMLImageElement>('#preview')!
  if(image.hidden)return
  if(matchMedia('(prefers-reduced-motion: reduce)').matches){image.hidden=true;return}
  image.onanimationend=()=>{
    image.hidden=true
    image.classList.remove('fading')
    image.onanimationend=null
  }
  image.classList.add('fading')
}
