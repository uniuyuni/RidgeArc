import test from 'node:test';
import assert from 'node:assert/strict';
import {depthAt,extractRidges} from '../public/terrain-lab-ridge.mjs';
function pixels(rows){const h=rows.length,w=rows[0].length,p=new Uint8Array(w*h*4);rows.forEach((row,y)=>row.forEach((d,x)=>{if(d===null)return;const q=Math.round(d/120000*16777215),i=((h-1-y)*w+x)*4;p.set([q>>16,q>>8&255,q&255,255],i)}));return {p,w,h}}
test('detect sky silhouette and multiple nearward depth transitions without bridging missing data',()=>{
 const {p,w,h}=pixels([[null,null],[60000,100],[30000,98],[null,96],[10000,94],[1000,92]]);
 const r=extractRidges(p,w,h);assert.deepEqual([...r.skyline],[1,1]);assert.deepEqual(r.edges.map(({x,y})=>[x,y]),[[0,2],[0,5]]);assert.ok(Math.abs(depthAt(p,w,h,0,1)-60000)<.01);
});
test('surface already at top is not a skyline; gaps do not create depth edges',()=>{
 const {p,w,h}=pixels([[30000],[null],[10000],[null]]);
 const r=extractRidges(p,w,h);assert.equal(r.skyline[0],-2);assert.equal(r.edges.length,0);
});
