import test from 'node:test';
import assert from 'node:assert/strict';
import {packSurfaces,packedBuffers,unpackSurfaces} from '../public/profile-flat.mjs';
import {projectTerrainRay} from '../public/core.mjs';
import {firstSurface} from '../public/coast-surface.mjs';

test('flat profile surfaces round-trip exactly, including empty rays, water and missing peaks',()=>{
 const d=Float64Array.from({length:60},(_,i)=>20+i*37.5);
 const rays=[d.map((x,i)=>100+Math.sin(i/3)*40+i*2),d.map(()=>NaN),d.map((x,i)=>i===10?NaN:50+i*i*.1)];
 const surfaces=rays.map((h,k)=>{const s=projectTerrainRay(d,h,10,1.6,true);s.water=k===0?[[20,95.5],[400,410]]:[];s.peak=s.segments.length?{distance:s.segments.at(-1).d,altitude:s.angle,elevation:123.25}:null;return s});
 const packed=packSurfaces(surfaces);
 assert.equal(packedBuffers(packed).length,6);
 const back=unpackSurfaces(structuredClone(packed));
 assert.equal(back.length,surfaces.length);
 for(let i=0;i<surfaces.length;i++)assert.deepEqual(back[i],surfaces[i]);
 assert.deepEqual([...back].map(s=>s.angle),surfaces.map(s=>s.angle));
 for(const slope of [-.01,0,.02,.2])assert.deepEqual(firstSurface(back[0],slope),firstSurface(surfaces[0],slope));
});
