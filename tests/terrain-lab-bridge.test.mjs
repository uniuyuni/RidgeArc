import test from 'node:test';
import assert from 'node:assert/strict';
import {bridgeQuery,bridgeWays,bridgeMesh,loadBridgeWays,gsiBridgeWays,gsiRailTiles,loadRailwayBridges} from '../public/terrain-lab-bridge.mjs';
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

test('GSI bridge/elevated route fragments merge across tile and feature boundaries',()=>{
 const feature=(id,coords,state='橋・高架')=>({properties:{class:'RailCL',rtCode:'route',type:'普通鉄道（ＪＲ以外）',lvOrder:1,rID:id,railState:state},geometry:{type:'LineString',coordinates:coords}});
 const a=[137.272660715,36.700774405],b=[137.274169921875,36.7011630893762],c=[137.275,36.7013785],d=[137.278066,36.702178694];
 const col=(...features)=>({type:'FeatureCollection',features});
 const collections=[col(feature('a',[a,b]),feature('normal',[[137.272,36.7006],a],'通常部')),col(feature('a',[b,c]),feature('b',[c,d])),col(feature('a',[b,c]))];
 const q=gsiBridgeWays(collections,o);assert.equal(q.length,1);assert.deepEqual(q[0].ids,['a','b']);assert.equal(q[0].points.length,4);assert.ok(bridgeMesh(q[0],[18,19],o).length>480);
 const tiles=gsiRailTiles(o);assert.ok(tiles.some(t=>t.x===57757&&t.y===25576));assert.ok(tiles.some(t=>t.x===57758&&t.y===25576));assert.ok(tiles.length<60);
});
test('GSI success bypasses Overpass; empty GSI tries OSM',async()=>{
 const f={type:'FeatureCollection',features:[{properties:{class:'RailCL',rID:'bridge',rtCode:'r',type:'rail',lvOrder:1,railState:'橋・高架'},geometry:{type:'LineString',coordinates:[[137.272,36.701],[137.275,36.702]]}}]};
 const calls=[];const q=await loadRailwayBridges(o,async url=>{calls.push(url);return {ok:true,status:200,json:async()=>f}});
 assert.equal(q.ways.length,1);assert.match(q.provider,/国土地理院/);assert.ok(calls.every(u=>u.includes('experimental_railcl')));
 const empty=await loadRailwayBridges(o,async url=>url.includes('experimental_railcl')?{status:404}:{ok:true,json:async()=>({elements:[]})});assert.match(empty.provider,/OSM/);
});
