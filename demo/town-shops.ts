import { Wall, TownBatch, iron, ledge, lime, night, plaster, roof, shadow, stone, timber, v, wood } from './town-masonry'

function planter(w:Wall,u:number,y:number,d:number){
  const b=w.b
  b.rod(w.at(u,y,d),w.at(u,y+.244,d),.121,roof,.185,7)
  b.rod(w.at(u,y+.21,d),w.at(u,y+.27,d),.202,0xd17449,.209,7)
  const flower=b.pick([0xc92c35,0xe7517b,0xf2ce79])
  for(let j=0;j<24;j++){
    const a=2.39*j,r=.067+.29*b.random(),h=.68-.68*r+.25*b.random()
    const tip=w.at(u+r*Math.cos(a),y+h,d+r*Math.sin(a))
    const leaf=b.pick([0x4d672c,0x395733,0x76854a,0x344323])
    b.tri(w.at(u-.082,y+.24,d),w.at(u+.072,y+.28,d+.065),tip,leaf)
    if(j%3===0)b.tri(tip,tip.clone().add(v(.06,.073,.031)),tip.clone().add(v(-.048,.065,.046)),flower)
  }
}

function windowBay(w:Wall,u:number,y:number,paint:number,balcony:boolean){
  const b=w.b,h=balcony?2.04:1.53
  const base=y+(balcony?.08:.63)
  const mid=base+h/2
  w.panel(u,mid,.022,1.19,h+.23,ledge)
  w.panel(u,mid,.038,.99,h,shadow)
  w.panel(u,mid,.059,.84,h-.13,b.random()<.11?0xeba762:night,6)
  w.panel(u,mid,.072,.043,h,wood)
  w.panel(u,mid+.09,.074,.9,.051,wood)
  w.box(u,base-.075,.062,1.34,.136,.252,stone)
  w.box(u,base+h+.14,.074,1.26,.125,.205,lime)
  const closed=!balcony&&b.random()<.24
  for(const s of [-1,1]){
    const center=u+s*(closed?.249:.81)
    w.box(center,mid,.093,.472,h,.083,paint,4)
    for(const offset of [-.46,.0,.46]){
      w.panel(center,mid+offset*h,.138,.478,.058,paint)
    }
    w.panel(center+s*.199,mid,.14,.059,h,paint)
  }
  if(!balcony){
    if(!closed&&Math.cos(u*6.71+w.anchor.z+y)>.46){
      w.box(u,base+.023,.226,.851,.216,.31,roof)
      for(let j=0;j<12;j++){
        const t=j*2.31
        const p=w.at(u+.412*Math.sin(t),base+.25+.22*Math.cos(t),.43+.038*Math.cos(t))
        b.tri(w.at(u-.12,base+.107,.267),w.at(u+.125,base+.103,.357),p,0x426034)
        if(j%3===0)b.tri(p,p.clone().add(v(.064,.085,.047)),p.clone().add(v(-.041,.049,-.036)),0xd7384b)
      }
    }
    return
  }
  w.box(u,y-.066,.415,1.99,.178,1.01,lime)
  w.box(u,y+.953,.876,1.935,.061,.069,iron)
  w.box(u,y+.159,.876,1.93,.044,.04,iron)
  for(let j=-5;j<=5;j++){
    const x=u+j*.187
    b.wire(w.at(x,y,.876),w.at(x,y+.96,.876),.021)
  }
  for(const s of [-1,1]){
    w.box(u+s*.937,y+.95,.45,.043,.052,.858,iron)
    w.box(u+s*.804,y-.253,.266,.129,.251,.56,stone)
    if(b.random()<.69)planter(w,u+s*.62,y+.032,.593)
  }
}

// Tensioned cloth curves into a scalloped valance. Alternate solid
// canvas and striped sailcloth so shop fronts read individually.
function awning(w:Wall,width:number,paint:number){
  const b=w.b
  const count=2*Math.floor(width*1.44)+1
  const length=1.41+.49*b.random(),plain=b.random()<.26
  for(let i=0;i<count;i++){
    const color=i%2&&!plain?0xf5e6c2:paint
    const p=(j:number,t:number,drop=0)=>w.at(width*(j/count-.5),2.96-.66*t-.136*Math.sin(Math.PI*t)-drop,.04+length*t)
    for(let j=0;j<4;j++)b.quad(p(i,j/4),p(i+1,j/4),p(i+1,(j+1)/4),p(i,(j+1)/4),color)
    b.quad(p(i,1),p(i+1,1),p(i+1,1,.154),p(i,1,.154),color)
    b.tri(p(i,1,.154),p(i+1,1,.154),p(i+.5,1,.224),color)
  }
  for(const s of [-1,1]){
    const x=s*(width*.5-.1)
    b.wire(w.at(x,1.96,.052),w.at(x,2.29,length),.026)
  }
}

function shop(w:Wall,u:number,paint:number,arched:boolean){
  const h=arched?1.85:2.29
  w.panel(u,h/2,.026,1.62,h,shadow)
  w.panel(u,h/2,.042,1.45,h-.09,paint,4)
  for(const s of [-1,1]){
    w.box(u+s*.829,h/2,.095,.212,h,.225,ledge,2)
    w.box(u+s*.829,h,.115,.295,.137,.28,lime)
    w.panel(u+s*.329,h*.68,.068,.552,h*.46,night,6)
    w.panel(u+s*.33,h*.263,.07,.53,h*.247,wood,4)
    w.panel(u+s*.08,.956,.078,.038,.187,ledge)
  }
  if(arched)w.arch(u,h,.161,.748,.701,.214,11,true)
  else w.box(u,h+.129,.119,1.91,.226,.24,ledge)
}

function face(w:Wall,width:number,levels:number,paint:number,front:boolean,awningTint:number){
  const n=Math.floor(width/2.12)
  const b=w.b
  const awn=front&&b.random()<.52
  const arched=!awn&&b.random()<.85
  for(let j=0;j<n;j++){
    const u=width*((j+.5)/n-.5)
    shop(w,u,paint,arched)
    for(let k=0;k<levels;k++){
      windowBay(w,u,3.26+2.81*k,paint,front&&b.random()<(k===0?.68:.23))
    }
  }
  if(awn)awning(w,width-.26,awningTint)
  if(front){
    const side=width*.5-.198
    b.rod(w.at(side,-.08,.104),w.at(side,3.15+2.81*levels,.104),.068,0x76654f,.064,6)
    if(!awn){
      b.wire(w.at(side,2.94,.14),w.at(side,2.94,.89),.035)
      b.wire(w.at(side,2.55,.14),w.at(side,2.94,.69),.024)
      b.lamp(w.at(side,2.72,.84))
    }
  }
}

export function house(b:TownBatch,s:number,start:number,end:number,x:number,first:boolean,last:boolean,id:number){
  const z=(start+end)*.5,base=-.04*z+.222
  const width=end-start,depth=16-x
  const levels=1+Math.floor(2.85*b.random())
  const h=3.28+levels*2.81
  const paint=b.pick(timber)
  const center=s*(x+depth/2)
  const block=(height:number,size:number,over:number,c:number,kind=0)=>
    b.box(v(center,base+height,z),depth+over*2,size,width+over*2,c,kind)
  block(h*.5-.24,h+.48,-.003,plaster[id%plaster.length],1)
  block(.224,1.04,.017,stone,2)
  block(3.078,.172,.095,ledge)
  block(h-.14,.225,.12,lime)
  block(h+.011,.128,.23,wood)
  const front=new Wall(b,v(s*x,base,z),-s,0)
  const tint=b.pick([0x9c3429,0x315f59,0xd18936,0xb24832,0x254763])
  face(front,width,levels,paint,true,tint)
  if(last)face(new Wall(b,v(center,base,end),0,1),depth,levels,paint,false,tint)
  if(first)face(new Wall(b,v(center,base,start),0,-1),depth,levels,paint,false,tint)
  const ridge=base+h+1.26
  for(const dir of [-1,1]){
    const a=center+dir*(depth*.5+.27)
    const at=(i:number,j:number)=>v(i===0?center:a,i===0?ridge:base+h+.14,z+j*(width/2+.134))
    b.kind=3
    b.quad(at(0,-1),at(1,-1),at(1,1),at(0,1),roof)
    for(const j of [-1,1])b.tri(at(0,j),at(1,j),v(center,base+h+.059,z+j*(width/2+.134)),roof)
    b.kind=0
  }
  b.rod(v(center,ridge,z-width*.5),v(center,ridge,z+width*.5),.135,roof,.135,7)
  if(b.random()<.78){
    const p=v(center+s*1.09,ridge+.31,z-.91)
    b.box(p,.614,1.61,.67,lime,1)
    b.box(p.clone().add(v(0,.84,0)),.781,.172,.792,roof,3)
  }
}
