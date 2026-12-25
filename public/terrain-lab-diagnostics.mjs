import {DEG,R,panoramaY} from './core.mjs';
import {waterVertex} from './terrain-lab-water.mjs';
import {OBSERVER} from './terrain-lab-mesh.mjs';
export function sourceLabel(code,info=0){return (['不明','DEM1A','DEM5A','DEM5B','DEM5C','DEM10系','水域'][code&7])+(info&&(code&7)!==6?' / 取得z'+(info&31):'')+(code&8?(info&32?' / 広域DEM三角形補間':info&64?' / 欠損セル三角形補間':' / 双線形補間'):'')+(code&16?' / 水面穴補修':'')+(code&32?' / 接続外周頂点':'')+(code&64?' / 異解像度境界調整（表示推定）':'')+(code&128?' / 地図水域材質（DEM標高維持）':'')}
export function selectMesh(m,v){
 if(m.layer==='preview')return null;
 if(v.mode==='near'&&m.layer!=='near'||v.mode==='base'&&m.layer==='detail'||v.inspectLayer&&v.inspectLayer!=='all'&&v.inspectLayer!==m.layer)return null;
 const refined=v.mode!=='base'&&v.mode!=='near'&&m.refined,level=(refined?m.refinedLevels:m.levels)[v.meshStep??'1'];
 return {index:level?.index??(refined?m.refined:m.index),count:level?.count??(refined?m.refinedCount:m.count)};
}
export function viewRay(v,x,y,aspect){
 const a=v.az*DEG,p=v.pitch*DEG;
 if(v.projection==='panorama'){
  const az=a+x*v.fov*DEG/2,alt=Math.atan(Math.sinh((panoramaY(v.pitch)+y*v.fov/(2*aspect))*DEG));
  return [Math.sin(az)*Math.cos(alt),Math.cos(az)*Math.cos(alt),Math.sin(alt)];
 }
 const k=Math.tan(v.fov*DEG/2),c=Math.cos(p),s=Math.sin(p),q=[Math.sin(a)*c+x*k*Math.cos(a)-y*k/aspect*Math.sin(a)*s,Math.cos(a)*c-x*k*Math.sin(a)-y*k/aspect*Math.cos(a)*s,s+y*k/aspect*c];
 const len=Math.hypot(...q);return q.map(v=>v/len);
}
export function rayBox(o,d,b){
 let lo=0,hi=120000;
 for(let i=0;i<3;i++){
  if(Math.abs(d[i])<1e-12){if(o[i]<b[i]||o[i]>b[i+3])return Infinity;continue}
  const a=(b[i]-o[i])/d[i],c=(b[i+3]-o[i])/d[i];lo=Math.max(lo,Math.min(a,c));hi=Math.min(hi,Math.max(a,c));if(lo>hi)return Infinity;
 }return lo;
}
// Two-sided Möller–Trumbore intersection of the actual selected triangles.
export function intersectMesh(p,idx,codes,o,d,limit=120000,hideWater=false,minimum=.25,waterLookup=null){
 let best=null,closest=limit;const [dx,dy,dz]=d,[ox,oy,oz]=o;
 for(let i=0;i<idx.length;i+=3){
  const ia=idx[i],ib=idx[i+1],ic=idx[i+2],a=ia*3,b=ib*3,c=ic*3,ax=p[a],ay=p[a+1],az=p[a+2];
  const ex=p[b]-ax,ey=p[b+1]-ay,ez=p[b+2]-az,fx=p[c]-ax,fy=p[c+1]-ay,fz=p[c+2]-az;
  const px=dy*fz-dz*fy,py=dz*fx-dx*fz,pz=dx*fy-dy*fx,det=ex*px+ey*py+ez*pz;if(Math.abs(det)<1e-10)continue;
  const tx=ox-ax,ty=oy-ay,tz=oz-az,u=(tx*px+ty*py+tz*pz)/det;if(u<0||u>1)continue;
  const qx=ty*ez-tz*ey,qy=tz*ex-tx*ez,qz=tx*ey-ty*ex,v=(dx*qx+dy*qy+dz*qz)/det;if(v<0||u+v>1)continue;
  const t=(fx*qx+fy*qy+fz*qz)/det;if(t<minimum||t>=closest)continue;
  const ids=[ia,ib,ic],weights=[1-u-v,u,v],src=ids.map(j=>codes[j]);
  const mapped=hideWater&&waterLookup?waterLookup([ox+dx*t,oy+dy*t,oz+dz*t]):0;
  if(hideWater&&(mapped?mapped===255:src.reduce((sum,z,j)=>sum+(waterVertex(z&7,z)?weights[j]:0),0)>=.5))continue;
  closest=t;best={distance:t,triangle:i/3,ids,weights,codes:src,vertices:ids.map(j=>Array.from(p.subarray(j*3,j*3+3)))};
 }return best;
}
export function geographic(p,observer=OBSERVER){
 const [e,n,z]=p,lat0=observer.lat*DEG,radial=R+z,c=Math.cos(lat0),s=Math.sin(lat0),eq=radial*c-n*s;
 return {lat:Math.atan2(radial*s+n*c,Math.hypot(eq,e))/DEG,lon:observer.lon+Math.atan2(e,eq)/DEG,height:Math.hypot(e,n,radial)-R};
}
export function edgeIndices(indices){
 const out=new Uint32Array(indices.length*2);
 for(let i=0;i<indices.length;i+=3){const a=indices[i],b=indices[i+1],c=indices[i+2],j=i*2;out[j]=a;out[j+1]=b;out[j+2]=b;out[j+3]=c;out[j+4]=c;out[j+5]=a}return out;
}

// Deduplicate identical topology, not merely equal counts. Keep the
// actual arrays until all selected levels have been registered.
export function uniqueIndex(arrays,array){
 for(const item of arrays){const other=item.array;if(other===array||other.length===array.length&&other.every((v,i)=>v===array[i]))return item;}
 return null;
}
export function referencedBounds(positions,arrays){
 const bounds=[Infinity,Infinity,Infinity,-Infinity,-Infinity,-Infinity],seen=new Uint8Array(positions.length/3);
 for(const a of arrays)for(const i of a){if(seen[i])continue;seen[i]=1;for(let j=0;j<3;j++){const v=positions[i*3+j];if(Number.isFinite(v)){bounds[j]=Math.min(bounds[j],v);bounds[j+3]=Math.max(bounds[j+3],v)}}}
 return bounds.every(Number.isFinite)?bounds:[0,0,0,0,0,0];
}
