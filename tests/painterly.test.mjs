import test from 'node:test';
import assert from 'node:assert/strict';
import {dayWeight,paintContext} from '../public/painterly.mjs';
const tone=(alt,t)=>paintContext('layers',{az:238},{az:238,alt},600,'2026-12-22',false).tone(t);
const lum=c=>.2126*c[0]+.7152*c[1]+.0722*c[2];

test('evening colours up to a 5 deg sun stay as the owner chose them',()=>{
 assert.equal(dayWeight(5),0);assert.equal(dayWeight(-4),0);
 const near=(a,b)=>a.forEach((v,i)=>assert.ok(Math.abs(v-b[i])<.01,`${a} / ${b}`));
 // values of the version before the daytime colours (main ebecdc9)
 near(tone(3.4,0).bottom,[13.611,16.353,38.383]);near(tone(3.4,1).top,[190.552,137.344,140.463]);
 near(tone(5,.5).top,[52.577,49.988,91.822]);near(tone(-4,.5).bottom,[8.351,9.502,23.44]);
});
test('in daylight near land is green and clearly lighter than at dusk',()=>{
 assert.equal(dayWeight(13),1);
 const c=tone(31,0);
 for(const v of [c.top,c.bottom])assert.ok(v[1]>v[0]&&v[1]>v[2],String(v));
 assert.ok(lum(c.bottom)>75);assert.ok(lum(tone(31,1).top)>lum(c.top)+40);
 // no jump on the way from evening to day
 for(let a=4;a<14;a+=.25)assert.ok(Math.abs(lum(tone(a+.25,0).bottom)-lum(tone(a,0).bottom))<6);
});
