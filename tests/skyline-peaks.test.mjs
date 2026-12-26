import test from 'node:test';
import assert from 'node:assert/strict';
import {R,DEG,destination,horizonAt} from '../public/core.mjs';
import {findSkylinePeaks} from '../public/adaptive-terrain.mjs';

test('a summit vertex sits at its own azimuth on the skyline', () => {
 const v=new Array(1440).fill(1);v[10]=1.2;v[11]=1.1;
 const peaks=[{az:2.6,alt:2}];
 assert.ok(Math.abs(horizonAt(v,2.6,.25,peaks)-2)<1e-9);
 assert.ok(Math.abs(horizonAt(v,2.55,.25,peaks)-(1.2+(2-1.2)*.05/.1))<1e-9);
 assert.ok(Math.abs(horizonAt(v,2.7,.25,peaks)-(2+(1.1-2)*.1/.15))<1e-9);
 assert.equal(horizonAt(v,3,.25,peaks),horizonAt(v,3));
 // one under the line changes nothing
 assert.equal(horizonAt(v,2.6,.25,[{az:2.6,alt:.5}]),horizonAt(v,2.6));
});

test('a far summit between two rays is found at its real azimuth and height', async () => {
 // A cone (3,776 m, 1:2) 85 km off at 287.1°: halfway between the 0.25° rays.
 const o={lat:35.14,lon:139.62},[sl,so]=destination(o.lat,o.lon,287.1,85000);
 const ground=(lat,lon)=>{const dy=(lat-sl)*DEG*R,dx=(lon-so)*DEG*R*Math.cos(sl*DEG);return Math.max(0,3776-.5*Math.hypot(dx,dy))};
 const distances=Float64Array.from({length:240},(_,i)=>500+500*i);
 const heights=Array.from({length:1440},(_,i)=>Float64Array.from(distances,d=>ground(...destination(o.lat,o.lon,i*.25,d))));
 const fetchTile=async key=>{const [z,x,y]=key.split('/').slice(1).map(Number),n=256*2**z,px=new Uint8ClampedArray(256*256*4);
  for(let j=0;j<256;j++){const lat=Math.atan(Math.sinh(Math.PI*(1-2*(y*256+j+.5)/n)))/DEG;for(let i=0;i<256;i++){const v=Math.round(ground(lat,(x*256+i+.5)/n*360-180)*100),q=(j*256+i)*4;px[q]=v>>16&255;px[q+1]=v>>8&255;px[q+2]=v&255}}
  return px};
 const peaks=await findSkylinePeaks({target:o,distances,heights,refined:null,ground:0,eyeHeight:30,step:.25,fetchTile});
 const p=peaks.find(q=>Math.abs(q.az-287.1)<.2);assert.ok(p,JSON.stringify(peaks));
 const alt=Math.atan2(3776-30-85000**2/(2*R),85000)/DEG;
 assert.ok(Math.abs(p.az-287.1)<.02,String(p.az));
 assert.ok(Math.abs(p.alt-alt)<.01,p.alt+' '+alt);
});
