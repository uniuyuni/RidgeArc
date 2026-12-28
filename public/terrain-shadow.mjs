// Shadows cast by terrain onto terrain, for the painted landscape (display only).
// For each point of the observer-centred height grid in the directions asked for: how
// far (degrees) the terrain toward the sun rises above the sun's centre. Positive: the
// point is in a mountain's shadow; the edge (0) is the occluding ridge projected along
// the sun's rays. Terrain toward the sun is looked up in the same grid (planar local
// coordinates, fine within its 70 km).
const DEG=Math.PI/180,R=6371000/(1-.13); // the air bends the light over far ridges
// Where the look toward the sun starts, metres: as near as the grid tells ridges apart
// there (sideways between rays, along a ray between samples), 300 at most.
const nearest=(distances,k,step)=>Math.min(300,Math.max(15,1.5*distances[k]*step*DEG,distances[Math.min(k+1,distances.length-1)]-distances[Math.max(0,k-1)]));
// Height at a point given in metres east (x) and north (y) of the grid's observer:
// bilinear between the two nearest directions and distances; NaN outside the grid.
export function gridHeight({distances,heights}){
 const n=distances.length,N=heights.length,step=360/N;
 return (x,y)=>{
  const d=Math.hypot(x,y),k=rowIndex(distances,d);if(k<0||k+1>=n)return NaN;
  const f=((Math.atan2(x,y)/DEG+360)%360)/step,a=Math.floor(f)%N,b=(a+1)%N,u=f-Math.floor(f),v=(d-distances[k])/(distances[k+1]-distances[k]);
  const A=heights[a],B=heights[b],h0=A[k]+(A[k+1]-A[k])*v,h1=B[k]+(B[k+1]-B[k])*v;
  return Number.isFinite(h0)&&Number.isFinite(h1)?h0+(h1-h0)*u:Number.isFinite(h0)?h0:h1;
 };
}
// The grid seen from an observer moved by (dx east, dy north) metres, at the given
// distances: a quick preview after a small move (the rays near the new point are only
// as good as the old grid there; the real rays follow).
export function shiftedGrid(base,dx,dy,distances){
 const at=gridHeight(base),N=base.heights.length,step=360/N,heights=[];
 for(let i=0;i<N;i++){const az=i*step*DEG,ex=Math.sin(az),ey=Math.cos(az),row=new Float64Array(distances.length);
  for(let k=0;k<distances.length;k++)row[k]=at(dx+ex*distances[k],dy+ey*distances[k]);
  heights.push(row)}
 return {heights,ground:at(dx,dy)};
}
function rowIndex(distances,x){let lo=0,hi=distances.length-1;if(x<distances[0]||x>distances[hi])return -1;while(hi-lo>1){const m=(lo+hi)>>1;if(distances[m]<=x)lo=m;else hi=m}return lo}
export function shadowMargins({distances,heights},sunAz,sunAlt,i0,count){
 const n=distances.length,N=heights.length,step=360/N,far=distances[n-1],out=new Float32Array(count*n).fill(NaN);
 let top=-Infinity;for(const row of heights)for(const h of row)if(h>top)top=h;
 const sx=Math.sin(sunAz*DEG),sy=Math.cos(sunAz*DEG),tanSun=Math.tan(sunAlt*DEG);
 const height=gridHeight({distances,heights});
 for(let c=0;c<count;c++){
  const i=((i0+c)%N+N)%N,az=i*step*DEG,row=heights[i],ex=Math.sin(az),ey=Math.cos(az);
  for(let k=0;k<n;k++){
   const e=row[k];if(!Number.isFinite(e))continue;
   const px=ex*distances[k],py=ey*distances[k];let best=-Infinity;
   for(let t=nearest(distances,k,360/heights.length);t<far;t*=1.06){
    // Nothing further can rise above the sun once even the highest terrain would not.
    if((top-e)/t-t/(2*R)<Math.max(tanSun,best))break;
    const h=height(px+sx*t,py+sy*t);if(!Number.isFinite(h))continue;
    const s=(h-e)/t-t/(2*R);if(s>best)best=s;
    if(best>tanSun+.02)break;
   }
   out[c*n+k]=best===-Infinity?-5:Math.atan(best)/DEG-sunAlt;
  }
 }
 return out;
}
