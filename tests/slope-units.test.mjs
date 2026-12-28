import test from 'node:test';
import assert from 'node:assert/strict';
import {slopeUnits} from '../public/slope-units.mjs';

test('gentle ground below a steep bank keeps its own slope, not one mean with the bank',()=>{
 // A valley along column 60. Its east side: steep in the north half, gentle in the south
 // half, with a bank between them (row 128). maxRun: the valley stays one segment.
 const n=256,c=10,h=new Float32Array(n*n);
 for(let y=0;y<n;y++)for(let x=0;x<n;x++)h[y*n+x]=2000-y*c*.1+(x<60?(60-x)*c*.6:(x-60)*c*(y<128?.6:.1));
 const g=slopeUnits(h,n,c,{maxRun:1e4});
 for(const [y,east] of [[80,.6],[110,.6],[145,.1],[180,.1]]){const i=2*(y*n+100);
  assert.ok(Math.abs(g[i]-east)<.1&&Math.abs(g[i+1]-.1)<.1,`row ${y}: ${g[i]}, ${g[i+1]}`)}
});
