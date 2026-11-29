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
 assert.match(bridgeQuery(o),/\[timeout:12\];way\(36\.685[0-9]+,137\.252[0-9]+,36\.717[0-9]+,137\.292[0-9]+\)/);
 assert.deepEqual(await loadBridgeWays(o,async()=>({ok:true,json:async()=>({elements:[]})})),[]);
 await assert.rejects(loadBridgeWays(o,async()=>({ok:false,status:429})),/429/);
 assert.throws(()=>bridgeWays({remark:'timeout',elements:[]},o),/不完全/);
});

test('first endpoint timeout or rate limit fails over, but a successful empty response does not retry',async()=>{
 const calls=[],events=[];
 const result=await loadBridgeWays(o,async(url,{signal})=>{
  calls.push(url);if(calls.length===1)return new Promise((_,reject)=>signal.addEventListener('abort',()=>reject(Error('aborted')),{once:true}));
  return {ok:true,json:async()=>({elements:[way(1,[1,2],[p(.001),p(.002)])]})};
 },{timeout:5,onProgress:e=>events.push(e)});
 assert.equal(calls.length,2);assert.match(calls[0],/private\.coffee/);assert.match(calls[1],/overpass-api\.de/);assert.equal(result.length,1);assert.equal(events.at(-1).success,true);
 let n=0;await loadBridgeWays(o,async()=>{n++;return {ok:true,json:async()=>({elements:[]})}});assert.equal(n,1);
 n=0;await loadBridgeWays(o,async()=>++n===1?{ok:false,status:429}:{ok:true,json:async()=>({elements:[]})});assert.equal(n,2);
});
