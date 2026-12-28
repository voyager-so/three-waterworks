import {sharpness,spectrum} from '../waves.js'

export const swellRadius=32,swellFade=96

const glFloat=(n:number)=>Number.isInteger(n)?n+'.0':String(n)
const swell=spectrum.map(({kx,kz,omega,amplitude,phase})=>`{
  vec2 k=vec2(${glFloat(kx)},${glFloat(kz)});
  float a=dot(p,k)-clock*${glFloat(omega)}+${glFloat(phase)};
  float s=sin(a);
  h+=${glFloat(amplitude)}*(s+${glFloat(sharpness)}*(2.0*s*s-1.0));
  slope+=${glFloat(amplitude)}*cos(a)*(1.0+${glFloat(4*sharpness)}*s)*k;
}`).join('\n')

const sky=/* glsl */`
uniform vec3 zenith,horizon,cloudLight,cloudDark,sun,key;
uniform float cloudCover;

float hash(vec2 q){
  vec3 p=fract(vec3(q.xyx)*0.1031);
  p+=dot(p,p.yzx+33.33);
  return fract((p.x+p.y)*p.z);
}
float noise(vec2 p){
  vec2 i=floor(p),f=fract(p);
  f=f*f*(3.0-2.0*f);
  return mix(mix(hash(i),hash(i+vec2(1,0)),f.x),
    mix(hash(i+vec2(0,1)),hash(i+vec2(1,1)),f.x),f.y);
}
vec3 air(vec3 ray,float detail,float disc){
  float y=max(0.0,ray.y);
  float light=max(0.0,dot(ray,sun));
  vec3 color=mix(horizon,zenith,1.0-exp(-4.0*y));
  color+=key*(0.27*pow(light,9.0)+0.43*pow(light,52.0)
    +disc*smoothstep(0.999936,0.999952,light)*4.5);
  vec2 q=ray.xz/(max(0.03,y)+0.12);
  q=mat2(0.89,0.46,-0.46,0.89)*q*vec2(2.9,4.6);
  vec2 wind=vec2(noise(q*.47+16.2),noise(q*.52-18.3));
  q+=wind*1.9;
  float layer=noise(q)*0.52+noise(q*2.07+17.4)*0.28+noise(q*4.13+3.8)*0.14+noise(q*8.39)*0.06;
  float cloud=smoothstep(0.74-cloudCover,0.99-cloudCover,layer);
  vec3 bank=mix(cloudDark,cloudLight,smoothstep(0.15,0.78,layer));
  bank+=key*pow(light,18.0)*0.28;
  float fog=1.0-exp(-7.5*y);
  return mix(color,mix(horizon,bank,fog),mix(cloudCover,cloud,detail)*fog);
}
`

export const skyVertex=/* glsl */`
varying vec3 ray;
void main(){
  ray=position;
  gl_Position=(projectionMatrix*vec4(mat3(viewMatrix)*position,1)).xyww;
}
`

export const skyFragment=/* glsl */`
varying vec3 ray;
out vec4 fragmentColor;
#define gl_FragColor fragmentColor
${sky}
void main(){
  gl_FragColor=vec4(air(normalize(ray),1.0,1.0),1);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`

export const waterVertex=/* glsl */`
uniform float clock,amplitude;
varying vec3 point;
varying vec2 swellSlope;
void main(){
  vec2 p=position.xz;
  float h=0.0;
  vec2 slope=vec2(0);
  ${swell}
  float distanceToOrigin=length(p);
  float edge=clamp((distanceToOrigin-${glFloat(swellRadius)})/${glFloat(swellFade)},0.0,1.0);
  float fade=1.0-edge*edge*(3.0-2.0*edge);
  vec2 gradient=(-6.0/${glFloat(swellFade)})*edge*(1.0-edge)*p/max(distanceToOrigin,1.0);
  point=vec3(p.x,h*amplitude*fade,p.y);
  swellSlope=(slope*fade+h*gradient)*amplitude;
  gl_Position=projectionMatrix*viewMatrix*vec4(point,1);
}
`

export const waterFragment=/* glsl */`
varying vec3 point;
varying vec2 swellSlope;
uniform float clock,foamAmount,rippleAmount,bedDepth;
uniform vec3 deepColor,shallowColor;
uniform vec4 bounds;
uniform sampler2D bed,longPatch,shortPatch;
uniform bool hasBed;
out vec4 fragmentColor;
#define gl_FragColor fragmentColor
${sky}

// RG holds the mean signed slope and B its mean square. Trilinear
// filtering leaves the subpixel part of the variance available for gloss.
vec3 slopes(vec3 tile,mat2 basis,float strength){
  vec2 mean=tile.rg*2.0-1.0;
  float variance=max(0.0,tile.b-dot(mean,mean));
  return vec3(basis*mean*strength,variance*strength*strength);
}

float terrainHeight(vec2 p){
  vec2 uv=(p-bounds.xy)*bounds.zw;
  if(!hasBed || any(lessThan(uv,vec2(0))) || any(greaterThan(uv,vec2(1))))return -bedDepth;
  // R32F with nearest fetches works without float-linear extensions.
  ivec2 size=textureSize(bed,0)-1;
  vec2 q=uv*vec2(size);
  ivec2 i=min(ivec2(q),size-1);
  vec2 f=q-vec2(i);
  return mix(mix(texelFetch(bed,i,0).r,texelFetch(bed,i+ivec2(1,0),0).r,f.x),
    mix(texelFetch(bed,i+ivec2(0,1),0).r,texelFetch(bed,i+1,0).r,f.x),f.y);
}

void main(){
  vec2 p=point.xz;
  vec3 toEye=cameraPosition-point;
  float range=length(toEye);
  vec3 view=toEye/max(0.001,range);
  float depth=point.y-terrainHeight(p);

  vec2 slope=swellSlope*(1.0-smoothstep(45.0,520.0,range));
  mat2 wind=mat2(.6,.8,-.8,.6);
  mat2 crossWind=mat2(-.28,.96,-.96,-.28);
  vec2 q=p*wind;
  float unresolved=0.0;
  float lace=0.5;
  float grain=0.5;
  float bubbles=0.5;
  if(rippleAmount>0.0){
    vec3 a=texture(longPatch,(q-vec2(.68,.065)*clock)/4.73).rgb;
    vec3 b=texture(shortPatch,(p*crossWind-vec2(.37,-.03)*clock)/1.81).rgb;
    vec3 waves=slopes(a,wind,.22)+slopes(b,crossWind,.145);
    slope+=waves.xy*rippleAmount;
    unresolved=waves.z*rippleAmount*rippleAmount;
    // Advect both foam scales with the same slow surface drift. Stretch
    // the ridges along the wind and break their edges with finer cells.
    vec2 drift=q-vec2(.18,.037)*clock;
    float threads=texture(longPatch,drift/vec2(4.1,1.23)).a;
    grain=texture(shortPatch,drift/vec2(.93,.66)).a;
    bubbles=texture(longPatch,drift*crossWind/.29).a;
    lace=abs(threads-.5+.41*(grain-.5)+.16*(bubbles-.5));
  }
  vec3 n=normalize(vec3(-slope.x,1.0,-slope.y));
  vec3 reflected=reflect(-view,n);
  float visible=smoothstep(-.13,.10,reflected.y);
  reflected.y=max(0.009,reflected.y);
  reflected=normalize(reflected);
  float facing=clamp(dot(n,view),0.0,1.0);
  float fresnel=0.0204+0.9796*pow(1.0-facing,5.0);
  float shelf=exp(-max(0.0,depth)*.57);
  vec3 body=mix(deepColor,shallowColor,shelf);
  float backlight=max(0.0,dot(-view,sun));
  float crest=smoothstep(.02,.60,point.y)*(.32+.68*backlight);
  body*=.54+.36*max(0.0,dot(n,sun))+.36*smoothstep(-.45,.27,point.y);
  body+=vec3(.009,.124,.091)*crest*(.35+.65*max(0.0,dot(n,sun)));
  // High-frequency cloud detail aliases when neighboring slopes reflect
  // widely separated sky directions. Retain the broad sky gradient.
  float blur=smoothstep(.01,.09,length(fwidth(reflected)));
  vec3 skyLight=air(reflected,.32*(1.0-blur),0.0);
  vec3 color=mix(body,skyLight,fresnel*(.28+.68*visible)*(.87-.24*shelf));

  float spec=max(0.0,dot(n,normalize(sun+view)));
  float gloss=1.0/(.00054+unresolved*.69);
  color+=key*pow(spec,gloss)*(.00086*gloss)*(.28+fresnel)*visible;

  float reach=.54+.39*noise(p*1.32);
  float shore=1.0-smoothstep(.04,reach,max(depth,0.0));
  float breaking=smoothstep(.28,.77,point.y)*smoothstep(.12,.42,length(swellSlope));
  float amount=max(shore,breaking)*foamAmount;
  float foam;
  if(rippleAmount>0.0){
    float threshold=.074*amount+.13*(grain-.52)+.11*(bubbles-.50);
    float coverage=1.0-smoothstep(threshold-.013,threshold+.013,lace);
    float flecks=smoothstep(.57,.79,bubbles)*smoothstep(.41,.69,grain);
    foam=smoothstep(.05,.69,amount)*max(coverage*(.18+.82*bubbles),flecks);
    // Once the strand texture has filtered to its mean, use mean coverage.
    foam=mix(foam,.18*amount,smoothstep(24.0,62.0,range));
    foam=max(foam,shore*shore*foamAmount*(.44+.4*grain));
  }else{
    foam=amount*noise(p*6.0);
  }
  color=mix(color,mix(vec3(.71,.79,.78),horizon,.22),clamp(foam,0.0,.94));
  color=mix(color,air(normalize(-view),0.0,0.0),smoothstep(3.0,165.0,range));
  if(depth<=0.0)discard;
  gl_FragColor=vec4(color,1);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`
