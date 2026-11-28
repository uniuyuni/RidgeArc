import test from 'node:test';
import assert from 'node:assert/strict';
import {isWaterPixel,isMappedWaterPixel,duplicateWaterSlopes,waterRanges,seaDistance,firstSurface,surfaceAt,blendSurface,surfaceColor} from '../public/coast-surface.mjs';
import {projectTerrainRay,R} from '../public/core.mjs';
test('water needs a positive map-color match, not missing DEM',()=>{
 assert.equal(isWaterPixel([190,210,255,255],0),true);
 for(const p of [null,[128,0,0,255],[255,255,255,255],[190,210,255,0]])assert.equal(isWaterPixel(p,0),false);
 assert.deepEqual(waterRanges([10,20,30,40,50,60],[true,true,false,true,false,true]),[[10,20]]);
});
test('curved sea intersection stops at the geometric horizon',()=>{
 const eye=2,d=seaDistance(-.01,eye);
 assert.ok(Math.abs(d-200)<1);
 assert.equal(seaDistance(0,eye),null);
 assert.equal(seaDistance(-.0001,eye),null);
 const tangent=Math.sqrt(2*eye/R);
 assert.ok(Math.abs(seaDistance(-tangent*1.000001,eye)-Math.sqrt(2*eye*R))<10);
});
test('initial and internal DEM gaps do not invent continuous surfaces',()=>{
 const p=projectTerrainRay([10,20,30,40],[NaN,0,NaN,20],0,2,true);
 assert.equal(firstSurface(p,-.2),null);
 assert.equal(firstSurface(p,0),null);
 assert.ok(p.angle>20);
});
test('water render uses a mapped interval and nearer known land wins',()=>{
 const empty={segments:[],water:[[50,1000]]};
 assert.equal(surfaceAt(empty,-.01,2).kind,'water');
 assert.equal(surfaceAt(empty,-.1,2),null);
 const land=projectTerrainRay([10,20,30],[0,0,0],0,2,true);
 land.water=[[50,1000]];
 assert.equal(surfaceAt(land,-.1,2).kind,'land');
});
test('disjoint near and far surfaces are never averaged',()=>{
 const a={kind:'land',distance:300},b={kind:'land',distance:50000};
 assert.equal(blendSurface(a,b,.25),a);assert.equal(blendSurface(a,b,.75),b);
 assert.equal(blendSurface(a,null,.75),null);
 assert.notDeepEqual(surfaceColor(a),surfaceColor({kind:'water',distance:300}));
});

test('enclosed annotation may recover water, never a coast or missing tile',()=>{
 const a=new Uint8ClampedArray(256*256*4),center=(128*256+128)*4;
 for(const d of [-257,-256,-255,-1,0,1,255,256,257])a.set([190,210,255,255],center+d*4);
 a.set([80,80,80,255],center);
 assert.equal(isMappedWaterPixel(a,center),true);
 for(const d of [-257,-256,-255])a.set([255,255,255,255],center+d*4);
 assert.equal(isMappedWaterPixel(a,center),false);
 assert.equal(isMappedWaterPixel(null,center),false);
});
test('mapped water wins over near-zero duplicate DEM but not raised rock',()=>{
 const ds=[20,50,100,200,400,800,1600,3200],eye=1.6;
 const p=projectTerrainRay(ds,ds.map(()=>.15),0,eye,true);p.water=[[20,3200]];
 const slope=-.01;assert.ok(firstSurface(p,slope)<seaDistance(slope,eye));
 assert.equal(surfaceAt(p,slope,eye).kind,'water');
 assert.ok(p.segments.some(s=>duplicateWaterSlopes(p,s,eye).length));
 const rock=projectTerrainRay(ds,ds.map(()=>.8),0,eye,true);rock.water=p.water;
 assert.equal(surfaceAt(rock,slope,eye).kind,'land');
 assert.ok(rock.segments.slice(1).every(s=>duplicateWaterSlopes(rock,s,eye).length===0));
 assert.equal(surfaceAt({...p,water:[]},slope,eye).kind,'land');
});
