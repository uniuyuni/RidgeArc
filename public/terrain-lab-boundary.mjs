// Display reconstruction at the interface of unequal source resolutions.
// Only fallback DEM vertices may change. Native DEM1A, mapped water and
// missing samples are anchors or unknowns, never edited by this pass.
export const BOUNDARY_ADJUSTED=64;
export function reconcileFallback(grid,n){
 const {heights,sources}=grid,flags=grid.flags??(grid.flags=new Uint8Array(sources.length));
 const result=heights.slice(),width=n+1,integral=new Uint32Array(width*width);
 const anchor=i=>Number.isFinite(heights[i])&&(sources[i]===1||sources[i]===6&&!(flags[i]&16));
 // Integral count skips interiors without an anchor within a source footprint.
 for(let y=0;y<n;y++){
  let sum=0;for(let x=0;x<n;x++){sum+=anchor(y*n+x)?1:0;integral[(y+1)*width+x+1]=integral[y*width+x+1]+sum}
 }
 const offsets=new Map();
 for(const radius of [4,8]){
  const q=[];for(let dy=-radius;dy<=radius;dy++)for(let dx=-radius;dx<=radius;dx++){
   const d2=dx*dx+dy*dy;if(d2&&d2<radius*radius)q.push({dx,dy,d2});
  }q.sort((a,b)=>a.d2-b.d2);offsets.set(radius,q);
 }
 let adjusted=0,maxChange=0;
 for(let y=0;y<n;y++)for(let x=0;x<n;x++){
  const i=y*n+x,code=sources[i],h=heights[i];
  if(code<2||code>5||!Number.isFinite(h))continue;
  // z15/z14 are 4/8 times the z17 sampling interval, respectively.
  const radius=code===5?8:4,x0=Math.max(0,x-radius),x1=Math.min(n,x+radius+1),y0=Math.max(0,y-radius),y1=Math.min(n,y+radius+1);
  if(integral[y1*width+x1]-integral[y1*width+x0]-integral[y0*width+x1]+integral[y0*width+x0]===0)continue;
  let nearest=Infinity,nativeSum=0,nativeCount=0,waterCount=0;
  for(const {dx,dy,d2} of offsets.get(radius)){
   if(d2>nearest)break;
   const xx=x+dx,yy=y+dy;if(xx<0||yy<0||xx>=n||yy>=n)continue;
   const j=yy*n+xx;if(!anchor(j))continue;
   nearest=d2;
   if(sources[j]===6)waterCount++;else{nativeSum+=heights[j];nativeCount++}
  }
  if(!Number.isFinite(nearest))continue;
  // Equal-distance anchors are averaged within the native class. A mapped
  // water anchor wins a tie: do not extend a coarse land plateau into water.
  // Linear blending reaches the unmodified coarse surface after one source
  // interval. This is a reconstruction assumption, not measured topography.
  const target=waterCount?0:nativeSum/nativeCount,weight=Math.sqrt(nearest)/radius;
  const value=target+(h-target)*weight;
  if(Math.abs(value-h)<.001)continue;
  result[i]=value;flags[i]|=BOUNDARY_ADJUSTED;adjusted++;maxChange=Math.max(maxChange,Math.abs(value-h));
 }
 return {heights:result,adjusted,maxChange};
}
