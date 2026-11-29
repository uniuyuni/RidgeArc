import test from 'node:test';
import assert from 'node:assert/strict';
import {edgeIndices,viewRay,rayBox,intersectMesh,sourceLabel,selectMesh} from '../public/terrain-lab-diagnostics.mjs';
test('wire edges and exact picked face retain provenance',()=>{
 const p=new Float32Array([-1,10,-1,1,10,-1,0,10,1]),idx=new Uint32Array([0,1,2]),codes=new Uint8Array([1,10,37]);
 assert.deepEqual([...edgeIndices(idx)],[0,1,1,2,2,0]);
 const ray=viewRay({az:0,pitch:0,fov:9,projection:'panorama'},0,0,2);
 assert.equal(rayBox([0,0,0],ray,[-1,10,-1,1,10,1]),10);
 const hit=intersectMesh(p,idx,codes,[0,0,0],ray);assert.equal(hit.distance,10);assert.deepEqual(hit.codes,[1,10,37]);assert.match(sourceLabel(hit.codes[1]),/双線形/);assert.match(sourceLabel(hit.codes[2]),/接続/);
 assert.equal(intersectMesh(p,idx,new Uint8Array([6,6,6]),[0,0,0],ray,120000,true),null);
});
test('layer isolation keeps the same selected triangle buffer',()=>{
 const m={layer:'base',index:'base',count:3,refined:'refined',refinedCount:6,levels:{},refinedLevels:{}};
 assert.equal(selectMesh(m,{mode:'detail',inspectLayer:'near'}),null);
 assert.equal(selectMesh(m,{mode:'detail',inspectLayer:'base'}).index,'refined');
});
