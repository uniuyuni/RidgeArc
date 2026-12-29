// Where on the map the subject can be seen from (R03), and how much of it: the terrain is
// followed outward from the subject along rays, once per ray, for a few points of the
// subject's mountain. A point of the mountain sees a place exactly when that place sees it.
import {perRadian,REFF,UNLOADED,SEA} from './map-sunlight-core.mjs';

const DEG=Math.PI/180,R=6371000,EYE=1.6,AROUND=15000,SIDE=2000;
export const MIN_ZOOM=9,FARTHEST=400000; // Mt Fuji has been photographed from 320 km
export const HIDDEN=0,TOP=1,MIDDLE=2,LOW=3;
// Parts of the mountain's height, from the top down, that separate the three colours.
export const PARTS=[.25,.6];
export const COLORS=[[255,170,60],[232,62,110],[120,20,130]],ALPHA=.6; // C, the owner 2026-12-29
export const classOf=part=>part<0?HIDDEN:part<PARTS[0]?TOP:part<PARTS[1]?MIDDLE:LOW;

const X=lon=>(lon+180)*DEG,Y=lat=>Math.PI-Math.asinh(Math.tan(lat*DEG));
const latOf=y=>Math.atan(Math.sinh(Math.PI-y))/DEG;
export function towards(from,lat,lon){ // bearing (radians) and distance (m)
 const a=from.lat*DEG,b=lat*DEG,l=(lon-from.lon)*DEG,s=Math.sin((b-a)/2),t=Math.sin(l/2),h=s*s+Math.cos(a)*Math.cos(b)*t*t;
 return {az:Math.atan2(Math.sin(l)*Math.cos(b),Math.cos(a)*Math.sin(b)-Math.sin(a)*Math.cos(b)*Math.cos(l)),d:2*R*Math.asin(Math.min(1,Math.sqrt(h)))};
}
// The view (centre, map zoom, size in CSS pixels) as seen from the subject.
export function planRays(view,subject){
 const S=perRadian(view.zoom),cx=X(view.lon),cy=Y(view.lat),metre=R*Math.cos(view.lat*DEG)/S;
 const at=(i,j)=>towards(subject,latOf(cy+(j-view.h/2)/S),(cx+(i-view.w/2)/S)/DEG-180);
 const sx=(X(subject.lon)-cx)*S+view.w/2,sy=(Y(subject.lat)-cy)*S+view.h/2,inside=sx>-20&&sy>-20&&sx<view.w+20&&sy<view.h+20;
 const mid=at(view.w/2,view.h/2).az;let near=inside?0:Infinity,far=0,lo=0,hi=0;
 for(let k=0;k<=40;k++)for(const [i,j] of [[k/40*view.w,0],[k/40*view.w,view.h],[0,k/40*view.h],[view.w,k/40*view.h]]){
  const p=at(i,j),turn=Math.atan2(Math.sin(p.az-mid),Math.cos(p.az-mid));near=Math.min(near,p.d);far=Math.max(far,p.d);lo=Math.min(lo,turn);hi=Math.max(hi,turn)}
 far=Math.min(far,FARTHEST);
 const span=inside?2*Math.PI:Math.min(2*Math.PI,(hi-lo)*1.002+1e-6),rays=Math.max(8,Math.min(6000,Math.ceil(span*far/metre)));
 return {metre,near,far,az0:inside?0:mid+lo-(span-(hi-lo))/2,span,rays,reachable:near<far};
}
// The DEM grids: fine over the map, finest at the summit, and coarser ground between.
// Only the tiles listed in keys are needed; the finest grid that has a place is used.
export function planGrids(view,subject,plan,maxFine=140,maxBetween=120){
 const S=perRadian(view.zoom),cx=X(view.lon),cy=Y(view.lat);
 const box=(z,x,y,hx,hy)=>{const T=perRadian(z)/256,c=v=>Math.max(0,Math.min(2**z-1,Math.floor(v))),x0=c((x-hx)*T),x1=c((x+hx)*T),y0=c((y-hy)*T),y1=c((y+hy)*T);
  const keys=[];for(let b=y0;b<=y1;b++)for(let a=x0;a<=x1;a++)keys.push([a,b]);return {z,keys}};
 const side=m=>m/(R*Math.cos(view.lat*DEG)),fine=z=>box(z,cx,cy,view.w/2/S+side(SIDE),view.h/2/S+side(SIDE));
 let z=Math.min(14,Math.floor(view.zoom+.01)+2),f=fine(z);while(z>10&&f.keys.length>maxFine)f=fine(--z);
 const near=m=>m/(R*Math.cos(subject.lat*DEG)),grids=[f,box(14,X(subject.lon),Y(subject.lat),near(1200),near(1200)),box(12,X(subject.lon),Y(subject.lat),near(AROUND),near(AROUND))];
 if(plan.near>AROUND*.9)for(let zb=Math.min(12,z);;zb--){
  const T=perRadian(zb)/256,set=new Map(),to=plan.far,n=Math.ceil(plan.span*to*T/(R*.7)*2)+1;
  for(let a=0;a<=n;a++)for(let d=AROUND*.8;d<=to;d+=2500){const p=ahead(subject,plan.az0+plan.span*a/n,d),x=X(p.lon),y=Y(p.lat),u=x*T,v=y*T;
   if(Math.abs(x-cx)<view.w/2/S&&Math.abs(y-cy)<view.h/2/S)break; // the fine grid from here on
   for(const q of [-.08,.08])for(const r of [-.08,.08]){const k=[Math.floor(u+q),Math.floor(v+r)];set.set(k.join(),k)}}
  if(zb<=10||set.size<=maxBetween){grids.push({z:zb,keys:[...set.values()]});break}
 }
 // One grid per zoom level.
 const by=new Map();for(const g of grids){const m=by.get(g.z)??by.set(g.z,new Map()).get(g.z);for(const k of g.keys)m.set(k.join(),k)}
 return [...by].sort((a,b)=>b[0]-a[0]).map(([z,m])=>({z,keys:[...m.values()].map(([x,y])=>z+'/'+x+'/'+y)}));
}
export function ahead(from,az,d){
 const a=from.lat*DEG,k=d/R,s=Math.sin(a)*Math.cos(k)+Math.cos(a)*Math.sin(k)*Math.cos(az);
 return {lat:Math.asin(s)/DEG,lon:from.lon+Math.atan2(Math.sin(az)*Math.sin(k)*Math.cos(a),Math.cos(k)-Math.sin(a)*s)/DEG};
}
// Height at Mercator radians (x east from 180 W, y south from the top); NaN if not loaded.
export function sampler(grids,tiles){
 const L=grids.map(({z,keys})=>{let x0=Infinity,y0=Infinity,x1=0,y1=0;for(const k of keys){const [,x,y]=k.split('/').map(Number);x0=Math.min(x0,x);y0=Math.min(y0,y);x1=Math.max(x1,x);y1=Math.max(y1,y)}
  const nx=x1-x0+1,ny=y1-y0+1,at=new Array(nx*ny).fill(null);for(const k of keys){const [,x,y]=k.split('/').map(Number);at[(y-y0)*nx+x-x0]=tiles.get(k)??null}
  return {S:perRadian(z),ox:x0*256+.5,oy:y0*256+.5,nx,w:nx*256,h:ny*256,at}});
 const get=(l,i,j)=>{const t=l.at[(j>>8)*l.nx+(i>>8)];return t?t[(j&255)*256+(i&255)]:UNLOADED},m=v=>v===SEA?0:(v-2)/10-600;
 return (x,y)=>{for(const l of L){const u=x*l.S-l.ox,v=y*l.S-l.oy,i=Math.floor(u),j=Math.floor(v);if(i<0||j<0||i+1>=l.w||j+1>=l.h)continue;
  let a,b,c,d;const p=i&255,q=j&255;
  if(p<255&&q<255){const t=l.at[(j>>8)*l.nx+(i>>8)];if(!t)continue;const o=q*256+p;a=t[o];b=t[o+1];c=t[o+256];d=t[o+257]}
  else{a=get(l,i,j);b=get(l,i+1,j);c=get(l,i,j+1);d=get(l,i+1,j+1)}
  if(!a||!b||!c||!d)continue;const f=u-i,g=v-j;return (m(a)*(1-f)+m(b)*f)*(1-g)+(m(c)*(1-f)+m(d)*f)*g}
  return NaN};
}
// The subject's top, and the height of its mountain: down to the lowest ground within
// 15 km, the middle value of all directions. Null while its ground is not loaded.
export function measure(subject,height){
 const at=(az,d)=>{const p=ahead(subject,az,d);return height(X(p.lon),Y(p.lat))};
 let top=at(0,0);if(Number.isNaN(top))return null;
 for(let a=0;a<8;a++)for(const d of [8,16]){const h=at(a*Math.PI/4,d);if(h>top)top=h}
 const lows=[];for(let a=0;a<72;a++){let low=top;for(let d=0;d<AROUND;d+=100){const h=at(a*5*DEG,d);if(h<low)low=h}lows.push(low)}
 return {top,relief:top-lows.sort((a,b)=>a-b)[36]};
}
const EVEN=24;
export const FLAT=20; // m: a rock or a point on level ground is one point, as high as a person
// The class of every sample along every ray.
export function sweep(subject,size,plan,height){
 const {top,relief}=size,tol=.1*relief,over=Math.max(10,.02*relief),xs=[];
 const wide=Math.max(5,plan.metre/3),start=Math.max(0,plan.near-SIDE);
 for(let d=0;d<=plan.far+wide;d+=d<3000?Math.min(20,wide):d<start?60:wide)xs.push(d);
 const N=xs.length,first=Math.max(1,xs.findIndex(d=>d>=plan.near-wide)),D=Float64Array.from(xs),Z=new Float64Array(N),H=new Float64Array(N),out=new Uint8Array(N*plan.rays),part=new Float32Array(N),peak=new Uint8Array(N);
 const la=subject.lat*DEG,sl=Math.sin(la),cl=Math.cos(la),X0=X(subject.lon),ck=D.map(d=>Math.cos(d/R)),sk=D.map(d=>Math.sin(d/R)),drop=D.map(d=>d*d/(2*REFF));
 for(let r=0;r<plan.rays;r++){
  const az=plan.az0+(r+.5)/plan.rays*plan.span,sa=Math.sin(az),ca=Math.cos(az);let gap=N;
  for(let j=0;j<N;j++){const s=sl*ck[j]+cl*sk[j]*ca,h=height(X0+Math.atan2(sa*sk[j]*cl,ck[j]-sl*s),Math.PI-Math.atanh(s));
   if(h!==h){if(gap===N)gap=j;H[j]=-1e4}else H[j]=h;Z[j]=H[j]-drop[j]}
  // The mountain on this ray: from the top down to where other ground starts to rise. A
  // crater or a shoulder near the top belongs to it; so does a rim that hides the summit.
  let low=top,foot=0;
  if(relief>=FLAT)for(let j=1;j<gap;j++){const h=H[j];if(h>top+over||h>low+tol&&low<top-tol&&h<=top-2*tol)break;if(h<low){low=h;foot=j}}
  const from=new Set([0]);if(foot){let band=0;while(band<foot&&H[band+1]>top-tol)band++;
   // What stands out against the sky from any side (the upper hull), where each colour
   // begins, and evenly spaced points between.
   for(const [a,b] of [[0,band],[0,foot]]){const hull=[];for(let j=a;j<=b;j++){while(hull.length>1){const p=hull.at(-2),q=hull.at(-1);if((Z[q]-Z[p])*(D[j]-D[p])>(Z[j]-Z[p])*(D[q]-D[p]))break;hull.pop()}hull.push(j)}for(const j of hull)from.add(j)}
   for(const c of PARTS){let j=0;while(j<foot&&(top-H[j])/relief<c)j++;for(let k=0;k<3&&j+k*4<=foot;k++)from.add(j+k*4)}
   for(let k=1;k<=8;k++)from.add(Math.round(band*k/8));for(let k=1;k<=EVEN;k++)from.add(Math.round(band+(foot-band)*k/EVEN))}
  part.fill(-1);peak.fill(0);
  for(const i of from){
   const x0=D[i],z0=i?Z[i]:top+(relief<FLAT?EYE:0),h0=i?H[i]:top,isTop=!i||h0>top-tol,p=relief<FLAT?1:Math.max(0,Math.min(1,(top-h0)/relief));let m=-Infinity;
   for(let j=i+1;j<N;j++){const dx=D[j]-x0,k=(Z[j]-z0)/dx;
    if(j>=first&&k+EYE/dx>=m){if(p>part[j])part[j]=p;if(isTop)peak[j]=1}
    if(k>m)m=k}
  }
  const o=r*N;for(let j=first;j<N&&j<gap;j++)if(peak[j])out[o+j]=classOf(part[j]);
 }
 return {D,N,classes:out};
}
// RGBA (not premultiplied) for the view.
export function paint(view,subject,plan,swept){
 const {D,N,classes}=swept,{w,h}=view,S=perRadian(view.zoom),cx=X(view.lon),cy=Y(view.lat),out=new Uint8ClampedArray(w*h*4);
 const unit=5,index=new Uint32Array(Math.ceil(D[N-1]/unit)+2);for(let k=0,j=0;k<index.length;k++){while(j<N-1&&Math.abs(D[j+1]-k*unit)<=Math.abs(D[j]-k*unit))j++;index[k]=j}
 const a=subject.lat*DEG,sa=Math.sin(a),ca=Math.cos(a),X0=X(subject.lon),TAU=2*Math.PI,alpha=ALPHA*255;
 const sl=Float64Array.from({length:w},(_,i)=>Math.sin(cx+(i+.5-w/2)/S-X0)),cl=Float64Array.from({length:w},(_,i)=>Math.cos(cx+(i+.5-w/2)/S-X0));
 for(let j=0;j<h;j++){const b=Math.atan(Math.sinh(Math.PI-(cy+(j+.5-h/2)/S))),sb=Math.sin(b),cb=Math.cos(b);
  for(let i=0;i<w;i++){const e=sl[i]*cb,n=ca*sb-sa*cb*cl[i],d=R*Math.atan2(Math.sqrt(e*e+n*n),sa*sb+ca*cb*cl[i]);if(d>plan.far+1)continue;
   let t=(Math.atan2(e,n)-plan.az0)%TAU;if(t<0)t+=TAU;if(t>=plan.span){if(t>plan.span*1.01&&t<TAU-plan.span*.01)continue;t=t>plan.span*1.01?0:plan.span*.999999}
   const c=classes[Math.floor(t/plan.span*plan.rays)*N+index[Math.round(d/unit)]];if(!c)continue;
   const o=(j*w+i)*4,q=COLORS[c-1];out[o]=q[0];out[o+1]=q[1];out[o+2]=q[2];out[o+3]=alpha}}
 return out;
}
