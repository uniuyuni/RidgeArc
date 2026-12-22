import test from 'node:test';
import assert from 'node:assert/strict';
import {handleTerrainRequest,setRayStore,RAY_MODEL} from '../public/field-terrain-worker.mjs';
import {createRayStore,memoryBackend,rayModel} from '../public/ray-store.mjs';

function fakeTerrain(t){
 const original=Object.fromEntries(['fetch','createImageBitmap','OffscreenCanvas','postMessage'].map(k=>[k,Object.getOwnPropertyDescriptor(globalThis,k)]));
 t.after(()=>{for(const [k,d] of Object.entries(original)){if(d)Object.defineProperty(globalThis,k,d);else delete globalThis[k]}setRayStore(createRayStore(null))});
 const env={messages:[],requests:0};
 // Relief that varies across the tile so ridges, refinement and segments are non-trivial.
 const pixels=new Uint8ClampedArray(256*256*4);
 for(let i=0;i<pixels.length;i+=4){const x=(i/4)%256,y=Math.floor(i/1024);pixels[i+1]=(x*7+y*3)%200;pixels[i+2]=(x*y)%256;pixels[i+3]=255}
 globalThis.fetch=async()=>{env.requests++;return {ok:true,status:200,blob:async()=>({})}};
 globalThis.createImageBitmap=async()=>({width:256,height:256,close(){}});
 globalThis.OffscreenCanvas=class{getContext(){return {drawImage(){},getImageData(){return {data:pixels}}}}};
 globalThis.postMessage=m=>env.messages.push(m);
 return env;
}
const strip=({id,timing,stored,...m})=>m;
let nextId=100;
const request=(env,lat,lon,height)=>handleTerrainRequest({data:{id:++nextId,lat,lon,height}},8).then(()=>env.messages.filter(m=>m.type==='profile').at(-1));

test('stored rays give the same profile as computing, at the same and another eye height',async t=>{
 const env=fakeTerrain(t);
 setRayStore(createRayStore(null));
 const plain16=strip(await request(env,36.7,137.18,1.6)),plain3=strip(await request(env,36.7,137.18,3));
 const backend=memoryBackend();
 setRayStore(createRayStore(backend,{model:RAY_MODEL}));
 assert.deepEqual(strip(await request(env,36.7,137.18,1.6)),plain16);
 assert.equal(backend.stores.rays.size,2);
 // A fresh worker (no rays in memory) answers from the store without any tile request.
 setRayStore(createRayStore(backend,{model:RAY_MODEL}));
 const before=env.requests,hit=await request(env,36.7,137.18,1.6);
 assert.equal(hit.stored,true);assert.equal(env.requests,before);assert.deepEqual(strip(hit),plain16);
 // Another eye height reuses the stored heights and only refines again.
 setRayStore(createRayStore(backend,{model:RAY_MODEL}));
 const other=await request(env,36.7,137.18,3);
 assert.equal(other.stored,undefined);assert.deepEqual(strip(other),plain3);
});

test('a broken store falls back to computing; a changed model discards old records',async t=>{
 const env=fakeTerrain(t);
 setRayStore(createRayStore(null));
 const plain=strip(await request(env,36.7,137.18,1.6));
 const fail=async()=>{throw Error('quota')};
 setRayStore(createRayStore({get:fail,put:fail,delete:fail,all:fail},{model:RAY_MODEL}));
 assert.deepEqual(strip(await request(env,36.7,137.18,1.6)),plain);
 const backend=memoryBackend();
 await createRayStore(backend,{model:'old'}).put('x',{a:new Float64Array(4)});
 const current=createRayStore(backend,{model:RAY_MODEL});
 assert.equal(await current.get('x'),null);assert.equal(backend.stores.rays.size,0);
 assert.notEqual(rayModel([1]),rayModel([2]));assert.notEqual(rayModel([()=>1]),rayModel([()=>2]));
});

test('the store keeps its size limit, oldest first, with a base record taking its heights along',async()=>{
 let clock=0;const backend=memoryBackend(),mb=new Float64Array(131072);
 const s=createRayStore(backend,{model:'m',limit:3.5*1048576,now:()=>++clock});
 await s.put('b1',{h:mb});await s.put('b1/h/1.6',{h:mb},'b1');await s.put('b2',{h:mb});
 await s.get('b1');await s.get('b1/h/1.6');
 await s.put('b3',{h:mb});
 assert.deepEqual([...backend.stores.rays.keys()].sort(),['b1','b1/h/1.6','b3']);
 await s.put('b4',{h:mb});await s.put('b5',{h:mb});
 assert.ok(!backend.stores.rays.has('b1')&&!backend.stores.rays.has('b1/h/1.6'));
 const old=createRayStore(backend,{model:'m',ttl:10,now:()=>clock+100});
 assert.equal(await old.get('b5'),null);
});

test('the coarse silhouette comes first; the final profile from direction parts equals the single-worker one',async t=>{
 const env=fakeTerrain(t);
 setRayStore(createRayStore(null));
 await handleTerrainRequest({data:{id:++nextId,lat:36.71,lon:137.19,height:1.6,coarse:false,parts:false}},8);
 const plain=strip(env.messages.filter(m=>m.type==='profile').at(-1));
 env.messages.length=0;const backend=memoryBackend();
 setRayStore(createRayStore(backend,{model:RAY_MODEL}));
 await handleTerrainRequest({data:{id:++nextId,lat:36.71,lon:137.19,height:1.6}},8);
 const profiles=env.messages.filter(m=>m.type==='profile');
 assert.deepEqual(profiles.map(m=>m.stage),['coarse','final']);
 assert.equal(profiles[0].ground,plain.ground);
 assert.deepEqual(strip(profiles[1]),plain);
 // Only the final result is stored.
 setRayStore(createRayStore(backend,{model:RAY_MODEL}));
 env.messages.length=0;
 await handleTerrainRequest({data:{id:++nextId,lat:36.71,lon:137.19,height:1.6}},8);
 assert.deepEqual(env.messages.filter(m=>m.type==='profile').map(m=>[m.stage,m.stored]),[['final',true]]);
});

test('after a small move the quick pictures are display only; the final, analysis and store match computing from scratch',async t=>{
 const env=fakeTerrain(t);
 const B=[36.7109,137.19];
 // From scratch at B.
 setRayStore(createRayStore(null));
 await handleTerrainRequest({data:{id:++nextId,lat:B[0],lon:B[1],height:1.6}},8);
 const scratch=strip(env.messages.filter(m=>m.type==='profile'&&m.stage==='final').at(-1));
 // At A, then a 100 m move to B in the same worker, with a store.
 env.messages.length=0;const backend=memoryBackend();
 setRayStore(createRayStore(backend,{model:RAY_MODEL}));
 await handleTerrainRequest({data:{id:++nextId,lat:36.71,lon:137.19,height:1.6}},8);
 env.messages.length=0;
 await handleTerrainRequest({data:{id:++nextId,lat:B[0],lon:B[1],height:1.6}},8);
 const profiles=env.messages.filter(m=>m.type==='profile');
 // Shifted grid, then near part sampled again: both 'coarse' (never analysed), then the final.
 assert.deepEqual(profiles.map(m=>m.stage),['coarse','coarse','final']);
 assert.deepEqual(strip(profiles.at(-1)),scratch);
 // What was stored is the full result: a fresh worker answers B from the store with it.
 setRayStore(createRayStore(backend,{model:RAY_MODEL}));
 env.messages.length=0;
 await handleTerrainRequest({data:{id:++nextId,lat:B[0],lon:B[1],height:1.6}},8);
 const hit=env.messages.filter(m=>m.type==='profile');
 assert.deepEqual(hit.map(m=>[m.stage,m.stored]),[['final',true]]);
 assert.deepEqual(strip(hit[0]),scratch);
});

test('an observer on mapped water with no DEM value stands at 0 m; elsewhere without DEM the request fails',async t=>{
 const env=fakeTerrain(t);
 // DEM tiles all no-data; the pale map either water (sea) or land colour.
 const noData=new Uint8ClampedArray(256*256*4);for(let i=0;i<noData.length;i+=4){noData[i]=128;noData[i+3]=255}
 let paleColour=[190,210,255];
 const pale=()=>{const a=new Uint8ClampedArray(256*256*4);for(let i=0;i<a.length;i+=4){a[i]=paleColour[0];a[i+1]=paleColour[1];a[i+2]=paleColour[2];a[i+3]=255}return a};
 globalThis.fetch=async url=>({ok:true,status:200,blob:async()=>({pale:String(url).includes('pale')})});
 globalThis.createImageBitmap=async b=>({pale:b.pale,width:256,height:256,close(){}});
 globalThis.OffscreenCanvas=class{getContext(){let src;return {drawImage(b){src=b},getImageData(){return {data:src.pale?pale():noData}}}}};
 setRayStore(createRayStore(null));
 await handleTerrainRequest({data:{id:++nextId,lat:36.83,lon:137.05,height:1.6}},8);
 const final=env.messages.filter(m=>m.type==='profile'&&m.stage==='final').at(-1);
 assert.ok(final,'a final profile on the sea');assert.equal(final.ground,0);assert.equal(final.source,'海面');
 env.messages.length=0;paleColour=[240,240,230];
 await handleTerrainRequest({data:{id:++nextId,lat:35.1,lon:136.2,height:1.6}},8);
 assert.ok(env.messages.some(m=>m.type==='error'&&/観測地点の標高/.test(m.message)));
 assert.ok(!env.messages.some(m=>m.type==='profile'&&m.stage==='final'));
});
