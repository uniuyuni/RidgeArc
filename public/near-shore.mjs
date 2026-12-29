// The water's edge near the observer, for the GPU picture only (gl-terrain.mjs): never
// analysed or stored.
//
// The rays mark water with the z14 pale map (one pixel is about 8 m) and fill what the
// finer DEMs leave empty with the 10 m DEM. A few metres from the eye one such pixel spans
// tens of degrees, so a beach or a jetty was drawn as big blocks with upright edges. Here
// the edge comes from the finest DEM of the place (the sea is empty in it: jetties and rocks
// are in the 1 m DEM), as a share of water (0..1) smoothed over about one pixel of that
// DEM, which the GPU interpolates to a smooth line.
import {decodeElevation} from './core.mjs';
import {isMappedWaterPixel} from './coast-surface.mjs';
export const NEAR_HALF=400,CELL=1;
// Finest first; sigma: how far (m) its pixel steps are smoothed.
const TIERS=[{id:'dem1a_png',z:17,sigma:1.2},{id:'dem5a_png',z:15,sigma:4},{id:'dem5b_png',z:15,sigma:4},{id:'dem5c_png',z:15,sigma:4},{id:'dem_png',z:14,sigma:6}];
const DEG=Math.PI/180;
// Land in the finest DEM is land, except sea returns (within 0.25 m of 0, mapped as water)
// of the coarser ones. Empty there: water where the map has water within 2 pixels (its
// lettering and symbols cover some), unless the 10 m DEM stands clearly above the sea (a gap
// in the data); away from mapped water only where no DEM has a height.
export function isWaterCell({h,tier,coarse,mapped,mappedNear}){
 if(h!=null)return tier>0&&mapped&&Math.abs(h)<=.25;
 return coarse==null||mappedNear&&coarse<3;
}
// tiles(key): decoded RGBA of a tile, or null. Returns {n,half,water,rock}: per cell (row 0
// north) the share of water and how much a small rock or jetty in the sea it is (0..1).
export async function nearShore({lat,lon},tiles,half=NEAR_HALF){
 const n=Math.round(2*half/CELL),N=n*n,axis=z=>{const W=256*2**z,x=new Int32Array(n),y=new Int32Array(n);
  for(let i=0;i<n;i++){const m=-half+(i+.5)*CELL;x[i]=Math.floor(((lon+m/(111320*Math.cos(lat*DEG))+180)/360)*W);y[i]=Math.floor((1-Math.asinh(Math.tan((lat-m/111320)*DEG))/Math.PI)/2*W)}return {x,y}};
 const read=async(id,z)=>{const {x,y}=axis(z),x0=x[0]>>8,x1=x[n-1]>>8,y0=y[0]>>8,y1=y[n-1]>>8,w=x1-x0+1,all=await Promise.all(Array.from({length:w*(y1-y0+1)},(_,k)=>tiles(id+'/'+z+'/'+(x0+k%w)+'/'+(y0+Math.floor(k/w)))));
  return {x,y,tile:(i,j)=>all[((x[i]>>8)-x0)+((y[j]>>8)-y0)*w],px:(i,j)=>((y[j]&255)*256+(x[i]&255))*4}};
 const [pale,...dems]=await Promise.all([read('pale',14),...TIERS.map(t=>read(t.id,t.z))]),last=dems.at(-1);
 const mapped=new Uint8Array(N);
 for(let j=0;j<n;j++)for(let i=0;i<n;i++)mapped[j*n+i]=isMappedWaterPixel(pale.tile(i,j),pale.px(i,j))?1:0;
 const mapNear=blur(Float32Array.from(mapped),n,15),mask=new Float32Array(N),tier=new Uint8Array(N),used=new Set();
 for(let j=0;j<n;j++)for(let i=0;i<n;i++){const o=j*n+i;let t=dems.findIndex(d=>d.tile(i,j));if(t<0)t=dems.length-1;
  const get=d=>{const a=d.tile(i,j);if(!a)return null;const q=d.px(i,j);return decodeElevation(a[q],a[q+1],a[q+2])};
  mask[o]=isWaterCell({h:get(dems[t]),tier:t,coarse:get(last),mapped:mapped[o],mappedNear:mapNear[o]>0})?1:0;tier[o]=t;used.add(TIERS[t].sigma)}
 const water=new Float32Array(N);
 for(const s of used){const b=blur(mask,n,Math.max(1,Math.round(s/CELL*.87)),3);for(let o=0;o<N;o++)if(TIERS[tier[o]].sigma===s)water[o]=b[o]}
 // land with mostly water around it (within about 60 m): a straight shore has half
 const around=blur(mask,n,40),rock=new Float32Array(N);for(let o=0;o<N;o++){const u=Math.min(1,Math.max(0,(around[o]-.6)/.15));rock[o]=u*u*(3-2*u)}
 return {n,half,water,rock,any:mask.includes(1)};
}
// Box blur of radius r (cells), `passes` times (three are close to a Gaussian of 1.0 r).
function blur(a,n,r,passes=2){
 let src=a;
 for(let p=0;p<passes;p++){const tmp=new Float32Array(n*n),dst=new Float32Array(n*n);
  for(let y=0;y<n;y++){let s=0,c=0;for(let x=-r;x<n+r;x++){if(x+r<n){s+=src[y*n+x+r];c++}if(x-r-1>=0){s-=src[y*n+x-r-1];c--}if(x>=0&&x<n)tmp[y*n+x]=Math.max(0,s/c)}}
  for(let x=0;x<n;x++){let s=0,c=0;for(let y=-r;y<n+r;y++){if(y+r<n){s+=tmp[(y+r)*n+x];c++}if(y-r-1>=0){s-=tmp[(y-r-1)*n+x];c--}if(y>=0&&y<n)dst[y*n+x]=Math.max(0,s/c)}}
  src=dst}
 return src;
}
// A table height near the shore: the height (under 9 m), the share of water (1024 steps: the
// edge can run along a ray, where 64 steps still showed) and the rock share (4 steps) in
// one number, as the shader takes it apart (gl-terrain.mjs). Exact to about 1 cm. Plain
// heights are above -9000, plain water is -20000.
export const encodeShore=(h,water,rock)=>-(30000+20*(Math.round(water*1023)+1024*Math.round(rock*3)))+h;
export function decodeShore(v){const k=-v-30000,code=Math.round(k/20);return {h:20*code-k,water:(code%1024)/1023,rock:Math.floor(code/1024)/3}}
// One ray's heights (row from o, distances dist, azimuth az in degrees) with the shore in:
// up to the field's edge. Low land comes down to the sea at the water's edge (over the
// smoothing width), so its outline has no steps between rays either.
export function applyShore(near,out,o,dist,az){
 const {n,half,water,rock}=near,ex=Math.sin(az*DEG),ey=Math.cos(az*DEG);
 for(let x=0;x<dist.length&&dist[x]<half-2;x++){
  const fx=(ex*dist[x]+half)/CELL-.5,fy=(half-ey*dist[x])/CELL-.5,i=Math.floor(fx),j=Math.floor(fy),u=fx-i,v=fy-j,k=j*n+i;
  const at=a=>(a[k]*(1-u)+a[k+1]*u)*(1-v)+(a[k+n]*(1-u)+a[k+n+1]*u)*v,w=at(water);
  let h=out[o+x];if(!(h>-9000))h=0;if(Math.abs(h)>=9&&w<.5)continue;
  const low=Math.min(1,Math.max(0,(6-h)/3)),t=Math.min(1,Math.max(0,(.5-w)/.4));h=w>=.5?0:h*(1-low*(1-t*t*(3-2*t)));
  out[o+x]=encodeShore(h,w,at(rock));
 }
}
