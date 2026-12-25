import test from 'node:test';
import assert from 'node:assert/strict';
import {markMappedWater,waterVertex,MAPPED_WATER,activateRecoveredWater} from '../public/terrain-lab-water.mjs';
import {buildMesh,region} from '../public/terrain-lab-mesh.mjs';
import {intersectMesh,sourceLabel} from '../public/terrain-lab-diagnostics.mjs';
test('inland water at positive elevation retains native DEM geometry and provenance',async()=>{
 const r=region(3,true),g={heights:new Float32Array([12,13,14,15,16,17,18,19,NaN]),sources:new Uint8Array([1,1,1,1,2,2,5,5,0])};
 const a=new Uint8Array(256*256*4);for(let i=0;i<a.length;i+=4)a.set([190,210,255,255],i);
 const before=g.heights.slice(),m0=buildMesh(r,g.heights,g.sources);
 const q=await markMappedWater(r,g,async()=>a),m1=buildMesh(r,g.heights,g.sources,undefined,undefined,g.flags);
 assert.deepEqual(g.heights,before);assert.deepEqual(m1.positions,m0.positions);assert.deepEqual(m1.indices,m0.indices);
 assert.equal(q.marked,8);assert.equal(q.minHeight,12);assert.equal(q.maxHeight,19);assert.equal(m1.materials[4],1);assert.equal(m1.provenance[4],2|MAPPED_WATER);assert.equal(m1.materials[8],0);
 assert.match(sourceLabel(m1.provenance[4]),/DEM5A.*地図水域/);
});
test('unknown and nonwater map pixels do not acquire water material',async()=>{
 const r={x:0,y:0,z:17,size:2},g={heights:new Float32Array([8,9,10,11]),sources:new Uint8Array(4).fill(1)};
 const a=new Uint8Array(256*256*4);a.set([190,210,255,255],0);a.set([190,210,255,0],4);
 const q=await markMappedWater(r,g,async()=>a);assert.equal(q.marked,1);assert.deepEqual([...g.flags],[128,0,0,0]);
 const p=new Float32Array([-1,10,-1,1,10,-1,0,10,1]),idx=new Uint32Array([0,1,2]),src=new Uint8Array([129,129,129]);
 assert.ok(intersectMesh(p,idx,src,[0,0,0],[0,1,0]));assert.equal(intersectMesh(p,idx,src,[0,0,0],[0,1,0],120000,true),null);
});

import {loadSeaMask} from '../public/terrain-lab-sea.mjs';
import {materialWaterAt} from '../public/terrain-lab-water.mjs';
import {surfacePoint} from '../public/terrain-lab-light.mjs';
import {pixelXY,OBSERVER} from '../public/terrain-lab-mesh.mjs';
test('independent exact map texture retains unknown and avoids annotation repair',async()=>{
 const a=new Uint8Array(256*256*4);for(let i=0;i<a.length;i+=4)a.set([190,210,255,255],i);a.set([100,100,100,255],(128*256+128)*4);a[3]=0;
 const q=await loadSeaMask(16,1,async()=>a,OBSERVER,{repair:false});
 assert.equal(q.data[128*256+128],1);assert.equal(q.data[0],0);assert.equal(q.data[1],255);
});
test('local fragment texture matches absolute Mercator and overrides wet vertex pick',()=>{
 const o={lat:36.7015,lon:137.272472},p={lat:36.695069,lon:137.259447},z=16,[x,y]=pixelXY(p.lat,p.lon,z),factor=256*2**z/(2*Math.PI),[ox,oy]=pixelXY(o.lat,o.lon,z),x0=Math.floor(x+.5)-1,y0=Math.floor(y+.5)-1;
 const mask={n:3,rect:[ox+.5-x0,oy+.5-y0,3,3],factor,data:new Uint8Array(9)};mask.data[4]=1;
 assert.equal(materialWaterAt(mask,surfacePoint(p.lat,p.lon,19.18,o),o),1);
 const pts=new Float32Array([-1,10,-1,1,10,-1,0,10,1]),idx=new Uint32Array([0,1,2]),src=new Uint8Array([129,129,129]);
 assert.ok(intersectMesh(pts,idx,src,[0,0,0],[0,1,0],120000,true,.25,()=>1));
 assert.equal(intersectMesh(pts,idx,src,[0,0,0],[0,1,0],120000,true,.25,()=>255),null);
});

test('water material can be retained before elevation is recovered',async()=>{
 const r={x:0,y:0,z:17,size:2},g={heights:new Float32Array([NaN,2,3,4]),sources:new Uint8Array([0,5,5,5])};
 const a=new Uint8Array(256*256*4);a.set([190,210,255,255],0);
 const stats=await markMappedWater(r,g,async()=>a,17,{retainUnknown:true});
 assert.equal(stats.pendingCount,1);assert.equal(g.flags[0],0);assert.ok(Number.isNaN(g.heights[0]));
 g.heights[0]=21;g.sources[0]=5;
 assert.equal(activateRecoveredWater(g,stats),1);assert.equal(stats.marked,1);assert.equal(stats.minHeight,21);assert.equal(g.flags[0],128);
 assert.equal(activateRecoveredWater(g,stats),0);
});
test('map water applies only near the water surface: cliffs above the sea and slopes above a lake are not water',async()=>{
 const {waterGaps,WATER_SURFACE_TOLERANCE,WATER_GAP_SCALE}=await import('../public/terrain-lab-water.mjs');
 const {buildMesh}=await import('../public/terrain-lab-mesh.mjs');
 // 6x6 grid: sea (0 m, water) in the left two columns, a beach at 1 m, then a cliff at 8 m.
 const n=6,heights=new Float64Array(n*n),water=i=>i%n<2;
 for(let i=0;i<n*n;i++)heights[i]=[0,0,1,8,8,8][i%n];
 const g=waterGaps(heights,n,water),m=v=>v/WATER_GAP_SCALE;
 assert.equal(m(g[0]),0);assert.equal(m(g[2]),1);assert.ok(m(g[3])>WATER_SURFACE_TOLERANCE);
 // A lake at 830 m: its shore at 831 m is near the surface, a slope at 850 m is not.
 const lake=Float64Array.from({length:n*n},(_,i)=>i%n<2?830:i%n===2?831:850),gl=waterGaps(lake,n,water);
 assert.equal(m(gl[2]),1);assert.ok(m(gl[5])>WATER_SURFACE_TOLERANCE);
 // No water vertex within reach: sea level is the reference, so 850 m is never map water.
 assert.ok(m(waterGaps(lake,n,()=>false)[2])>WATER_SURFACE_TOLERANCE);
 // Built meshes carry the gaps.
 const sources=new Uint8Array(n*n).fill(1),mesh=buildMesh({x:0,y:0,z:15,size:n},heights,sources,{lat:36.8,lon:137});
 assert.equal(mesh.waterGap.length,n*n);
});
