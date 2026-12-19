import {getTile,tileStats} from './terrain-store.mjs';
import {packSurfaces,packedBuffers} from './profile-flat.mjs';
import {refineRidges,mergeRaySamples,selectRidgeWindows,RIDGE_POLICY} from './adaptive-terrain.mjs';
import {createRayStore,indexedDbBackend,rayModel,baseKey,heightKey,packBase,unpackBase,packRefined,unpackRefined} from './ray-store.mjs';
import {clamp,destination,tilePixel,decodeElevation,elevationStencil,interpolatedHeight,projectTerrainRay} from './core.mjs';
import {isMappedWaterPixel,waterRanges,SEA_LEVEL_TOLERANCE} from './coast-surface.mjs';
import {receiverHorizon,normalFromSamples,lightDay} from './light-engine.mjs';
const step=.25,N=1440;
const pointKey=({lat,lon})=>[lat,lon].join('/');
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
 {start:8080,end:70000,inc:180,quality:'far'}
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

function lookup(p,loaded,source){const a=loaded.get(source+'/'+p.key);return a?decodeElevation(a[p.i],a[p.i+1],a[p.i+2]):null}
function stencil(sample,source){
 return source.smooth?elevationStencil(sample.lat,sample.lon,source.z):[{...tilePixel(sample.lat,sample.lon,source.z),w:1}];
}
async function resolveSamples(samples,ground,source,stats,isCurrent,requests){
 const candidates=samples.filter(p=>p.h==null&&source.groups.includes(p.group)&&p.d>=source.minD);
 if(!candidates.length&&ground.h!=null)return;
 if(!candidates.length&&!source.smooth)return;
 const keys=new Set();
 for(const p of candidates)for(const q of stencil(p,source))keys.add(source.id+'/'+q.key);
 if(source.smooth)for(const q of stencil(ground,source))keys.add(source.id+'/'+q.key);
 const loaded=new Map(),queue=[...keys];let done=0;const loadStart=now();
 await Promise.all(Array.from({length:6},async()=>{
  while(queue.length&&isCurrent()){const key=queue.pop();loaded.set(key,await getTile(key,requests));done++;
   if(isCurrent())postMessage({type:'progress',id:generation,message:'標高取得 '+source.name+' '+done+'/'+keys.size+' タイル',done,total:keys.size});
  }
 }));
 if(!isCurrent())return;
 addTime('sources',source.name+' tiles',now()-loadStart);const interpStart=now();
 const read=p=>lookup(p,loaded,source.id);
 const localGround=source.smooth?interpolatedHeight(stencil(ground,source),read):null;
 if(ground.h==null&&localGround!=null){ground.h=localGround;ground.source=source.name}
 let used=0;
 for(const p of candidates){
  const h=interpolatedHeight(stencil(p,source),read);
  if(h==null)continue;
  // Reduce false nearby walls caused by vertical offsets between DEM sources.
  const correction=ground.h!=null&&localGround!=null?(ground.h-localGround)*clamp(1-p.d/300,0,1):0;
  p.h=h+correction;p.source=source.name;used++;
 }
 stats[source.name]=(stats[source.name]||0)+used;
 addTime('sources',source.name+' sample',now()-interpStart);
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
async function loadTerrain(target,isCurrent,rayCount=N,includeWater=true){
 const rays=[],samples=[],ground={lat:target.lat,lon:target.lon,h:null};let failedTiles=0,firstTileError=null;const requests={onFailure:e=>{failedTiles++;if(!firstTileError)firstTileError=(e?.key?e.key+'：':'')+(e?.message??'原因不明')},onRetry:e=>{if(isCurrent())postMessage({type:'progress',id:generation,phase:'retry',message:'通信不安定・再試行 '+e.attempt+'/'+e.max+'：'+(e.key?e.key+'：':'')+e.message,attempt:e.attempt,max:e.max})}};
 const samplesStart=now();
 const distances=Float64Array.from(bands.flatMap(b=>Array.from({length:Math.floor((b.end-b.start)/b.inc)+1},(_,i)=>b.start+i*b.inc)));
 for(let i=0;i<rayCount;i++){
  const row=[];
  for(const band of bands){
   for(let d=band.start;d<=band.end;d+=band.inc){
    const [lat,lon]=destination(target.lat,target.lon,i*step,d);
    const p={lat,lon,d,group:band.quality,h:null};samples.push(p);row.push(p);
   }
  }rays.push(row);
  if(i%120===119){await new Promise(r=>setTimeout(r,0));if(!isCurrent())return null;}
 }
 addTime('stage','samples',now()-samplesStart);
 const stats={};
 for(const source of sourcePlan){if(!isCurrent())return null;await resolveSamples(samples,ground,source,stats,isCurrent,requests);}
 if(!isCurrent())return null;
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
async function refineTerrain(data,eyeHeight,isCurrent){
 let failedTiles=data.failedTiles,firstTileError=data.firstTileError;
 const requests={onFailure:e=>{failedTiles++;firstTileError??=(e?.key?e.key+'：':'')+(e?.message??'原因不明')},onRetry:e=>{if(isCurrent())postMessage({type:'progress',id:generation,phase:'retry',message:'通信不安定・再試行 '+e.attempt+'/'+e.max+'：'+(e.key?e.key+'：':'')+e.message,attempt:e.attempt,max:e.max})}};
 const refined=await refineRidges({target:data.target,distances:data.distances,heights:data.heights,ground:data.ground,step,eyeHeight,isCurrent,fetchTile:key=>getTile(key,requests),onProgress:(done,total)=>{if(isCurrent())postMessage({type:'progress',id:generation,message:'稜線詳細DEM '+done+'/'+total+' タイル',done,total})}});
 if(!refined||!isCurrent())return null;
 const complete=data.complete.map((value,i)=>value&&!refined.rows[i].some(p=>!Number.isFinite(p.h)));
 return {...data,complete,failedTiles,firstTileError,refined:refined.rows,refinement:refined.stats,eyeHeight};
}

let retainedBase=null,retained=null,lightRetained=null;
// Stored rays (design 4.1). The model fingerprint covers what the result depends on;
// tile decoding itself is covered by the map-tile cache's own lifetime.
const RAY_MODEL=rayModel([bands,sourcePlan,step,N,RIDGE_POLICY,SEA_LEVEL_TOLERANCE,lookup,stencil,resolveSamples,resolveWater,loadTerrain,refineTerrain,refineRidges,selectRidgeWindows,mergeRaySamples,projectTerrainRay,decodeElevation,elevationStencil,interpolatedHeight,tilePixel,destination,isMappedWaterPixel,waterRanges,project,packSurfaces]);
let store=createRayStore(indexedDbBackend(),{model:RAY_MODEL});
// Tests inject a memory backend.
export function setRayStore(s){store=s;retainedBase=retained=lightRetained=null}
export {RAY_MODEL};
async function storedBase(key,lat,lon,rayCount,needWater){
 const r=await store.get(baseKey(lat,lon,rayCount));
 return r&&(!needWater||r.water)?unpackBase(r,key):null;
}
function withRefined(base,r,eyeHeight){
 return {...base,complete:Array.from(r.complete,v=>v===1),failedTiles:r.failedTiles,firstTileError:r.firstTileError,refined:unpackRefined(r.refined),refinement:r.refinement,eyeHeight};
}
function refinedRecord(data,profile=null){
 return {complete:Uint8Array.from(data.complete,v=>v?1:0),failedTiles:data.failedTiles,firstTileError:data.firstTileError,refined:packRefined(data.refined),refinement:data.refinement,profile};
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
  if(!base){base=await loadTerrain({lat,lon},()=>id===generation,rayCount,false);if(!base||id!==generation)return;if(!base.failedTiles)store.put(bk,packBase(base))}
  const stored=force?null:await store.get(hk);
  if(id!==generation)return;
  let data=stored?withRefined(base,stored,0):null;
  if(!data){data=await refineTerrain(base,0,()=>id===generation);if(!data||id!==generation)return;if(!data.failedTiles)store.put(hk,refinedRecord(data),bk)}
  const p=await makeLightProfile(data,id);
  if(!p||id!==generation)return;
  lightRetained=p;
 }
 const analysis=lightDay(lightRetained,date,lat,lon);
 if(id===generation)postMessage({type:'light',id,profile:lightRetained,analysis,date});
}
async function project(data,height,id){
 const projectStart=now();
 const surfaces=[];
 for(let i=0;i<data.heights.length;i++){
  const ray=mergeRaySamples(data.distances,data.heights[i],data.refined[i]);const s=projectTerrainRay(ray.distances,ray.heights,data.ground,height,true);
  const peak=s.segments.at(-1);
  s.water=data.water?.[i]??[];
  s.peak=peak?{distance:peak.d,altitude:s.angle,elevation:ray.heights[ray.distances.indexOf(peak.d)]}:null;
  surfaces.push(s);
  if(i%120===119){await pause();if(id!==generation)return;}
 }
 if(id!==generation)return;
 // Flat typed arrays are transferred rather than cloned (design 4.2).
 const packed=packSurfaces(surfaces);
 addTime('stage','project',now()-projectStart);
 const t=timing&&{...timing.stage,sources:timing.sources,totalMs:now()-timing.start,tiles:Object.fromEntries(Object.entries(tileStats).map(([k,v])=>[k,+(v-(timing.tiles[k]??0)).toFixed(1)])),sentAt:performance.timeOrigin+now()};
 const message={ground:data.ground,source:data.source,coverage:data.coverage,failedTiles:data.failedTiles??0,firstTileError:data.firstTileError??null,complete:data.complete,refinement:data.refinement,waterDirections:surfaces.filter(s=>s.water.length).length,packed,total:surfaces.map(s=>s.angle),height};
 // Copy for the store before the buffers are transferred.
 const kept={...message,packed:structuredClone(packed)};
 postMessage({type:'profile',id,timing:t,...message},packedBuffers(packed));
 return kept;
}
// rayCount is injectable for small offline regression fixtures only.
export async function handleTerrainRequest(e,rayCount=N){
 const {id,lat,lon,height,mode,force,cancel}=e.data;
 generation=id;if(cancel)return;
 if(mode!=='light')resetTiming();
 try{
  if(mode==='light'){await handleLight(e.data,rayCount);return;}
  const key=pointKey({lat,lon}),bk=baseKey(lat,lon,rayCount),hk=heightKey(bk,height);
  const memoryHit=!force&&retainedBase?.key===key&&retainedBase.heights.length===rayCount;
  // A stored finished profile is sent first; the rays behind it load afterwards.
  if(!force&&!(memoryHit&&retained?.eyeHeight===height)){
   const storeStart=now(),stored=await store.get(hk);addTime('stage','store',now()-storeStart);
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
  if(force||!(retainedBase?.key===key&&retainedBase.heights.length===rayCount)){const data=await loadTerrain({lat,lon},()=>id===generation,rayCount,true);if(!data||id!==generation)return;retainedBase=data;retained=null;if(!data.failedTiles)store.put(bk,packBase(data))}
  if(!retained||retained.eyeHeight!==height){const refineStart=now();const data=await refineTerrain(retainedBase,height,()=>id===generation);if(!data||id!==generation)return;retained=data;addTime('stage','refine',now()-refineStart);}
  if(id===generation)postMessage({type:'progress',id,message:'稜線を計算中'});
 const profile=await project(retained,height,id);
 if(profile&&!profile.failedTiles)await store.put(hk,refinedRecord(retained,profile),bk);
 }catch(e){if(id===generation)postMessage({type:'error',id,message:String(e.message||e)});}
}
if(typeof self!=='undefined')self.onmessage=e=>handleTerrainRequest(e);
