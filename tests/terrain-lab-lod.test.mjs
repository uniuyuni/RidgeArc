import test from 'node:test';
import assert from 'node:assert/strict';
import {simplifiedIndices,pairedMeshLevels} from '../public/terrain-lab-lod.mjs';
import {triangleIndices} from '../public/terrain-lab-mesh.mjs';
function area(idx,n){let sum=0;for(let i=0;i<idx.length;i+=3){const [a,b,c]=idx.subarray(i,i+3),x=a%n,y=Math.floor(a/n),u=b%n-x,v=Math.floor(b/n)-y,w=c%n-x,z=Math.floor(c/n)-y;sum+=Math.abs(u*z-v*w)/2}return sum}
test('real triangle reduction with exact patch perimeter and full planar coverage',()=>{
 const n=65,h=new Float32Array(n*n),s=new Uint8Array(n*n).fill(1),a=simplifiedIndices(h,s,n,4),b=simplifiedIndices(h,s,n,16);
 assert.ok(b.length<a.length&&a.length<(n-1)**2*6);assert.equal(area(a,n),64**2);assert.equal(area(b,n),64**2);
 for(const idx of [a,b]){const set=new Set(idx);for(let i=0;i<n;i++)for(const k of [i,i*n,i*n+n-1,(n-1)*n+i])assert.ok(set.has(k))}
});
test('holes and clipped cells never covered by coarse triangles',()=>{
 const n=33,h=new Float32Array(n*n),s=new Uint8Array(n*n).fill(1);h[9*n+9]=NaN;
 const include=(x,y)=>!(x>=20&&x<25&&y>=20&&y<25),base=triangleIndices(h,n,include),coarse=simplifiedIndices(h,s,n,4,include);
 assert.equal(area(coarse,n),area(base,n));assert.ok([...coarse].every(i=>Number.isFinite(h[i])));
});
test('mixed land/water block keeps all native triangles',()=>{
 const n=17,h=new Float32Array(n*n),s=new Uint8Array(n*n).fill(1);s[8*n+8]=6;
 assert.deepEqual([...simplifiedIndices(h,s,n,16)],[...triangleIndices(h,n)]);
});

test('isolated sub-block peaks and trenches retain their native vertices',()=>{
 const n=17,s=new Uint8Array(n*n).fill(1);
 for(const z of [20,-20]){
  const h=new Float32Array(n*n),peak=5*n+7;h[peak]=z;
  const idx=simplifiedIndices(h,s,n,16);
  assert.equal(area(idx,n),16**2);
  assert.ok(idx.includes(peak));
 }
});
test('steep affine slopes still simplify without losing planar coverage',()=>{
 const n=65,h=Float32Array.from({length:n*n},(_,i)=>3*(i%n)-2*Math.floor(i/n)),s=new Uint8Array(n*n).fill(1);
 const idx=simplifiedIndices(h,s,n,16);
 assert.ok(idx.length<(n-1)**2*6);assert.equal(area(idx,n),64**2);
});

test('relief rejection refines locally instead of inverting fixture LOD levels',()=>{
 const n=257,h=Float32Array.from({length:n*n},(_,i)=>{
  const x=i%n-128,y=Math.floor(i/n)-128;
  return 2+12*Math.exp(-((x-65)**2+(y-30)**2)/150);
 }),s=new Uint8Array(n*n).fill(1);
 const protect=(x,y,k)=>x<=148&&x+k>=108&&y<=148&&y+k>=108;
 const a=simplifiedIndices(h,s,n,4,undefined,protect),b=simplifiedIndices(h,s,n,16,undefined,protect);
 assert.ok(b.length<a.length);assert.equal(area(b,n),256**2);
});

test('simplified grid retains valid alternate triangles in incomplete cells',()=>{
 const n=5,h=new Float32Array(n*n).fill(1),s=new Uint8Array(n*n).fill(1);h[1]=NaN;
 const native=triangleIndices(h,n),lod=simplifiedIndices(h,s,n,4);
 assert.deepEqual([...lod],[...native]);
 assert.ok([...lod].every(i=>Number.isFinite(h[i])));
});

test('manual LOD reduces rough real-like terrain despite strict relief rejection',()=>{
 const n=65,h=Float32Array.from({length:n*n},(_,i)=>((i%n)%2)*7+(Math.floor(i/n)%2)*11),s=new Uint8Array(n*n).fill(1);
 const full=triangleIndices(h,n),guarded=simplifiedIndices(h,s,n,16),manual4=simplifiedIndices(h,s,n,4,undefined,undefined,null,{preserveRelief:false}),manual16=simplifiedIndices(h,s,n,16,undefined,undefined,null,{preserveRelief:false});
 assert.equal(guarded.length,full.length);
 assert.ok(manual16.length<manual4.length&&manual4.length<full.length);
 assert.equal(area(manual16,n),64**2);
});
test('manual coarse blocks subdivide around holes and protected cells',()=>{
 const n=33,h=new Float32Array(n*n),s=new Uint8Array(n*n).fill(1);h[9*n+9]=NaN;s[17*n+17]=6;
 const include=(x,y)=>!(x>=20&&x<25&&y>=20&&y<25),protect=(x,y,k)=>x<=2&&x+k>=2&&y<=2&&y+k>=2;
 const full=triangleIndices(h,n,include),coarse=simplifiedIndices(h,s,n,16,include,protect,null,{preserveRelief:false});
 assert.equal(area(coarse,n),area(full,n));assert.ok(coarse.length<full.length);assert.ok([...coarse].every(i=>Number.isFinite(h[i])));assert.ok(coarse.includes(2*n+2));
});

test('identical base/refined coverage shares topology and survives one transfer',()=>{
 const n=17,h=new Float32Array(n*n),s=new Uint8Array(n*n).fill(5),q=pairedMeshLevels(h,s,n,()=>true,()=>true,null,{},triangleIndices);
 assert.equal(q.indices,q.refinedIndices);assert.equal(q.levels,q.refinedLevels);
 const a=structuredClone(q,{transfer:[...new Set([q.indices.buffer,q.refinedIndices.buffer,...Object.values(q.levels).map(v=>v.buffer)])]});
 assert.equal(a.indices,a.refinedIndices);assert.equal(a.levels,a.refinedLevels);assert.ok(a.indices.length>0);
});
test('different coverage never shares an incompatible triangle buffer',()=>{
 const n=17,h=new Float32Array(n*n),s=new Uint8Array(n*n).fill(5),q=pairedMeshLevels(h,s,n,()=>true,(x,y)=>x>=8,null,{},triangleIndices);
 assert.notEqual(q.indices,q.refinedIndices);assert.equal(area(q.refinedIndices,n),128);assert.equal(area(q.levels[4],n),256);
});
test('coarser grid levels are built only when asked for',async()=>{
 const {meshLevels,pairedMeshLevels}=await import('../public/terrain-lab-lod.mjs');
 const {triangleIndices}=await import('../public/terrain-lab-mesh.mjs');
 const n=33,h=Float32Array.from({length:n*n},(_,i)=>(i%n)+Math.floor(i/n)),s=new Uint8Array(n*n).fill(1);
 assert.deepEqual(Object.keys(meshLevels(h,s,n)),['4','16']);
 assert.deepEqual(Object.keys(meshLevels(h,s,n,undefined,undefined,null,{steps:[]})),[]);
 assert.deepEqual(Object.keys(meshLevels(h,s,n,undefined,undefined,null,{steps:[16]})),['16']);
 const p=pairedMeshLevels(h,s,n,()=>true,(x,y)=>x>4,null,{steps:[]},triangleIndices);
 assert.deepEqual(Object.keys(p.levels),[]);assert.deepEqual(Object.keys(p.refinedLevels),[]);assert.ok(p.indices.length>p.refinedIndices.length);
});
