import test from 'node:test';
import assert from 'node:assert/strict';
import {bridgeQuery,bridgeWays,bridgeMesh,loadBridgeWays} from '../public/terrain-lab-bridge.mjs';
import {selectMesh} from '../public/terrain-lab-diagnostics.mjs';
const o={lat:36.7015,lon:137.272472},p=x=>({lat:o.lat,lon:o.lon+x});
const way=(id,nodes,geometry,tags={railway:'rail',bridge:'yes'})=>({type:'way',id,nodes,geometry,tags});
test('map geometry is required; connected split ways merge, nonbridges rejected',()=>{
 const json={elements:[way(1,[1,2],[p(.001),p(.002)]),way(2,[3,2],[p(.003),p(.002)]),way(3,[4,5],[p(.001),p(.002)],{railway:'rail',bridge:'no'})]};
 const q=bridgeWays(json,o);assert.equal(q.length,1);assert.deepEqual(q[0].nodes,[1,2,3]);assert.deepEqual(q[0].ids,[1,2]);assert.equal(q[0].points.length,3);
 const m=bridgeMesh(q[0],[18,19],o);assert.ok(m.estimated&&m.length>170&&m.length<190);assert.equal(m.width,4);assert.equal(m.indices.length,60);assert.ok(m.positions.every(Number.isFinite));
 assert.equal(bridgeMesh(q[0],[18,NaN],o),null);assert.equal(selectMesh({layer:'preview'},{mode:'detail'}),null);
});
test('bounded request and explicit failures',async()=>{
 assert.match(bridgeQuery(o),/around:1800,36.701500,137.272472/);
 assert.deepEqual(await loadBridgeWays(o,async()=>({ok:true,json:async()=>({elements:[]})})),[]);
 await assert.rejects(loadBridgeWays(o,async()=>({ok:false,status:429})),/429/);
 assert.throws(()=>bridgeWays({remark:'timeout',elements:[]},o),/不完全/);
});
