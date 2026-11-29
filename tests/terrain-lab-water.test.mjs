import test from 'node:test';
import assert from 'node:assert/strict';
import {markMappedWater,waterVertex,MAPPED_WATER} from '../public/terrain-lab-water.mjs';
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
