import test from 'node:test';
import assert from 'node:assert/strict';
import {nearShore,applyShore,encodeShore,decodeShore,isWaterCell} from '../public/near-shore.mjs';
import {tableLayers,rowPieces} from '../public/gl-terrain.mjs';
import {widen} from '../public/field-terrain-worker.mjs';

const P={lat:36.8,lon:137},M=111320;
// Tiles of a made-up shore: height(east, north) in metres, or null for the sea.
function tiles(height,ids){
 return async key=>{const [id,z,x,y]=key.split('/');if(!ids.includes(id))return null;
  const W=256*2**z,a=new Uint8ClampedArray(65536*4);
  for(let j=0;j<256;j++)for(let i=0;i<256;i++){const lon=((+x*256+i+.5)/W)*360-180,lat=Math.atan(Math.sinh(Math.PI*(1-2*(+y*256+j+.5)/W)))*180/Math.PI;
   const h=height((lon-P.lon)*M*Math.cos(P.lat*Math.PI/180),(lat-P.lat)*M),o=(j*256+i)*4;a[o+3]=255;
   if(id==='pale'){const c=h==null?[190,210,255]:[255,255,255];a.set(c,o)}
   else{const v=h==null?8388608:Math.round(h*100)&0xffffff;a[o]=v>>16;a[o+1]=v>>8&255;a[o+2]=v&255}}
  return a};
}
const dist=Float64Array.from({length:150},(_,i)=>2+2*i);
// Where the drawn edge crosses 50% water on a ray, as the GPU interpolates it.
function edge(near,az){const row=new Float32Array(dist.length).fill(1);applyShore(near,row,0,dist,az);
 for(let i=1;i<dist.length;i++){const a=decodeShore(row[i-1]).water,b=decodeShore(row[i]).water;if(a<.5&&b>=.5)return dist[i-1]+(dist[i]-dist[i-1])*(.5-a)/(b-a)}return Infinity}

test('height, water and rock shares come back out of one table number',()=>{
 for(const h of [-8.9,-.2,0,.07,3.21,8.99])for(const w of [0,.25,.5,1])for(const r of [0,1/3,1]){
  const v=Math.fround(encodeShore(h,w,r)),d=decodeShore(v);
  assert.ok(v<-25000&&Math.abs(d.h-h)<.02&&Math.abs(d.water-w)<.001&&Math.abs(d.rock-r)<1e-6,JSON.stringify([h,w,r,d]))}
});
test('a straight shore a few metres off is a smooth line, not steps of map pixels',async()=>{
 // sea north of a line 9 m away; the water and 1 m DEM are pixels, the edge must be the line
 const near=await nearShore(P,tiles((e,n)=>n>9?null:1,['pale','dem1a_png','dem_png']));
 let last=null;
 for(let az=-60;az<=60;az+=.25){const d=edge(near,az),want=9/Math.cos(az*Math.PI/180);
  assert.ok(Math.abs(d-want)<1.2,`${az}: ${d} for ${want}`);if(last!=null)assert.ok(Math.abs(d-last)<.45,`step at ${az}: ${last} -> ${d}`);last=d}
});
test('a jetty in the 1 m DEM alone is land and rock-coloured; the shore behind is not rock',async()=>{
 const all=tiles((e,n)=>n<-30||Math.abs(e)<4&&n<60?.2:null,['dem1a_png']),coarse=tiles((e,n)=>n<-30?1:null,['pale','dem_png']);
 const near=await nearShore(P,async k=>k.startsWith('dem1a')?all(k):coarse(k)),row=az=>{const r=new Float32Array(dist.length).fill(.2);applyShore(near,r,0,dist,az);return x=>decodeShore(r[x])};
 const north=row(0),south=row(180);
 assert.ok(north(10).water<.1&&north(10).rock>.9);assert.ok(north(40).water>.9,'open sea beyond its end');
 assert.ok(south(100).water<.1&&south(100).rock<.1);assert.ok(row(90)(20).water>.9);
});
test('what is water where the finest DEM is empty',()=>{
 const c={h:null,tier:0,coarse:1,mapped:true,mappedNear:true};
 assert.equal(isWaterCell(c),true);assert.equal(isWaterCell({...c,coarse:12}),false,'a gap in the data on high ground');
 assert.equal(isWaterCell({...c,mapped:false,mappedNear:false}),false,'inland');assert.equal(isWaterCell({...c,coarse:null,mappedNear:false}),true,'no height anywhere');
 assert.equal(isWaterCell({...c,h:.1}),false,'the 1 m DEM has a jetty there');assert.equal(isWaterCell({...c,h:.1,tier:1}),true,'a sea return of a coarser DEM');
});
test('the ray table is cut into layers every GPU takes, each row in one place',()=>{
 for(const max of [16384,8192,4096,2048]){const {per,layers}=tableLayers(8640,max);assert.ok(per<=max&&per*layers>=8640,String(max));
  for(const [a,b] of [[0,1440],[1440,8640],[4000,4600],[per-1,Math.min(8640,per+1)]]){let next=a;
   for(const [l,r,n,o] of rowPieces(a,b,per)){assert.ok(n>0&&r+n<=per&&l<layers);assert.equal(l*per+r,next);assert.equal(o,next-a);next+=n}assert.equal(next,b)}}
 assert.equal(tableLayers(8640,16384).layers,1);
});
test('averaging the heights keeps the mean of each block',()=>{
 const a=Float32Array.from({length:64},(_,i)=>i),w=widen(a,8,4);assert.equal(w.length,4);assert.equal(w[0],13.5);assert.equal(widen(w,2,2)[0],31.5);
});
