import test from 'node:test';
import assert from 'node:assert/strict';
import {cameraPlanes,outsideFrustum,dragAngles} from '../public/terrain-lab-camera.mjs';
test('perspective frustum rejects only outside AABBs',()=>{
 const p=cameraPlanes(0,0,9,2,1.6);
 assert.equal(outsideFrustum([-1,99,-1,1,101,3],p),false);
 assert.equal(outsideFrustum([50,99,0,60,101,3],p),true);
 assert.equal(outsideFrustum([-1,-20,-1,1,-10,3],p),true);
 assert.equal(outsideFrustum([0,99,0,100,101,3],p),false);
});
test('one pixel pans at narrow field of view without angular quantization',()=>{
 const a=dragAngles({az:113.4,pitch:.4},1,1,1600,9);
 assert.ok(113.4-a.az>0&&113.4-a.az<.01);assert.ok(a.pitch-.4>0&&a.pitch-.4<.01);
});
