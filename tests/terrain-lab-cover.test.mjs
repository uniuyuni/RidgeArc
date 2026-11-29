import test from 'node:test';import assert from 'node:assert/strict';
import {classifyCoverImage,coverRequest,COVER_CLASSES} from '../public/terrain-lab-cover.mjs';
import {materialWaterAt} from '../public/terrain-lab-water.mjs';
import {surfacePoint} from '../public/terrain-lab-light.mjs';
test('palette near matches accepted; ambiguous and transparent colors remain unknown',()=>{
 const rgba=Uint8Array.from([...COVER_CLASSES.flatMap(([id,r,g,b])=>[r,g,b,255]),0,100,0,0,1,100,1,255,250,0,0,254,240,150,254,255,4,90,0,255,250,0,0,253]);
 const q=classifyCoverImage(rgba);assert.deepEqual([...q.data],[...COVER_CLASSES.map(c=>c[0]),0,10,50,40,0,0]);assert.equal(q.counts[0],3);
});
test('local bounded WMS projection matches ENU texture coordinates',()=>{
 const o={lat:36.7015,lon:137.272472},q=coverRequest(o),u=new URL(q.url);assert.equal(u.searchParams.get('SRS'),'EPSG:3857');assert.equal(u.searchParams.get('WIDTH'),'1024');
 q.data=new Uint8Array(q.n*q.n).fill(10);assert.equal(materialWaterAt(q,surfacePoint(o.lat,o.lon,20,o),o),10);
});
