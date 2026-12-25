import {isWaterPixel} from './coast-surface.mjs';
// Material-only mask on existing terrain. No sea-level substitution, and no
// inference of a water elevation for missing DEM samples. The raster palette
// is a cartographic proxy, not a surveyed shoreline or water-level observation.
export const MAPPED_WATER=128;
export const waterVertex=(source,flags=0)=>source===6||(flags&MAPPED_WATER)!==0;
export async function markMappedWater(region,grid,fetchTile,z=Math.min(region.z,17),{retainUnknown=false}={}){
 const {heights,sources}=grid,flags=grid.flags??(grid.flags=new Uint8Array(heights.length));
 const pending=retainUnknown?(grid.pendingWater??=new Uint8Array(heights.length)):null;
 const n=region.size,k=2**(region.z-z),axis=o=>Array.from({length:n},(_,i)=>Math.floor((o+i+.5)/k));
 const xs=axis(region.x),ys=axis(region.y),tiles=new Map();
 const key=(x,y)=>'pale/'+z+'/'+Math.floor(x/256)+'/'+Math.floor(y/256);
 const jobs=[];
 for(let ty=Math.floor(ys[0]/256);ty<=Math.floor(ys[n-1]/256);ty++)for(let tx=Math.floor(xs[0]/256);tx<=Math.floor(xs[n-1]/256);tx++)jobs.push('pale/'+z+'/'+tx+'/'+ty);
 await Promise.all(Array.from({length:4},async()=>{while(jobs.length){const id=jobs.pop();tiles.set(id,await fetchTile(id))}}));
 let marked=0,missing=0,pendingCount=0,minHeight=Infinity,maxHeight=-Infinity;
 for(let y=0;y<n;y++)for(let x=0;x<n;x++){
  const i=y*n+x,known=Number.isFinite(heights[i]);if(sources[i]===6||!known&&!pending)continue;
  const px=xs[x],py=ys[y],a=tiles.get(key(px,py));if(!a){if(known)missing++;continue}
  const p=(((py%256+256)%256)*256+(px%256+256)%256)*4;
  if(!isWaterPixel(a,p))continue;
  if(!known){pending[i]=1;pendingCount++;continue}
  flags[i]|=MAPPED_WATER;marked++;minHeight=Math.min(minHeight,heights[i]);maxHeight=Math.max(maxHeight,heights[i]);
 }
 return {marked,missing,pendingCount,minHeight:marked?minHeight:null,maxHeight:marked?maxHeight:null,z};
}

// Material texture in local Mercator coordinates. 0 = unknown or out of
// coverage, 1 = map non-water, 255 = exact water-fill palette. Never changes
// the terrain heights. The offset formula matches the texture shader and
// avoids subtracting two large float32 absolute geographic coordinates.
export const MATERIAL_WATER_Z=16,MATERIAL_WATER_TILES=8;
// Height of each vertex above the nearest water surface, for the map water
// texture: a face is painted as water only where it lies within
// WATER_SURFACE_TOLERANCE of that surface. The surface is the highest water
// vertex within `radius` grid cells (sea or lake, from the DEM itself); with
// none nearby it is sea level (0 m), so a lake or river the grid does not
// resolve is not painted on slopes. 0.1 m steps, capped at 25.5 m.
export const WATER_SURFACE_TOLERANCE=2,WATER_GAP_SCALE=10;
export function encodeWaterGap(metres){return Math.max(0,Math.min(255,Math.round(metres*WATER_GAP_SCALE)))}
export function waterGaps(heights,n,isWater,radius=2){
 const out=new Uint8Array(heights.length);
 for(let y=0;y<n;y++)for(let x=0;x<n;x++){
  const i=y*n+x,h=heights[i];if(!Number.isFinite(h)||isWater(i))continue;
  let level=-Infinity;
  for(let dy=-radius;dy<=radius;dy++){const yy=y+dy;if(yy<0||yy>=n)continue;for(let dx=-radius;dx<=radius;dx++){const xx=x+dx;if(xx<0||xx>=n)continue;const j=yy*n+xx;if(isWater(j)&&Number.isFinite(heights[j])&&heights[j]>level)level=heights[j]}}
  out[i]=encodeWaterGap(h-(Number.isFinite(level)?level:0));
 }
 return out;
}
export function materialWaterAt(mask,point,observer){
 if(!mask)return 0;
 const lat=observer.lat*Math.PI/180,cs=Math.cos(lat),sn=Math.sin(lat),[e,n,z]=point,radial=6371000+z,eq=radial*cs-n*sn;
 const diff=e*e/(Math.hypot(eq,e)+eq),dl=Math.atan2(e,eq),dp=Math.atan2(n-sn*diff,radial+cs*diff),merc=dp/cs+.5*sn/(cs*cs)*dp*dp;
 const [ox,oy,width,height]=mask.rect,x=Math.floor(ox+mask.factor*dl),y=Math.floor(oy-mask.factor*merc);
 if(x<0||y<0||x>=width||y>=height)return 0;
 return mask.data[y*mask.n+x]??0;
}

// Activate retained material information only once a real elevation exists.
export function activateRecoveredWater(grid,stats){
 const pending=grid.pendingWater;if(!pending||!stats)return 0;let count=0;
 for(let i=0;i<pending.length;i++)if(pending[i]&&Number.isFinite(grid.heights[i])){
  pending[i]=0;stats.pendingCount--;if(grid.sources[i]===6)continue;
  grid.flags[i]|=MAPPED_WATER;const h=grid.heights[i];stats.minHeight=stats.minHeight===null?h:Math.min(stats.minHeight,h);stats.maxHeight=stats.maxHeight===null?h:Math.max(stats.maxHeight,h);stats.marked++;count++;
 }
 return count;
}
