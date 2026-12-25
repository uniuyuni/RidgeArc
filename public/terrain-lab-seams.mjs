import {encodeWaterGap} from './terrain-lab-water.mjs';
import {triangleIndices,groundAt,pixelXY} from './terrain-lab-mesh.mjs';
import {meshLevels} from './terrain-lab-lod.mjs';
// A bounded, cartographic repair, not a general ocean fill. Only holes
// completely surrounded by classified water qualify. Known land, missing
// tile edges, and components exceeding the size limit are not filled.
export function enclosedWater(heights,sources,n,maxSpan=64,flags=null){
 const seen=new Uint8Array(n*n),queue=new Int32Array(n*n);let filled=0;
 const candidate=i=>sources[i]!==6&&(!Number.isFinite(heights[i])||Math.abs(heights[i])<=.25);
 for(let i=0;i<queue.length;i++){
  if(seen[i]||!candidate(i))continue;
  let head=0,tail=1,ok=true,minX=n,maxX=0,minY=n,maxY=0;queue[0]=i;seen[i]=1;
  while(head<tail){
   const k=queue[head++],x=k%n,y=Math.floor(k/n);
   minX=Math.min(minX,x);maxX=Math.max(maxX,x);minY=Math.min(minY,y);maxY=Math.max(maxY,y);
   if(x===0||y===0||x===n-1||y===n-1){ok=false}
   // Eight-connected candidate regions; even a diagonal land contact vetoes repair.
   for(let dy=-1;dy<=1;dy++)for(let dx=-1;dx<=1;dx++){
    if((!dx&&!dy)||x+dx<0||x+dx>=n||y+dy<0||y+dy>=n)continue;
    const q=k+dy*n+dx;
    if(sources[q]===6)continue;
    if(!candidate(q)){ok=false;continue}
    if(!seen[q]){seen[q]=1;queue[tail++]=q}
   }
  }
  if(ok&&maxX-minX+1<=maxSpan&&maxY-minY+1<=maxSpan){
   for(let j=0;j<tail;j++){const k=queue[j];heights[k]=0;sources[k]=6;if(flags)flags[k]=16}filled+=tail;
  }
 }
 return filled;
}
// Choose a coarse-cell-aligned rectangle fully inside the high-res domain.
// The fine interior is one narrow strip inside that rectangle. This leaves
// neighboring detail regions disjoint even when their original edges touch.
export function stitchPlan(r,z=12){
 const k=2**(r.z-z),low=v=>Math.ceil((v+.5)/k-.5),high=v=>Math.floor((v+r.size-.5)/k-.5);
 const x0=low(r.x),x1=high(r.x),y0=low(r.y),y1=high(r.y);
 const start=(v,a)=>Math.ceil((a+.5)*k-.5-v),end=(v,a)=>Math.floor((a+.5)*k-.5-v);
 const ix0=start(r.x,x0),ix1=end(r.x,x1),iy0=start(r.y,y0),iy1=end(r.y,y1);
 if(x1<=x0||y1<=y0||ix1<=ix0||iy1<=iy0)return null;
 return {z,x0,x1,y0,y1,ix0,ix1,iy0,iy1};
}
export function innerCells(p){return (x,y)=>x>=p.ix0&&x<p.ix1&&y>=p.iy0&&y<p.iy1}
export function outsideStitched(r,plans){
 return (x,y)=>!plans.some(p=>r.z===p.z&&r.x+x>=p.x0&&r.x+x<p.x1&&r.y+y>=p.y0&&r.y+y<p.y1);
}
// Lookup exactly the vertices already used by the base meshes, with
// deterministic selection at shared edges.
export function coarseLookup(patches){
 const map=new Map(patches.map(p=>[p.r.x+'/'+p.r.y,p]));
 return (x,y)=>{
  const ax=Math.floor(x/256)*256,ay=Math.floor(y/256)*256;
  for(const [px,py] of [[ax,ay],[ax-256,ay],[ax,ay-256],[ax-256,ay-256]]){
   const p=map.get(px+'/'+py);if(!p)continue;
   const i=(y-py)*p.r.size+x-px;
   if(x<px||y<py||x>=px+p.r.size||y>=py+p.r.size||!Number.isFinite(p.grid.heights[i]))continue;
   return {xyz:p.mesh.positions.subarray(i*3,i*3+3),height:p.grid.heights[i],sampleInfo:p.grid.sampleInfo?.[i]??0,material:p.mesh.materials[i],provenance:p.mesh.provenance?.[i]??p.grid.sources[i]};
  }
  return null;
 };
}
// Recover missing detail samples from the already loaded base DEM, not
// from a guessed height or the map-derived sea-level proxy. Interpolate
// only within a triangle of known DEM samples, matching the regular mesh
// diagonal. Keep all native detail values and record interpolated provenance.
// Query a known coarse triangle without acquiring new terrain.
export function baseHeightAt(px,py,lookup){
 const a=Math.floor(px),b=Math.floor(py),u=px-a,v=py-b;
 const samples=[[a,b],[a+1,b],[a,b+1],[a+1,b+1]].map(([xx,yy])=>lookup(xx,yy));
 const finite=q=>!!q&&Number.isFinite(q.height);
 const alt=finite(samples[0])&&finite(samples[3])&&finite(samples[1])!==finite(samples[2]);
 const stencil=alt?(u<=v?[[0,1-v],[2,v-u],[3,u]]:[[0,1-u],[3,v],[1,u-v]]):u+v<=1?[[0,1-u-v],[1,u],[2,v]]:[[1,1-v],[2,1-u],[3,u+v-1]];
 let h=0;
 for(const [id,weight] of stencil){
  if(weight<=1e-10)continue;
  const q=samples[id];if(!finite(q)||(q.provenance&7)!==5)return null;
  h+=q.height*weight;
 }
 return h;
}
export function recoverDetailFromBase(r,g,baseZ,lookup,{allowEmpty=false}={}){
 if(r.z<=baseZ||!allowEmpty&&!g.heights.some(Number.isFinite))return 0;
 const n=r.size,k=2**(baseZ-r.z);
 let recovered=0;
 for(let y=0;y<n;y++)for(let x=0;x<n;x++){
  const i=y*n+x;if(Number.isFinite(g.heights[i]))continue;
  const px=(r.x+x+.5)*k-.5,py=(r.y+y+.5)*k-.5;
  const h=baseHeightAt(px,py,lookup);
  if(h===null)continue;
  g.heights[i]=h;g.sources[i]=5;
  (g.flags??=new Uint8Array(g.heights.length))[i]=8;
  (g.sampleInfo??=new Uint8Array(g.heights.length))[i]=baseZ|32;
  recovered++;
 }
 return recovered;
}
// Retain unmodified original samples for location queries, even when the
// display grid has undergone a boundary correction. Fill only query holes
// for which a real base DEM interpolation was recovered.
export function recoveredLocationHeight(r,original,display,lat,lon){
 const raw=groundAt(r,original,lat,lon);
 if(raw!==null)return raw;
 if(original===display)return null;
 const [px,py]=pixelXY(lat,lon,r.z),x=Math.floor(px-r.x),y=Math.floor(py-r.y);
 if(x<0||y<0||x>=r.size-1||y>=r.size-1)return null;
 const a=y*r.size+x,ids=[a,a+1,a+r.size,a+r.size+1];
 const merged=ids.map(i=>Number.isFinite(original[i])?original[i]:display[i]);
 return groundAt({x:r.x+x,y:r.y+y,z:r.z,size:2},merged,lat,lon);
}
// Sample the actual stitched topology in its local Mercator grid. The
// height interpolation is a local approximation to the spherical mesh.
export function seamGroundAt(triangles,x,y){
 if(!triangles)return null;
 for(let j=0;j<triangles.length;j+=9){
  const ax=triangles[j],ay=triangles[j+1],bx=triangles[j+3],by=triangles[j+4],cx=triangles[j+6],cy=triangles[j+7];
  if(x<Math.min(ax,bx,cx)-1e-6||x>Math.max(ax,bx,cx)+1e-6||y<Math.min(ay,by,cy)-1e-6||y>Math.max(ay,by,cy)+1e-6)continue;
  const den=(by-cy)*(ax-cx)+(cx-bx)*(ay-cy);if(Math.abs(den)<1e-10)continue;
  const u=((by-cy)*(x-cx)+(cx-bx)*(y-cy))/den,v=((cy-ay)*(x-cx)+(ax-cx)*(y-cy))/den,z=1-u-v;
  if(u>=-1e-6&&v>=-1e-6&&z>=-1e-6){
   const h=u*triangles[j+2]+v*triangles[j+5]+z*triangles[j+8];if(Number.isFinite(h))return h;
  }
 }
 return null;
}
const chain=(x0,y0,x1,y1)=>{const n=Math.max(Math.abs(x1-x0),Math.abs(y1-y0)),a=[];for(let i=0;i<=n;i++)a.push([x0+Math.sign(x1-x0)*i,y0+Math.sign(y1-y0)*i]);return a};
// Connect two monotone chains with a zipper; both chains retain every
// sample. Their four corner connector edges are shared by adjacent sides.
export function stitchMesh(mesh,g,p,lookup,protect,captureGround=false,lodOptions){
 const n=mesh.region.size,include=innerCells(p),outer=[],ids=new Map(),triangles=[];
 function vertex(x,y){
  const key=x+'/'+y;if(ids.has(key))return ids.get(key);
  const v=lookup(x,y);if(!v){ids.set(key,-1);return -1}
  const i=n*n+outer.length;outer.push({...v,x,y});ids.set(key,i);return i;
 }
 function inside(x,y){const i=y*n+x;return Number.isFinite(g.heights[i])?i:-1}
 const add=(a,b,c)=>{if(a>=0&&b>=0&&c>=0&&a!==b&&b!==c&&c!==a)triangles.push(a,b,c)};
 const sides=[
  [[p.x0,p.y0,p.x0,p.y1],[p.ix0,p.iy0,p.ix0,p.iy1]],
  [[p.x0,p.y1,p.x1,p.y1],[p.ix0,p.iy1,p.ix1,p.iy1]],
  [[p.x1,p.y1,p.x1,p.y0],[p.ix1,p.iy1,p.ix1,p.iy0]],
  [[p.x1,p.y0,p.x0,p.y0],[p.ix1,p.iy0,p.ix0,p.iy0]]
 ];
 for(const [oc,ic] of sides){
  const a=chain(...oc).map(([x,y])=>vertex(x,y)),b=chain(...ic).map(([x,y])=>inside(x,y));
  let i=0,j=0;
  while(i<a.length-1||j<b.length-1){
   if(j===b.length-1||i<a.length-1&&(i+1)/(a.length-1)<=(j+1)/(b.length-1)){add(a[i],a[i+1],b[j]);i++}
   else{add(a[i],b[j+1],b[j]);j++}
  }
 }
 // Missing coarse vertices mean the seam cannot be trusted; fall back to
 // the previous experiment rather than cutting out a valid base surface.
 if([...ids.values()].some(i=>i<0))return null;
 const positions=new Float32Array(mesh.positions.length+outer.length*3),materials=new Uint8Array(mesh.materials.length+outer.length),provenance=new Uint8Array(mesh.materials.length+outer.length);
 const sampleInfo=mesh.sampleInfo?new Uint8Array(materials.length):null,waterGap=mesh.waterGap?new Uint8Array(materials.length):null;
 positions.set(mesh.positions);materials.set(mesh.materials);provenance.set(mesh.provenance??g.sources);if(sampleInfo)sampleInfo.set(mesh.sampleInfo);if(waterGap)waterGap.set(mesh.waterGap);
 outer.forEach((v,i)=>{positions.set(v.xyz,mesh.positions.length+i*3);materials[n*n+i]=v.material;provenance[n*n+i]=(v.provenance??0)|32;if(sampleInfo)sampleInfo[n*n+i]=v.sampleInfo??0;if(waterGap)waterGap[n*n+i]=v.material?0:encodeWaterGap(v.height)});
 const append=a=>{const out=new Uint32Array(a.length+triangles.length);out.set(a);out.set(triangles,a.length);return out};
 const levels=meshLevels(g.heights,g.sources,n,include,protect,g.flags,lodOptions);
 let seamGround=null;
 if(captureGround){
  const k=2**(mesh.region.z-p.z),r=mesh.region;
  seamGround=new Float32Array(triangles.length*3);
  triangles.forEach((id,j)=>{const q=id<n*n?[id%n,Math.floor(id/n),g.heights[id]]:((v)=>[(v.x+.5)*k-.5-r.x,(v.y+.5)*k-.5-r.y,v.height])(outer[id-n*n]);seamGround.set(q,j*3)});
 }
 return {...mesh,positions,materials,provenance,sampleInfo,waterGap,seamGround,indices:append(triangleIndices(g.heights,n,include)),levels:Object.fromEntries(Object.entries(levels).map(([k,a])=>[k,append(a)])),seamTriangles:triangles.length/3};
}
