import test from 'node:test';
import assert from 'node:assert/strict';
import {shadowMargins} from '../public/terrain-shadow.mjs';

test('cast shadow: ground behind a ridge, away from the sun, is in shadow out to where the ridge stops hiding it',()=>{
 // Observer-centred grid: flat ground at 0 m with a 500 m ridge at 10 km in every direction.
 const distances=Float64Array.from({length:300},(_,k)=>100+k*100),rays=1440;
 const heights=Array.from({length:rays},()=>Float64Array.from(distances,d=>Math.abs(d-10000)<=200?500:0));
 // Sun low in the north (az 0, 5° up), ray 0 (north): points nearer than the ridge have it
 // between them and the sun.
 const m=shadowMargins({distances,heights},0,5,0,1),at=d=>m[distances.indexOf(d)];
 assert.ok(at(9000)>0,'1 km before the ridge, 500 m high: 26.6° > 5°');
 assert.ok(at(5000)>0,'5 km before: 5.7° > 5°');
 assert.ok(at(3000)<0,'7 km before: 4.1° < 5°, lit');
 assert.ok(at(15000)<0,'beyond the ridge (sun side): lit');
 // Sun high (40°): only the foot of the ridge's sunward... the observer side within
 // 500/tan(40°) ≈ 600 m stays in shadow; ground further off is lit.
 const hi=shadowMargins({distances,heights},0,40,0,1);
 assert.ok(distances.every((d,k)=>d>9200&&d<10300||hi[k]<0));
});
