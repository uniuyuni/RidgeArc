import test from 'node:test';
import assert from 'node:assert/strict';
import {sphereSeaDistance,repairMask,loadSeaMask,waterMaskCoverage} from '../public/terrain-lab-sea.mjs';
import {R} from '../public/core.mjs';
test('spherical water intersections are stable at near and grazing angles',()=>{
 assert.ok(Math.abs(sphereSeaDistance(2,-1)-2)<1e-9);assert.equal(sphereSeaDistance(2,0),null);
 const t=sphereSeaDistance(2,-.001);assert.ok(t>2000&&t<3000);assert.ok(Math.abs(t*t+2*(R+2)*(-.001)*t+2*(2*R+2))<1e-5);assert.equal(sphereSeaDistance(2,-.0001),null);
});
test('mask repairs only bounded nonwater marks, not missing or shoreline pixels',()=>{
 const n=9,a=new Uint8Array(n*n).fill(255);a[40]=1;a[1]=1;a[49]=0;
 const b=repairMask(a,n,3);assert.equal(b[40],1);assert.equal(b[1],1);assert.equal(b[49],0);
 a[49]=255;assert.equal(repairMask(a,n,3)[40],128);
});
test('independent raster mask is based on map not DEM and preserves no-data',async()=>{
 const a=new Uint8ClampedArray(256*256*4);a.set([190,210,255,255],0);a.set([255,255,255,255],4);
 const m=await loadSeaMask(14,1,async()=>a),c=waterMaskCoverage(m);
 assert.equal(c.mapped,1);assert.equal(c.other,1);assert.equal(c.missing,65534);assert.equal(c.inferred,0);
});
