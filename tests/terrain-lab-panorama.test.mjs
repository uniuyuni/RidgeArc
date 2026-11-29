import test from 'node:test';
import assert from 'node:assert/strict';
import {panoramaSource,panoramaUV,panoramaDrag} from '../public/terrain-lab-panorama.mjs';
import {panoramaY,panoramaAltitude,DEG} from '../public/core.mjs';
import {project} from '../public/field-engine.mjs';
test('FIELD angular coordinates and perspective source envelope',()=>{
 for(const view of [{az:359,pitch:.4,fov:9},{az:12,pitch:30,fov:100},{az:180,pitch:-30,fov:100}]){
  const w=1600,h=620,s=panoramaSource(view,w,h);
  for(let x=-1;x<=1;x+=.2)for(let y=-1;y<=1;y+=.2){
   const [u,v]=panoramaUV(x,y,s);assert.ok(u>=0&&u<=1&&v>=0&&v<=1);
   const az=view.az+x*view.fov/2,alt=panoramaAltitude(panoramaY(view.pitch)+y*view.fov*h/w/2);
   const [px,py]=project(az,alt,view,w,h);assert.ok(Math.abs(px-w*(1+x)/2)<1e-8);assert.ok(Math.abs(py-h*(1-y)/2)<1e-8);
  }
 }
});
test('panorama drag follows FIELD coordinates',()=>{
 const v={az:359,pitch:20,fov:100},a=panoramaDrag(v,100,50,1000,v.fov);
 assert.ok(Math.abs(a.az-349)<1e-9);assert.ok(Math.abs(panoramaY(a.pitch)-panoramaY(v.pitch)-5)<1e-9);
});

test('still panorama increases source density without changing requested angular coordinates',()=>{
 const view={az:120.667,pitch:1.287,fov:11.56},w=1464,h=752;
 const a=panoramaSource(view,w,h,4096,1),b=panoramaSource(view,w,h,4096,1.5);
 assert.ok(b.w>a.w*1.35&&b.h>a.h*1.35);assert.ok(b.w<=4096&&b.h<=4096);
 for(const s of [a,b])for(const x of [-1,0,1])for(const y of [-1,0,1]){
  const [u,v]=panoramaUV(x,y,s);assert.ok(u>=0&&u<=1&&v>=0&&v<=1);
 }
});
