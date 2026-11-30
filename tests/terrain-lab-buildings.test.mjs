import test from 'node:test';import assert from 'node:assert/strict';
import {polygonRings,readPolygonLayer} from '../public/terrain-lab-mvt.mjs';
import {triangulateRing,footprints,buildingMesh,buildingTiles,loadBuildings,displayGround,buildingLocations} from '../public/terrain-lab-buildings.mjs';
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

import {pixelXY,pixelLatLon} from '../public/terrain-lab-mesh.mjs';
test('building bases use displayed triangles, missing and transition grids excluded',()=>{
 const [x,y]=pixelXY(o.lat,o.lon,17),region={x:Math.floor(x)-2,y:Math.floor(y)-2,z:17,size:6},heights=new Float32Array(36);
 for(let j=0;j<6;j++)for(let i=0;i<6;i++)heights[j*6+i]=10+i*.5;
 const g={region,heights},p=(x,y)=>{const [lat,lon]=pixelLatLon(region.x+x,region.y+y,17);return {lat,lon}};
 const points=[p(1,1),p(3,1),p(3,3),p(1,3)],center=p(2,2),item={center,points,roof:[0,1,2,0,2,3],height:6,distance:1};
 assert.ok(Math.abs(displayGround([g],center)-11)<1e-6);
 const m=buildingMesh([item],null,o,[g]);assert.equal(m.built,1);assert.ok(m.positions[5]-m.positions[2]>.9);assert.equal(m.locations.length,1);
 assert.equal(buildingMesh([item],null,o,[{...g,plan:{ix0:2,ix1:4,iy0:2,iy1:4}}]).groundSkipped,1);
 const q=buildingLocations([item],o,90,360);assert.equal(q.forwardCount,1);assert.equal(q.bins[0],1);
});

test('buildings can use known stitched ground rather than being skipped',()=>{
 const region={x:1000,y:1000,z:17,size:6},heights=new Float32Array(36).fill(10);
 const [lat,lon]=pixelLatLon(region.x+.5,region.y+.5,17);
 const g={region,heights,plan:{ix0:2,ix1:4,iy0:2,iy1:4},seamGround:new Float32Array([0,0,12,2,0,16,0,2,20])};
 assert.ok(Math.abs(displayGround([g],{lat,lon})-15)<1e-5);
});

test('multipart buildings retain independent exteriors without filling courtyards',()=>{
 const tile=buildingTiles(o).find(t=>t.x===57757&&t.y===25576);
 const a=[[2700,1500],[2800,1500],[2800,1600],[2700,1600]],
       hole=[[2720,1520],[2720,1580],[2780,1580],[2780,1520]],
       b=[[2810,1500],[2850,1500],[2850,1550],[2810,1550]];
 const all=footprints([{extent:4096,rings:[a,b]}],tile,o);
 assert.equal(all.out.length,2);
 const partial=footprints([{extent:4096,rings:[a,hole,b]}],tile,o);
 assert.equal(partial.out.length,1);assert.equal(partial.skipped,1);
});
