// Loads the DEM and computes the picture of where the subject can be seen from.
import {loadTile} from './terrain-store.mjs';
import {encodeTile,SEA} from './map-sunlight-core.mjs';
import {planRays,planGrids,sampler,measure,sweep,paint,FLAT} from './map-visibility-core.mjs';
const KEEP=400,tiles=new Map(),failed=new Map();let latest=0;
self.onmessage=async({data:{id,view,subject}})=>{
 latest=id;
 const plan=planRays(view,subject);
 if(!plan.reachable){postMessage({id,empty:true});return}
 const grids=planGrids(view,subject,plan),keys=grids.flatMap(g=>g.keys),wanted=new Set(keys);
 for(const k of keys)if(tiles.has(k)){const v=tiles.get(k);tiles.delete(k);tiles.set(k,v)}
 const queue=keys.filter(k=>!tiles.has(k)&&!(Date.now()-failed.get(k)<30000));let done=keys.length-queue.length,told=0;
 const tell=()=>{const now=Date.now();if(id===latest&&now-told>120){told=now;postMessage({id,done,all:keys.length})}};
 if(queue.length)tell();
 await Promise.all(Array.from({length:Math.min(8,queue.length)},async()=>{
  while(queue.length&&id===latest){const key=queue.shift();
   try{const rgba=await loadTile('dem_png/'+key);tiles.set(key,rgba?encodeTile(rgba).heights:new Uint16Array(65536).fill(SEA));failed.delete(key)}catch{failed.set(key,Date.now())}
   done++;tell()}
 }));
 // A newer request may be waiting in the queue.
 await new Promise(r=>setTimeout(r));if(id!==latest)return;
 for(const k of tiles.keys()){if(tiles.size<=Math.max(KEEP,keys.length))break;if(!wanted.has(k))tiles.delete(k)}
 const height=sampler(grids,tiles),size=measure(subject,height),missing=keys.some(k=>!tiles.has(k));
 if(!size){postMessage({id,failed:true});return}
 const data=paint(view,subject,plan,sweep(subject,size,plan,height));
 postMessage({id,data,w:view.w,h:view.h,missing,point:size.relief<FLAT},[data.buffer]);
};
