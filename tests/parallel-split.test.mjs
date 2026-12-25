import test from 'node:test';
import assert from 'node:assert/strict';
import {projectRays} from '../public/field-terrain-worker.mjs';
import {refineRidges,planRidgeRays,mergeRaySamples,RIDGE_POLICY} from '../public/adaptive-terrain.mjs';
import {packSurfaces} from '../public/profile-flat.mjs';
import {faceSlopes} from '../public/surface-normals.mjs';
import {projectTerrainRay} from '../public/core.mjs';

// Hills that vary by direction and distance, a few unknown heights, extra native samples.
function terrain(n){
 const distances=Float64Array.from({length:201},(_,k)=>k*100);
 const heights=Array.from({length:n},(_,i)=>Float64Array.from(distances,(d,k)=>k===37&&i%11===0?NaN:400*Math.sin(d/1700+i/9)**2+d*.02+60*Math.cos(i/4)));
 const refined=heights.map((_,i)=>i%5?[]:[{d:4250,h:300+i},{d:4300,h:NaN},{d:9100,h:500-i}]);
 const water=heights.map((_,i)=>i%7?[]:[[1000,1500]]);
 return {distances,heights,refined,water,ground:20};
}
const bytes=p=>['segOffsets','seg','waterOffsets','water','angle','peak'].map(k=>Buffer.from(p[k].buffer,p[k].byteOffset,p[k].byteLength).toString('base64'));
test('the rays projected in any number of direction parts give the same bytes as all at once',async()=>{
 const data=terrain(200),step=.25;
 // The single loop the parts replaced.
 const surfaces=data.heights.map((h,i)=>{const ray=mergeRaySamples(data.distances,h,data.refined[i]);const s=projectTerrainRay(ray.distances,ray.heights,data.ground,1.6,true);faceSlopes(s.segments,ray,data.distances,data.heights,i,step);const peak=s.segments.at(-1);s.water=data.water[i];s.peak=peak?{distance:peak.d,altitude:s.angle,elevation:ray.heights[ray.distances.indexOf(peak.d)]}:null;return s});
 const reference=bytes(packSurfaces(surfaces));
 for(const parts of [1,2,3,4,7])assert.deepEqual(bytes(await projectRays(data,1.6,()=>true,parts)),reference,parts+' parts');
});
test('ridge windows planned in direction parts select and sample the same tiles',async()=>{
 const data=terrain(120),target={lat:36.8,lon:137},tile=new Uint8Array(256*256*4).map((_,i)=>i%4===3?255:(i*7)%200);
 const run=async plans=>{const asked=[];const r=await refineRidges({target,distances:data.distances,heights:data.heights,ground:data.ground,step:.25,policy:{...RIDGE_POLICY,maxTiles:12},plans,fetchTile:async key=>{asked.push(key);return tile}});return {asked,rows:r.rows,stats:r.stats}};
 const whole=await run(null);
 for(const parts of [2,4,5]){
  const plans=[];for(let k=0;k<parts;k++){const from=Math.floor(120*k/parts),to=Math.floor(120*(k+1)/parts);plans.push(await planRidgeRays({target,distances:data.distances,rows:data.heights.slice(from,to),from,ground:data.ground,step:.25}))}
  assert.deepEqual(await run(plans),whole,parts+' parts');
 }
 assert.ok(whole.stats.requestedSamples>0);
});
