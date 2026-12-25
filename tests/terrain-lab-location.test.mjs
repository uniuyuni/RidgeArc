import test from 'node:test';
import assert from 'node:assert/strict';
import {labLocation} from '../public/terrain-lab-location.mjs';
import {region,pixelXY,fixtureGrid,buildMesh,OBSERVER,SUBJECT} from '../public/terrain-lab-mesh.mjs';
import {farRegions,allAroundRegions,ALL_AROUND_Z,FAR_RADIUS,mediumRegions,plansOverlap} from '../public/terrain-lab-far.mjs';
import {destination} from '../public/core.mjs';
import {stitchPlan,outsideStitched} from '../public/terrain-lab-seams.mjs';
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
  const q=farRegions(p,az);assert.ok(q.length>=9&&q.length<200);assert.ok(farRegions(p,az,true).length<=60);
  assert.equal(new Set(q.map(v=>v.x+'/'+v.y)).size,q.length);
  for(let i=-1;i<=1;i++)for(let j=-1;j<=1;j++)assert.ok(q.some(v=>v.x===(a+i)*256&&v.y===(b+j)*256));
 }
 const east=farRegions(p,90),west=farRegions(p,270);assert.ok(Math.max(...east.map(v=>v.x))>Math.max(...west.map(v=>v.x)));assert.ok(Math.min(...west.map(v=>v.x))<Math.min(...east.map(v=>v.x)));
});

test('expanded acquisition covers eastward reference sector to 85km instead of truncating at 60',()=>{
 const p={lat:36.7015,lon:137.272472},old=farRegions(p,90,true),q=farRegions(p,90);
 assert.equal(old.length,60);assert.equal(q.length,102);
 const keys=new Set(q.map(v=>v.x+'/'+v.y));assert.ok(old.every(v=>keys.has(v.x+'/'+v.y)));
 // Independent spherical destinations across the requested sector.
 for(let az=55;az<=125;az+=5)for(let km=5;km<=85;km+=5){
  const a=az*Math.PI/180,lat=p.lat*Math.PI/180,delta=km*1000/6371000;
  const lat2=Math.asin(Math.sin(lat)*Math.cos(delta)+Math.cos(lat)*Math.sin(delta)*Math.cos(a));
  const lon2=p.lon+Math.atan2(Math.sin(a)*Math.sin(delta)*Math.cos(lat),Math.cos(delta)-Math.sin(lat)*Math.sin(lat2))*180/Math.PI;
  const [x,y]=pixelXY(lat2*180/Math.PI,lon2,12);
  assert.ok(keys.has(Math.floor(x/256)*256+'/'+Math.floor(y/256)*256),'missing planned tile at '+az+'° '+km+'km');
 }
});

test('all-around coarse acquisition covers every azimuth and the requested radius, with bounded patch count',()=>{
 for(const o of [{lat:36.7015,lon:137.272472},{lat:20,lon:122},{lat:46,lon:154}]){
  const q=allAroundRegions(o),keys=new Set(q.map(r=>r.x+'/'+r.y));
  assert.equal(keys.size,q.length);assert.ok(q.length<220);assert.ok(q.every(r=>r.z===ALL_AROUND_Z&&r.size===257));
  for(let az=0;az<360;az+=2)for(const d of [0,1000,10000,35000,70000,FAR_RADIUS]){
   const [lat,lon]=destination(o.lat,o.lon,az,d),[x,y]=pixelXY(lat,lon,ALL_AROUND_Z);
   assert.ok(keys.has(Math.floor(x/256)*256+'/'+Math.floor(y/256)*256),'missing '+az+' '+d);
  }
 }
});
test('coarse all-around base supports both near and distant detail stitch plans',()=>{
 const o={lat:36.7015,lon:137.272472},near=region(1025,false,o,null),p=stitchPlan(near,ALL_AROUND_Z);
 assert.ok(p&&p.x1>p.x0&&p.ix1>p.ix0);assert.equal(p.z,ALL_AROUND_Z);
 const detail={x:923000,y:409000,z:14,size:257},q=stitchPlan(detail,ALL_AROUND_Z);
 assert.ok(q&&q.x1>q.x0);assert.equal(outsideStitched({x:q.x0,y:q.y0,z:ALL_AROUND_Z},[q])(0,0),false);
});

test('medium replacements are native z12 and disjoint plans preserve coarse shared cells',()=>{
 const o={lat:36.7015,lon:137.272472},q=mediumRegions(o,90);
 assert.ok(q.length>40&&q.every(r=>r.z===12));
 const a=stitchPlan(q[0],ALL_AROUND_Z),b=stitchPlan(q[1],ALL_AROUND_Z);assert.ok(a&&b);assert.equal(plansOverlap(a,b),false);
 assert.equal(plansOverlap(a,{...a}),true);assert.equal(plansOverlap(a,{...a,x0:a.x1,x1:a.x1+10}),false);
});

test('comparison URL preserves acquisition bearing, subject and view separately',async()=>{
 const {terrainSceneView,terrainComparisonParams}=await import('../public/terrain-scene-config.mjs');
 const view={az:116.6,pitch:4.5,fov:9,height:1.6},options={date:'2026-11-30',minute:423,lighting:'solar',style:'landscape',meshStep:'1',seaMode:'continuous',waterTexture:true,ready:true};
 const p=terrainComparisonParams(OBSERVER,SUBJECT,113.4,view,options),site=labLocation(p);
 assert.deepEqual(site.subject,SUBJECT);assert.equal(site.bearing,113.4);assert.equal(+p.get('az'),116.6);
 assert.deepEqual(terrainSceneView(view,site.observer,3,options),terrainSceneView(view,OBSERVER,3,options));assert.equal(terrainSceneView(view,OBSERVER,3,options).eye,4.6);
});

test('FIELD reference acquisition matches legacy Lab and keeps full-circle alternative',async()=>{
 const {fieldMeshAcquisition,terrainComparisonParams}=await import('../public/terrain-scene-config.mjs');
 assert.deepEqual(fieldMeshAcquisition(OBSERVER,116.6),{legacyCoast:true,allAround:false,bearing:null});
 assert.equal(fieldMeshAcquisition(OBSERVER,116.6,'allAround').allAround,true);
 assert.equal(fieldMeshAcquisition({lat:36.7,lon:137.2},116.6).allAround,true);
 const p=terrainComparisonParams(OBSERVER,SUBJECT,116.6,{az:116.6,pitch:4.5,fov:9,height:1.6},{legacyCoast:true});assert.equal(p.has('allAround'),false);assert.equal(p.get('legacyCoast'),'1');
});
