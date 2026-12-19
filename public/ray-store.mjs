// Stored terrain rays (design 4.1): per-direction heights, independent of the
// eye height, and per-eye-height ridge refinement with the finished profile.
// Every failure falls back to computing; nothing here may stop a load.
export const RAY_STORE_LIMIT=300*1024*1024,RAY_STORE_TTL=30*86400000;
const SCHEMA=1;

// Fingerprint of everything a stored result depends on: constants and the
// source text of the functions that compute it. A change discards old records.
export function rayModel(parts){
 let h=2166136261;const s=SCHEMA+'|'+parts.map(p=>typeof p==='function'?p.toString():JSON.stringify(p)).join('|');
 for(let i=0;i<s.length;i++){h^=s.charCodeAt(i);h=Math.imul(h,16777619)}
 return 'r'+SCHEMA+'-'+(h>>>0).toString(36);
}
export const baseKey=(lat,lon,rayCount)=>'b/'+String(lat)+'/'+String(lon)+'/'+rayCount;
export const heightKey=(base,eyeHeight)=>base+'/h/'+String(eyeHeight);

export function packBase(data){
 const rays=data.heights.length,n=data.distances.length,heights=new Float64Array(rays*n);
 data.heights.forEach((row,i)=>heights.set(row,i*n));
 return {target:data.target,distances:data.distances,heights,complete:Uint8Array.from(data.complete,v=>v?1:0),water:data.water,
  ground:data.ground,source:data.source,detail:data.detail,coverage:data.coverage,failedTiles:data.failedTiles,firstTileError:data.firstTileError};
}
export function unpackBase(r,key){
 const n=r.distances.length,heights=[];for(let i=0;i<r.complete.length;i++)heights.push(r.heights.slice(i*n,(i+1)*n));
 return {key,target:r.target,distances:r.distances,heights,complete:Array.from(r.complete,v=>v===1),water:r.water,
  ground:r.ground,source:r.source,detail:r.detail,coverage:r.coverage,failedTiles:r.failedTiles,firstTileError:r.firstTileError};
}
export function packRefined(rows){
 const offsets=new Uint32Array(rows.length+1);rows.forEach((r,i)=>offsets[i+1]=offsets[i]+r.length);
 const d=new Float64Array(offsets.at(-1)),h=new Float64Array(offsets.at(-1));let k=0;
 for(const row of rows)for(const p of row){d[k]=p.d;h[k]=p.h;k++}
 return {offsets,d,h};
}
export function unpackRefined(r){
 const rows=[];for(let i=0;i+1<r.offsets.length;i++){const row=[];for(let k=r.offsets[i];k<r.offsets[i+1];k++)row.push({d:r.d[k],h:r.h[k]});rows.push(row)}
 return rows;
}
const recordBytes=v=>{let n=0;const walk=x=>{if(!x||typeof x!=='object')return;if(ArrayBuffer.isView(x)){n+=x.byteLength;return}for(const k in x)walk(x[k])};walk(v);return n+1024};

// backend: {get(store,key), put(store,key,value), delete(store,key), all(store)}; stores 'rays' and 'meta'.
export function createRayStore(backend,{model,limit=RAY_STORE_LIMIT,ttl=RAY_STORE_TTL,now=()=>Date.now()}={}){
 let broken=!backend;
 const safe=async(f,fallback=null)=>{if(broken)return fallback;try{return await f()}catch{return fallback}};
 async function get(key){
  return safe(async()=>{
   const meta=await backend.get('meta',key);
   if(!meta)return null;
   if(meta.model!==model||now()-meta.createdAt>ttl){await remove(key);return null}
   const value=await backend.get('rays',key);if(!value){await backend.delete('meta',key);return null}
   await backend.put('meta',key,{...meta,usedAt:now()});
   return value;
  });
 }
 async function remove(key){await safe(async()=>{await backend.delete('rays',key);await backend.delete('meta',key)})}
 // Writes run one at a time so eviction sees a consistent total.
 let writes=Promise.resolve();
 function put(key,value,parent=null){return writes=writes.then(()=>write(key,value,parent))}
 async function write(key,value,parent){
  return safe(async()=>{
   const bytes=recordBytes(value);if(bytes>limit)return false;
   await evict(bytes,key);
   await backend.put('rays',key,value);
   await backend.put('meta',key,{model,createdAt:now(),usedAt:now(),bytes,parent});
   return true;
  },false);
 }
 // Oldest first; a base record takes its per-height records with it.
 async function evict(incoming,keep){
  const metas=(await backend.all('meta')).filter(m=>m.key!==keep);
  let total=metas.reduce((a,m)=>a+m.value.bytes,0)+incoming;
  for(const m of metas)if(m.value.model!==model){await remove(m.key);total-=m.value.bytes}
  const live=metas.filter(m=>m.value.model===model).sort((a,b)=>a.value.usedAt-b.value.usedAt);
  for(const m of live){
   if(total<=limit)break;
   if(m.key===keep||m.value.parent===keep)continue;
   await remove(m.key);total-=m.value.bytes;
   for(const c of live)if(c.value.parent===m.key&&c.key!==keep){await remove(c.key);total-=c.value.bytes;c.value.bytes=0}
   m.value.bytes=0;
  }
 }
 return {get,put,remove};
}

export function memoryBackend(){
 const stores={rays:new Map(),meta:new Map()};
 return {stores,get:async(s,k)=>structuredClone(stores[s].get(k)),put:async(s,k,v)=>{stores[s].set(k,structuredClone(v))},delete:async(s,k)=>{stores[s].delete(k)},all:async s=>[...stores[s]].map(([key,value])=>({key,value:structuredClone(value)}))};
}
export function indexedDbBackend(name='ridgearc-rays-v1'){
 if(typeof indexedDB==='undefined')return null;
 const open=new Promise((resolve,reject)=>{const r=indexedDB.open(name,1);r.onupgradeneeded=()=>{for(const s of ['rays','meta'])if(!r.result.objectStoreNames.contains(s))r.result.createObjectStore(s)};r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error)});
 const run=(store,mode,f)=>open.then(db=>new Promise((resolve,reject)=>{const tx=db.transaction(store,mode),req=f(tx.objectStore(store));tx.oncomplete=()=>resolve(req?.result);tx.onerror=tx.onabort=()=>reject(tx.error)}));
 return {
  get:(s,k)=>run(s,'readonly',o=>o.get(k)),
  put:(s,k,v)=>run(s,'readwrite',o=>o.put(v,k)),
  delete:(s,k)=>run(s,'readwrite',o=>o.delete(k)),
  all:s=>open.then(db=>new Promise((resolve,reject)=>{const out=[],tx=db.transaction(s,'readonly'),c=tx.objectStore(s).openCursor();c.onsuccess=()=>{const cur=c.result;if(cur){out.push({key:cur.key,value:cur.value});cur.continue()}};tx.oncomplete=()=>resolve(out);tx.onerror=()=>reject(tx.error)}))
 };
}
