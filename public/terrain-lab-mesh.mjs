import {DEG,R,decodeElevation} from './core.mjs';
import {waterVertex,waterGaps} from './terrain-lab-water.mjs';
import {isMappedWaterPixel,SEA_LEVEL_TOLERANCE} from './coast-surface.mjs';
export const OBSERVER={lat:36.81668,lon:137.03949},SUBJECT={lat:36.81457,lon:137.04533};
export const Z=17,SIZE=1025;
export function pixelXY(lat,lon,z=Z){
 const n=256*2**z;return [(lon+180)/360*n-.5,(1-Math.asinh(Math.tan(lat*DEG))/Math.PI)/2*n-.5];
}
export function pixelLatLon(x,y,z=Z){
 const n=256*2**z;return [Math.atan(Math.sinh(Math.PI*(1-2*(y+.5)/n)))/DEG,(x+.5)/n*360-180];
}
export function region(size=SIZE,fixture=false,observer=OBSERVER,subject=SUBJECT){
 const center=fixture||!subject?observer:{lat:(observer.lat+subject.lat)/2,lon:(observer.lon+subject.lon)/2};
 const around=p=>{const [x,y]=pixelXY(p.lat,p.lon);return {x:Math.floor(x)-(size-1)/2,y:Math.floor(y)-(size-1)/2,size,z:Z}};
 const preferred=around(center);
 // Keep the existing shared near grid only when both locations fit and
 // the observer retains the protected near-camera neighborhood.
 if(fixture||!subject)return preferred;
 const margin=Math.min(20,Math.floor((size-1)/4));
 const inside=(p,pad)=>{const [x,y]=pixelXY(p.lat,p.lon);return x>=preferred.x+pad&&x<preferred.x+size-1-pad&&y>=preferred.y+pad&&y<preferred.y+size-1-pad};
 return inside(observer,margin)&&inside(subject,0)?preferred:around(observer);
}
// Use lower DEM zooms before map-derived water fallback.
const plans=[['dem1a_png',17,1],['dem5a_png',15,2],['dem5b_png',15,3],['dem5c_png',15,4],['dem_png',14,5],['dem_png',13,5],['dem_png',12,5],['dem_png',11,5],['pale',14,6]];
// Native 1m samples stay exact. A coarse sample may be interpolated
// from all four known neighbors, or within a surviving triangle.
// Otherwise retain only the existing nearest-neighbor fallback.
export async function loadGrid(r,fetchTile,progress=()=>{}){
 const n=r.size,N=n*n,heights=new Float32Array(N),sources=new Uint8Array(N),flags=new Uint8Array(N),sampleInfo=new Uint8Array(N);
 heights.fill(NaN);
 const eligible=(i,code)=>code===6?(!Number.isFinite(heights[i])||Math.abs(heights[i])<=.25):!sources[i];
 const mod256=v=>((v%256)+256)%256;
 for(const [id,z,code] of plans){
  const scale=2**(r.z-z),interpolate=code>1&&code<6,keys=new Set(),tiles=new Map();
  if(!sources.some((_,i)=>eligible(i,code)))continue;
  const axis=(origin)=>Array.from({length:n},(_,i)=>{
   const p=(origin+i+.5)/scale-.5,lo=Math.floor(p),near=Math.floor(p+.5);
   return {lo,near,f:p-lo};
  });
  const xs=axis(r.x),ys=axis(r.y);
  const key=(px,py)=>id+'/'+z+'/'+Math.floor(px/256)+'/'+Math.floor(py/256);
  // Bounding rectangle needs at most a one-pixel coarse halo. Batch by
  // tile, rather than retaining per-pixel arrays for a million samples.
  const minX=interpolate?xs[0].lo:xs[0].near,maxX=interpolate?xs[n-1].lo+1:xs[n-1].near;
  const minY=interpolate?ys[0].lo:ys[0].near,maxY=interpolate?ys[n-1].lo+1:ys[n-1].near;
  for(let ty=Math.floor(minY/256);ty<=Math.floor(maxY/256);ty++)for(let tx=Math.floor(minX/256);tx<=Math.floor(maxX/256);tx++)keys.add(id+'/'+z+'/'+tx+'/'+ty);
  const queue=[...keys],total=queue.length;let done=0;
  await Promise.all(Array.from({length:4},async()=>{while(queue.length){const k=queue.pop();tiles.set(k,await fetchTile(k));progress(id,++done,total)}}));
  const sample=(px,py)=>{const a=tiles.get(key(px,py)),i=(mod256(py)*256+mod256(px))*4;return a?decodeElevation(a[i],a[i+1],a[i+2]):null};
  for(let y=0;y<n;y++)for(let x=0;x<n;x++){
   const i=y*n+x;if(!eligible(i,code))continue;
   const a=xs[x],b=ys[y];
   if(code===6){const t=tiles.get(key(a.near,b.near)),p=(mod256(b.near)*256+mod256(a.near))*4;if(t&&isMappedWaterPixel(t,p)){heights[i]=0;sources[i]=6;flags[i]=0;sampleInfo[i]=z}continue}
   let h=sample(a.near,b.near),method=0;
   if(interpolate){
    const v=[sample(a.lo,b.lo),sample(a.lo+1,b.lo),sample(a.lo,b.lo+1),sample(a.lo+1,b.lo+1)],u=a.f,y=b.f;
    if(v.every(q=>q!==null)){h=(v[0]*(1-u)+v[1]*u)*(1-y)+(v[2]*(1-u)+v[3]*u)*y;flags[i]=8}
    else{
     // Prefer a surviving triangle to nearest-neighbor sampling. If no
     // triangle contains the point, preserve the existing nearest fallback.
     const alt=v[0]!==null&&v[3]!==null&&((v[1]===null)!==(v[2]===null));
     const st=alt?(u<=y?[[0,1-y],[2,y-u],[3,u]]:[[0,1-u],[3,y],[1,u-y]]):u+y<=1?[[0,1-u-y],[1,u],[2,y]]:[[1,1-y],[2,1-u],[3,u+y-1]];
     if(st.every(([j])=>v[j]!==null)){h=st.reduce((sum,[j,k])=>sum+v[j]*k,0);flags[i]=8;method=64}
    }
   }
   if(h===null)continue;
   heights[i]=h;sources[i]=code;sampleInfo[i]=z|method;
  }
 }
 return {heights,sources,flags,sampleInfo};
}
// If the default diagonal contains a missing sample, the opposite
// diagonal can still represent a triangle of three known samples.
export function alternateCellDiagonal(h,a,b,c,d){
 return Number.isFinite(h[a])&&Number.isFinite(h[d])&&(Number.isFinite(h[b])!==Number.isFinite(h[c]));
}
export function triangleIndices(heights,n,include=()=>true){
 const idx=new Uint32Array((n-1)*(n-1)*6);let count=0;
 const add=(a,b,c)=>{if(Number.isFinite(heights[a])&&Number.isFinite(heights[b])&&Number.isFinite(heights[c])){idx[count++]=a;idx[count++]=b;idx[count++]=c}};
 for(let y=0;y<n-1;y++)for(let x=0;x<n-1;x++){
  if(!include(x,y))continue;
  const a=y*n+x,b=a+1,c=a+n,d=c+1;if(alternateCellDiagonal(heights,a,b,c,d)){add(a,c,d);add(a,d,b)}else{add(a,c,b);add(b,c,d)}
 }
 return idx.subarray(0,count);
}
export function groundAt(r,h,lat,lon){
 const [px,py]=pixelXY(lat,lon,r.z),x=px-r.x,y=py-r.y,i=Math.floor(x),j=Math.floor(y);
 if(i<0||j<0||i>=r.size-1||j>=r.size-1)return null;
 const u=x-i,v=y-j,a=j*r.size+i,b=a+1,c=a+r.size,d=c+1;
 const samples=alternateCellDiagonal(h,a,b,c,d)?(u<=v?[[a,1-v],[c,v-u],[d,u]]:[[a,1-u],[d,v],[b,u-v]]):u+v<=1?[[a,1-u-v],[b,u],[c,v]]:[[b,1-v],[c,1-u],[d,u+v-1]];
 let out=0;for(const [k,w] of samples){if(w<=1e-10)continue;if(!Number.isFinite(h[k]))return null;out+=h[k]*w}return out;
}
// Spherical Earth, consistent radius with FIELD. Local ENU origin at
// observer sea level. Vertices remain fixed as camera height changes.
export function buildMesh(r,heights,sources,observer=OBSERVER,include=()=>true,flags=null,sampleInfo=null){
 const n=r.size,positions=new Float32Array(n*n*3),materials=new Uint8Array(n*n),counts=Array(7).fill(0);
 const lat0=observer.lat*DEG,lon0=observer.lon*DEG,sp=Math.sin(lat0),cp=Math.cos(lat0);
 const longitudes=Array.from({length:n},(_,x)=>{const [,lon]=pixelLatLon(r.x+x,r.y,r.z),d=lon*DEG-lon0;return [Math.sin(d),Math.cos(d)]});
 for(let y=0;y<n;y++){
  const [lat]=pixelLatLon(r.x,r.y+y,r.z),p=lat*DEG,s=Math.sin(p),c=Math.cos(p);
  for(let x=0;x<n;x++){
   const i=y*n+x,h=heights[i],k=i*3,code=sources[i];counts[code]++;materials[i]=waterVertex(code,flags?.[i])?1:0;
   if(!Number.isFinite(h))continue;
   const radius=R+h,[sl,cl]=longitudes[x];
   positions[k]=radius*c*sl;positions[k+1]=radius*(cp*s-sp*c*cl);positions[k+2]=radius*(sp*s+cp*c*cl)-R;
  }
 }
 const provenance=Uint8Array.from(sources,(s,i)=>s|(flags?.[i]??0));
 return {positions,materials,provenance,waterGap:waterGaps(heights,n,i=>materials[i]===1),sampleInfo:sampleInfo?.slice()??null,indices:triangleIndices(heights,n,include),counts,ground:groundAt(r,heights,observer.lat,observer.lon),region:r};
}
export function fixtureGrid(r,observer=OBSERVER){
 const heights=new Float32Array(r.size*r.size),sources=new Uint8Array(heights.length).fill(1);
 const [ox,oy]=pixelXY(observer.lat,observer.lon,r.z);
 for(let y=0;y<r.size;y++)for(let x=0;x<r.size;x++){
  const dx=r.x+x-ox,dy=r.y+y-oy;
  heights[y*r.size+x]=2+12*Math.exp(-((dx-65)**2+(dy-30)**2)/150);
 }
 return {heights,sources};
}
