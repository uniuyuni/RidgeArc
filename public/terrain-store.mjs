import {tilePixel,elevationStencil,interpolatedHeight,decodeElevation} from './core.mjs';
import {isMappedWaterPixel} from './coast-surface.mjs';
const tiles=new Map(),MAX_TILES=384;
// Bounded automatic retry; a missing GSI tile is a source fallback, not a network error.
// Keep the same timeout on browsers without AbortSignal.timeout (older WebKit).
function requestTimeout(ms){
 const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),ms);
 return {signal:controller.signal,clear:()=>clearTimeout(timer)};
}
export async function fetchWithRetry(url,{fetcher=fetch,wait=ms=>new Promise(r=>setTimeout(r,ms)),onRetry=()=>{},timeout=15000,delays=[1000,3000,10000],consume=null}={}){
 for(let attempt=0;;attempt++){
  let response,delay=delays[attempt];
  try{
   const deadline=requestTimeout(timeout);
   try{
    response=await fetcher(url,{signal:deadline.signal});
    if(response.ok||response.status===404)return consume?await consume(response):response;
   }catch(e){if(deadline.signal.aborted)throw Error('通信タイムアウト（'+timeout/1000+'秒）');throw e}finally{deadline.clear()}
   if(![408,425,429,500,502,503,504].includes(response.status)){const e=Error('HTTP '+response.status);e.permanent=true;throw e}
   const header=response.headers.get('Retry-After');
   if(header!==null){const parsed=/^\d+$/.test(header)?Number(header)*1000:Date.parse(header)-Date.now();if(Number.isFinite(parsed))delay=Math.max(delay??0,parsed)}
   throw Error('HTTP '+response.status);
  }catch(e){
   if(e.permanent||attempt>=delays.length||delay>60000)throw e;
   onRetry({attempt:attempt+1,max:delays.length,delay,message:e.message});
   await wait(delay);
  }
 }
}
// Persistent tile cache shared by every worker and page load (Cache API).
// Each worker keeps only a small decoded LRU, and one all-around acquisition
// needs more tiles than that, so without this a small observer move or a
// restarted worker downloaded the same GSI tiles again. Data tiles are kept
// for 30 days. A missing (404) tile is kept only as long as the in-memory
// entry (getTile retries a missing tile after 5 minutes).
// Only a response that consume() accepted (for GSI tiles: decoded as a PNG)
// and that came straight from the tile server as image/png is stored; a
// stored entry that consume() rejects is deleted and fetched again.
// A 404 means GSI has no data there (sea, outside a DEM's coverage): kept as
// long as data. The in-memory retry (getTile, 5 min) only goes back to this
// cache. Network failures are never stored.
export const TILE_CACHE='ridgearc-gsi-tiles-v1',DATA_TTL=30*86400000,MISSING_TTL=DATA_TTL;
let tileCache=null;
// Fetch counters for acquisition diagnostics (per worker).
export const tileStats={cacheHits:0,missingHits:0,cacheRejected:0,network:0,networkMs:0,cacheMs:0,decodeMs:0,decoded:0};
function openTileCache(){if(tileCache)return tileCache;tileCache=(typeof caches==='object'&&caches?.open?caches.open(TILE_CACHE):Promise.resolve(null)).catch(()=>null);return tileCache}
const cacheable=r=>r.status===404||r.ok&&!r.redirected&&/^image\/png\b/i.test(r.headers.get('content-type')||'');
export async function fetchTileCached(url,options={}){
 const cache=await openTileCache(),consume=options.consume??(r=>r);
 if(cache){
  let hit=null;const matchStart=performance.now();try{hit=await cache.match(url)}catch{}tileStats.cacheMs+=performance.now()-matchStart;
  if(hit){const age=Date.now()-Date.parse(hit.headers.get('x-ridgearc-cached')||hit.headers.get('date')||0);
   if(age>=0&&age<(hit.status===404?MISSING_TTL:DATA_TTL)){
    try{const value=await consume(hit);if(hit.status===404)tileStats.missingHits++;else tileStats.cacheHits++;return value}
    catch{tileStats.cacheRejected++;try{await cache.delete(url)}catch{}}
   }}
 }
 tileStats.network++;const started=performance.now();
 return fetchWithRetry(url,{...options,consume:async r=>{tileStats.networkMs+=performance.now()-started;
  const copy=cache&&cacheable(r)?r.clone():null,value=await consume(r);
  if(copy){try{const body=copy.status===404?null:await copy.blob(),headers=new Headers({'x-ridgearc-cached':new Date().toUTCString(),'content-type':copy.headers.get('content-type')||'image/png'});await cache.put(url,new Response(body,{status:copy.status,headers}))}catch{}}
  return value;
 }});
}
// A body that is not a 256x256 PNG (an error page, a captive portal) is a
// permanent failure for this request: it is neither retried nor cached.
async function decodeTile(blob){
 const started=performance.now();
 try{
  if(typeof createImageBitmap!=='function'||typeof OffscreenCanvas!=='function')throw Error('このブラウザはWorker内のPNGデコードに未対応');const bmp=await createImageBitmap(blob,{colorSpaceConversion:'none'});
  const c=new OffscreenCanvas(256,256);
  const g=c.getContext('2d',{willReadFrequently:true});try{if(!g)throw Error('Worker内のCanvas 2D初期化に失敗');if(bmp.width!==256||bmp.height!==256)throw Error('標高タイルの画像サイズが不正');g.drawImage(bmp,0,0)}finally{bmp.close()}
  const data=g.getImageData(0,0,256,256).data;tileStats.decodeMs+=performance.now()-started;tileStats.decoded++;return data;
 }catch(e){const error=Error(e?.message||'標高タイルの画像を読めません');error.permanent=true;throw error}
}
// GSI elevation and map tiles cover Japan only. Tiles wholly outside this box
// (the bounds the location search already uses) have no data: they resolve to
// null without a request, instead of hundreds of 404s far from Japan.
export const COVERAGE={south:20,north:46,west:122,east:154};
export function tileOutsideCoverage(key){
 const m=/(\d+)\/(\d+)\/(\d+)$/.exec(key);if(!m)return false;
 const z=+m[1],x=+m[2],y=+m[3],n=2**z,lon=v=>v/n*360-180,lat=v=>Math.atan(Math.sinh(Math.PI*(1-2*v/n)))*180/Math.PI;
 return lon(x+1)<COVERAGE.west||lon(x)>COVERAGE.east||lat(y)<COVERAGE.south||lat(y+1)>COVERAGE.north;
}
// One tile's pixels, not kept in this worker's memory; null where GSI has none.
export const loadTile=(key,onRetry=()=>{})=>fetchTileCached('https://cyberjapandata.gsi.go.jp/xyz/'+key+'.png',{consume:async r=>r.status===404?null:decodeTile(await r.blob()),onRetry});
export function getTile(key,{onRetry=()=>{},onFailure=()=>{}}={}){
 if(tileOutsideCoverage(key))return Promise.resolve(null);
 let entry=tiles.get(key);
 if(entry&&entry.retryAt&&Date.now()>=entry.retryAt){tiles.delete(key);entry=null}
 if(entry){
  tiles.delete(key);tiles.set(key,entry);
  if(entry.pending){entry.listeners.add(onRetry);return entry.task.then(v=>{if(entry.failed)onFailure({key,message:entry.error});return v}).finally(()=>entry.listeners.delete(onRetry))}
  return entry.task;
 }
 entry={task:null,retryAt:0,pending:true,failed:false,error:null,listeners:new Set([onRetry])};
 const task=(async()=>{
  return loadTile(key,event=>{for(const cb of entry.listeners)cb({...event,key})});
 })();
 entry.task=task.then(data=>{if(data==null)entry.retryAt=Date.now()+300000;return data;}).catch(e=>{entry.failed=true;entry.error=e?.message||String(e);if(tiles.get(key)===entry)tiles.delete(key);return null;}).finally(()=>{entry.pending=false;entry.listeners.clear()});
 tiles.set(key,entry);
 while(tiles.size>MAX_TILES){const victim=[...tiles].find(([,v])=>!v.pending);if(!victim)break;tiles.delete(victim[0])}
 return entry.task.then(v=>{if(entry.failed)onFailure({key,message:entry.error});return v});
}

// Bounded tile requests, batch by source and tile. No missing sample is zero-filled.
export async function sampleElevationBatch(points,{isCurrent=()=>true,onProgress=()=>{},fetchTile=getTile,strictNear=false}={}){
 const values=new Float64Array(points.length);values.fill(NaN);
 const local=p=>p.detail==='near'||p.detail==='fine';
 const plans=[
  {id:'dem1a_png',z:17,accept:p=>p.detail==='fine'},
  {id:'dem5a_png',z:15,accept:local},
  {id:'dem5b_png',z:15,accept:local},
  {id:'dem5c_png',z:15,accept:local},
  {id:'dem_png',z:14,accept:local},
  {id:'dem_png',z:12,accept:p=>p.detail==='mid'||(!strictNear&&local(p))},
  {id:'dem_png',z:10,accept:p=>!strictNear||!local(p)}
 ];
 for(const plan of plans){
  if(!isCurrent())return null;
  const items=[],keys=new Set();
  for(let i=0;i<points.length;i++){
   if(Number.isFinite(values[i])||!plan.accept(points[i]))continue;
   const p=points[i],st=plan.z>=14?elevationStencil(p.lat,p.lon,plan.z):[{...tilePixel(p.lat,p.lon,plan.z),w:1}];
   items.push({i,st});for(const q of st)keys.add(plan.id+'/'+q.key);
  }
  if(!items.length)continue;
  const queue=[...keys],loaded=new Map();let done=0;
  await Promise.all(Array.from({length:6},async()=>{
   while(queue.length&&isCurrent()){
    const key=queue.pop();loaded.set(key,await fetchTile(key));done++;
    if(done===keys.size||done%8===0)onProgress(plan.id+' z'+plan.z+' '+done+'/'+keys.size);
   }
  }));
  if(!isCurrent())return null;
  const read=q=>{const a=loaded.get(plan.id+'/'+q.key);return a?decodeElevation(a[q.i],a[q.i+1],a[q.i+2]):null};
  for(const {i,st} of items){const h=interpolatedHeight(st,read);if(h!==null)values[i]=h;}
 }
 return values;
}

// Composition search: the GSI DEM has no values over the sea, so a DEM gap on
// sea in the GSI pale map is taken as sea level (0 m). Sea is the sea fill
// colour (with the existing recovery of enclosed annotation pixels) or the
// blue coastline line and its antialiased edge: blue near full and clearly
// bluer than red. A gap on land, under a label, symbol, islet or pier drawn
// on the sea (a label cannot be told from a rock), or where the map tile is
// missing stays NaN. Lakes share the colour but normally have DEM values.
const seaHue=(rgba,i)=>rgba[i+3]===255&&rgba[i+2]>=240&&rgba[i+2]-rgba[i]>=40&&rgba[i+2]>=rgba[i+1];
const seaPixel=(rgba,i)=>!!rgba&&(isMappedWaterPixel(rgba,i)||seaHue(rgba,i));
export async function fillSeaLevel(points,values,{isCurrent=()=>true,onProgress=()=>{},fetchTile=getTile}={}){
 const items=[],keys=new Set();
 for(let i=0;i<points.length;i++){
  if(Number.isFinite(values[i]))continue;
  const p=points[i],q=tilePixel(p.lat,p.lon,p.detail==='near'||p.detail==='fine'?14:12),key='pale/'+q.key;
  items.push([i,key,q.i]);keys.add(key);
 }
 const queue=[...keys],loaded=new Map();let done=0;
 await Promise.all(Array.from({length:6},async()=>{
  while(queue.length&&isCurrent()){const key=queue.pop();loaded.set(key,await fetchTile(key));done++;if(done===keys.size||done%8===0)onProgress('海面判定 '+done+'/'+keys.size)}
 }));
 if(!isCurrent())return null;
 // values.sea: indices filled as sea level, so callers can mark them.
 values.sea=new Set();for(const [i,key,pixel] of items)if(seaPixel(loaded.get(key),pixel)){values[i]=0;values.sea.add(i)}
 return values;
}
export async function sampleGroundOrSea(points,options={}){
 const values=await sampleElevationBatch(points,options);
 return values&&fillSeaLevel(points,values,options);
}
