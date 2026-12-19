import test from 'node:test';import assert from 'node:assert/strict';
import {fillSeaLevel} from '../public/terrain-store.mjs';
import {tilePixel} from '../public/core.mjs';

// A pale-map tile: sea fill left of x=120, the blue coastline line at 120-127,
// land from 128; a dark label block drawn on the sea at x 20-35.
function paleTile(){
 const t=new Uint8ClampedArray(256*256*4);
 for(let i=0;i<t.length;i+=4){const x=(i/4)%256;t.set(x>=20&&x<36?[32,48,48,255]:x<120?[190,210,255,255]:x<128?[55,115,255,255]:[240,235,225,255],i)}
 return t;
}
test('a DEM gap on sea or the coastline becomes sea level; gaps on land, labels or without a map tile stay missing',async()=>{
 const base={lat:36.85,lon:137.1},x0=(tilePixel(base.lat,base.lon,14).i/4)%256;
 // Points on the same z14 tile at map column px.
 const at=(px,detail='fine')=>({lat:base.lat,lon:base.lon+(px+.5-x0)*360/(256*2**14),detail});
 const points=[at(60),at(124),at(200),at(60),at(28),at(60,'far'),{lat:30,lon:131,detail:'fine'}];
 const seaKey='pale/'+tilePixel(points[0].lat,points[0].lon,14).key,tile=paleTile(),fetched=[];
 const fetchTile=async key=>{fetched.push(key);return key===seaKey?tile:null};
 const out=await fillSeaLevel(points,Float64Array.from([NaN,NaN,NaN,12.5,NaN,NaN,NaN]),{fetchTile});
 assert.equal(out[0],0,'sea fill');assert.equal(out[1],0,'coastline');
 assert.ok(Number.isNaN(out[2]),'land');assert.equal(out[3],12.5,'DEM value kept');assert.ok(Number.isNaN(out[4]),'label');
 // Far samples use the z12 map; its tile is missing here, so the gap stays.
 assert.ok(Number.isNaN(out[5]));assert.ok(fetched.includes('pale/'+tilePixel(points[5].lat,points[5].lon,12).key));
 assert.ok(Number.isNaN(out[6]));
 assert.equal(fetched.filter(k=>k===seaKey).length,1);
 // Q8: the filled points are marked as sea, a DEM value is not.
 assert.deepEqual([...out.sea].sort(),[0,1]);
});
