import {isWaterPixel} from './coast-surface.mjs';
// Material-only mask on existing terrain. No sea-level substitution, and no
// inference of a water elevation for missing DEM samples. The raster palette
// is a cartographic proxy, not a surveyed shoreline or water-level observation.
export const MAPPED_WATER=128;
export const waterVertex=(source,flags=0)=>source===6||(flags&MAPPED_WATER)!==0;
export async function markMappedWater(region,grid,fetchTile,z=Math.min(region.z,17)){
 const {heights,sources}=grid,flags=grid.flags??(grid.flags=new Uint8Array(heights.length));
 const n=region.size,k=2**(region.z-z),axis=o=>Array.from({length:n},(_,i)=>Math.floor((o+i+.5)/k));
 const xs=axis(region.x),ys=axis(region.y),tiles=new Map();
 const key=(x,y)=>'pale/'+z+'/'+Math.floor(x/256)+'/'+Math.floor(y/256);
 const jobs=[];
 for(let ty=Math.floor(ys[0]/256);ty<=Math.floor(ys[n-1]/256);ty++)for(let tx=Math.floor(xs[0]/256);tx<=Math.floor(xs[n-1]/256);tx++)jobs.push('pale/'+z+'/'+tx+'/'+ty);
 await Promise.all(Array.from({length:4},async()=>{while(jobs.length){const id=jobs.pop();tiles.set(id,await fetchTile(id))}}));
 let marked=0,missing=0,minHeight=Infinity,maxHeight=-Infinity;
 for(let y=0;y<n;y++)for(let x=0;x<n;x++){
  const i=y*n+x;if(!Number.isFinite(heights[i])||sources[i]===6)continue;
  const px=xs[x],py=ys[y],a=tiles.get(key(px,py));if(!a){missing++;continue}
  const p=(((py%256+256)%256)*256+(px%256+256)%256)*4;
  if(!isWaterPixel(a,p))continue;
  flags[i]|=MAPPED_WATER;marked++;minHeight=Math.min(minHeight,heights[i]);maxHeight=Math.max(maxHeight,heights[i]);
 }
 return {marked,missing,minHeight:marked?minHeight:null,maxHeight:marked?maxHeight:null,z};
}
