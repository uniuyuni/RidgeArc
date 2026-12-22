import test from 'node:test';
import assert from 'node:assert/strict';
import {faceSlopes,heightAt} from '../public/surface-normals.mjs';

test('face slopes are smoothed over the ground: a plane gives its exact gradient, a bump does not flip it',()=>{
 const step=.25,rays=1440,distances=Float64Array.from({length:400},(_,k)=>500+k*25);
 // A plane rising 0.1 per metre away from the observer and 0.05 per metre to the right,
 // expressed in polar coordinates around the observer.
 const plane=(i,d)=>{const a=i*step*Math.PI/180;return 1000+.1*d*Math.cos(a)+.05*d*Math.sin(a)};
 const rows=Array.from({length:rays},(_,i)=>Float64Array.from(distances,d=>plane(i,d)));
 const ray={distances,heights:rows[0]};
 const [s]=faceSlopes([{near:3000,d:3200}],ray,distances,rows,0,step);
 assert.ok(Math.abs(s.gy-.1)<.003,String(s.gy));assert.ok(Math.abs(s.gx-.05)<.003,String(s.gx));
 assert.ok(Math.abs(s.elev-plane(0,3100))<1e-9);
 // A 20 m spike one sample wide on this ray barely changes the smoothed slopes.
 const bumped=rows.map(r=>r.slice());bumped[0][100]+=20;
 const [t]=faceSlopes([{near:3000,d:3200}],{distances,heights:bumped[0]},distances,bumped,0,step);
 assert.ok(Math.abs(t.gy-s.gy)<.02&&Math.abs(t.gx-s.gx)<.02);
 assert.ok(Number.isNaN(heightAt(distances,rows[0],100)));
});

test('water as drawn closes the small gaps the map leaves under labels, not real breaks',async()=>{
 const {displayWater}=await import('../public/vector-terrain.mjs');
 assert.deepEqual(displayWater([[12,62],[80,136],[148,150],[156,162],[172,236],[274,282],[292,552],[590,604],[622,1490],[1520,1540],[1600,3385],[3505,7985]]),[[12,7985]]);
 assert.deepEqual(displayWater([[10,100],[400,500]]),[[10,100],[400,500]]);
 assert.deepEqual(displayWater(undefined),[]);
});
