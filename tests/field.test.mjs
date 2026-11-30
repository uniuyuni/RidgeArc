import test from 'node:test';
import assert from 'node:assert/strict';
import {handleTerrainRequest} from '../public/field-terrain-worker.mjs';
import {sunPosition} from '../public/core.mjs';
import {findReappearances} from '../public/field-engine.mjs';
import {fetchWithRetry} from '../public/terrain-store.mjs';

test('FIELD worker returns a profile, reuses retained DEM, and rejects missing ground', async t=>{
 const original=Object.fromEntries(['fetch','createImageBitmap','OffscreenCanvas','postMessage'].map(k=>[k,Object.getOwnPropertyDescriptor(globalThis,k)]));
 t.after(()=>{for(const [k,d] of Object.entries(original)){if(d)Object.defineProperty(globalThis,k,d);else delete globalThis[k]}});
 const messages=[];let requests=0,missing=false;
 const pixels=new Uint8ClampedArray(256*256*4);
 for(let i=0;i<pixels.length;i+=4){pixels[i+2]=100;pixels[i+3]=255}
 globalThis.fetch=async()=>{requests++;return missing?{ok:false,status:404}:{ok:true,status:200,blob:async()=>({})}};
 globalThis.createImageBitmap=async()=>({width:256,height:256,close(){}});
 globalThis.OffscreenCanvas=class{getContext(){return {drawImage(){},getImageData(){return {data:pixels}}}}};
 globalThis.postMessage=m=>messages.push(m);
 const request=(id,lat,lon,height)=>handleTerrainRequest({data:{id,lat,lon,height}},8);
 await request(1,36.7,137.18,1.6);
 const first=messages.at(-1);
 assert.equal(first.type,'profile');assert.equal(first.id,1);
 assert.equal(first.ground,1);assert.equal(first.coverage,1);assert.equal(first.total.length,8);
 assert.ok(first.complete.every(Boolean));assert.ok(first.total.every(Number.isFinite));
 const count=requests;messages.length=0;
 await request(2,36.7,137.18,3);
 const second=messages.at(-1);
 assert.equal(second.type,'profile');assert.equal(second.id,2);assert.equal(second.height,3);
 assert.ok(second.total[0]<first.total[0]);assert.equal(requests,count);assert.equal(messages.filter(m=>m.type==='profile').length,1);assert.ok(messages.slice(0,-1).every(m=>m.type==='progress'&&m.id===2));
 // Full 1440-direction receiver path: no surface segment transfer, date-only reuse.
 const lightRequest=(id,date)=>handleTerrainRequest({data:{id,lat:36.7,lon:137.18,mode:'light',date}});
 await lightRequest(4,'2026-11-30');
 const light=messages.at(-1);assert.equal(light.type,'light');
 assert.equal(light.profile.total.length,1440);assert.equal(light.profile.coverage,1);
 assert.equal(light.profile.surfaces,undefined);assert.equal(light.profile.normal[2],1);
 assert.ok(light.analysis.first>390&&light.analysis.first<450);
 assert.ok(light.analysis.last>960&&light.analysis.last<1020);
 const lightCount=requests;await lightRequest(5,'2026-12-01');
 assert.equal(messages.at(-1).date,'2026-12-01');assert.equal(requests,lightCount);
 missing=true;await request(3,43,142,1.6);
 assert.equal(messages.at(-1).type,'error');assert.equal(messages.at(-1).id,3);
 assert.match(messages.at(-1).message,/標高が取得できません/);
});

// Swiss Ephemeris Moshier, topocentric, geometric altitude, JST.
// Coordinates are test inputs, not surveyed photography locations.
// Observer elevations 10 m and 3000 m; solar radius 695700 km, AU 149597870.7 km.
const fixtures=[
 [36.7,137.18,420,119.08314572,2.0578878,.27013835],
 [36.7,137.18,540,140.39401989,20.57912029,.27014572],
 [36.7,137.18,720,185.51050045,31.47727462,.27015322],
 [36.7,137.18,840,215.42311972,22.93724701,.27015533],
 [36.7,137.18,900,227.51612702,14.9580916,.27015562],
 [36.7,137.18,960,237.81885161,5.38903507,.27015553],
 [36.7,137.18,990,242.4471772,.17357338,.27015537],
 [36.7,137.18,1020,246.81535818,-5.26015289,.27015518],
 [36.575,137.62,420,119.34819534,2.42705225,.27013843],
 [36.575,137.62,540,140.7297841,20.89994668,.27014579],
 [36.575,137.62,720,185.99623004,31.56625172,.27015324],
 [36.575,137.62,840,215.83757989,22.83316109,.27015532],
 [36.575,137.62,900,227.86635851,14.78112432,.27015559],
 [36.575,137.62,960,238.10849798,5.15603909,.27015548],
 [36.575,137.62,990,242.7099783,-.08226073,.27015532],
 [36.575,137.62,1020,247.05400203,-5.53602461,.27015512]
];
test('Toyama and Tateyama-area solar geometry on 2026-11-30',()=>{
 for(const [lat,lon,m,az,alt,radius] of fixtures){
  const s=sunPosition('2026-11-30',m,lat,lon);
  assert.ok(Math.abs((s.az-az+540)%360-180)<.02);
  assert.ok(Math.abs(s.geo-alt)<.02);
  assert.ok(Math.abs(s.radius-radius)<.001);
 }
});

test('retry transient errors, respect Retry-After, skip missing tiles and stop at limit',async()=>{
 let n=0;const waits=[],events=[];
 const ok=await fetchWithRetry('mock',{fetcher:async()=>++n===1?new Response(null,{status:503,headers:{'Retry-After':'2'}}):new Response(null,{status:200}),wait:async ms=>waits.push(ms),onRetry:e=>events.push(e.attempt)});
 assert.equal(ok.status,200);assert.deepEqual(waits,[2000]);assert.deepEqual(events,[1]);
 n=0;assert.equal((await fetchWithRetry('mock',{fetcher:async()=>{n++;return new Response(null,{status:404})},wait:async()=>assert.fail('404 must not retry')})).status,404);assert.equal(n,1);
 n=0;await assert.rejects(fetchWithRetry('mock',{fetcher:async()=>{n++;throw Error('network')},wait:async()=>{}}),/network/);assert.equal(n,4);
});

test('reappearance requires a previous visible interval, known occultation and renewed visibility',()=>{
 const r=(start,end,kind)=>({start,end,kind});
 const events=findReappearances([r(0,6,'hidden'),r(6,7,'visible'),r(7,8,'hidden'),r(8,8.5,'provisional'),r(8.5,9,'visible'),r(9,10,'hidden'),r(10,11,'unknown'),r(11,12,'visible'),r(12,24,'hidden')]);
 assert.equal(events.length,1);assert.deepEqual(events[0],{hiddenFrom:7,t:8,end:9,hiddenMinutes:60,visibleMinutes:60,uncertain:true});
 assert.deepEqual(findReappearances([r(0,8,'visible'),r(8,9,'unknown'),r(9,10,'hidden'),r(10,11,'visible')]),[]);
 assert.deepEqual(findReappearances([r(0,8,'hidden'),r(8,18,'visible'),r(18,24,'hidden')]),[]);
});
