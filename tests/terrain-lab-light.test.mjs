import test from 'node:test';
import assert from 'node:assert/strict';
import {solarFrame,dot,earthBlocks,lightCoordinates,surfacePoint,direction} from '../public/terrain-lab-light.mjs';
import {OBSERVER} from '../public/terrain-lab-mesh.mjs';
test('solar light frame orthonormal and matches geometric sun direction',()=>{
 const s=solarFrame('2026-11-30',960);
 for(const x of [s.sun,s.right,s.up])assert.ok(Math.abs(dot(x,x)-1)<1e-12);
 for(const [a,b] of [[s.sun,s.right],[s.sun,s.up],[s.right,s.up]])assert.ok(Math.abs(dot(a,b))<1e-12);
 assert.ok(s.az>180&&s.az<270&&s.geo>0);
 const q=lightCoordinates([0,0,0],s,1500);assert.deepEqual(q,[.5,.5,.5]);
});
test('earth casts shadow on sea-level surface but high summit can remain lit',()=>{
 const s=direction(270,-1);assert.equal(earthBlocks([0,0,0],s),true);assert.equal(earthBlocks([0,0,3000],s),false);assert.equal(earthBlocks([0,0,0],direction(270,1)),false);
 const p=surfacePoint(OBSERVER.lat,OBSERVER.lon,12);assert.ok(Math.abs(p[2]-12)<1e-6);
});

import {shadowRect,rectLightCoordinates} from '../public/terrain-lab-light.mjs';
test('light-space fit encloses all AABB corners and concentrates low-sun vertical resolution',()=>{
 const f=solarFrame('2026-11-30',960),b=[-20000,-10000,-1000,90000,30000,3000],r=shadowRect([b],f);
 assert.ok(r[3]<90000);
 for(const x of [b[0],b[3]])for(const y of [b[1],b[4]])for(const z of [b[2],b[5]]){
  const [u,v]=rectLightCoordinates([x,y,z],f,r);assert.ok(u>0&&u<1&&v>0&&v<1);
 }
});
