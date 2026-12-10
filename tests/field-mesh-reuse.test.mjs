import test from 'node:test';import assert from 'node:assert/strict';
import {FAR_REUSE_M,distanceM,withinReuse,surfaceHeightAt} from '../public/field-mesh-preview.mjs';
import {buildMesh,pixelLatLon,groundAt} from '../public/terrain-lab-mesh.mjs';
import {destination} from '../public/core.mjs';

test('the kept scene is reused only within the reuse distance',()=>{
 const kept={lat:36.8,lon:137};
 const away=d=>{const [lat,lon]=destination(kept.lat,kept.lon,60,d);return {lat,lon}};
 assert.equal(FAR_REUSE_M,10000);
 assert.ok(Math.abs(distanceM(kept,away(5000))-5000)<5);
 assert.equal(withinReuse(kept,away(9900)),true);
 assert.equal(withinReuse(kept,away(10100)),false);
 assert.equal(withinReuse(kept,away(30000)),false);
 assert.equal(withinReuse(null,kept),false);assert.equal(withinReuse(kept,null),false);
});

// Two meshes over the same place: a coarse z12 base and a fine z14 patch.
function mesh(r,height,observer){const n=r.size,h=new Float32Array(n*n);for(let y=0;y<n;y++)for(let x=0;x<n;x++)h[y*n+x]=height(x,y);const m=buildMesh(r,h,new Uint8Array(n*n).fill(1),observer);return {region:r,positions:m.positions,heights:null,grid:h}}
test('rendered surface height comes from the finest covering mesh, without the GPU',()=>{
 const observer={lat:36.8,lon:137};
 // Place the fine region around the observer.
 const fx=Math.floor((observer.lon+180)/360*256*2**14)-16,fy=Math.floor((1-Math.asinh(Math.tan(observer.lat*Math.PI/180))/Math.PI)/2*256*2**14)-16;
 const fine={x:fx,y:fy,size:33,z:14},coarse={x:Math.floor(fx/4)-8,y:Math.floor(fy/4)-8,size:33,z:12};
 const slope=(x,y)=>500+3*x+2*y,flat=()=>100;
 const surfaces=new Map([['base',mesh(coarse,flat,observer)],['near',mesh(fine,slope,observer)]]);
 const [lat,lon]=pixelLatLon(fx+10.3,fy+7.6,14);
 const expected=groundAt(fine,surfaces.get('near').grid,lat,lon);
 assert.ok(Math.abs(surfaceHeightAt(surfaces,{lat,lon})-expected)<.05);
 // Outside the fine patch only the base covers the point.
 const [lat2,lon2]=pixelLatLon((coarse.x+2.5)*4,(coarse.y+2.5)*4,14);
 assert.ok(Math.abs(surfaceHeightAt(surfaces,{lat:lat2,lon:lon2})-100)<.05);
 // Nothing covers a point far away.
 assert.equal(surfaceHeightAt(surfaces,{lat:35,lon:139}),null);
 assert.equal(surfaceHeightAt(undefined,{lat,lon}),null);
});
