import {R,DEG} from './core.mjs';
import {pixelXY,OBSERVER} from './terrain-lab-mesh.mjs';
import {isMappedWaterPixel,isWaterPixel} from './coast-surface.mjs';
// Independent raster water footprint: 0 unavailable, 1 other map color,
// 128 bounded inferred water, 255 mapped water. Not a coastline survey.
export function repairMask(data,n,limit=12){
 const out=data.slice();
 for(let y=1;y<n-1;y++)for(let x=1;x<n-1;x++){
  const i=y*n+x;if(data[i]!==1)continue;
  const near=(dx,dy)=>{for(let j=1;j<=limit;j++){const u=x+j*dx,v=y+j*dy;if(u<0||v<0||u>=n||v>=n)return false;const k=data[v*n+u];if(!k)return false;if(k===255)return true}return false};
  if(near(-1,0)&&near(1,0)&&near(0,-1)&&near(0,1))out[i]=128;
 }
 return out;
}
export async function loadSeaMask(z,tileCount,fetchTile,observer=OBSERVER,{repair=true,onProgress=()=>{}}={}){
 const [px,py]=pixelXY(observer.lat,observer.lon,z),ox=px+.5,oy=py+.5;
 const x=Math.floor(ox/256)-Math.floor(tileCount/2),y=Math.floor(oy/256)-Math.floor(tileCount/2),n=tileCount*256;
 const data=new Uint8Array(n*n),jobs=[];let done=0;
 for(let j=0;j<tileCount;j++)for(let i=0;i<tileCount;i++)jobs.push([i,j]);
 await Promise.all(Array.from({length:4},async()=>{
  while(jobs.length){const [i,j]=jobs.pop(),a=await fetchTile('pale/'+z+'/'+(x+i)+'/'+(y+j));onProgress(++done,tileCount*tileCount);if(!a)continue;
   for(let v=0;v<256;v++)for(let u=0;u<256;u++){
    const k=(v*256+u)*4;data[(j*256+v)*n+i*256+u]=a[k+3]!==255?0:(repair?isMappedWaterPixel(a,k):isWaterPixel(a,k))?255:1;
   }
  }
 }));
 return {data:repair?repairMask(data,n,z===14?12:3):data,n,rect:[ox-x*256,oy-y*256,n,n],factor:256*2**z/(2*Math.PI)};
}
// Stable near intersection, origin (0,0,eye), sea sphere centered at -R.
// rayZ is the vertical component of a normalized ENU ray.
export function sphereSeaDistance(eye,rayZ){
 if(!(eye>0)||rayZ>=0)return null;
 const b=(R+eye)*rayZ,c=eye*(2*R+eye),disc=b*b-c;
 return disc<0?null:c/(-b+Math.sqrt(disc));
}
export function waterMaskCoverage(m){
 let mapped=0,inferred=0,other=0,missing=0;
 for(const v of m.data){if(v===255)mapped++;else if(v===128)inferred++;else if(v===1)other++;else missing++}
 return {mapped,inferred,other,missing};
}
