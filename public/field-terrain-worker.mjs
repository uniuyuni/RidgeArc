import {getTile,tileStats} from './terrain-store.mjs';
import {packSurfaces,packedBuffers,concatPacked} from './profile-flat.mjs';
import {nearShore,applyShore,NEAR_HALF} from './near-shore.mjs';
import {slopeUnits} from './slope-units.mjs';
import {faceSlopes,SMOOTH_M} from './surface-normals.mjs';
import {refineRidges,planRidgeRays,mergeRaySamples,selectRidgeWindows,findSkylinePeaks,peakZoom,RIDGE_POLICY,PEAK_POLICY} from './adaptive-terrain.mjs';
import {createRayStore,indexedDbBackend,rayModel,baseKey,heightKey,packBase,unpackBase,packRefined,unpackRefined} from './ray-store.mjs';
import {DEG,clamp,angleDelta,farReach,destination,tilePixel,decodeElevation,elevationStencil,interpolatedHeight,projectTerrainRay} from './core.mjs';
import {isMappedWaterPixel,waterRanges,SEA_LEVEL_TOLERANCE} from './coast-surface.mjs';
import {receiverHorizon,normalFromSamples,lightDay} from './light-engine.mjs';
import {shadowMargins,shiftedGrid} from './terrain-shadow.mjs';
const step=.25,N=1440;
const pointKey=({lat,lon})=>[lat,lon].join('/');
// Local east/north offset in metres from a to b (fine for a few km).
function metresBetween(a,b){const R=6371000,dy=(b.lat-a.lat)*Math.PI/180*R,dx=(b.lon-a.lon)*Math.PI/180*R*Math.cos((a.lat+b.lat)/2*Math.PI/180);return {dx,dy,d:Math.hypot(dx,dy)}}
let generation=0;
// Stage timings for the load measurement (design 4.6); sent with the profile.
let timing=null;const now=()=>performance.now();
function resetTiming(){timing={start:now(),sources:{},stage:{},tiles:{...tileStats}}}
function addTime(group,name,ms){const t=timing?.[group];if(t)t[name]=(t[name]??0)+ms}
const pause=()=>new Promise(r=>setTimeout(r,0));
const bands=[
 // Resolve nearby rock stacks and small islands at native DEM scale.
 // At 800 m the 0.25-degree azimuth spacing is already about 3.5 m;
 // avoid claiming 1 m angular resolution and keep the all-direction workload bounded.
 {start:2,end:800,inc:2,quality:'fine'},
 {start:805,end:1000,inc:5,quality:'near'},
 {start:1010,end:2000,inc:10,quality:'near'},
 {start:2025,end:8000,inc:40,quality:'mid'},
 {start:8080,end:70000,inc:180,quality:'far'},
 // Beyond 70 km out to where 3,776 m sinks below the horizon (owner, 2026-12-25; design
 // docs/far-terrain-design-2026-12-25.md): only what can show above it is read.
 {start:70500,end:150000,inc:500,quality:'xfar'},
 {start:150800,end:342400,inc:800,quality:'xfar'}
];
const sourcePlan=[
 {id:'dem1a_png',name:'1m',z:17,groups:['fine'],smooth:true,minD:2},
 {id:'dem5a_png',name:'5m A',z:15,groups:['fine','near'],smooth:true,minD:5},
 {id:'dem5b_png',name:'5m B',z:15,groups:['fine','near'],smooth:true,minD:5},
 {id:'dem5c_png',name:'5m C',z:15,groups:['fine','near'],smooth:true,minD:5},
 {id:'dem_png',name:'10m',z:14,groups:['fine','near'],smooth:true,minD:10},
 {id:'dem_png',name:'中景',z:13,groups:['mid'],smooth:false,minD:0},
 {id:'dem_png',name:'遠景',z:12,groups:['far'],smooth:false,minD:0}
];

// Far samples (group xfar): not read past dmax (the eye's horizon plus where 3,776 m sinks
// below it: height 0, below the horizon); the rest from the z9 DEM (z8 beyond 150 km: a
// pixel ~250 / 500 m against the 500 / 800 m step; few tiles, as the network is the cost). Where the land can show above the
// horizon (within 300 m of the height needed there) and at a crest along the ray, the
// highest of the sample and two points a third of a step either side, so a summit between samples is not cut down (the
// skyline's summits are then read finely by the ridge refinement). No data: the sea.
let farMs=null;const R_EARTH=6371000,XFAR={id:'dem_png',name:'遠方',z:9,groups:['xfar'],smooth:false,minD:0},XFAR2={id:'dem_png',name:'遠方2',z:8,groups:['xfar2'],smooth:false,minD:0};
export const farLimits=groundH=>farReach(Math.max(0,groundH??0)+50);
async function resolveFar(samples,ground,stats,isCurrent,requests){
 const t0=now(),{dh,dmax}=farLimits(ground.h),near=[],idx=[];
 for(let j=0;j<samples.length;j++){const p=samples[j];if(p.group!=='xfar'||p.h!=null||p.farDone)continue;p.farDone=true;if(p.d>dmax){p.h=0;continue}p.group=p.d<=150000?'xfar':'xfar2';near.push(p);idx.push(j)}
 if(!near.length)return;
 await resolveSamples(near,ground,XFAR,stats,isCurrent,requests);if(!isCurrent())return;await resolveSamples(near,ground,XFAR2,stats,isCurrent,requests);if(!isCurrent())return;
 const t1=now(),subs=[];
 for(let k=0;k<near.length;k++){const p=near[k];if(p.h==null)continue;const need=p.d>dh?(p.d-dh)**2/(2*R_EARTH):0;if(p.h+300<need)continue;
  const j=idx[k],a=samples[j-1],b=samples[j+1];if(a?.az===p.az&&a.h>p.h||b?.az===p.az&&b.h>p.h)continue;
  for(const q of [a,b]){if(!q||q.az!==p.az||!(q.d>=70000))continue;const u=1/3;subs.push({lat:p.lat+(q.lat-p.lat)*u,lon:p.lon+(q.lon-p.lon)*u,d:p.d+(q.d-p.d)*u,group:p.group,h:null,of:p})}}
 await resolveSamples(subs,ground,XFAR,stats,isCurrent,requests);if(!isCurrent())return;await resolveSamples(subs,ground,XFAR2,stats,isCurrent,requests);
 for(const q of subs)if(q.h!=null&&q.h>q.of.h)q.of.h=q.h;
 for(const p of near)p.group='xfar';
 farMs={read:t1-t0,subs:now()-t1,n:near.length,read_n:subs.length};
}
function lookup(p,loaded,source){const a=loaded.get(source+'/'+p.key);return a?decodeElevation(a[p.i],a[p.i+1],a[p.i+2]):null}
function stencil(sample,source){
 return source.smooth?elevationStencil(sample.lat,sample.lon,source.z):[{...tilePixel(sample.lat,sample.lon,source.z),w:1}];
}
// field: 'h' for the result; 'h10' keeps the coarse stage's own 10 m values apart.
// Per sample, the Web Mercator position (fractions of the world) once, so each source's
// pixel position is the same arithmetic as tilePixel/elevationStencil without building
// stencil objects and key strings per sample (the hot path: ~10^6 samples a load).
function mercator(p){if(p.mx===undefined){p.mx=(p.lon+180)/360;p.my=(1-Math.asinh(Math.tan(p.lat*DEG))/Math.PI)/2}}
const TILE_SHIFT=2**22,tileId=(tx,ty)=>tx*TILE_SHIFT+ty;
// field: 'h' for the result; 'h10' keeps the coarse stage's own 10 m values apart.
async function resolveSamples(samples,ground,source,stats,isCurrent,requests,field='h'){
 const candidates=samples.filter(p=>p[field]==null&&source.groups.includes(p.group)&&p.d>=source.minD);
 if(!candidates.length&&ground.h!=null)return;
 if(!candidates.length&&!source.smooth)return;
 const n=256*2**source.z,off=source.smooth?.5:0,ids=new Set();
 for(const p of candidates){
  mercator(p);const x=p.mx*n-off,y=p.my*n-off,ix=Math.floor(x),iy=Math.floor(y);
  ids.add(tileId(ix>>8,iy>>8));
  if(source.smooth){ids.add(tileId((ix+1)>>8,iy>>8));ids.add(tileId(ix>>8,(iy+1)>>8));ids.add(tileId((ix+1)>>8,(iy+1)>>8))}
 }
 const keys=new Map();for(const id of ids)keys.set(source.id+'/'+source.z+'/'+Math.floor(id/TILE_SHIFT)+'/'+id%TILE_SHIFT,id);
 if(source.smooth)for(const q of stencil(ground,source))if(!keys.has(source.id+'/'+q.key)){const [,tx,ty]=q.key.split('/').map(Number);keys.set(source.id+'/'+q.key,tileId(tx,ty))}
 const loaded=new Map(),byId=new Map(),queue=[...keys.keys()];let done=0;const loadStart=now();
 await Promise.all(Array.from({length:6},async()=>{
  while(queue.length&&isCurrent()){const key=queue.pop(),a=await getTile(key,requests);loaded.set(key,a);byId.set(keys.get(key),a);done++;
   if(isCurrent()&&(done===keys.size||done%8===0))postMessage({type:'progress',id:generation,message:'標高取得 '+source.name+' '+done+'/'+keys.size+' タイル',done,total:keys.size});
  }
 }));
 if(!isCurrent())return;
 addTime('sources',source.name+' tiles',now()-loadStart);const interpStart=now();
 const read=p=>lookup(p,loaded,source.id);
 const localGround=source.smooth?interpolatedHeight(stencil(ground,source),read):null;
 if(ground.h==null&&localGround!=null){ground.h=localGround;ground.source=source.name}
 // One pixel's height, or null (missing tile or no-data pixel).
 const px=(gx,gy)=>{const a=byId.get(tileId(gx>>8,gy>>8));if(!a)return null;const i=(((gy&255)*256)+(gx&255))*4;return decodeElevation(a[i],a[i+1],a[i+2])};
 let used=0;
 for(const p of candidates){
  let h;
  const x=p.mx*n-off,y=p.my*n-off,ix=Math.floor(x),iy=Math.floor(y);
  if(!source.smooth)h=px(ix,iy);
  else{
   // Same corners, weights and order as elevationStencil + interpolatedHeight.
   const fx=x-ix,fy=y-iy,w=[(1-fx)*(1-fy),fx*(1-fy),(1-fx)*fy,fx*fy],cx=[ix,ix+1,ix,ix+1],cy=[iy,iy,iy+1,iy+1];
   let sum=0,ws=0;h=0;
   for(let k=0;k<4;k++){if(!(w[k]>1e-12))continue;const v=px(cx[k],cy[k]);if(v==null){h=null;break}sum+=v*w[k];ws+=w[k]}
   if(h!==null)h=ws>0?sum/ws:null;
  }
  if(h==null)continue;
  // Reduce false nearby walls caused by vertical offsets between DEM sources.
  const correction=ground.h!=null&&localGround!=null?(ground.h-localGround)*clamp(1-p.d/300,0,1):0;
  p[field]=h+correction;if(field==='h')p.source=source.name;used++;
 }
 stats[source.name]=(stats[source.name]||0)+used;
 addTime('sources',source.name+' sample',now()-interpStart);
}
// The observer's ground as resolveSamples would set it: the first smooth source
// (1 m, then 5 m, then 10 m) with a value at the observer.
async function resolveGround(ground,isCurrent,requests){
 for(const source of sourcePlan){
  if(!source.smooth||ground.h!=null||!isCurrent())continue;
  const loaded=new Map();
  for(const q of stencil(ground,source)){const key=source.id+'/'+q.key;if(!loaded.has(key))loaded.set(key,await getTile(key,requests))}
  const h=interpolatedHeight(stencil(ground,source),p=>lookup(p,loaded,source.id));
  if(h!=null){ground.h=h;ground.source=source.name}
 }
 if(isCurrent())await seaGround(ground,requests);
}
// An observer with no DEM value on mapped water (on a boat): the sea, at 0 m, when the
// water's edge is at sea level. In 16 directions out to 12 km (4 km off a bay coast
// needs more than 5 km) the first valid 10 m DEM
// value is found, then the span back to the last empty point is halved down to a few
// metres, so the height read is at the water's edge, not a cliff top or inland ground
// that a coarse step lands on. Lowest edge <= 5 m: the sea. Otherwise (no edge, or a
// higher one) nothing is guessed: the ground stays unknown and the request fails. Lakes
// need none of this: the 10 m DEM carries their water level.
const SHORE_10M=sourcePlan.find(s=>s.name==='10m');
async function seaGround(ground,requests){
 if(ground.h!=null)return;
 const q=tilePixel(ground.lat,ground.lon,14);
 if(!isMappedWaterPixel(await getTile('pale/'+q.key,requests),q.i))return;
 const at=async(az,d)=>{const [lat,lon]=destination(ground.lat,ground.lon,az,d),p=tilePixel(lat,lon,SHORE_10M.z),a=await getTile(SHORE_10M.id+'/'+p.key,requests);return a?decodeElevation(a[p.i],a[p.i+1],a[p.i+2]):null};
 let edge=Infinity;
 for(let k=0;k<16;k++){
  const az=k*22.5;let empty=0;
  for(let d=50;d<=12000;d*=1.4){
   let h=await at(az,d);if(h==null){empty=d;continue}
   let lo=empty,hi=d;
   while(hi-lo>4){const mid=(lo+hi)/2,v=await at(az,mid);if(v==null)lo=mid;else{hi=mid;h=v}}
   edge=Math.min(edge,h);break;
  }
 }
 if(edge<=5){ground.h=0;ground.source='海面'}
}
// Coarse stage (design 4.3): the observer's final ground, mid and far DEM (kept for
// the final result, which would fill them the same way), and 10 m near the observer
// at 10 m spacing in its own field. Display only; never stored or analysed.
const COARSE_10M=sourcePlan.find(s=>s.name==='10m'),COARSE_FAR=sourcePlan.filter(s=>!s.smooth);
async function coarseTerrain(target,rays,samples,distances,ground,stats,isCurrent,requests){
 await resolveGround(ground,isCurrent,requests);
 if(ground.h==null||!isCurrent())return null;
 for(const source of COARSE_FAR){await resolveSamples(samples,ground,source,stats,isCurrent,requests);if(!isCurrent())return null}
 const near=samples.filter(p=>p.group==='near'||(p.group==='fine'&&p.d%10===0));
 await resolveSamples(near,ground,COARSE_10M,{},isCurrent,requests,'h10');
 if(!isCurrent())return null;
 const keep=Array.from(distances,(d,i)=>rays[0][i].group!=='fine'||d%10===0),index=[...keep.keys()].filter(i=>keep[i]);
 const heights=rays.map(row=>Float64Array.from(index,i=>row[i].h??row[i].h10??NaN));
 return {target,distances:Float64Array.from(index,i=>distances[i]),heights,refined:heights.map(()=>[]),complete:heights.map(()=>false),water:null,ground:ground.h,source:ground.source,coverage:0,failedTiles:0,firstTileError:null};
}
// Near sea-level observer only; map colour is a display hint, not DEM.
async function resolveWater(rays,ground,distances,isCurrent,requests){
 const empty=()=>rays.map(()=>[]);
 if(ground.h>10||ground.h< -5)return empty();
 const candidates=[];
 for(const row of rays)for(const p of row)if(p.d<=8000&&(p.h==null||Math.abs(p.h)<=SEA_LEVEL_TOLERANCE))candidates.push(p);
 const keys=[...new Set(candidates.map(p=>'pale/'+tilePixel(p.lat,p.lon,14).key))],loaded=new Map(),total=keys.length;
 let done=0;await Promise.all(Array.from({length:6},async()=>{
  while(keys.length&&isCurrent()){
   const key=keys.pop();loaded.set(key,await getTile(key,requests));done++;
   if(isCurrent())postMessage({type:'progress',id:generation,message:'水面表示用の地図 '+done+'/'+total+' タイル',done,total});
  }
 }));
 if(!isCurrent())return empty();
 for(const p of candidates){
  const q=tilePixel(p.lat,p.lon,14);
  p.water=isMappedWaterPixel(loaded.get('pale/'+q.key),q.i);
 }
 return rays.map(row=>waterRanges(distances,row.map(p=>p.water===true)));
}
async function loadTerrain(target,isCurrent,rayCount=N,includeWater=true,onCoarse=null){
 const rays=[],samples=[],ground={lat:target.lat,lon:target.lon,h:null};let failedTiles=0,firstTileError=null;const requests={onFailure:e=>{failedTiles++;if(!firstTileError)firstTileError=(e?.key?e.key+'：':'')+(e?.message??'原因不明')},onRetry:e=>{if(isCurrent())postMessage({type:'progress',id:generation,phase:'retry',message:'通信不安定・再試行 '+e.attempt+'/'+e.max+'：'+(e.key?e.key+'：':'')+e.message,attempt:e.attempt,max:e.max})}};
 const samplesStart=now();
 const distances=Float64Array.from(bands.flatMap(b=>Array.from({length:Math.floor((b.end-b.start)/b.inc)+1},(_,i)=>b.start+i*b.inc)));
 for(let i=0;i<rayCount;i++){
  const row=[];
  for(const band of bands){
   for(let d=band.start;d<=band.end;d+=band.inc){
    const [lat,lon]=destination(target.lat,target.lon,i*step,d);
    const p={lat,lon,d,group:band.quality,h:null,az:i*step};samples.push(p);row.push(p);
   }
  }rays.push(row);
  if(i%120===119){await new Promise(r=>setTimeout(r,0));if(!isCurrent())return null;}
 }
 addTime('stage','samples',now()-samplesStart);
 const stats={};
 if(onCoarse){const coarseStart=now(),coarse=await coarseTerrain(target,rays,samples,distances,ground,stats,isCurrent,requests);addTime('stage','coarse',now()-coarseStart);if(!isCurrent())return null;if(coarse)await onCoarse(coarse)}
 for(const source of sourcePlan){if(!isCurrent())return null;await resolveSamples(samples,ground,source,stats,isCurrent,requests);}
 if(!isCurrent())return null;
 await resolveFar(samples,ground,stats,isCurrent,requests);if(!isCurrent())return null;
 if(isCurrent())await seaGround(ground,requests);
 if(ground.h==null)throw Error(firstTileError?'観測地点の標高が取得できません：'+firstTileError:'観測地点の標高が取得できません。DEM収録範囲外または欠損です。');
 const waterStart=now();
 const water=includeWater?await resolveWater(rays,ground,distances,isCurrent,requests):null;
 addTime('stage','water',now()-waterStart);
 if(!isCurrent())return null;
 const heights=[],complete=[];let valid=0,count=0;
 for(const row of rays){
  let rv=0,rc=0;
  heights.push(Float64Array.from(row,p=>p.h??NaN));
  for(const p of row){if(p.d<10&&p.h==null)continue;count++;rc++;if(p.h!=null){valid++;rv++;}}
  complete.push(rc>0&&rv===rc);
 }
 const detail=Object.entries(stats).filter(([k,v])=>v>0&&['1m','5m A','5m B','5m C','10m'].includes(k)).map(([k])=>k).join(' / ');
 return {key:pointKey(target),target,distances,heights,complete,water,ground:ground.h,source:ground.source,detail,coverage:count?valid/count:0,failedTiles,firstTileError};
}
// ---- Rays split by direction over part workers (design 4.3) ----
// Each part runs the whole source order for its directions with the observer's
// ground fixed first, so its values equal the single-worker result.
const PARTS=4,partStates=new Map();
function partRequests(st,isCurrent){return {onFailure:e=>{st.failedTiles++;st.firstTileError??=(e?.key?e.key+'：':'')+(e?.message??'原因不明')},onRetry:e=>{if(isCurrent())postMessage({type:'progress',id:generation,phase:'retry',message:'通信不安定・再試行 '+e.attempt+'/'+e.max+'：'+(e.key?e.key+'：':'')+e.message,attempt:e.attempt,max:e.max})}}}
const coarseIndex=distances=>[...distances.keys()].filter(i=>{const d=distances[i];return d>bands[0].end||d%10===0});
function partRays(target,from,to){
 const rays=[],samples=[],distances=Float64Array.from(bands.flatMap(b=>Array.from({length:Math.floor((b.end-b.start)/b.inc)+1},(_,i)=>b.start+i*b.inc)));
 for(let i=from;i<to;i++){const row=[];for(const band of bands)for(let d=band.start;d<=band.end;d+=band.inc){const [lat,lon]=destination(target.lat,target.lon,i*step,d);const p={lat,lon,d,group:band.quality,h:null,az:i*step};samples.push(p);row.push(p)}rays.push(row)}
 return {rays,samples,distances};
}
export async function handlePartRequest(d){
 const {id,phase,lat,lon,from,to,ground:g,includeWater}=d;
 generation=id;if(d.cancel)return null;
 const isCurrent=()=>id===generation,key=[lat,lon,from,to].join('/');
 if(phase==='plan')return planRidgeRays({target:{lat,lon},distances:d.distances,rows:d.rows,from,ground:d.groundH,step,eyeHeight:d.eyeHeight,isCurrent});
 if(phase==='project')return projectRange(d,isCurrent);
 let st=partStates.get(from);

 if(phase==='coarse'||st?.key!==key){st={key,failedTiles:0,firstTileError:null,stats:{},ground:{lat,lon,h:g.h,source:g.source},...partRays({lat,lon},from,to)};partStates.set(from,st)}
 const requests=partRequests(st,isCurrent),n=st.distances.length;
 if(phase==='coarse'){
  for(const source of COARSE_FAR){await resolveSamples(st.samples,st.ground,source,st.stats,isCurrent,requests);if(!isCurrent())return null}
  await resolveSamples(st.samples.filter(p=>p.group==='near'||(p.group==='fine'&&p.d%10===0)),st.ground,COARSE_10M,{},isCurrent,requests,'h10');
  if(!isCurrent())return null;
  const index=coarseIndex(st.distances),heights=new Float64Array(st.rays.length*index.length);
  st.rays.forEach((row,r)=>index.forEach((i,k)=>heights[r*index.length+k]=row[i].h??row[i].h10??NaN));
  return {heights};
 }
 // nearLimit (after a small move): only the rays' near part is sampled; the rest comes
 // from the previous grid, seen from the new point (main worker).
 // A full pass after a near-only one reuses its samples; only failures are counted again
 // (unresolved samples ask for their tiles again), as a pass from scratch would count them.
 if(!d.nearLimit&&st.nearOnly){st.failedTiles=0;st.firstTileError=null;st.nearOnly=false}
 if(d.nearLimit)st.nearOnly=true;
 const own=d.nearLimit?st.samples.filter(p=>p.d<=d.nearLimit):st.samples;
 // The far samples are read alongside the near ones (their tiles are others; the wait is
 // mostly the network), so the far part adds little to the time.
 const tNear=now();let tn=0,tf=0;
 await Promise.all([(async()=>{for(const source of sourcePlan){await resolveSamples(own,st.ground,source,st.stats,isCurrent,requests);if(!isCurrent())return}tn=now()-tNear})(),
  resolveFar(own,st.ground,st.stats,isCurrent,requests).then(()=>{tf=now()-tNear})]);
 if(!isCurrent())return null;st.ms={near:tn,far:tf,...farMs};
 const water=includeWater&&!d.nearLimit?await resolveWater(st.rays,st.ground,st.distances,isCurrent,requests):null;
 if(!isCurrent())return null;
 const heights=new Float64Array(st.rays.length*n),complete=new Uint8Array(st.rays.length);let valid=0,count=0;
 st.rays.forEach((row,r)=>{let rv=0,rc=0;row.forEach((p,i)=>{heights[r*n+i]=p.h??NaN;if(p.d<10&&p.h==null||d.nearLimit&&p.d>d.nearLimit)return;count++;rc++;if(p.h!=null){valid++;rv++}});complete[r]=rc>0&&rv===rc?1:0});
 if(!d.nearLimit)partStates.delete(from);
 return {heights,complete,water,valid,count,stats:st.stats,failedTiles:st.failedTiles,firstTileError:st.firstTileError,ms:st.ms};
}
// ---- Fine rays for the picture only (owner, 2026-12-23): directions every 0.05 deg over
// the view and its surroundings, so layer ends, face directions and cast shadows fall
// where the terrain is. Never analysed or stored.
export const FINE=.05,FINE_N=Math.round(360/FINE);
// Mid and far only (from 2 km): nearer, the 0.25 deg rays are already a few metres
// apart and their heights are interpolated (handleFine), so no 1 m / 5 m tiles are read.
const FINE_PLAN=sourcePlan.filter(s=>s.groups.some(g=>g==='mid'||g==='far')).map(s=>({...s,smooth:true})),FINE_FROM=2000;
export async function fineHeights(d){
 generation=d.id;const isCurrent=()=>d.id===generation;
 const target={lat:d.lat,lon:d.lon},ground={lat:d.lat,lon:d.lon,h:d.ground.h,source:d.ground.source};
 const dist=[];for(const band of bands)for(let x=band.start;x<=band.end;x+=band.inc)dist.push([x,band.quality]);
 const n=dist.length,heights=new Float64Array(d.idx.length*n).fill(NaN),st={failedTiles:0,firstTileError:null},requests=partRequests(st,isCurrent);
 // 24 rays at a time, so the sample objects of a whole request are never all alive.
 for(let r0=0;r0<d.idx.length;r0+=24){
  const samples=[],slot=[];
  // Beyond 8 km (180 m apart) each height is the highest of three points across its
  // step (-60, 0, +60 m): a summit between samples is not cut down (display only).
  for(let r=r0;r<Math.min(d.idx.length,r0+24);r++){const az=d.idx[r]*FINE;dist.forEach(([x,q],i)=>{if(x<FINE_FROM)return;for(const o of q==='xfar'?[0]:x>=8080?[-60,0,60]:[0]){const [lat,lon]=destination(target.lat,target.lon,az,x+o);samples.push({lat,lon,d:x+o,group:q,h:null,az});slot.push(r*n+i)}})}
  for(const source of FINE_PLAN){await resolveSamples(samples,ground,source,{},isCurrent,requests);if(!isCurrent())return null}
  await resolveFar(samples,ground,{},isCurrent,requests);if(!isCurrent())return null;
  samples.forEach((p,k)=>{const v=p.h??NaN,o=slot[k],c=heights[o];heights[o]=Number.isNaN(c)?v:Number.isNaN(v)?c:Math.max(c,v)});
 }
 return {heights};
}
// Fine rays k0..k1 (indices of FINE, may run past 0/360): heights from the part workers
// (kept for the shadows and the neighbours' slopes, up to 3000 rays), ridges refined as
// for the 0.25 deg rays, projected with face slopes over the same 1.5 deg either side.
let fineRows=new Map(),fineKey='',fineBaseKey='';
const fineMod=k=>((k%FINE_N)+FINE_N)%FINE_N;
// The fine rows kept: at most max (more only for a wider request), the oldest out first,
// but never a row of this request (lo..hi): those are moved to the newest end first. (A
// row fetched for an earlier request and needed again was the oldest, and went before it
// was read: a whole band of rays drawn as sea.)
export function pruneFineRows(rows,lo,hi,max){
 for(let k=lo;k<=hi;k++){const m=fineMod(k);if(rows.has(m)){const v=rows.get(m);rows.delete(m);rows.set(m,v)}}
 const cap=Math.max(max,hi-lo+1);for(const k of rows.keys()){if(rows.size<=cap)break;rows.delete(k)}
}
// Near a summit of the skyline (its vertex, findSkylinePeaks) each fine sample takes the
// highest DEM point of its cell (half a step along, half a fine ray across) at the summit's
// zoom instead of one z9 / z12 point, so the drawn summit stands where the checks have it
// (it was 0.03-0.05 deg low and could sit on another point of a flat top).
async function finePeakRows(made,base,peaks,isCurrent){
 if(!peaks?.length)return;
 const ground={lat:base.target.lat,lon:base.target.lon,h:base.ground,source:base.source},samples=[],D=base.distances;
 for(const [k,row] of made){const az=fineMod(k)*FINE;
  for(const p of peaks){if(p.d<8000||Math.abs(angleDelta(az,p.az))>.3)continue;
   const z=peakZoom(p.d),group='peak'+z,px=40075016*Math.cos(base.target.lat*DEG)/(256*2**z),along=Math.max(1000,.012*p.d);
   for(let x=0;x<D.length;x++){const dd=D[x];if(dd<p.d-along||dd>p.d+along)continue;
    const inc=Math.max(D[x+1]-dd||0,dd-D[x-1]||0),na=Math.ceil(inc/2/px),side=FINE/2*DEG*dd,nl=Math.ceil(side/px),cell={row,x,h:-Infinity};
    for(let a=-na;a<=na;a++)for(let l=-nl;l<=nl;l++){const d2=dd+a*inc/2/na,[lat,lon]=destination(base.target.lat,base.target.lon,az+(nl?l*FINE/2/nl:0),d2);samples.push({lat,lon,d:d2,group,h:null,cell})}}}}
 const requests=partRequests({failedTiles:0,firstTileError:null},isCurrent);
 for(const z of [12,13])await resolveSamples(samples,ground,{id:'dem_png',name:'山頂',z,groups:['peak'+z],smooth:false,minD:0},{},isCurrent,requests);
 for(const q of samples)if(q.h!=null&&q.h>q.cell.h)q.cell.h=q.h;
 for(const q of samples){const c=q.cell;if(c.h>-Infinity)c.row[c.x]=c.h}
}
async function handleFine(d){
 const base=retainedBase,id=generation,isCurrent=()=>id===generation;
 if(!base||base.key!==pointKey(d)){postMessage({type:'fine',fid:d.fid,missing:true});return}
 // (rows made before the summits were known are made again once they are)
 const peaks=retained?.key===base.key&&retained.eyeHeight===d.height?retained.peaks:null,fk=base.key+'/'+(peaks?d.height:'-');
 if(fineKey!==fk){fineRows=new Map();fineKey=fk;fineBaseKey=base.key}
 const t0=now(),M=60,k0=d.k0,k1=d.k1,distances=base.distances,n=distances.length,need=[];
 for(let k=k0-M;k<=k1+M;k++)if(!fineRows.has(fineMod(k)))need.push(k);
 if(need.length){
  // Two part workers: the fine rays of one window read the same tiles, and each worker
  // keeps its own decoded tiles (terrain-store.mjs), so more workers would hold copies.
  const parts=await callParts({id,phase:'fineHeights',lat:d.lat,lon:d.lon,rayCount:need.length,ground:{h:base.ground,source:base.source}},(from,to)=>({idx:need.slice(from,to)}),2);
  if(!isCurrent()||parts.some(p=>!p)){postMessage({type:'fine',fid:d.fid,missing:true});return}
  // Nearer than 2 km: interpolated between the two 0.25 deg rays either side.
  const N0=base.heights.length,st=360/N0;
  const made=[];let j=0;for(const p of parts)for(let r=0;r*n<p.heights.length;r++){const k=need[j++],row=Float32Array.from(p.heights.subarray(r*n,(r+1)*n)),f=fineMod(k)*FINE/st,a=Math.floor(f)%N0,b=(a+1)%N0,u=f-Math.floor(f),A=base.heights[a],B=base.heights[b];
   for(let x=0;x<n&&distances[x]<FINE_FROM;x++){const ha=A[x],hb=B[x];row[x]=Number.isFinite(ha)&&Number.isFinite(hb)?ha+(hb-ha)*u:Number.isFinite(ha)?ha:hb}
   made.push([k,row])}
  await finePeakRows(made,base,peaks,isCurrent);if(!isCurrent()){postMessage({type:'fine',fid:d.fid,missing:true});return}
  for(const [k,row] of made)fineRows.set(fineMod(k),row);
  pruneFineRows(fineRows,k0-M,k1+M,1500);
 }
 const tHeights=now(),O=FINE_N,rows=new Array(3*FINE_N);
 for(let k=k0-M;k<=k1+M;k++)rows[k+O]=fineRows.get(fineMod(k));
 // (checks: ?glfailtest drops the heights from 2 km on in the middle third, as failed tiles would)
 if(d.failTest)for(let k=k0+Math.floor((k1-k0)/3);k<=k0+Math.floor(2*(k1-k0)/3);k++){const r0=rows[k+O];if(!r0)continue;const r1=r0.slice();for(let x=0;x<n;x++)if(distances[x]>=2000)r1[x]=NaN;rows[k+O]=r1}
 // (a row missing altogether is made from them as a whole)
 // A fine sample with no height where the 0.25 deg rays either side have land (a tile
 // that failed or timed out, not the sea): their interpolated height, so the GPU never
 // draws missing land as sea. Where they have none too, it is the sea.
 {const N0=base.heights.length,st=360/N0;let filled=0;
  for(let k=k0-M;k<=k1+M;k++){const row=rows[k+O]??(rows[k+O]=new Float32Array(n).fill(NaN));const f=fineMod(k)*FINE/st,a=Math.floor(f)%N0,b=(a+1)%N0,u=f-Math.floor(f),A=base.heights[a],B=base.heights[b];let fixed=null;
   for(let x=0;x<n;x++){if(Number.isFinite(row[x]))continue;const ha=A[x],hb=B[x],v=Number.isFinite(ha)&&Number.isFinite(hb)?ha+(hb-ha)*u:Number.isFinite(ha)&&u<.5?ha:Number.isFinite(hb)&&u>=.5?hb:NaN;if(Number.isFinite(v)){(fixed??=row.slice())[x]=v;filled++}}
   if(fixed)rows[k+O]=fixed}
  fineFilled=filled}
 // A height on one fine ray standing more than 30 m (+0.2% of the distance) above or
 // below both neighbours at the same distance is a DEM blip, not a feature 0.05 deg wide:
 // it is replaced by their mean (display only).
 for(let k=k0;k<=k1;k++){const a=rows[k-1+O],b=rows[k+O],c=rows[k+1+O];if(!a||!b||!c)continue;const fixed=b.slice();
  for(let x=0;x<n;x++){const m=(a[x]+c[x])/2,lim=30+.002*distances[x];if(Number.isFinite(m)&&Number.isFinite(b[x])&&Math.abs(b[x]-m)>lim&&Math.sign(b[x]-a[x])===Math.sign(b[x]-c[x]))fixed[x]=m}
  rows[k+O]=fixed}
 // The rows as they are (heights in metres along each ray, water marked), for the GPU's
 // grid (gl-terrain.mjs): rays k0-M..k1+M, so the slopes at the run's ends have neighbours.
 const near=await shoreNear(base),count=k1-k0+1+2*M,heights=new Float32Array(count*n);
 for(let r=0;r<count;r++){const k=k0-M+r,row=rows[k+O];if(row)heights.set(row,r*n);else heights.fill(NaN,r*n,(r+1)*n);markWater(base,heights,r*n,k*FINE,near)}
 postMessage({type:'fine',fid:d.fid,key:base.key,k0:k0-M,count,heights,ms:{heights:tHeights-t0,computed:need.length,filled:fineFilled}},[heights.buffer]);
}
// Water on a ray (the nearest 0.25 deg ray's mapped water): heights -20000, so the GPU
// draws it as water at sea level. No DEM value (NaN) is water too, there.
const WATER=-20000;let fineFilled=0;
function markWater(base,out,o,az,near=null){
 const N0=base.heights.length,i=Math.round(az/(360/N0))%N0,ranges=base.water?.[(i+N0)%N0],dist=base.distances;
 if(near)applyShore(near,out,o,dist,az);
 if(!ranges?.length)return;
 for(let x=0;x<dist.length;x++){const d=dist[x];if(out[o+x]<-25000)continue;for(const [a,b] of ranges)if(d>=a&&d<=b){out[o+x]=WATER;break}}
}
// The water's edge around the point (near-shore.mjs), made once per point, only on a low
// shore: some ray meets water or has no height within its reach. null: the rays' own water
// is drawn (also when a tile fails: tried again with the next request).
let nearKey='',nearField=null;
function shoreNear(base){
 if(nearKey===base.key)return nearField;
 nearKey=base.key;nearField=null;
 if(!(base.ground>=-5&&base.ground<=60))return null;
 const D=base.distances;let m=0;while(m<D.length&&D[m]<NEAR_HALF)m++;
 const wet=base.water?.some(q=>q.some(([a])=>a<NEAR_HALF))||base.heights.some(h=>{for(let x=0;x<m;x++)if(!Number.isFinite(h[x]))return true;return false});
 if(!wet)return null;
 const key=base.key,failed=()=>{if(nearKey===key)nearKey='';return null};let bad=false;
 return nearField=nearShore(base.target,k=>getTile(k,{onFailure:()=>{bad=true},onRetry:()=>{}})).then(f=>bad?failed():f.any?f:null,failed);
}
// The 0.25 deg rays all round, as the fine rows above.
async function handleGridBase(d){
 const base=retainedBase;if(!base||base.key!==pointKey(d)){postMessage({type:'gridBase',gid:d.gid,missing:true});return}
 const near=await shoreNear(base),N0=base.heights.length,n=base.distances.length,heights=new Float32Array(N0*n);
 for(let i=0;i<N0;i++){heights.set(base.heights[i],i*n);markWater(base,heights,i*n,i*360/N0,near)}
 postMessage({type:'gridBase',gid:d.gid,key:base.key,rays:N0,cols:n,heights},[heights.buffer]);
}
// ---- Heights around the point for the GPU's cast shadows (gl-terrain.mjs) ----
// Three square levels centred on the point, in metres east/north (row 0 north):
// ±5 km at ~10 m (z14), ±20 km at ~40 m (z12), ±80 km at ~160 m (z12). Bilinear on the
// DEM pixels; no data (the sea) is 0 m. Display only.
export const HM_LEVELS=[{half:5000,z:14,n:1024},{half:20000,z:12,n:1024},{half:80000,z:11,n:2048}];
async function heightLevel(lat,lon,{half,z,n},isCurrent){
 const out=new Float32Array(n*n),mPerLat=111320,mPerLon=111320*Math.cos(lat*DEG),W=256*2**z;
 const px=new Float64Array(n),py=new Float64Array(n);
 for(let i=0;i<n;i++){const x=-half+(i+.5)*2*half/n;px[i]=((lon+x/mPerLon)+180)/360*W-.5}
 for(let j=0;j<n;j++){const y=half-(j+.5)*2*half/n,la=lat+y/mPerLat;py[j]=(1-Math.asinh(Math.tan(la*DEG))/Math.PI)/2*W-.5}
 const tiles=new Map(),keys=new Set();
 const tx0=Math.floor(Math.min(px[0],px[n-1])/256),tx1=Math.floor((Math.max(px[0],px[n-1])+1)/256),ty0=Math.floor(Math.min(py[0],py[n-1])/256),ty1=Math.floor((Math.max(py[0],py[n-1])+1)/256);
 for(let tx=tx0;tx<=tx1;tx++)for(let ty=ty0;ty<=ty1;ty++)keys.add(tx+'/'+ty);
 const requests={onFailure:()=>{},onRetry:()=>{}},queue=[...keys];
 await Promise.all(Array.from({length:6},async()=>{while(queue.length&&isCurrent()){const k=queue.pop();tiles.set(k,await getTile('dem_png/'+z+'/'+k,requests))}}));
 if(!isCurrent())return null;
 // tiles decoded once into metres (no data 0), looked up by number, not by key
 const ntx=tx1-tx0+1,dec=new Array(ntx*(ty1-ty0+1)).fill(null);
 for(let tx=tx0;tx<=tx1;tx++)for(let ty=ty0;ty<=ty1;ty++){const a=tiles.get(tx+'/'+ty);if(!a)continue;const f=new Float32Array(65536);for(let q=0;q<65536;q++){const v=decodeElevation(a[4*q],a[4*q+1],a[4*q+2]);f[q]=v==null?0:v}dec[(tx-tx0)+(ty-ty0)*ntx]=f}
 const h=(ix,iy)=>{const f=dec[((ix>>8)-tx0)+((iy>>8)-ty0)*ntx];return f?f[((iy&255)<<8)|(ix&255)]:0};
 for(let j=0;j<n;j++){const fy=py[j],iy=Math.floor(fy),v=fy-iy;
  for(let i=0;i<n;i++){const fx=px[i],ix=Math.floor(fx),u=fx-ix;
   out[j*n+i]=h(ix,iy)*(1-u)*(1-v)+h(ix+1,iy)*u*(1-v)+h(ix,iy+1)*(1-u)*v+h(ix+1,iy+1)*u*v}}
 return out;
}
// Every k x k cells averaged.
export function widen(a,n,k){const m=n/k,out=new Float32Array(m*m);for(let y=0;y<n;y++)for(let x=0;x<n;x++)out[Math.floor(y/k)*m+Math.floor(x/k)]+=a[y*n+x]/(k*k);return out}
async function handleHeightmap(d){
 const id=generation,isCurrent=()=>id===generation,t0=now(),levels=[];
 for(const L of HM_LEVELS){const a=await heightLevel(d.lat,d.lon,L,isCurrent);if(!a){postMessage({type:'heightmap',hid:d.hid,missing:true});return}levels.push(a)}
 const wide=levels.map((a,i)=>{const n=HM_LEVELS[i].n,w=widen(a,n,4);return [w,widen(w,n/4,2)]});
 let top=-Infinity;for(const a of levels)for(let i=0;i<a.length;i++)if(a[i]>top)top=a[i];
 postMessage({type:'heightmap',hid:d.hid,lat:d.lat,lon:d.lon,ns:HM_LEVELS.map(L=>L.n),levels,halves:HM_LEVELS.map(L=>L.half),top,wide,ms:now()-t0},[...levels,...wide.flat()].map(a=>a.buffer));
}
// Slope units (slope-units.mjs) on the same three levels, for the crisp light and shade:
// each level's faces scale with its cells, so near faces follow small ridges and far
// ones only the large ridges. Display only.
// One level for a part worker: heights around the level's centre (snapped to the map by
// the page, so faces stay put when the point moves a little), its faces as half floats.
export const UNITS_MODEL='su5';
export async function unitsLevel(d){
 const L=HM_LEVELS[d.level],t0=now(),h=await heightLevel(d.lat,d.lon,L,()=>true),t1=now();if(!h)return null;
 const g=slopeUnits(h,L.n,2*L.half/L.n);
 return {grads:typeof Float16Array==='function'?Float16Array.from(g):g,ms:{load:t1-t0,units:now()-t1}};
}
// The levels asked for (most wanted first), each posted as soon as it is in: from the
// saved faces (IndexedDB, run-length coded) or worked out in a part worker, in parallel.
async function handleUnits(d){
 const ws=partPool();let k=0;
 // the most wanted level alone first (all the machine for it), then the others together
 const one=async lv=>{
  const L=HM_LEVELS[lv.level],key=UNITS_MODEL+'/'+lv.level+'/'+lv.lat.toFixed(5)+'/'+lv.lon.toFixed(5),t0=now();
  let grads=await unitsLoad(key,L.n),ms={cached:true};
  if(!grads){
   const req={phase:'unitsLevel',level:lv.level,lat:lv.lat,lon:lv.lon,id:'u'+d.uid,key:'u'+d.uid+'/'+lv.level};
   const r=ws?await new Promise(res=>{const w=ws[(k++)%ws.length];w.waiting.set(req.key,res);w.postMessage(req)}):await unitsLevel(req);
   if(!r){postMessage({type:'units',uid:d.uid,level:lv.level,missing:true});return}
   grads=r.grads;ms=r.ms;unitsSave(key,new Uint32Array(grads.buffer.slice(0)));
  }
  ms.total=now()-t0;ms.store=unitsStats;
  postMessage({type:'units',uid:d.uid,level:lv.level,lat:lv.lat,lon:lv.lon,n:L.n,half:L.half,grads,ms},[grads.buffer]);
 };
 await one(d.levels[0]);await Promise.all(d.levels.slice(1).map(one));
}
// Saved faces: run-length coded (count, value) over the cells' two half floats as one
// 32-bit word; at most 60 levels (about 2.5 MB a point), none older than 30 days.
let unitsDb=null;
function unitsOpen(){if(unitsDb)return unitsDb;unitsDb=new Promise(res=>{try{const q=indexedDB.open('ridgearc-units',1);q.onupgradeneeded=()=>q.result.createObjectStore('levels');q.onsuccess=()=>res(q.result);q.onerror=()=>res(null)}catch{res(null)}});return unitsDb}
async function unitsLoad(key,n){
 const db=await unitsOpen();if(!db)return null;
 const v=await new Promise(res=>{const q=db.transaction('levels').objectStore('levels').get(key);q.onsuccess=()=>res(q.result);q.onerror=()=>res(null)});
 if(!v||Date.now()-v.t>30*864e5||v.n!==n)return null;
 const out=new Uint32Array(n*n),r=v.rle;let o=0;for(let i=0;i<r.length;i+=2){out.fill(r[i+1],o,o+r[i]);o+=r[i]}
 if(o!==n*n)return null;
 return typeof Float16Array==='function'?new Float16Array(out.buffer):null;
}
// u: the faces as 32-bit words (a copy: the half floats themselves go to the page)
async function unitsSave(key,u){
 if(typeof Float16Array!=='function'||u.length%1)return;
 const db=await unitsOpen();if(!db)return;
 const r=[];for(let i=0;i<u.length;){let j=i+1;while(j<u.length&&u[j]===u[i])j++;r.push(j-i,u[i]);i=j}
 const st=db.transaction('levels','readwrite').objectStore('levels');st.put({t:Date.now(),n:Math.round(Math.sqrt(u.length)),rle:Uint32Array.from(r)},key);
 // prune: oldest beyond 80, or past 30 days
 const all=await new Promise(res=>{const q=db.transaction('levels').objectStore('levels').openCursor(),a=[];q.onsuccess=()=>{const c=q.result;if(c){a.push([c.key,c.value.t,c.value.rle.byteLength]);c.continue()}else res(a)};q.onerror=()=>res(a)});
 all.sort((a,b)=>b[1]-a[1]);const drop=all.filter((e,i)=>i>=60||Date.now()-e[1]>30*864e5);
 if(drop.length){const w=db.transaction('levels','readwrite').objectStore('levels');for(const e of drop)w.delete(e[0])}
 unitsStats={entries:all.length-drop.length,bytes:all.reduce((s,e)=>s+e[2],0),last:r.length*4};
}
let unitsStats=null;
let pool=null;
function partPool(){
 if(typeof Worker==='undefined')return null;
 return pool??=Array.from({length:PARTS},()=>{
  const w=new Worker(new URL('./field-terrain-part.mjs',import.meta.url),{type:'module'});w.waiting=new Map();
  const settle=(k,v)=>{const f=w.waiting.get(k);if(f){w.waiting.delete(k);f(v)}};
  w.onmessage=e=>{const m=e.data;if(m.type==='part')settle(m.key,m.result)};
  w.onerror=w.onmessageerror=()=>{for(const k of [...w.waiting.keys()])settle(k,null);pool=null;w.terminate()};
  return w;
 });
}
// extra(from,to): data only that part needs (rows of its rays), added to its request.
function callParts(req,extra=null,parts=PARTS){
 const ws=partPool();
 return Promise.all(Array.from({length:parts},(_,k)=>{
  const from=Math.floor(req.rayCount*k/parts),to=Math.floor(req.rayCount*(k+1)/parts),part={...req,from,to,...extra?.(from,to)};
  if(!ws)return handlePartRequest(part);
  const key=req.id+'/'+req.phase+'/'+k;
  return new Promise(res=>{ws[k].waiting.set(key,res);ws[k].postMessage({...part,key})});
 }));
}
export function cancelParts(id){if(pool)for(const w of pool)w.postMessage({id,cancel:true})}
// shift: {base, dx, dy, nearLimit} after a small move from base's point: only the near
// part of each ray is sampled, the rest seen from base's grid. Display only (a 'coarse'
// profile): never analysed or stored. The full pass that follows reuses the near samples.
// part of each ray is sampled again.
async function loadTerrainParts(target,id,rayCount,onCoarse,shift=null){
 const isCurrent=()=>id===generation,ground={lat:target.lat,lon:target.lon,h:null},main={failedTiles:0,firstTileError:null};
 await resolveGround(ground,isCurrent,partRequests(main,isCurrent));
 if(!isCurrent())return null;
 if(ground.h==null)return loadTerrain(target,isCurrent,rayCount,true,null);
 const base={id,lat:target.lat,lon:target.lon,rayCount,ground:{h:ground.h,source:ground.source},includeWater:true};
 const distances=partRays(target,0,0).distances;
 if(onCoarse){
  const coarseStart=now(),parts=await callParts({...base,phase:'coarse'});addTime('stage','coarse',now()-coarseStart);
  if(!isCurrent())return null;
  if(parts.every(Boolean)){
   const index=coarseIndex(distances),m=index.length,heights=[];
   for(const p of parts)for(let r=0;r*m<p.heights.length;r++)heights.push(p.heights.slice(r*m,(r+1)*m));
   await onCoarse({target,distances:Float64Array.from(index,i=>distances[i]),heights,refined:heights.map(()=>[]),complete:heights.map(()=>false),water:null,ground:ground.h,source:ground.source,coverage:0,failedTiles:0,firstTileError:null});
  }
 }
 const finalStart=now(),pending=callParts({...base,phase:'final',nearLimit:shift?.nearLimit});
 let far=null;if(shift){const t=now();far=shiftedGrid(shift.base,shift.dx,shift.dy,distances);addTime('stage','shiftFar',now()-t)}
 const parts=await pending;addTime('stage','parts',now()-finalStart);for(const k of ['near','far','read','subs','n','read_n'])addTime('stage','parts_'+k,Math.max(...parts.map(p=>p?.ms?.[k]??0)));
 if(!isCurrent())return null;
 if(!parts.every(Boolean))return loadTerrain(target,isCurrent,rayCount,true,null);
 const n=distances.length,heights=[],complete=[],water=[];let valid=0,count=0,failedTiles=main.failedTiles,firstTileError=main.firstTileError;
 for(const p of parts){
  for(let r=0;r*n<p.heights.length;r++){const row=p.heights.slice(r*n,(r+1)*n);if(far){const f=far.heights[heights.length];for(let k=0;k<n;k++)if(distances[k]>shift.nearLimit)row[k]=f[k]}heights.push(row);complete.push(p.complete[r]===1)}
  if(p.water)water.push(...p.water);valid+=p.valid;count+=p.count;failedTiles+=p.failedTiles;firstTileError??=p.firstTileError;
 }
 const used=name=>parts.reduce((a,p)=>a+(p.stats[name]??0),0);
 const detail=sourcePlan.map(s=>s.name).filter(k=>['1m','5m A','5m B','5m C','10m'].includes(k)&&used(k)>0).join(' / ');
 return {key:pointKey(target),target,distances,heights,complete,water,ground:ground.h,source:ground.source,detail,coverage:count?valid/count:0,failedTiles,firstTileError};
}
async function refineTerrain(data,eyeHeight,isCurrent,withPeaks=true){
 let failedTiles=data.failedTiles,firstTileError=data.firstTileError;
 const requests={onFailure:e=>{failedTiles++;firstTileError??=(e?.key?e.key+'：':'')+(e?.message??'原因不明')},onRetry:e=>{if(isCurrent())postMessage({type:'progress',id:generation,phase:'retry',message:'通信不安定・再試行 '+e.attempt+'/'+e.max+'：'+(e.key?e.key+'：':'')+e.message,attempt:e.attempt,max:e.max})}};
 // The rays' ridge windows are planned in the part workers (by direction); the tiles
 // are then read here in the same order as from one plan of all rays.
 const plans=await callParts({id:generation,phase:'plan',lat:data.target.lat,lon:data.target.lon,rayCount:data.heights.length,distances:data.distances,groundH:data.ground,eyeHeight},(from,to)=>({rows:data.heights.slice(from,to)}));
 if(!isCurrent()||plans.some(p=>!p))return null;
 // The summits (from the rays before refinement: the search reads its own DEM) alongside.
 const t0=now(),[refined,peaks]=await Promise.all([refineRidges({target:data.target,distances:data.distances,heights:data.heights,ground:data.ground,step,eyeHeight,isCurrent,plans,fetchTile:key=>getTile(key,requests),onProgress:(done,total)=>{if(isCurrent())postMessage({type:'progress',id:generation,message:'稜線詳細DEM '+done+'/'+total+' タイル',done,total})}}),
  withPeaks?findSkylinePeaks({target:data.target,distances:data.distances,heights:data.heights,refined:null,ground:data.ground,eyeHeight,step,isCurrent,fetchTile:key=>getTile(key,requests)}).then(p=>{addTime('stage','peaks',now()-t0);return p}):[]]);
 if(!refined||!isCurrent())return null;
 const complete=data.complete.map((value,i)=>value&&!refined.rows[i].some(p=>!Number.isFinite(p.h)));
 if(!peaks||!isCurrent())return null;
 return {...data,complete,failedTiles,firstTileError,refined:refined.rows,refinement:refined.stats,eyeHeight,peaks};
}

let retainedBase=null,retained=null,lightRetained=null;
// Stored rays (design 4.1). The model fingerprint covers what the result depends on;
// tile decoding itself is covered by the map-tile cache's own lifetime.
// The model covers every path that makes a stored record: one worker and the direction
// parts (a change there invalidates what earlier versions stored).
const RAY_MODEL=rayModel(['v4',findSkylinePeaks,finePeakRows,PEAK_POLICY,seaGround,resolveFar,loadTerrainParts,handlePartRequest,resolveGround,partRays,coarseIndex,bands,sourcePlan,step,N,SMOOTH_M,RIDGE_POLICY,SEA_LEVEL_TOLERANCE,lookup,planRidgeRays,projectRange,projectRays,concatPacked,stencil,resolveSamples,resolveWater,loadTerrain,refineTerrain,refineRidges,selectRidgeWindows,mergeRaySamples,projectTerrainRay,faceSlopes,decodeElevation,elevationStencil,interpolatedHeight,tilePixel,destination,isMappedWaterPixel,waterRanges,project,packSurfaces]);
// Opened on first use: the part workers import this module but never store.
let store=null;const rays=()=>store??=createRayStore(indexedDbBackend(),{model:RAY_MODEL});
// Tests inject a memory backend.
export function setRayStore(s){store=s;retainedBase=retained=lightRetained=null}
export {RAY_MODEL};
async function storedBase(key,lat,lon,rayCount,needWater){
 const r=await rays().get(baseKey(lat,lon,rayCount));
 return r&&(!needWater||r.water)?unpackBase(r,key):null;
}
function withRefined(base,r,eyeHeight){
 return {...base,complete:Array.from(r.complete,v=>v===1),failedTiles:r.failedTiles,firstTileError:r.firstTileError,refined:unpackRefined(r.refined),refinement:r.refinement,eyeHeight,peaks:r.peaks??[]};
}
function refinedRecord(data,profile=null){
 return {complete:Uint8Array.from(data.complete,v=>v?1:0),failedTiles:data.failedTiles,firstTileError:data.firstTileError,refined:packRefined(data.refined),refinement:data.refinement,peaks:data.peaks??[],profile};
}
async function makeLightProfile(data,id){
 const total=[];
 for(let i=0;i<data.heights.length;i++){
  const ray=mergeRaySamples(data.distances,data.heights[i],data.refined[i]);total.push(receiverHorizon(ray.distances,ray.heights,data.ground));
  if(i%120===119){await pause();if(id!==generation)return null;}
 }
 const k=data.distances.indexOf(20),at=i=>data.heights[i]?.[k];
 const normal=normalFromSamples(at(360),at(1080),at(0),at(720),20);
 return {key:data.key,step,total,complete:data.complete,normal,ground:data.ground,
  source:data.source,coverage:data.coverage,refinement:data.refinement,failedTiles:data.failedTiles??0,firstTileError:data.firstTileError??null,rangeM:70000,normalBaselineM:40};
}
async function handleLight({id,lat,lon,date,force},rayCount){
 const key=pointKey({lat,lon});
 if(force||lightRetained?.key!==key||lightRetained.total.length!==rayCount){
  const bk=baseKey(lat,lon,rayCount),hk=heightKey(bk,0);
  let base=force?null:await storedBase(key,lat,lon,rayCount,false);
  if(id!==generation)return;
  if(!base){base=await loadTerrain({lat,lon},()=>id===generation,rayCount,false);if(!base||id!==generation)return;if(!base.failedTiles)rays().put(bk,packBase(base))}
  const stored=force?null:await rays().get(hk);
  if(id!==generation)return;
  let data=stored?withRefined(base,stored,0):null;
  if(!data){data=await refineTerrain(base,0,()=>id===generation,false);if(!data||id!==generation)return;if(!data.failedTiles)rays().put(hk,refinedRecord(data),bk)}
  const p=await makeLightProfile(data,id);
  if(!p||id!==generation)return;
  lightRetained=p;
 }
 const analysis=lightDay(lightRetained,date,lat,lon);
 if(id===generation)postMessage({type:'light',id,profile:lightRetained,analysis,date});
}
// Rays from..to-1 seen from the eye: their visible faces with slopes, packed. rows holds
// the base heights of rays rowStart.. (wrapping), at least SLOPE_REACH rays either side
// (faceSlopes looks that far); refined and water are this range's own.
const SLOPE_REACH=60;// faceSlopes' widest reach (k ≤ 60 rays)
export async function projectRange(d,isCurrent=()=>true){
 const {distances,refined,water,ground,height,from,to,n}=d,rows=new Array(n);
 for(let j=0;j<d.rows.length;j++)rows[((d.rowStart+j)%n+n)%n]=d.rows[j];
 const surfaces=[];
 for(let i=from;i<to;i++){
  const ray=mergeRaySamples(distances,rows[i],refined[i-from]);const s=projectTerrainRay(ray.distances,ray.heights,ground,height,true);
  // Lateral slope over ±1.5° so single-ray DEM noise does not stripe the shading.
  faceSlopes(s.segments,ray,distances,rows,i,step);
  const peak=s.segments.at(-1);
  s.water=water?.[i-from]??[];
  s.peak=peak?{distance:peak.d,altitude:s.angle,elevation:ray.heights[ray.distances.indexOf(peak.d)]}:null;
  surfaces.push(s);
  if((i-from)%120===119){await pause();if(!isCurrent())return null}
 }
 return packSurfaces(surfaces);
}
// All rays, split by direction over `parts` part workers (here when there are none); the
// same bytes for any split (tests/ray-store.test.mjs).
export async function projectRays(data,height,isCurrent=()=>true,parts=PARTS,id=generation){
 const n=data.heights.length,req={id,phase:'project',rayCount:n,n,distances:data.distances,ground:data.ground,height};
 const extra=(from,to)=>{const rowStart=from-SLOPE_REACH,rows=[];for(let r=rowStart;r<to+SLOPE_REACH&&rows.length<n;r++)rows.push(data.heights[((r%n)+n)%n]);
  return {rowStart,rows,refined:data.refined.slice(from,to),water:data.water?data.water.slice(from,to):null}};
 const ws=partPool();
 const list=ws&&parts===PARTS?await callParts(req,extra):await Promise.all(Array.from({length:parts},(_,k)=>{const from=Math.floor(n*k/parts),to=Math.floor(n*(k+1)/parts);return projectRange({...req,from,to,...extra(from,to)},isCurrent)}));
 if(!isCurrent()||list.some(p=>!p))return null;
 return concatPacked(list);
}
// The latest coarse heights, so cast shadows can be drawn before the final rays arrive.
let coarseShadowBase=null;
async function project(data,height,id,stage='final'){
 const projectStart=now();
 if(stage==='coarse'&&data.target)coarseShadowBase={key:pointKey(data.target),distances:data.distances,heights:data.heights};
 const packed=await projectRays(data,height,()=>id===generation,PARTS,id);
 if(!packed||id!==generation)return;
 // Flat typed arrays are transferred rather than cloned (design 4.2).
 addTime('stage',stage==='final'?'project':'coarseProject',now()-projectStart);
 const t=timing&&{stage,...timing.stage,sources:timing.sources,totalMs:now()-timing.start,tiles:Object.fromEntries(Object.entries(tileStats).map(([k,v])=>[k,+(v-(timing.tiles[k]??0)).toFixed(1)])),sentAt:performance.timeOrigin+now()};
 let waterDirections=0;for(let i=0;i<packed.count;i++)if(packed.waterOffsets[i+1]>packed.waterOffsets[i])waterDirections++;
 const message={stage,ground:data.ground,source:data.source,coverage:data.coverage,failedTiles:data.failedTiles??0,firstTileError:data.firstTileError??null,complete:data.complete,refinement:data.refinement,waterDirections,packed,total:Array.from(packed.angle),peaks:data.peaks??[],height};
 // Copy for the store before the buffers are transferred.
 const kept={...message,packed:structuredClone(packed)};
 postMessage({type:'profile',id,timing:t,...message},packedBuffers(packed));
 return kept;
}
// rayCount is injectable for small offline regression fixtures only.
// Cast-shadow request from the painted landscape: answered from the rays already in
// memory, without touching the terrain request in progress (its own id space).
function handleShadow(d){
 // The final rays when they are in; until then the coarse ones (display only either way).
 const key=pointKey(d),base=retainedBase?.key===key?retainedBase:coarseShadowBase?.key===key?coarseShadowBase:null;
 if(!base){postMessage({type:'shadow',sid:d.sid,missing:true});return}
 const margins=shadowMargins(base,d.sunAz,d.sunAlt,d.i0,d.count);
 postMessage({type:'shadow',sid:d.sid,final:base===retainedBase,i0:d.i0,count:d.count,rays:base.heights.length,distances:base.distances.slice(),margins,sunAz:d.sunAz,sunAlt:d.sunAlt},[margins.buffer]);
}
export async function handleTerrainRequest(e,rayCount=N){
 if(e.data.mode==='shadow'){handleShadow(e.data);return}
 if(e.data.mode==='fine'){handleFine(e.data).catch(err=>postMessage({type:'fine',fid:e.data.fid,missing:true,error:String(err.stack||err)}));return}
 if(e.data.mode==='gridBase'){handleGridBase(e.data).catch(err=>postMessage({type:'gridBase',gid:e.data.gid,missing:true,error:String(err)}));return}
 if(e.data.mode==='units'){handleUnits(e.data).catch(err=>postMessage({type:'units',uid:e.data.uid,missing:true,error:String(err)}));return}
 if(e.data.mode==='heightmap'){handleHeightmap(e.data).catch(err=>postMessage({type:'heightmap',hid:e.data.hid,missing:true,error:String(err)}));return}
 const {id,lat,lon,height,mode,force,cancel}=e.data;
 generation=id;if(cancel){cancelParts(id);return}
 if(mode!=='light')resetTiming();
 try{
  if(mode==='light'){await handleLight(e.data,rayCount);return;}
  const key=pointKey({lat,lon}),bk=baseKey(lat,lon,rayCount),hk=heightKey(bk,height);
  const memoryHit=!force&&retainedBase?.key===key&&retainedBase.heights.length===rayCount,lastBase=retainedBase;
  // A stored finished profile is sent first; the rays behind it load afterwards.
  if(!force&&!(memoryHit&&retained?.eyeHeight===height)){
   const storeStart=now(),stored=await rays().get(hk);addTime('stage','store',now()-storeStart);
   if(id!==generation)return;
   if(stored?.profile){
    const p=stored.profile;
    postMessage({...p,type:'profile',id,stored:true,timing:{...timing.stage,totalMs:now()-timing.start,sentAt:performance.timeOrigin+now()}},packedBuffers(p.packed));
    const base=memoryHit?retainedBase:await storedBase(key,lat,lon,rayCount,true);
    if(base&&id===generation){retainedBase=base;retained=withRefined(base,stored,height)}
    return;
   }
   if(!memoryHit){retainedBase=await storedBase(key,lat,lon,rayCount,true);retained=null;if(id!==generation)return}
   if(retainedBase&&stored&&retained?.eyeHeight!==height)retained=withRefined(retainedBase,stored,height);
  }
  if(force||!(retainedBase?.key===key&&retainedBase.heights.length===rayCount)){let onCoarse=e.data.coarse===false?null:coarse=>project(coarse,height,id,'coarse'),shift=null;
  // A small move (under 3 km) shows the rays already in memory, seen from the new point,
  // at once instead of waiting for the coarse pass; the real rays follow.
  const prev=lastBase?.target?lastBase:null,moved=prev&&!force&&prev.heights.length===rayCount&&onCoarse?metresBetween(prev.target,{lat,lon}):null;
  if(moved&&moved.d<3000){
   const t0=now(),distances=Float64Array.from(coarseIndex(prev.distances),i=>prev.distances[i]),g=shiftedGrid(prev,moved.dx,moved.dy,distances);
   addTime('stage','shift',now()-t0);
   await project({target:{lat,lon},distances,heights:g.heights,refined:g.heights.map(()=>[]),complete:g.heights.map(()=>false),water:null,ground:Number.isFinite(g.ground)?g.ground:prev.ground,source:prev.source,coverage:0,failedTiles:0,firstTileError:null},height,id,'coarse');
   if(id!==generation)return;onCoarse=null;shift={base:prev,dx:moved.dx,dy:moved.dy,nearLimit:Math.max(2000,5*moved.d)};
  }
  // parts:false (tests) runs the single-worker path the parts must match.
  if(shift){
   // The near part sampled again, the rest still seen from the last point: shown at once,
   // display only. The final rays below are all sampled for this point.
   const preview=await loadTerrainParts({lat,lon},id,rayCount,null,shift);if(!preview||id!==generation)return;
   await project({...preview,refined:preview.heights.map(()=>[]),water:null},height,id,'coarse');if(id!==generation)return;
  }
  const data=e.data.parts===false?await loadTerrain({lat,lon},()=>id===generation,rayCount,true,onCoarse):await loadTerrainParts({lat,lon},id,rayCount,onCoarse);if(!data||id!==generation)return;retainedBase=data;retained=null;if(!data.failedTiles)rays().put(bk,packBase(data))}
  if(!retained||retained.eyeHeight!==height){const refineStart=now();const data=await refineTerrain(retainedBase,height,()=>id===generation);if(!data||id!==generation)return;retained=data;addTime('stage','refine',now()-refineStart);}
  if(id===generation)postMessage({type:'progress',id,message:'稜線を計算中'});
 const profile=await project(retained,height,id);
 if(profile&&!profile.failedTiles)await rays().put(hk,refinedRecord(retained,profile),bk);
 }catch(e){if(id===generation)postMessage({type:'error',id,message:String(e.message||e)});}
}
if(typeof self!=='undefined')self.onmessage=e=>handleTerrainRequest(e);
