// Flat, transferable form of the terrain profile's surfaces (design 4.2).
// One surface per azimuth ray: {segments:[{hi,m,b,d,near}], angle, water:[[start,end]], peak}.
// Packed: segment values in one Float64Array (8 per segment: near, d, m, b, hi and the
// optional face slopes gx, gy, elev; NaN when absent), offsets per ray.
const SEG=8;
export function packSurfaces(surfaces){
 const n=surfaces.length,segOffsets=new Uint32Array(n+1),waterOffsets=new Uint32Array(n+1);
 for(let i=0;i<n;i++){segOffsets[i+1]=segOffsets[i]+surfaces[i].segments.length;waterOffsets[i+1]=waterOffsets[i]+(surfaces[i].water?.length??0)}
 const seg=new Float64Array(segOffsets[n]*SEG),water=new Float64Array(waterOffsets[n]*2),angle=new Float64Array(n),peak=new Float64Array(n*3).fill(NaN);
 for(let i=0;i<n;i++){
  const s=surfaces[i];let k=segOffsets[i]*SEG;
  for(const p of s.segments){seg[k++]=p.near;seg[k++]=p.d;seg[k++]=p.m;seg[k++]=p.b;seg[k++]=p.hi;seg[k++]=p.gx??NaN;seg[k++]=p.gy??NaN;seg[k++]=p.elev??NaN}
  let w=waterOffsets[i]*2;for(const [a,b] of s.water??[]){water[w++]=a;water[w++]=b}
  angle[i]=s.angle??NaN;
  if(s.peak){peak[i*3]=s.peak.distance;peak[i*3+1]=s.peak.altitude;peak[i*3+2]=s.peak.elevation}
 }
 return {count:n,segOffsets,seg,waterOffsets,water,angle,peak};
}
// Packed ray ranges (in ray order) joined into one, as packSurfaces of all would give.
export function concatPacked(list){
 if(list.length===1)return list[0];
 const count=list.reduce((a,p)=>a+p.count,0),segOffsets=new Uint32Array(count+1),waterOffsets=new Uint32Array(count+1);
 const cat=(name,T)=>{const out=new T(list.reduce((a,p)=>a+p[name].length,0));let o=0;for(const p of list){out.set(p[name],o);o+=p[name].length}return out};
 let r=0,so=0,wo=0;
 for(const p of list){for(let i=1;i<=p.count;i++){segOffsets[r+i]=so+p.segOffsets[i];waterOffsets[r+i]=wo+p.waterOffsets[i]}r+=p.count;so+=p.segOffsets[p.count];wo+=p.waterOffsets[p.count]}
 return {count,segOffsets,seg:cat('seg',Float64Array),waterOffsets,water:cat('water',Float64Array),angle:cat('angle',Float64Array),peak:cat('peak',Float64Array)};
}
export function packedBuffers(p){return [p.segOffsets.buffer,p.seg.buffer,p.waterOffsets.buffer,p.water.buffer,p.angle.buffer,p.peak.buffer]}
function surfaceAt(p,i){
 const segments=[];for(let k=p.segOffsets[i]*SEG,end=p.segOffsets[i+1]*SEG;k<end;k+=SEG){const q={hi:p.seg[k+4],m:p.seg[k+2],b:p.seg[k+3],d:p.seg[k+1],near:p.seg[k]};if(!Number.isNaN(p.seg[k+5])){q.gx=p.seg[k+5];q.gy=p.seg[k+6];q.elev=p.seg[k+7]}segments.push(q)}
 const water=[];for(let k=p.waterOffsets[i]*2,end=p.waterOffsets[i+1]*2;k<end;k+=2)water.push([p.water[k],p.water[k+1]]);
 const a=p.angle[i],d=p.peak[i*3];
 return {segments,angle:Number.isNaN(a)?null:a,water,peak:Number.isNaN(d)?null:{distance:d,altitude:p.peak[i*3+1],elevation:p.peak[i*3+2]}};
}
// Array-like view: a ray's surface object is built on first access and kept.
// Consumers keep using profile.surfaces[i] and .length.
export function unpackSurfaces(p){
 const cache=new Array(p.count);
 return new Proxy(cache,{get(target,key,receiver){
  if(typeof key==='string'&&/^\d+$/.test(key)){const i=+key;if(i>=p.count)return undefined;return target[i]??=surfaceAt(p,i)}
  if(key==='length')return p.count;
  if(key===Symbol.iterator)return function*(){for(let i=0;i<p.count;i++)yield receiver[i]};
  return Reflect.get(target,key,receiver);
 }});
}
