import {targetDirection} from './location-geometry.mjs';
import {DEG,wrap,angleDelta} from './core.mjs';
import {firstSurface} from './coast-surface.mjs';

export const MOUNTAIN_SOURCE='国土地理院「日本の主な山岳標高一覧（1003山）」2026年3月31日版を加工';
// Fuji's crater rim [height, lat, lon]: the highest pixel per 15 deg around the crater, GSI
// DEM z14 (measured 2026-12-26). From many places the skyline is another part of the rim than
// the catalog summit (Takao: 白山岳 side, 500-700 m nearer), and the name was dropped. A wider
// tolerance instead would name other mountains (大菩薩嶺 on a top 3.7 km before it).
const SUMMIT_RIMS={'富士山＜剣ヶ峯＞':[
 [3720,35.36613,138.73179],[3723,35.36592,138.73222],[3720,35.36550,138.73265],[3728,35.36424,138.73368],
 [3730,35.36410,138.73385],[3739,35.36284,138.73419],[3740,35.36263,138.73402],[3722,35.36207,138.73402],
 [3732,35.36081,138.73342],[3729,35.36067,138.73325],[3723,35.36025,138.73248],[3714,35.35941,138.73076],
 [3731,35.35941,138.73007],[3728,35.35962,138.72964],[3760,35.36032,138.72767],[3774,35.36060,138.72741],
 [3764,35.36116,138.72707],[3741,35.36207,138.72707],[3738,35.36361,138.72698],[3741,35.36382,138.72698],
 [3724,35.36508,138.72750],[3731,35.36620,138.72827],[3753,35.36655,138.72939],[3755,35.36662,138.72956]
]};
export function visiblePeaks(catalog,profile,observer){
 if(!profile||!Number.isFinite(observer.height))return [];
 const out=[],count=profile.surfaces.length,step=360/count;
 // The direction of a summit whose place is on a measured visible surface, or null.
 const seen=(lat,lon,height)=>{
  const direction=targetDirection(observer,{lat,lon,height});
  if(direction.distance<30||direction.distance>342400)return null;
  const f=wrap(direction.az)/step,i=Math.floor(f),j=(i+1)%count;
  const epsilon=Math.max(40,Math.min(450,direction.distance*Math.tan(step*DEG)));
  // A catalog summit may be narrower than the measured ray spacing. Verify
  // that a nearby sampled visible surface is consistent with its depth.
  // A nearer surface on both rays excludes the candidate; unresolved cases
  // are not labeled as identified summits.
  const hits=[i,j].map(k=>firstSurface(profile.surfaces[k],Math.tan(direction.alt*DEG)));
  const near=hits.every(d=>d!==null&&d<direction.distance-epsilon);
  if(near)return null;
  const matches=[i,j].some((k,n)=>{
   const d=hits[n],p=profile.surfaces[k].peak;
   return d!==null&&Math.abs(d-direction.distance)<=epsilon||
    p&&Math.abs(p.distance-direction.distance)<=epsilon&&Math.abs((profile.total[k]??-100)-direction.alt)<=Math.max(.04,step*.6);
  });
  return matches?direction:null;
 };
 for(const [name,height,lat,lon] of catalog){
  let direction=seen(lat,lon,height);
  // The label stands at the highest visible part of the rim; the place, height and distance
  // stay the summit's.
  if(!direction&&SUMMIT_RIMS[name]){
   const rim=SUMMIT_RIMS[name].map(([h,la,lo])=>seen(la,lo,h)).filter(Boolean).sort((a,b)=>b.alt-a.alt)[0];
   if(rim)direction={...targetDirection(observer,{lat,lon,height}),az:rim.az,alt:rim.alt};
  }
  if(direction)out.push({name,height,lat,lon,...direction,provisional:true});
 }
 return out;
}
// How far up the slanted band (its corners) must go to clear every time label, from 0: for
// one label the overlap is an interval of the shift (separating axes: the two of the label,
// the two of the band), and its upper end clears it.
function clearShift(corners,angle,times){
 const axes=[0,Math.PI/2,angle,angle+Math.PI/2].map(a=>[Math.cos(a),Math.sin(a)].map(v=>Math.abs(v)<1e-12?0:v));
 const spans=times.map(o=>{
  let from=-Infinity,to=Infinity;const rect=[[o.x,o.y],[o.x+o.w,o.y],[o.x,o.y+o.h],[o.x+o.w,o.y+o.h]];
  for(const [u,v] of axes){
   const p=corners.map(([x,y])=>x*u+y*v),q=rect.map(([x,y])=>x*u+y*v),a=Math.min(...p)-Math.max(...q),b=Math.max(...p)-Math.min(...q);
   if(v===0){if(a>=0||b<=0)return null;continue}
   from=Math.max(from,Math.min(a/v,b/v));to=Math.min(to,Math.max(a/v,b/v));
  }
  return from<to?[from,to]:null;
 }).filter(Boolean).sort((a,b)=>a[0]-b[0]);
 let shift=0;for(const [from,to] of spans)if(from<shift&&to>shift)shift=to;
 return shift;
}
// A name over a time label goes up just past it, joined to its summit by a line (owner
// 2026-12-26); at most its own length, so that it stays nearer its summit than it is long.
export function layoutPeakLabels(peaks,project,w,h,measure,reserved=[]){
 const result=[],occupied=[],angle=-Math.PI/3,c=Math.cos(angle),s=Math.sin(angle);
 // Preserve the original summit priority. Names give way to the time labels.
 const sorted=[...peaks].sort((a,b)=>b.alt-a.alt||a.distance-b.distance);
 for(const p of sorted){
  const [x,y]=project(p.az,p.alt);if(x<4||x>w-4||y<20||y>h-28)continue;
  const label=p.name+' '+p.height+'m',distanceLabel=(p.distance/1000).toFixed(1)+'km';
  const length=Math.max(measure(label),measure(distanceLabel))+12;
  const corners=[[0,-28],[length,-28],[0,3],[length,3]].map(([a,b])=>[x+a*c-b*s,y+a*s+b*c]);
  const shift=clearShift(corners,angle,reserved);if(shift>length)continue;
  const ty=y-shift,lx=x+c*length,ly=ty+s*length;for(const q of corners)q[1]-=shift;
  const minX=Math.min(x,lx,...corners.map(p=>p[0])),maxX=Math.max(x,lx,...corners.map(p=>p[0])),minY=Math.min(ty,ly,...corners.map(p=>p[1])),maxY=Math.max(ty,ly,...corners.map(p=>p[1]));
  const box={x:minX,y:minY,w:maxX-minX,h:maxY-minY};
  if(box.x<3||box.x+box.w>w-3||box.y<24||box.y+box.h>h-28||occupied.some(o=>o.x<box.x+box.w&&o.x+o.w>box.x&&o.y<box.y+box.h&&o.y+o.h>box.y))continue;
  occupied.push(box);result.push({...p,x,y,length,tx:x,ty,angle,label,distanceLabel,box,side:1,leaderX:lx,leaderY:ly});
 }
 return result;
}
// The label drawn at a point of the picture: its slanted band of text, or the dot at the
// summit (not the line between them); within `slop` px of one when the point is on none (a finger).
export function peakLabelAt(labels,x,y,slop=0){
 const near=m=>labels.find(p=>{
  const dx=x-p.tx,dy=y-p.ty,c=Math.cos(p.angle),s=Math.sin(p.angle),a=dx*c+dy*s,b=dy*c-dx*s;
  return Math.hypot(x-p.x,y-p.y)<=6+m||(a>=-m&&a<=p.length+m&&b>=-28-m&&b<=3+m);
 });
 return near(0)??(slop?near(slop):null)??null;
}
// Resolver uses official locality results, not invented landmark names.
// Debounce on the caller; bounded in-memory cache avoids repeated requests.
export function localityResolver({fetcher=fetch,timeout=6000}={}){
 const cache=new Map();
 return async function resolve(lat,lon){
  const key=lat.toFixed(4)+','+lon.toFixed(4);
  if(cache.has(key))return cache.get(key);
  const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),timeout);
  try{
   const url='https://mreversegeocoder.gsi.go.jp/reverse-geocoder/LonLatToAddress?lat='+encodeURIComponent(lat)+'&lon='+encodeURIComponent(lon);
   const response=await fetcher(url,{signal:controller.signal});
   if(!response.ok)throw Error('HTTP '+response.status);
   const {results}=await response.json(),name=typeof results?.lv01Nm==='string'?results.lv01Nm.trim().slice(0,100):null;
   if(cache.size>=128)cache.delete(cache.keys().next().value);
   cache.set(key,name);return name;
  }finally{clearTimeout(timer)}
 }
}
