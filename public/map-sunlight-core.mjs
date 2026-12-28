// Direct sunlight on the map: for each point of the visible map, how much of the sun's
// disk the terrain leaves free and how squarely the light meets the slope. The same
// sums run on the GPU (SUNLIGHT_FS) and, without WebGL2, in a worker (shadeCPU).
import {sunPosition} from './core.mjs';
import {tileOutsideCoverage} from './terrain-store.mjs';

const DEG=Math.PI/180,R=6371000;
export const REFF=R/(1-.13); // terrestrial refraction bends the light over far ridges
export const MIN_ZOOM=9;     // below this a mountain's shadow is about a pixel
const START=8,GROW=1.015,MAX_STEPS=460,REACH=130000,TOP=3780;
// Heights as 16 bits, 0.1 m: 0 not loaded, 1 no value in the DEM (sea, 0 m), else 2+(h+600)*10.
export const UNLOADED=0,SEA=1;
const metres=v=>v===SEA?0:(v-2)/10-600;
export function encodeTile(rgba){
 const out=new Uint16Array(65536);let top=0;
 for(let i=0;i<65536;i++){const x=rgba[i*4]*65536+rgba[i*4+1]*256+rgba[i*4+2];
  if(x===8388608||rgba[i*4+3]===0){out[i]=SEA;continue}
  const h=(x>8388608?x-16777216:x)*.01;out[i]=Math.max(2,Math.min(65535,Math.round((h+600)*10)+2));if(h>top)top=h}
 return {heights:out,top};
}
const mercator=lat=>Math.asinh(Math.tan(lat*DEG));
const perRadian=z=>256*2**z/(2*Math.PI);
// The view: centre, map zoom (may be fractional), size in CSS pixels. Coordinates inside
// are radians of Mercator from the centre, x east and y north.
// The sun changes over the map: its place at the centre and the change per radian.
export function sunOver({lat,lon},date,minute){
 const at=(a,b)=>sunPosition(date,minute,a,b),s=at(lat,lon),d=.05,e=at(lat,lon+d),n=at(lat+d,lon),turn=v=>((v+540)%360)-180,k=Math.cos(lat*DEG)/DEG;
 return {az:s.az,alt:s.alt,geo:s.geo,radius:s.radius,azX:turn(e.az-s.az)/d/DEG,altX:(e.alt-s.alt)/d/DEG,azY:turn(n.az-s.az)/d*k,altY:(n.alt-s.alt)/d*k};
}
// The DEM grids needed: fine over the map, coarser only toward the sun, as far as the
// highest mountain could reach.
export function planLevels({lat,lon,zoom,w,h},sun,maxFine=140){
 const cx=(lon+180)*DEG,cy=Math.PI-mercator(lat),S=perRadian(zoom),hx=w/2/S,hy=h/2/S,m=1/(R*Math.cos(lat*DEG));
 const reach=Math.min(REACH,TOP/Math.tan(Math.max(1.2,sun.alt)*DEG)),sx=Math.sin(sun.az*DEG),sy=-Math.cos(sun.az*DEG);
 const grid=(z,side,ahead)=>{const T=perRadian(z)/256,n=2**z,c=v=>Math.max(0,Math.min(n-1,Math.floor(v)));
  const ax=sx*ahead*m,ay=sy*ahead*m,s=side*m,x0=c((cx-hx-s+Math.min(0,ax))*T),x1=c((cx+hx+s+Math.max(0,ax))*T),y0=c((cy-hy-s+Math.min(0,ay))*T),y1=c((cy+hy+s+Math.max(0,ay))*T);
  return {z,x0,y0,nx:x1-x0+1,ny:y1-y0+1}};
 let z=Math.min(14,Math.floor(zoom+.01)+2),fine=grid(z,2000,0);
 while(z>10&&fine.nx*fine.ny>maxFine)fine=grid(--z,2000,0);
 const levels=[fine,grid(Math.min(12,z),1000,Math.min(reach,30000)),grid(10,1000,reach)];
 for(const l of levels){l.key=[l.z,l.x0,l.y0,l.nx,l.ny].join('/');l.S=perRadian(l.z);l.cx=cx*l.S-l.x0*256;l.cy=cy*l.S-l.y0*256}
 return levels;
}
export const levelTiles=l=>Array.from({length:l.nx*l.ny},(_,i)=>[l.z,l.x0+i%l.nx,l.y0+Math.floor(i/l.nx)].join('/')).filter(k=>!tileOutsideCoverage('dem_png/'+k));
// Slope is measured over this many metres either side.
export const slopeSpan=({lat,zoom})=>Math.max(25,.6*R*Math.cos(lat*DEG)/perRadian(zoom));
// Brightness 0..1 of the overlay (C, the owner 2026-12-28): full where the sun meets the
// slope squarely; sunlit ground stays apart from shadow however low the sun is.
export const brightness=(visible,incidence)=>{const i=Math.max(0,incidence),f=Math.min(1,i/.04);return Math.min(1,visible*(1.35*i+.22*f*Math.max(0,1-1.35*i)))};
// Over the map: colour (premultiplied, 0..1) and alpha for a brightness.
export const VEIL=[38*.38/255,46*.38/255,92*.38/255],VEIL_ALPHA=.6156;

// The visible part of the disk and the incidence at one point; null where the DEM is not
// loaded. tiles: Map 'z/x/y' -> Uint16Array.
export function sunlightAt(px,py,{view,sun,levels,tiles,top}){
 const height=(x,y)=>{
  for(const l of levels){const u=x*l.S+l.cx-.5,v=-y*l.S+l.cy-.5,i=Math.floor(u),j=Math.floor(v);
   if(i<0||j<0||i+1>=l.nx*256||j+1>=l.ny*256)continue;
   const get=(a,b)=>tiles.get(l.z+'/'+(l.x0+(a>>8))+'/'+(l.y0+(b>>8)))?.[(b&255)*256+(a&255)]??UNLOADED;
   const a=get(i,j),b=get(i+1,j),c=get(i,j+1),d=get(i+1,j+1);if(!a||!b||!c||!d)continue;
   const f=u-i,g=v-j;return (metres(a)*(1-f)+metres(b)*f)*(1-g)+(metres(c)*(1-f)+metres(d)*f)*g}
  return NaN};
 const e=height(px,py);if(Number.isNaN(e))return null;
 const lat0=view.lat*DEG,lat=lat0+Math.cos(lat0)*py-Math.sin(lat0)*Math.cos(lat0)*py*py/2,cl=Math.cos(lat),tl=Math.tan(lat);
 const az=(sun.az+sun.azX*px+sun.azY*py)*DEG,alt=sun.alt+sun.altX*px+sun.altY*py,sx=Math.sin(az),sy=Math.cos(az);
 const g=slopeSpan(view),q=g/(R*cl),hs=(x,y)=>{const v=height(x,y);return Number.isNaN(v)?e:v};
 const gx=(hs(px+q,py)-hs(px-q,py))/(2*g),gy=(hs(px,py+q)-hs(px,py-q))/(2*g),a=alt*DEG;
 const incidence=(Math.sin(a)-(gx*sx+gy*sy)*Math.cos(a))/Math.hypot(gx,gy,1);
 const low=Math.tan((alt-sun.radius)*DEG),high=Math.tan((alt+sun.radius)*DEG);let best=-10,t=START;
 if(incidence>0)for(let n=0;n<MAX_STEPS&&t<REACH;n++){
  if((top-e)/t-t/(2*REFF)<Math.max(low,best)||best>high)break;
  const k=t/R,dp=k*sy-k*k*sx*sx*tl/2,x=px+k*sx/cl*(1+k*sy*tl),y=py+dp/cl+dp*dp*tl/(2*cl),v=height(x,y);
  if(!Number.isNaN(v))best=Math.max(best,(v-e)/t-t/(2*REFF));
  t=Math.max(t+START,t*GROW);
 }
 const u=Math.max(-1,Math.min(1,(alt-Math.atan(best)/DEG)/sun.radius));
 return {visible:(Math.acos(-u)+u*Math.sqrt(1-u*u))/Math.PI,incidence};
}
// RGBA (not premultiplied) for a w x h picture of the view, every step-th CSS pixel.
export function shadeCPU(scene,step=1){
 const {view}=scene,S=perRadian(view.zoom),w=Math.ceil(view.w/step),h=Math.ceil(view.h/step),out=new Uint8ClampedArray(w*h*4);
 for(let j=0;j<h;j++)for(let i=0;i<w;i++){
  const r=sunlightAt(((i+.5)*step-view.w/2)/S,(view.h/2-(j+.5)*step)/S,scene);if(!r)continue;
  const dark=1-brightness(r.visible,r.incidence),o=(j*w+i)*4;
  for(let c=0;c<3;c++)out[o+c]=VEIL[c]/VEIL_ALPHA*255;out[o+3]=dark*VEIL_ALPHA*255;
 }
 return {w,h,data:out};
}
export const SUNLIGHT_FS=`#version 300 es
precision highp float;precision highp int;precision highp usampler2D;
uniform usampler2D uT0,uT1,uT2;uniform vec4 uL[3];uniform ivec2 uN[3];
uniform vec2 uHalf,uSize;uniform float uLat,uTop,uSpan;uniform vec3 uAz,uAlt;uniform float uRadius,uNight;
out vec4 o;
const float DEG=0.017453292519943295,PI=3.141592653589793,R=${R}.0,RE=${REFF.toFixed(1)},NONE=-1e5;
float m(uint v){return v==1u?0.0:float(v-2u)*0.1-600.0;}
float at(usampler2D s,vec4 l,ivec2 n,vec2 p){
 vec2 q=vec2(p.x,-p.y)*l.x+l.yz-0.5,f=floor(q);ivec2 i=ivec2(f);f=q-f;
 if(i.x<0||i.y<0||i.x+1>=n.x||i.y+1>=n.y)return NONE;
 uint a=texelFetch(s,i,0).r,b=texelFetch(s,i+ivec2(1,0),0).r,c=texelFetch(s,i+ivec2(0,1),0).r,d=texelFetch(s,i+ivec2(1,1),0).r;
 if(a==0u||b==0u||c==0u||d==0u)return NONE;
 return mix(mix(m(a),m(b),f.x),mix(m(c),m(d),f.x),f.y);
}
float height(vec2 p){float h=at(uT0,uL[0],uN[0],p);if(h==NONE)h=at(uT1,uL[1],uN[1],p);if(h==NONE)h=at(uT2,uL[2],uN[2],p);return h;}
void main(){
 if(uNight>0.5){o=vec4(${VEIL.map(v=>v.toFixed(5)).join(',')},${VEIL_ALPHA});return;}
 vec2 p=(gl_FragCoord.xy/uSize*2.0-1.0)*uHalf;
 float e=height(p);if(e==NONE){o=vec4(0.0);return;}
 float lat=uLat+cos(uLat)*p.y-sin(uLat)*cos(uLat)*p.y*p.y*0.5,cl=cos(lat),tl=tan(lat);
 float az=(uAz.x+dot(uAz.yz,p))*DEG,alt=uAlt.x+dot(uAlt.yz,p),sx=sin(az),sy=cos(az),q=uSpan/(R*cl),a=alt*DEG;
 float E=height(p+vec2(q,0)),W=height(p-vec2(q,0)),N=height(p+vec2(0,q)),S=height(p-vec2(0,q));
 vec2 g=vec2((E==NONE?e:E)-(W==NONE?e:W),(N==NONE?e:N)-(S==NONE?e:S))/(2.0*uSpan);
 float inc=(sin(a)-dot(g,vec2(sx,sy))*cos(a))/sqrt(dot(g,g)+1.0);
 float low=tan((alt-uRadius)*DEG),high=tan((alt+uRadius)*DEG),best=-10.0,t=${START}.0;
 if(inc>0.0)for(int n=0;n<${MAX_STEPS};n++){
  if(t>=${REACH}.0||(uTop-e)/t-t/(2.0*RE)<max(low,best)||best>high)break;
  float k=t/R,dp=k*sy-k*k*sx*sx*tl*0.5,v=height(p+vec2(k*sx/cl*(1.0+k*sy*tl),dp/cl+dp*dp*tl/(2.0*cl)));
  if(v!=NONE)best=max(best,(v-e)/t-t/(2.0*RE));
  t=max(t+${START}.0,t*${GROW});
 }
 float u=clamp((alt-atan(best)/DEG)/uRadius,-1.0,1.0),vis=(acos(-u)+u*sqrt(1.0-u*u))/PI;
 float i=max(0.0,inc),b=min(1.0,vis*(1.35*i+0.22*min(1.0,i/0.04)*max(0.0,1.0-1.35*i)));
 o=vec4(${VEIL.map(v=>v.toFixed(5)).join(',')},${VEIL_ALPHA})*(1.0-b);
}`;
export {perRadian};
