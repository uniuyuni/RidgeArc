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
