import {R,DEG,destination,tilePixel,decodeElevation} from './core.mjs';

// Two-stage horizon sampling. Coarse observations select windows; they are
// not upper bounds and cannot certify that an unsampled summit does not exist.
export const RIDGE_POLICY=Object.freeze({minDistance:2000,marginDegrees:.35,maxWindows:3,stepM:15,maxTiles:192,zoom:14});
const slope=(d,h,eye)=>(h-eye-d*d/(2*R))/d;
export function selectRidgeWindows(distances,heights,eye,policy=RIDGE_POLICY){
 let best=-Infinity;const angles=Array.from(heights,(h,i)=>Number.isFinite(h)?Math.atan(slope(distances[i],h,eye))/DEG:-Infinity);
 for(const a of angles)best=Math.max(best,a);
 if(!Number.isFinite(best))return [];
 const candidates=[];
 for(let i=0;i<angles.length;i++){
  if(distances[i]<policy.minDistance||angles[i]<best-policy.marginDegrees||!Number.isFinite(angles[i]))continue;
  if(angles[i]<(angles[i-1]??-Infinity)||angles[i]<(angles[i+1]??-Infinity))continue;
  const d=distances[i],half=Math.max(60,d-(distances[i-1]??d), (distances[i+1]??d)-d);
  candidates.push({start:Math.max(policy.minDistance,d-half),end:Math.min(distances.at(-1),d+half),angle:angles[i]});
 }
 const chosen=[];
 for(const c of candidates.sort((a,b)=>b.angle-a.angle||a.start-b.start)){
  if(chosen.some(q=>c.start<=q.end&&q.start<=c.end))continue;
  chosen.push(c);if(chosen.length>=policy.maxWindows)break;
 }
 return chosen.sort((a,b)=>a.start-b.start);
}
// Retain coarse data when fine tiles are unavailable. New missing samples
// remain explicit gaps; never bridge them by inventing elevations.
// The base samples with the extra ones merged in by distance: an extra sample replaces a
// base one at the same distance when its height is known, and adds one where there is
// none. (A merge of two sorted lists; the same result as collecting all into one map.)
export function mergeRaySamples(distances,heights,extra){
 if(!extra?.length)return {distances,heights};
 const inBase=d=>{let lo=0,hi=distances.length-1;while(lo<=hi){const m=(lo+hi)>>1;if(distances[m]===d)return m;if(distances[m]<d)lo=m+1;else hi=m-1}return -1};
 const add=new Map();
 for(const p of extra)if(Number.isFinite(p.h)||!(add.has(p.d)||inBase(p.d)>=0))add.set(p.d,p.h);
 const keys=[...add.keys()].sort((a,b)=>a-b),n=distances.length;
 let size=n;for(const d of keys)if(inBase(d)<0)size++;
 const ds=new Float64Array(size),hs=new Float64Array(size);
 let i=0,j=0,k=0;
 while(i<n||j<keys.length){
  if(j>=keys.length||i<n&&distances[i]<keys[j]){ds[k]=distances[i];hs[k++]=heights[i++]}
  else if(i<n&&distances[i]===keys[j]){ds[k]=keys[j];hs[k++]=add.get(keys[j++]);i++}
  else{ds[k]=keys[j];hs[k++]=add.get(keys[j++])}
 }
 return {distances:ds,heights:hs};
}
// Group native DEM requests by tile. Give tiles serving more directions
// priority, with a stable key tie-break. Bound network and memory use.
// The native samples wanted on rays from..to-1 (rows[j] is ray from+j), in ray order:
// for each, its tile key (an index into keys), ray, distance and pixel offset. Rays can be
// planned in parts (part workers) and the parts' lists joined in ray order.
export async function planRidgeRays({target,distances,rows,from=0,ground,step,eyeHeight=1.6,isCurrent=()=>true,policy=RIDGE_POLICY}){
 const keys=[],keyIndex=new Map(),ray=[],dist=[],offset=[],key=[],eye=ground+eyeHeight;
 for(let j=0;j<rows.length;j++){
  if(!isCurrent())return null;
  const i=from+j,windows=selectRidgeWindows(distances,rows[j],eye,policy),seen=new Set();
  for(const window of windows){
   const positions=new Set();
   for(let d=window.start;d<=window.end;d+=policy.stepM)positions.add(d);
   positions.add(window.end);
   // Replace original coarse elevations at the same distances if the
   // native sample exists; otherwise a coarse false summit could survive.
   for(const d of distances)if(d>=window.start&&d<=window.end)positions.add(d);
   for(const d of positions){
   if(seen.has(d))continue;seen.add(d);
   const [lat,lon]=destination(target.lat,target.lon,i*step,d),p=tilePixel(lat,lon,policy.zoom),k='dem_png/'+p.key;
   let q=keyIndex.get(k);if(q===undefined){q=keys.length;keys.push(k);keyIndex.set(k,q)}
   key.push(q);ray.push(i);dist.push(d);offset.push(p.i);
   }
  }
  if(j%120===119)await new Promise(r=>setTimeout(r,0));
 }
 return {keys,key:Uint32Array.from(key),ray:Uint32Array.from(ray),d:Float64Array.from(dist),offset:Uint32Array.from(offset)};
}
// plans: planRidgeRays results for consecutive ray ranges, in ray order (default: one
// plan of all rays here).
export async function refineRidges({target,distances,heights,ground,step,eyeHeight=1.6,fetchTile,isCurrent=()=>true,onProgress=()=>{},policy=RIDGE_POLICY,plans=null}){
 plans??=[await planRidgeRays({target,distances,rows:heights,from:0,ground,step,eyeHeight,isCurrent,policy})];
 if(!isCurrent()||plans.some(p=>!p))return null;
 const rows=heights.map(()=>[]),tiles=new Map();
 for(const p of plans)for(let e=0;e<p.key.length;e++){
  const key=p.keys[p.key[e]],i=p.ray[e];
  let tile=tiles.get(key);if(!tile){tile={key,points:[],rays:new Set()};tiles.set(key,tile)}
  const sample={d:p.d[e],h:NaN};tile.points.push({sample,i,offset:p.offset[e]});tile.rays.add(i);
 }
 const ordered=[...tiles.values()].sort((a,b)=>b.rays.size-a.rays.size||a.key.localeCompare(b.key));
 const selected=ordered.slice(0,policy.maxTiles),queue=[...selected];let done=0,valid=0,requested=0;
 await Promise.all(Array.from({length:6},async()=>{
  while(queue.length&&isCurrent()){
   const tile=queue.shift(),rgba=await fetchTile(tile.key);
   for(const {sample,i,offset} of tile.points){
    requested++;if(rgba){const h=decodeElevation(rgba[offset],rgba[offset+1],rgba[offset+2]);if(h!=null){sample.h=h;valid++}}
    // If the native tile is unavailable, retain the base interval intact.
    // A present tile with a no-data pixel is instead an explicit gap.
    if(rgba)rows[i].push(sample);
   }
   done++;if(isCurrent())onProgress(done,selected.length);
  }
 }));
 if(!isCurrent())return null;
 return {rows,stats:{candidateTiles:ordered.length,selectedTiles:selected.length,validSamples:valid,requestedSamples:requested,limited:ordered.length>selected.length}};
}
// Summits at their real place (owner 2026-12-25, Diamond Fuji): a summit between two
// 0.25° rays is cut down and moved to a ray (Fuji from Miura: 0.44° off). For the skyline's
// prominent local maxima past minD, the DEM around the crest (to the neighbouring rays,
// ± along) is searched for the pixel of the highest angle; it becomes an extra vertex of
// the skyline at its own azimuth (core horizonAt, which uses it only where it is above the line).
export const PEAK_POLICY=Object.freeze({minD:15000,maxPeaks:32,prominence:.02,reach:4});
export const peakZoom=d=>d<50000?13:12;// half a pixel under 0.03 deg past 15 km; z12 keeps Fuji to 5 m (z9 70 m)
function bearingDistance(lat1,lon1,lat2,lon2){
 const p1=lat1*DEG,p2=lat2*DEG,dl=(lon2-lon1)*DEG;
 const az=Math.atan2(Math.sin(dl)*Math.cos(p2),Math.cos(p1)*Math.sin(p2)-Math.sin(p1)*Math.cos(p2)*Math.cos(dl))/DEG;
 const d=2*R*Math.asin(Math.sqrt(Math.sin((p2-p1)/2)**2+Math.cos(p1)*Math.cos(p2)*Math.sin(dl/2)**2));
 return {az:(az+360)%360,d};
}
export function skylineAngles(distances,heights,refined,eye){
 const n=heights.length,angle=new Float64Array(n).fill(NaN),dist=new Float64Array(n).fill(NaN);
 for(let i=0;i<n;i++){
  const ray=mergeRaySamples(distances,heights[i],refined?.[i]);let best=-Infinity,bd=NaN;
  for(let k=0;k<ray.distances.length;k++){const d=ray.distances[k],h=ray.heights[k];if(!(d>0)||!Number.isFinite(h))continue;const s=(h-eye-d*d/(2*R))/d;if(s>best){best=s;bd=d}}
  if(best>-Infinity){angle[i]=Math.atan(best)/DEG;dist[i]=bd}
 }
 return {angle,dist};
}
export async function findSkylinePeaks({target,distances,heights,refined,ground,eyeHeight,step,fetchTile,isCurrent=()=>true,policy=PEAK_POLICY}){
 const eye=ground+eyeHeight,n=heights.length,{angle,dist}=skylineAngles(distances,heights,refined,eye),at=i=>angle[((i%n)+n)%n],cand=[];
 for(let i=0;i<n;i++){
  const a=angle[i];if(!Number.isFinite(a)||!(dist[i]>=policy.minD)||!(a>=at(i-1)&&a>at(i+1)))continue;
  let left=a,right=a;for(let k=1;k<=policy.reach;k++){left=Math.min(left,at(i-k));right=Math.min(right,at(i+k))}
  if(a-Math.max(left,right)>=policy.prominence)cand.push(i);
 }
 cand.sort((p,q)=>angle[q]-angle[p]);
 const chosen=cand.slice(0,policy.maxPeaks),windows=[],tiles=new Map();
 for(const i of chosen){
  const d=dist[i],z=peakZoom(d),az=i*step,side=step*DEG*d,along=Math.max(1000,.012*d),pts=[];
  for(const [u,v] of [[-along,-side],[-along,side],[along,-side],[along,side]]){const [la,lo]=destination(target.lat,target.lon,az+v/(d+u)/DEG,d+u);pts.push(tilePixel(la,lo,z))}
  const gx=pts.map(p=>{const [,x,y]=p.key.split('/').map(Number);return [x*256+(p.i/4)%256,y*256+Math.floor(p.i/4/256)]});
  const w={i,z,x0:Math.min(...gx.map(g=>g[0])),x1:Math.max(...gx.map(g=>g[0])),y0:Math.min(...gx.map(g=>g[1])),y1:Math.max(...gx.map(g=>g[1]))};
  for(let tx=w.x0>>8;tx<=w.x1>>8;tx++)for(let ty=w.y0>>8;ty<=w.y1>>8;ty++)tiles.set(`dem_png/${z}/${tx}/${ty}`,null);
  windows.push(w);
 }
 const keys=[...tiles.keys()];
 await Promise.all(Array.from({length:6},async()=>{while(keys.length&&isCurrent()){const k=keys.shift();tiles.set(k,await fetchTile(k))}}));
 if(!isCurrent())return null;
 const peaks=[];
 for(const w of windows){
  const N=256*2**w.z;let best=null;
  for(let y=w.y0;y<=w.y1;y++){
   const lat=Math.atan(Math.sinh(Math.PI*(1-2*(y+.5)/N)))/DEG;
   for(let x=w.x0;x<=w.x1;x++){
    const rgba=tiles.get(`dem_png/${w.z}/${x>>8}/${y>>8}`);if(!rgba)continue;
    const o=((y&255)*256+(x&255))*4,h=decodeElevation(rgba[o],rgba[o+1],rgba[o+2]);if(h==null)continue;
    const {az,d}=bearingDistance(target.lat,target.lon,lat,(x+.5)/N*360-180),s=(h-eye-d*d/(2*R))/d;
    if(!best||s>best.s)best={s,az,d,h};
   }
  }
  if(!best)continue;
  // (one on or under the line is kept too: the fine rays read finely around it)
  peaks.push({az:+best.az.toFixed(5),alt:+(Math.atan(best.s)/DEG).toFixed(5),d:Math.round(best.d),h:+best.h.toFixed(1)});
 }
 peaks.sort((p,q)=>p.az-q.az);
 return peaks.filter((p,k)=>k===0||p.az-peaks[k-1].az>1e-4);
}
