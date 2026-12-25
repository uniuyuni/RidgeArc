import {DEG,R} from './core.mjs';
import {decodeElevation} from './core.mjs';
import {isMappedWaterPixel,SEA_LEVEL_TOLERANCE} from './coast-surface.mjs';
import {pixelXY,pixelLatLon,OBSERVER,buildMesh,region} from './terrain-lab-mesh.mjs';
// Fixed southeast research sector, not a global LOD engine. z12 patches
// share a full row/column at the same native sample coordinates.
export const BASE_Z=12,ALL_AROUND_Z=11,DETAIL_Z=14,DETAIL_LIMIT=12;
export const FAR_RADIUS=85000,MEDIUM_LIMIT=40;
// Additional native z12 patches in the initial viewing direction; keep
// the coarse all-round base and independently stitched z14 ridge patches.
export function mediumRegions(observer,bearing){
 const lat=observer.lat*DEG;
 return farRegions(observer,bearing).map(q=>{
  const [a,b]=pixelLatLon(q.x+128,q.y+128,q.z),e=(b-observer.lon)*DEG*R*Math.cos(lat),n=(a-observer.lat)*DEG*R,d=Math.hypot(e,n),az=(Math.atan2(e,n)/DEG+360)%360,delta=Math.abs(((az-bearing+540)%360)-180);
  return {q,d,delta};
 }).filter(p=>p.d<=12000||p.delta<=35).sort((a,b)=> (a.delta/35+a.d/85000*.45)-(b.delta/35+b.d/85000*.45)).map(p=>p.q);
}
export function plansOverlap(a,b){return a.z===b.z&&a.x0<b.x1&&a.x1>b.x0&&a.y0<b.y1&&a.y1>b.y0}
// A coarse complete radial domain, independent of camera bearing. Include
// every tile intersecting a conservative geographic bounding rectangle;
// discard tiles whose center is farther than radius + a safe tile bound.
export function allAroundRegions(observer){
 const z=ALL_AROUND_Z,rad=FAR_RADIUS/R,lat=observer.lat*DEG,lonSpan=Math.asin(Math.sin(rad)/Math.cos(lat))/DEG;
 const [left,top]=pixelXY(observer.lat+rad/DEG,observer.lon-lonSpan,z),[right,bottom]=pixelXY(observer.lat-rad/DEG,observer.lon+lonSpan,z);
 const distance=(a,b)=>{const p=a*DEG,q=b*DEG,dl=q-observer.lon*DEG;return 2*R*Math.asin(Math.min(1,Math.sqrt(Math.sin((p-lat)/2)**2+Math.cos(lat)*Math.cos(p)*Math.sin(dl/2)**2)))};
 const out=[];
 for(let y=Math.floor(top/256)*256;y<=Math.floor(bottom/256)*256;y+=256)for(let x=Math.floor(left/256)*256;x<=Math.floor(right/256)*256;x+=256){
  const [a,b]=pixelLatLon(x+128,y+128,z),[north,west]=pixelLatLon(x,y,z),[south,east]=pixelLatLon(x+256,y+256,z);
  // Latitude then longitude along the widest parallel bounds center-to-edge
  // distance even away from the local tangent plane.
  const bound=R*DEG*(Math.max(north-a,a-south)+Math.max(b-west,east-b)*Math.cos(Math.min(Math.abs(north),Math.abs(south))*DEG));
  const d=distance(a,b);if(d<=FAR_RADIUS+bound)out.push({x,y,size:257,z,d});
 }
 return out.sort((a,b)=>a.d-b.d).map(({d,...q})=>q);
}
export function farRegions(observer=OBSERVER,bearing=null,compact=false){
 const [x,y]=pixelXY(observer.lat,observer.lon,BASE_Z),a=Math.floor(x/256),b=Math.floor(y/256);
 if(bearing!==null)return directionalRegions(observer,bearing,a,b,compact);
 const out=[];
 for(let j=-1;j<=4;j++)for(let i=-1;i<=8;i++)out.push({x:(a+i)*256,y:(b+j)*256,size:257,z:BASE_Z});
 return out;
}
// Include the whole planned forward sector instead of silently cutting off
// at the nearest 60 patches. The compact mode is a comparison, not coverage.
// Tile radius allowance is a local geographic approximation; missing source
// data and the region outside the sector remain unknown.
function directionalRegions(observer,bearing,a,b,compact){
 const out=[],tileMeters=2*Math.PI*R*Math.cos(observer.lat*DEG)/2**BASE_Z;
 const radius=Math.ceil(85000/tileMeters)+2,halfDiag=tileMeters*Math.SQRT1_2;
 for(let j=-radius;j<=radius;j++)for(let i=-radius;i<=radius;i++){
  const x=(a+i)*256,y=(b+j)*256,[lat,lon]=pixelLatLon(x+128,y+128,BASE_Z);
  const east=(lon-observer.lon)*DEG*R*Math.cos(observer.lat*DEG),north=(lat-observer.lat)*DEG*R,d=Math.hypot(east,north);
  const az=(Math.atan2(east,north)/DEG+360)%360,delta=Math.abs(((az-bearing+540)%360)-180);
  const near=Math.abs(i)<=1&&Math.abs(j)<=1;
  if(!near&&(d>85000+halfDiag||delta>35+Math.asin(Math.min(1,halfDiag/Math.max(1,d)))/DEG))continue;
  out.push({x,y,size:257,z:BASE_Z,score:near?-100000+d:d*(1+delta/180)});
 }
 const ordered=out.sort((a,b)=>a.score-b.score);
 return (compact?ordered.slice(0,60):ordered).map(({score,...q})=>q);
}
export async function loadNative(r,fetchTile){
 const n=r.size,h=new Float32Array(n*n),s=new Uint8Array(n*n),sampleInfo=new Uint8Array(n*n),tiles=new Map();
 h.fill(NaN);
 for(const y of [r.y,r.y+n-1])for(const x of [r.x,r.x+n-1]){
  const key=r.z+'/'+Math.floor(x/256)+'/'+Math.floor(y/256);
  if(!tiles.has(key))tiles.set(key,fetchTile('dem_png/'+key));
 }
 await Promise.all([...tiles.values()]);
 for(const [key,p] of tiles)tiles.set(key,await p);
 for(let y=0;y<n;y++)for(let x=0;x<n;x++){
  const px=r.x+x,py=r.y+y,a=tiles.get(r.z+'/'+Math.floor(px/256)+'/'+Math.floor(py/256));
  if(!a)continue;
  const i=((py%256)*256+px%256)*4,v=decodeElevation(a[i],a[i+1],a[i+2]);
  if(v!==null){h[y*n+x]=v;s[y*n+x]=5;sampleInfo[y*n+x]=r.z}
 }
 return {heights:h,sources:s,sampleInfo};
}
// Select high angular elevations by 1-degree bins in the visible mountain
// sector. The coarse skyline is only a candidate, not a certified bound.
export async function classifyNativeWater(r,g,fetchTile){
 const n=r.size,jobs=new Map();
 for(let y=0;y<n;y++)for(let x=0;x<n;x++){
  const i=y*n+x,h=g.heights[i];
  if(Number.isFinite(h)&&Math.abs(h)>SEA_LEVEL_TOLERANCE)continue;
  const px=r.x+x,py=r.y+y,key='pale/'+r.z+'/'+Math.floor(px/256)+'/'+Math.floor(py/256);
  let a=jobs.get(key);if(!a){a=[];jobs.set(key,a)}
  a.push(i,((py%256)*256+px%256)*4);
 }
 await Promise.all([...jobs].map(async([key,items])=>{
  const a=await fetchTile(key);if(!a)return;
  for(let j=0;j<items.length;j+=2)if(isMappedWaterPixel(a,items[j+1])){
   g.heights[items[j]]=0;g.sources[items[j]]=6;if(g.sampleInfo)g.sampleInfo[items[j]]=r.z;
  }
 }));
 return g;
}
export function ridgeCandidates(patches,eye=2,bearing=null,{layered=false,allAround=false}={}){
 const peaks=new Map(),secondary=new Map();
 for(const {region:r,positions,materials,counts,indices,valid} of patches){
  const n=r.size;
  for(let i=0;i<n*n;i++){
   if(!valid[i])continue;
   const e=positions[i*3],north=positions[i*3+1],z=positions[i*3+2],d=Math.hypot(e,north);
   if(d<(layered?8000:20000)||d>85000)continue;
   const az=(Math.atan2(e,north)/DEG+360)%360,front=bearing===null?az>=95&&az<=145:Math.abs(((az-bearing+540)%360)-180)<=35;
   if(!front&&!allAround)continue;
   const angle=Math.atan2(z-eye,d),bin=Math.floor(az),primary=front&&d>=20000;
   const band=d<20000?0:d<45000?1:2,key=Math.floor(az/5)+'/'+band;
   const needPrimary=primary&&(!peaks.has(bin)||angle>peaks.get(bin).angle);
   const needSecondary=layered&&(!secondary.has(key)||angle>secondary.get(key).angle);
   if(needPrimary||needSecondary){
    const [lat,lon]=pixelLatLon(r.x+i%n,r.y+Math.floor(i/n),r.z),[x,y]=pixelXY(lat,lon,DETAIL_Z);
    const q={x:Math.floor(x/256)*256,y:Math.floor(y/256)*256,angle,az,band};
    if(needPrimary)peaks.set(bin,q);if(needSecondary)secondary.set(key,q);
   }
  }
 }
 const votes=new Map();
 for(const p of peaks.values()){const key=p.x+'/'+p.y,old=votes.get(key);if(old){old.votes++;old.angle=Math.max(old.angle,p.angle)}else votes.set(key,{...p,votes:1})}
 const ordered=[...votes.values()].sort((a,b)=>b.votes-a.votes||b.angle-a.angle);
 const selected=new Map(),add=q=>{if(q)selected.set(q.x+'/'+q.y,q)};
 ordered.slice(0,layered?Math.min(8,DETAIL_LIMIT):DETAIL_LIMIT).forEach(add);
 if(layered){
  // Reserve candidates for foreground and other distance bands, then
  // for all-around sectors. Never exceed the explicit patch budget.
  const candidates=[...secondary.values()].sort((a,b)=>b.angle-a.angle),best=list=>list.find(q=>!selected.has(q.x+'/'+q.y));
  for(const band of [0,1,2])if(selected.size<DETAIL_LIMIT)add(best(candidates.filter(q=>q.band===band&&Math.abs(((q.az-(bearing??113.4)+540)%360)-180)<=35)));
  const limit=allAround?DETAIL_LIMIT+8:DETAIL_LIMIT;
  if(allAround)for(let sector=0;sector<8;sector++)if(selected.size<limit)add(best(candidates.filter(q=>Math.floor(q.az/45)===sector)));
  for(const q of [...ordered,...candidates]){if(selected.size>=limit)break;add(q)}
 }
 return [...selected.values()].map(({x,y})=>({x,y,size:257,z:DETAIL_Z}));
}
// Convert a native sample-center rectangle to common pixel-edge units.
// Suppress only base cells wholly inside the replacement region; border
// overlaps are limited to one coarse cell and remain a seam experiment.
export function bounds(r,z){
 const k=2**(z-r.z);return {x0:(r.x+.5)*k,y0:(r.y+.5)*k,x1:(r.x+r.size-.5)*k,y1:(r.y+r.size-.5)*k};
}
export function outsideRegions(r,regions){
 const bs=regions.map(q=>bounds(q,r.z));
 return (x,y)=>!bs.some(b=>r.x+x+.5>=b.x0&&r.x+x+1.5<=b.x1&&r.y+y+.5>=b.y0&&r.y+y+1.5<=b.y1);
}
export function coverageForDetail(r,g){
 // Do not replace a coarse patch where high detail has missing samples.
 return g.heights.every(Number.isFinite);
}
export function farMesh(r,g,exclude=[],observer=OBSERVER){return buildMesh(r,g.heights,g.sources,observer,outsideRegions(r,exclude),g.flags,g.sampleInfo)}
