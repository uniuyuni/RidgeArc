import test from 'node:test';
import assert from 'node:assert/strict';
import {pixelXY,pixelLatLon,region,triangleIndices,groundAt,buildMesh,loadGrid,OBSERVER,SUBJECT} from '../public/terrain-lab-mesh.mjs';
test('native geographic grid contains observer and subject and preserves pixel centers',()=>{
 const r=region();
 for(const p of [OBSERVER,SUBJECT]){const [x,y]=pixelXY(p.lat,p.lon);assert.ok(x>r.x&&x<r.x+r.size-1&&y>r.y&&y<r.y+r.size-1)}
 const [lat,lon]=pixelLatLon(r.x,r.y),[x,y]=pixelXY(lat,lon);
 assert.ok(Math.abs(x-r.x)<1e-7&&Math.abs(y-r.y)<1e-7);
});
test('full regular mesh keeps all triangles, never fills missing vertices',()=>{
 assert.deepEqual([...triangleIndices([1,2,3,4],2)],[0,2,1,1,2,3]);
 assert.deepEqual([...triangleIndices([NaN,2,3,4],2)],[1,2,3]);
 assert.deepEqual([...triangleIndices([1,NaN,3,4],2)],[0,2,3]);
 assert.deepEqual([...triangleIndices([1,2,NaN,4],2)],[0,3,1]);
 assert.equal(triangleIndices([1,NaN,NaN,4],2).length,0);
});
test('mesh retains heights and uses a camera-independent ENU coordinate',()=>{
 const r=region(3,true),h=new Float32Array(9).fill(5),s=new Uint8Array(9).fill(1);
 const m=buildMesh(r,h,s);assert.equal(m.indices.length,24);assert.equal(m.ground,5);
 assert.ok([...m.positions].every(Number.isFinite));assert.ok(Math.abs(m.positions[2]-5)<.001);
 assert.equal(m.counts[1],9);
});
test('coarse fallback and unknown sea mask are labeled, not fabricated native detail',async()=>{
 const r=region(3,true),a=new Uint8ClampedArray(256*256*4);
 for(let i=0;i<a.length;i+=4){a[i+2]=200;a[i+3]=255}
 const g=await loadGrid(r,async key=>key.startsWith('dem5a_png/')?a:null);
 assert.ok(g.heights.every(x=>x===2));assert.ok(g.sources.every(x=>x===2));
 const missing=await loadGrid(r,async()=>null);assert.ok(missing.heights.every(Number.isNaN));
});

import {farRegions,bounds,outsideRegions,ridgeCandidates,loadNative,coverageForDetail} from '../public/terrain-lab-far.mjs';
test('far patches cover Tateyama and share edges without coordinate drift',()=>{
 const rs=farRegions(),[x,y]=pixelXY(36.575,137.62,12);
 assert.ok(rs.some(r=>x>=r.x&&x<=r.x+256&&y>=r.y&&y<=r.y+256));
 assert.equal(rs[1].x-rs[0].x,256);
 const a=bounds(rs[0],14),b=bounds(rs[1],14);assert.equal(a.x1,b.x0);
});
test('native far loading uses four adjacent tiles and preserves no-data',async()=>{
 const a=new Uint8ClampedArray(256*256*4);
 for(let i=0;i<a.length;i+=4){a[i+2]=100;a[i+3]=255}
 const r={x:256,y:256,size:257,z:12};
 const keys=[];const g=await loadNative(r,async k=>{keys.push(k);return k.endsWith('/2/2')?null:a});
 assert.equal(keys.length,4);assert.equal(g.heights[0],1);assert.ok(Number.isNaN(g.heights.at(-1)));assert.equal(coverageForDetail(r,g),false);
 assert.equal(outsideRegions(r,[r])(0,0),false);
});
test('ridge candidates retain high angular peaks and ignore missing samples',()=>{
 const r={x:923000,y:409000,size:2,z:12},positions=new Float32Array([40000,-20000,2000,40000,-20000,4000,40000,-20000,9000,0,0,0]),valid=new Uint8Array([1,1,0,0]);
 const p=ridgeCandidates([{region:r,positions,valid}],2);assert.equal(p.length,1);assert.equal(p[0].z,14);
});

import {classifyNativeWater} from '../public/terrain-lab-far.mjs';
test('mapped water resolves missing and near-zero DEM, preserves land and unknown',async()=>{
 const rgba=new Uint8ClampedArray(256*256*4);
 for(const i of [0,1,2])rgba.set([190,210,255,255],i*4);
 const r={x:0,y:0,size:3,z:12},g={heights:new Float32Array([NaN,.12,4,NaN,2,3,4,5,6]),sources:new Uint8Array([0,5,5,0,5,5,5,5,5])};
 await classifyNativeWater(r,g,async()=>rgba);
 assert.equal(g.heights[0],0);assert.equal(g.heights[1],0);assert.equal(g.sources[0],6);assert.equal(g.sources[1],6);assert.equal(g.heights[2],4);assert.ok(Number.isNaN(g.heights[3]));
});

test('coarse fallback reconstructs a sampled plane without staircase; native and unknown remain untouched',async()=>{
 const r={x:1024,y:1024,size:9,z:17};
 const coarse=new Uint8ClampedArray(256*256*4),native=new Uint8ClampedArray(256*256*4);
 for(let y=0;y<256;y++)for(let x=0;x<256;x++){
  const h=(x+2*y)*100,i=(y*256+x)*4;coarse.set([h>>16,(h>>8)&255,h&255,255],i);native.set([128,0,0,255],i);
 }
 // Exactly one native pixel overrides the reconstructed coarse plane.
 native.set([0,3,232,255],0);
 const g=await loadGrid(r,async k=>k.startsWith('dem1a_png/')?native:k.startsWith('dem5a_png/')?coarse:null);
 assert.equal(g.heights[0],10);assert.equal(g.sources[0],1);
 for(let y=0;y<9;y++)for(let x=0;x<9;x++){
  if(!x&&!y)continue;
  const expected=((r.x+x+.5)/4-.5-256)+2*((r.y+y+.5)/4-.5-256);
  // Avoid the coarse tile boundary in the plane assertion (the synthetic
  // tile is intentionally repeated across tiles).
  if(x>=2&&y>=2)assert.ok(Math.abs(g.heights[y*9+x]-expected)<1e-5);
  assert.equal(g.sources[y*9+x],2);
 }
 const missing=await loadGrid(r,async()=>null);assert.ok(missing.heights.every(Number.isNaN));
});

test('ground sampling follows alternate diagonal when three vertices survive',()=>{
 const r={x:1024,y:1024,size:2,z:17},h=new Float32Array([10,NaN,20,30]);
 const [lat,lon]=pixelLatLon(r.x+.25,r.y+.75,r.z);
 assert.ok(Math.abs(groundAt(r,h,lat,lon)-20)<1e-5);
 const [lat2,lon2]=pixelLatLon(r.x+.75,r.y+.25,r.z);
 assert.equal(groundAt(r,h,lat2,lon2),null);
});

test('a distant subject cannot displace the observer near grid',()=>{
 const distant={lat:36.575,lon:137.62},r=region(1025,false,OBSERVER,distant);
 assert.deepEqual(r,region(1025,false,OBSERVER,null));
 const [x,y]=pixelXY(OBSERVER.lat,OBSERVER.lon);
 assert.ok(x-r.x>20&&y-r.y>20&&r.x+r.size-1-x>20&&r.y+r.size-1-y>20);
 const h=new Float32Array(r.size*r.size).fill(7);
 assert.ok(Math.abs(groundAt(r,h,OBSERVER.lat,OBSERVER.lon)-7)<1e-9);
 assert.equal(groundAt(r,h,distant.lat,distant.lon),null);
});
test('near subject retains the existing midpoint-centered grid',()=>{
 const center={lat:(OBSERVER.lat+SUBJECT.lat)/2,lon:(OBSERVER.lon+SUBJECT.lon)/2};
 const [x,y]=pixelXY(center.lat,center.lon);
 assert.deepEqual(region(),{x:Math.floor(x)-512,y:Math.floor(y)-512,size:1025,z:17});
});

test('near mesh recovers missing high-resolution DEM from broad DEM zooms',async()=>{
 const r={x:8192,y:8192,size:5,z:17};
 const native=new Uint8ClampedArray(256*256*4),coarse=new Uint8ClampedArray(native.length);
 for(let i=0;i<native.length;i+=4){native.set([128,0,0,255],i);coarse.set([0,4,176,255],i)}
 native.set([0,7,208,255],0);
 for(const z of [13,12,11]){
  const g=await loadGrid(r,async k=>k.startsWith('dem1a_png/')?native:k.startsWith('dem_png/'+z+'/')?coarse:null);
  assert.equal(g.heights[0],20);assert.equal(g.sources[0],1);
  assert.ok(g.heights.slice(1).every(v=>v===12));
  assert.ok(g.sources.slice(1).every(v=>v===5));
  assert.equal(triangleIndices(g.heights,r.size).length,96);
 }
 const unknown=await loadGrid(r,async()=>null);
 assert.ok(unknown.heights.every(Number.isNaN));
});

test('near grid retains the actual source zoom of fallback DEM',async()=>{
 const r={x:8192,y:8192,size:5,z:17},a=new Uint8ClampedArray(256*256*4);
 for(let i=0;i<a.length;i+=4)a.set([0,4,176,255],i);
 const g=await loadGrid(r,async k=>k.startsWith('dem_png/11/')?a:null);
 assert.ok(g.sampleInfo.every(v=>v===11));
 const m=buildMesh(r,g.heights,g.sources,OBSERVER,undefined,g.flags,g.sampleInfo);
 assert.equal(m.sampleInfo[0],11);
 structuredClone(m.sampleInfo,{transfer:[m.sampleInfo.buffer]});assert.equal(g.sampleInfo[0],11);
});

test('coarse sampling does not extrapolate across an absent nearest sample',async()=>{
 const r={x:1024,y:1024,size:5,z:17},a=new Uint8ClampedArray(256*256*4);
 for(let i=0;i<a.length;i+=4)a.set([0,4,176,255],i);
 a.set([128,0,0,255],0);
 const g=await loadGrid(r,async k=>k.startsWith('dem5a_png/')?a:null);
 // (0,0) coarse pixel missing; the fine point at (0.375,0.375)
 // is in the missing corner, not in the surviving triangle.
 assert.ok(Number.isNaN(g.heights[3*r.size+3]));
});

test('three known coarse corners recover an affine surface rather than a staircase',async()=>{
 const r={x:1024,y:1024,size:5,z:17},a=new Uint8ClampedArray(256*256*4);
 for(let i=0;i<a.length;i+=4)a.set([0,4,176,255],i);
 // At (0.375,0.375) relative to coarse pixel (256,256),
 // the missing bottom-right corner does not affect the containing triangle.
 a.set([0,3,232,255],0);a.set([0,4,176,255],4);
 a.set([0,5,120,255],256*4);a.set([128,0,0,255],257*4);
 const g=await loadGrid(r,async k=>k.startsWith('dem5a_png/')?a:null),id=3*r.size+3;
 assert.ok(Math.abs(g.heights[id]-12.25)<1e-6);
 assert.equal(g.sampleInfo[id],15|64);
});

test('layered ridge selection retains foreground and other azimuths within budget',()=>{
 const patch=(x,y,e,n,z)=>({region:{x,y,size:2,z:12},positions:new Float32Array([e,n,z,0,0,0,0,0,0,0,0,0]),valid:new Uint8Array([1,0,0,0])});
 const front=patch(923000,409000,40000,0,3000),near=patch(922500,409000,10000,0,500),back=patch(922000,409000,-40000,0,3000);
 const old=ridgeCandidates([front,near,back],2,90);
 const newer=ridgeCandidates([front,near,back],2,90,{layered:true,allAround:true});
 assert.equal(old.length,1);assert.equal(newer.length,3);assert.ok(newer.some(q=>q.x===old[0].x&&q.y===old[0].y));
});

test('default FIELD subject is beyond observer-only near grid but included in joint grid',()=>{
 const a=region(1025,false,OBSERVER,null),b=region(1025,false,OBSERVER,SUBJECT),[x,y]=pixelXY(SUBJECT.lat,SUBJECT.lon);
 assert.ok(x>=a.x+a.size-1||y>=a.y+a.size-1||x<a.x||y<a.y);
 // The subject must remain inside even after clipping to a z11 seam
 // (at most 64 fine cells removed on either side).
 assert.ok(x>b.x+64&&x<b.x+b.size-1-64&&y>b.y+64&&y<b.y+b.size-1-64);
});
