import test from 'node:test';import assert from 'node:assert/strict';
import {polygonRings,readPolygonLayer} from '../public/terrain-lab-mvt.mjs';
import {triangulateRing,footprints,buildingMesh,buildingTiles,loadBuildings} from '../public/terrain-lab-buildings.mjs';
const o={lat:36.7015,lon:137.272472};
const u=v=>{const a=[];while(v>=128){a.push(v%128+128);v=Math.floor(v/128)}return [...a,v]};
const f=(k,b)=>[...u(k*8+2),...u(b.length),...b],i=(k,v)=>[...u(k*8),...u(v)];
const ring=[9,200,200,26,200,0,0,200,199,0,15];
const feature=[...i(3,3),...f(4,ring.flatMap(u))],layer=[...f(1,[...new TextEncoder().encode('BldA')]),...f(2,feature),...i(5,4096),...i(15,2)];
test('MVT polygon reader and concave roof',()=>{assert.deepEqual(polygonRings(ring),[[[100,100],[200,100],[200,200],[100,200]]]);assert.equal(readPolygonLayer(Uint8Array.from(f(3,layer)).buffer).length,1);assert.throws(()=>polygonRings([9,2]));assert.equal(triangulateRing([[0,0],[4,0],[4,4],[2,2],[0,4]]).length,9)});
test('building extrusion with missing ground skipped and holes excluded',()=>{
 const tile=buildingTiles(o).find(t=>t.x===57757&&t.y===25576);assert.ok(tile);
 const q=footprints([{extent:4096,rings:[[[2700,1500],[2800,1500],[2800,1600],[2700,1600]]]},{extent:4096,rings:[[[0,0],[10,0],[10,10]]]}],tile,o);
 assert.equal(q.skipped,1);assert.equal(q.out.length,1);const m=buildingMesh(q.out,[20],o);assert.equal(m.built,1);assert.equal(m.indices.length,30);assert.equal(buildingMesh(q.out,[NaN],o).built,0);
});
test('all unavailable tiles fail explicitly',async()=>{await assert.rejects(loadBuildings(o,async()=>({status:503,ok:false})),/503/)});
