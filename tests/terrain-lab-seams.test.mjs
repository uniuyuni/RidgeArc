import test from 'node:test';
import assert from 'node:assert/strict';
import {enclosedWater,stitchPlan,stitchMesh,outsideStitched,recoverDetailFromBase,recoveredLocationHeight,baseHeightAt} from '../public/terrain-lab-seams.mjs';
import {buildMesh,pixelLatLon} from '../public/terrain-lab-mesh.mjs';
test('only bounded water holes are repaired, not shore or map edges',()=>{
 const n=9,h=new Float32Array(n*n),s=new Uint8Array(n*n).fill(6);
 h[4*n+4]=NaN;s[4*n+4]=0;h[0]=NaN;s[0]=0;h[2*n+2]=NaN;s[2*n+2]=0;h[1*n+1]=3;s[1*n+1]=1;
 assert.equal(enclosedWater(h,s,n),1);assert.equal(s[4*n+4],6);assert.ok(Number.isNaN(h[0]));assert.ok(Number.isNaN(h[2*n+2]));assert.equal(h[n+1],3);
});
test('stitched rectangle shares exact base boundary vertices and removes only matching coarse cells',()=>{
 const r={x:100,y:100,size:17,z:14},p=stitchPlan(r,12),h=new Float32Array(289).fill(4),s=new Uint8Array(289).fill(1);
 const m=buildMesh(r,h,s),lookup=(x,y)=>({xyz:[x,y,8],height:8,material:0});
 const out=stitchMesh(m,{heights:h,sources:s},p,lookup,undefined,true);
 assert.equal(out.seamGround.length,out.seamTriangles*9);assert.ok(out.seamGround.every(Number.isFinite));
 assert.ok(out.seamTriangles>0);assert.ok(out.indices.length>0);assert.ok(out.levels[4].length>0);
 const ring=out.positions.subarray(m.positions.length),corners=new Set();
 for(let i=0;i<ring.length;i+=3){assert.equal(ring[i+2],8);corners.add(ring[i]+'/'+ring[i+1])}
 assert.ok(corners.has(p.x0+'/'+p.y0));assert.ok(corners.has(p.x1+'/'+p.y1));
 const q={x:p.x0-1,y:p.y0-1,z:12},keep=outsideStitched(q,[p]);assert.equal(keep(0,0),true);assert.equal(keep(1,1),false);assert.equal(keep(p.x1-q.x,1),true);
 assert.equal(stitchMesh(m,{heights:h,sources:s},p,()=>null),null);
});
test('adjacent fine patches never claim overlapping coarse cells',()=>{
 const a=stitchPlan({x:0,y:0,size:257,z:14}),b=stitchPlan({x:256,y:0,size:257,z:14});
 assert.ok(a.x1<=b.x0);
});

test('detail recovery preserves native data and reuses only known base DEM triangles',()=>{
 const r={x:0,y:0,size:3,z:14},g={heights:new Float32Array(9).fill(NaN),sources:new Uint8Array(9)};
 g.heights[0]=42;g.sources[0]=5;
 const lookup=(x,y)=>({height:10+2*x+4*y,provenance:5});
 assert.equal(recoverDetailFromBase(r,g,12,lookup),8);
 assert.equal(g.heights[0],42);assert.equal(g.flags[0],0);
 assert.equal(g.heights[4],9.25);assert.equal(g.flags[4],8);assert.equal(g.sampleInfo[4],12|32);
 assert.ok(g.heights.every(Number.isFinite));
});
test('detail recovery does not invent heights from map-derived sea or absent base data',()=>{
 const r={x:0,y:0,size:3,z:14},g={heights:new Float32Array(9).fill(NaN),sources:new Uint8Array(9)};
 g.heights[0]=4;g.sources[0]=5;
 assert.equal(recoverDetailFromBase(r,g,12,()=>({height:0,provenance:6})),0);
 assert.equal(recoverDetailFromBase(r,g,12,()=>null),0);
 assert.ok(g.heights.slice(1).every(Number.isNaN));
 const empty={heights:new Float32Array(9).fill(NaN),sources:new Uint8Array(9)};
 assert.equal(recoverDetailFromBase(r,empty,12,()=>({height:3,provenance:5})),0);
});

test('detail recovery uses the surviving coarse triangle when its other corner is missing',()=>{
 const r={x:0,y:0,size:3,z:14},g={heights:new Float32Array(9).fill(NaN),sources:new Uint8Array(9)};
 g.heights[0]=42;g.sources[0]=5;
 const lookup=(x,y)=>x===0&&y===-1?null:({height:10+2*x+4*y,provenance:5});
 recoverDetailFromBase(r,g,12,lookup);
 assert.equal(g.heights[4],9.25);
 assert.equal(g.flags[4],8);
});

test('a known water corner does not change the geometric base diagonal',()=>{
 const r={x:0,y:0,size:3,z:14},g={heights:new Float32Array(9).fill(NaN),sources:new Uint8Array(9)};
 g.heights[0]=42;g.sources[0]=5;
 const lookup=(x,y)=>x===0&&y===-1?({height:0,provenance:6}):({height:10+2*x+4*y,provenance:5});
 recoverDetailFromBase(r,g,12,lookup);
 assert.ok(Number.isNaN(g.heights[4]));
});

test('near recovery preserves original location samples and only fills unknown ones',()=>{
 const r={x:1024,y:1024,size:2,z:17},original=new Float32Array([10,NaN,20,30]),display=new Float32Array([100,NaN,200,300]);
 const g={heights:display,sources:new Uint8Array([5,0,5,5])};
 const [lat,lon]=pixelLatLon(r.x+.75,r.y+.25,r.z);
 assert.equal(recoverDetailFromBase(r,g,11,()=>({height:40,provenance:5})),1);
 assert.ok(Math.abs(recoveredLocationHeight(r,original,display,lat,lon)-35)<1e-5);
 assert.ok(Number.isNaN(original[1]));
 assert.equal(display[0],100);
 const [lat2,lon2]=pixelLatLon(r.x+.25,r.y+.75,r.z);
 assert.ok(Math.abs(recoveredLocationHeight(r,original,display,lat2,lon2)-20)<1e-5);
});

test('empty near grid can be rescued explicitly, but empty detail is not promoted',()=>{
 const r={x:0,y:0,size:3,z:17},g={heights:new Float32Array(9).fill(NaN),sources:new Uint8Array(9)},lookup=()=>({height:21,provenance:5});
 assert.equal(recoverDetailFromBase(r,g,11,lookup),0);
 assert.equal(recoverDetailFromBase(r,g,11,lookup,{allowEmpty:true}),9);
 assert.ok(g.heights.every(h=>h===21));assert.ok(g.sampleInfo.every(v=>v===(11|32)));
});
test('distant subject may reuse a known coarse triangle without extra fetch',()=>{
 const lookup=(x,y)=>({height:10+2*x+4*y,provenance:5});
 assert.equal(baseHeightAt(2.25,3.5,lookup),28.5);
 assert.equal(baseHeightAt(2.25,3.5,()=>null),null);
 assert.equal(baseHeightAt(2.25,3.5,()=>({height:0,provenance:6})),null);
});
