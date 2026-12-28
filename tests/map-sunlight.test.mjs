import test from 'node:test';
import assert from 'node:assert/strict';
import {encodeTile,planLevels,levelTiles,sunOver,sunlightAt,shadeCPU,brightness,VEIL_ALPHA,SEA} from '../public/map-sunlight-core.mjs';

// Everywhere the height a function of (east, north) metres from the centre.
const view={lat:35.6,lon:139.2,zoom:12,w:400,h:400},DEG=Math.PI/180,k=6371000*Math.cos(view.lat*DEG);
function world(height,sun,v=view){
 const levels=planLevels(v,sun),tiles=new Map();let top=0;
 for(const l of levels)for(const key of levelTiles(l)){if(tiles.has(key))continue;const [,x,y]=key.split('/').map(Number),t=new Uint16Array(65536);
  for(let j=0;j<256;j++)for(let i=0;i<256;i++){const h=height(((x-l.x0)*256+i+.5-l.cx)/l.S*k,-((y-l.y0)*256+j+.5-l.cy)/l.S*k);t[j*256+i]=h===null?SEA:Math.round((Math.max(h,-500)+600)*10)+2;if(h>top)top=h}
  tiles.set(key,t)}
 return {view:v,sun,levels,tiles,top};
}
const south=alt=>({az:180,alt,geo:alt,radius:.27,azX:0,altX:0,azY:0,altY:0});
const at=(scene,e,n)=>sunlightAt(e/k,n/k,scene);

test('DEM pixels: height, sea and the highest point',()=>{
 const rgba=new Uint8ClampedArray(262144);for(let i=0;i<65536;i++)rgba[i*4+3]=255;
 rgba.set([5,195,0],0);rgba.set([128,0,0],4);rgba.set([255,255,156],8); // 3776.00 m, no value, -1.00 m
 const {heights,top}=encodeTile(rgba);
 assert.equal((heights[0]-2)/10-600,3776);assert.equal(heights[1],SEA);assert.equal((heights[2]-2)/10-600,-1);assert.equal(top,3776);
});
test('a 500 m ridge to the south, sun 10 deg up: shadow ends where the ridge stops hiding the sun',()=>{
 const scene=world((e,n)=>Math.abs(n+4000)<60?500:0,south(10)),edge=500/Math.tan(10*DEG); // 2836 m
 assert.ok(at(scene,0,-4000+edge-150).visible===0);assert.ok(at(scene,0,-4000+edge+200).visible===1);
 assert.equal(at(scene,0,-4600).visible,1,'the sunny side');
 const mid=at(scene,0,-4000+edge+20).visible;assert.ok(mid>=0&&mid<=1);
});
test('a slope away from the sun is dark, one toward it brighter than flat ground',()=>{
 const sun=south(20),up=world((e,n)=>1500+n*.5,sun),down=world((e,n)=>1500-n*.5,sun),flat=world(()=>100,sun);
 const b=s=>{const r=at(s,0,0);return brightness(r.visible,r.incidence)};
 assert.equal(b(down),0,'falls to the north');assert.ok(b(up)>b(flat)&&b(flat)>.3);
});
test('sea is ground at 0 m; a tile that is not loaded is left out of the picture',()=>{
 const scene=world(()=>null,south(20)),r=at(scene,0,0);assert.ok(r.visible===1&&Math.abs(r.incidence-Math.sin(20*DEG))<1e-6);
 scene.tiles.clear();assert.equal(at(scene,0,0),null);
 assert.ok(shadeCPU(scene,40).data.every(v=>v===0));
});
test('sunlit flat ground stays apart from shadow with the sun 2 deg up',()=>{
 const p=shadeCPU(world(()=>0,south(2)),100);assert.ok(p.data[3]<VEIL_ALPHA*255*.8);
});
test('grids: fine tiles over the map, coarse ones only toward the sun and as far as a summit reaches',()=>{
 const sun=sunOver(view,'2026-12-22',955),[fine,mid,far]=planLevels(view,sun); // south-west, 6 deg
 assert.deepEqual([fine.z,mid.z,far.z],[14,12,10]);assert.ok(fine.nx*fine.ny<=140);
 assert.ok(far.cx>far.nx*128&&far.cy<far.ny*128,'more ground to the south-west');
 const noon=planLevels(view,sunOver(view,'2026-06-21',720));assert.ok(noon[2].nx*noon[2].ny<=far.nx*far.ny);
 assert.ok(planLevels({...view,zoom:9,w:1600,h:1000},sun)[0].z===10);
});
