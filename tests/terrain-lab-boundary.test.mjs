import test from 'node:test';
import assert from 'node:assert/strict';
import {reconcileFallback,BOUNDARY_ADJUSTED} from '../public/terrain-lab-boundary.mjs';
function grid(n){return {heights:new Float32Array(n*n).fill(NaN),sources:new Uint8Array(n*n),flags:new Uint8Array(n*n)}}
function put(g,n,x,y,h,s,f=0){const i=y*n+x;g.heights[i]=h;g.sources[i]=s;g.flags[i]=f;return i}
test('reported water-to-DEM5A triangle: limit unsupported fine-grid jump without changing water',()=>{
 const n=11,g=grid(n),a=put(g,n,5,4,0,6),b=put(g,n,4,5,13.75,2),c=put(g,n,5,5,13.75,2);
 const q=reconcileFallback(g,n);assert.equal(q.heights[a],0);assert.equal(g.heights[b],13.75);assert.ok(q.heights[b]<5&&q.heights[c]<3.5);assert.ok(g.flags[b]&BOUNDARY_ADJUSTED);assert.equal(q.adjusted,2);
});
test('reported mixed DEM1A/DEM5A triangle: keep measured steep edge; adjust only fallback',()=>{
 const n=11,g=grid(n),a=put(g,n,4,4,5.33,1),b=put(g,n,4,5,10.94,1),c=put(g,n,5,4,13.71,2,8);
 const q=reconcileFallback(g,n);assert.equal(q.heights[a],g.heights[a]);assert.equal(q.heights[b],g.heights[b]);assert.ok(Math.abs(q.heights[c]-7.425)<.001);assert.equal(g.flags[c],8|64);assert.equal(q.adjusted,1);
});
test('do not invent land, flatten native cliffs, or propagate a repaired water anchor',()=>{
 const n=21,g=grid(n),a=put(g,n,1,1,0,1),b=put(g,n,2,1,20,1),c=put(g,n,10,10,20,2),d=put(g,n,11,10,0,6,16),e=put(g,n,20,20,6,5);
 const q=reconcileFallback(g,n);for(const i of [a,b,c,d,e])assert.equal(q.heights[i],g.heights[i]);assert.ok(Number.isNaN(q.heights[0]));assert.equal(q.adjusted,0);
});
test('coarse interior returns to original height at native support radius',()=>{
 const n=17,g=grid(n);put(g,n,2,8,0,6);const ids=Array.from({length:5},(_,i)=>put(g,n,3+i,8,16,2));
 const q=reconcileFallback(g,n);assert.deepEqual(ids.map(i=>q.heights[i]),[4,8,12,16,16]);
});
