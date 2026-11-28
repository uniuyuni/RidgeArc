import {DEG,R,decodeElevation} from './core.mjs';
import {isWaterPixel} from './coast-surface.mjs';
export const OBSERVER={lat:36.81668,lon:137.03949},SUBJECT={lat:36.81457,lon:137.04533};
export const Z=17,SIZE=1025;
export function pixelXY(lat,lon,z=Z){
 const n=256*2**z;return [(lon+180)/360*n-.5,(1-Math.asinh(Math.tan(lat*DEG))/Math.PI)/2*n-.5];
}
export function pixelLatLon(x,y,z=Z){
 const n=256*2**z;return [Math.atan(Math.sinh(Math.PI*(1-2*(y+.5)/n)))/DEG,(x+.5)/n*360-180];
}
export function region(size=SIZE,fixture=false){
 const [x,y]=pixelXY(fixture?OBSERVER.lat:(OBSERVER.lat+SUBJECT.lat)/2,fixture?OBSERVER.lon:(OBSERVER.lon+SUBJECT.lon)/2);
 return {x:Math.floor(x)-(size-1)/2,y:Math.floor(y)-(size-1)/2,size,z:Z};
}
const plans=[['dem1a_png',17,1],['dem5a_png',15,2],['dem5b_png',15,3],['dem5c_png',15,4],['dem_png',14,5],['pale',14,6]];
// Read each native pixel exactly at z17. Coarser data is explicit nearest
// source fallback, not new detail; no radial resampling or mesh decimation.
export async function loadGrid(r,fetchTile,progress=()=>{}){
 const n=r.size,N=n*n,heights=new Float32Array(N),sources=new Uint8Array(N);
 heights.fill(NaN);
 for(const [id,z,code] of plans){
  const scale=2**(r.z-z),jobs=new Map();
  for(let y=0;y<n;y++)for(let x=0;x<n;x++){
   const i=y*n+x;
   if(code===6?Number.isFinite(heights[i])&&Math.abs(heights[i])>.25:sources[i])continue;
   const px=Math.floor((r.x+x+.5)/scale),py=Math.floor((r.y+y+.5)/scale);
   const key=id+'/'+z+'/'+Math.floor(px/256)+'/'+Math.floor(py/256);
   let job=jobs.get(key);if(!job){job=[];jobs.set(key,job)}
   job.push(i,((py%256)*256+px%256)*4);
  }
  let done=0;const queue=[...jobs],total=queue.length;
  await Promise.all(Array.from({length:4},async()=>{
   while(queue.length){
    const [key,items]=queue.pop(),a=await fetchTile(key);
    if(a)for(let j=0;j<items.length;j+=2){
     const i=items[j],p=items[j+1];
     if(code===6){if(isWaterPixel(a,p)){if(!Number.isFinite(heights[i])){heights[i]=0;sources[i]=6}}}
     else {const h=decodeElevation(a[p],a[p+1],a[p+2]);if(h!==null){heights[i]=h;sources[i]=code}}
    }
    progress(id,++done,total);
   }
  }));
 }
 return {heights,sources};
}
export function triangleIndices(heights,n,include=()=>true){
 const idx=new Uint32Array((n-1)*(n-1)*6);let count=0;
 const add=(a,b,c)=>{if(Number.isFinite(heights[a])&&Number.isFinite(heights[b])&&Number.isFinite(heights[c])){idx[count++]=a;idx[count++]=b;idx[count++]=c}};
 for(let y=0;y<n-1;y++)for(let x=0;x<n-1;x++){
  if(!include(x,y))continue;
  const a=y*n+x,b=a+1,c=a+n,d=c+1;add(a,c,b);add(b,c,d);
 }
 return idx.subarray(0,count);
}
export function groundAt(r,h,lat,lon){
 const [px,py]=pixelXY(lat,lon,r.z),x=px-r.x,y=py-r.y,i=Math.floor(x),j=Math.floor(y);
 if(i<0||j<0||i>=r.size-1||j>=r.size-1)return null;
 const u=x-i,v=y-j,a=j*r.size+i,b=a+1,c=a+r.size,d=c+1;
 const samples=u+v<=1?[[a,1-u-v],[b,u],[c,v]]:[[b,1-v],[c,1-u],[d,u+v-1]];
 let out=0;for(const [k,w] of samples){if(w<=1e-10)continue;if(!Number.isFinite(h[k]))return null;out+=h[k]*w}return out;
}
// Spherical Earth, consistent radius with FIELD. Local ENU origin at
// observer sea level. Vertices remain fixed as camera height changes.
export function buildMesh(r,heights,sources,observer=OBSERVER,include=()=>true){
 const n=r.size,positions=new Float32Array(n*n*3),materials=new Uint8Array(n*n),counts=Array(7).fill(0);
 const lat0=observer.lat*DEG,lon0=observer.lon*DEG,sp=Math.sin(lat0),cp=Math.cos(lat0);
 const longitudes=Array.from({length:n},(_,x)=>{const [,lon]=pixelLatLon(r.x+x,r.y,r.z),d=lon*DEG-lon0;return [Math.sin(d),Math.cos(d)]});
 for(let y=0;y<n;y++){
  const [lat]=pixelLatLon(r.x,r.y+y,r.z),p=lat*DEG,s=Math.sin(p),c=Math.cos(p);
  for(let x=0;x<n;x++){
   const i=y*n+x,h=heights[i],k=i*3,code=sources[i];counts[code]++;materials[i]=code===6?1:0;
   if(!Number.isFinite(h))continue;
   const radius=R+h,[sl,cl]=longitudes[x];
   positions[k]=radius*c*sl;positions[k+1]=radius*(cp*s-sp*c*cl);positions[k+2]=radius*(sp*s+cp*c*cl)-R;
  }
 }
 return {positions,materials,indices:triangleIndices(heights,n,include),counts,ground:groundAt(r,heights,observer.lat,observer.lon),region:r};
}
export function fixtureGrid(r){
 const heights=new Float32Array(r.size*r.size),sources=new Uint8Array(heights.length).fill(1);
 const [ox,oy]=pixelXY(OBSERVER.lat,OBSERVER.lon,r.z);
 for(let y=0;y<r.size;y++)for(let x=0;x<r.size;x++){
  const dx=r.x+x-ox,dy=r.y+y-oy;
  heights[y*r.size+x]=2+12*Math.exp(-((dx-65)**2+(dy-30)**2)/150);
 }
 return {heights,sources};
}
