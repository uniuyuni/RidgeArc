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
 assert.equal(triangleIndices([1,NaN,3,4],2).length,0);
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
