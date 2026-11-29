import test from 'node:test';
import assert from 'node:assert/strict';
import {labLocation} from '../public/terrain-lab-location.mjs';
import {region,pixelXY,fixtureGrid,buildMesh,OBSERVER,SUBJECT} from '../public/terrain-lab-mesh.mjs';
import {farRegions} from '../public/terrain-lab-far.mjs';
import {surfacePoint,solarFrame} from '../public/terrain-lab-light.mjs';
import {geographic} from '../public/terrain-lab-diagnostics.mjs';
test('original location is unchanged; custom site has no hard-coded subject',()=>{
 const a=labLocation(new URLSearchParams());assert.deepEqual(a.observer,OBSERVER);assert.deepEqual(a.subject,SUBJECT);assert.equal(farRegions().length,60);
 const b=labLocation(new URLSearchParams('lat=35.4&lon=139.1&bearing=270'));assert.equal(b.subject,null);assert.equal(b.bearing,270);
 assert.throws(()=>labLocation(new URLSearchParams('lat=')));
 const r=region(1025,false,b.observer,b.subject),[x,y]=pixelXY(35.4,139.1);assert.ok(Math.abs(x-r.x-512)<1&&Math.abs(y-r.y-512)<1);
 const q=region(257,true,b.observer,null),g=fixtureGrid(q,b.observer),m=buildMesh(q,g.heights,g.sources,b.observer);
 assert.ok(Math.abs(m.ground-2)<.01);
 const p=surfacePoint(35.401,139.102,123,b.observer),geo=geographic(p,b.observer);
 assert.ok(Math.abs(geo.lat-35.401)<1e-8&&Math.abs(geo.lon-139.102)<1e-8&&Math.abs(geo.height-123)<1e-6);
 assert.notEqual(solarFrame('2026-11-30',960,b.observer).az,solarFrame('2026-11-30',960).az);
});
test('bounded directional coverage rotates west/east and includes local neighborhood',()=>{
 const p={lat:35.4,lon:139.1},[x,y]=pixelXY(p.lat,p.lon,12),a=Math.floor(x/256),b=Math.floor(y/256);
 for(const az of [0,90,180,270,359]){
  const q=farRegions(p,az);assert.ok(q.length<=60&&q.length>=9);
  assert.equal(new Set(q.map(v=>v.x+'/'+v.y)).size,q.length);
  for(let i=-1;i<=1;i++)for(let j=-1;j<=1;j++)assert.ok(q.some(v=>v.x===(a+i)*256&&v.y===(b+j)*256));
 }
 const east=farRegions(p,90),west=farRegions(p,270);assert.ok(Math.max(...east.map(v=>v.x))>Math.max(...west.map(v=>v.x)));assert.ok(Math.min(...west.map(v=>v.x))<Math.min(...east.map(v=>v.x)));
});
