import test from 'node:test';
import assert from 'node:assert/strict';
import {faceSlopes,heightAt} from '../public/surface-normals.mjs';

test('face slopes: radial rise, lateral rise toward the right-hand ray, mean elevation',()=>{
 const distances=Float64Array.from([1000,2000,3000,4000]);
 const here=Float64Array.from([100,200,300,400]);
 // Neighbours 1.5 degrees either side at 2,500 m: 2 x 2500 x 1.5 deg = 130.9 m apart, 50 m rise.
 const left=Float64Array.from(here,h=>h-25),right=Float64Array.from(here,h=>h+25);
 const [s]=faceSlopes([{near:2000,d:3000}],{distances,heights:here},distances,left,right,1.5);
 assert.ok(Math.abs(s.gy-.1)<1e-12);
 assert.ok(Math.abs(s.gx-50/(2*2500*1.5*Math.PI/180))<1e-9);
 assert.equal(s.elev,250);
 const [gap]=faceSlopes([{near:0,d:5000}],{distances,heights:here},distances,left,right,1.5);
 assert.equal(gap.gy,0);assert.equal(gap.gx,0);assert.ok(Number.isNaN(gap.elev));
 assert.ok(Number.isNaN(heightAt(distances,here,500)));assert.equal(heightAt(distances,here,1500),150);
});
