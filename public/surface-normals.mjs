// Slope of each visible face, from the measured heights (design 4.4), smoothed over a
// fixed ground distance so small DEM bumps near the observer do not mottle the shading.
// Display only (painterly shading); no analysis reads it.
const DEG=Math.PI/180,LIMIT=5,clamp=x=>Math.max(-LIMIT,Math.min(LIMIT,x));
export const SMOOTH_M=1000;
export function heightAt(ds,hs,x){
 let lo=0,hi=ds.length-1;if(!(hi>=0)||x<ds[0]||x>ds[hi])return NaN;
 while(hi-lo>1){const m=(lo+hi)>>1;if(ds[m]<=x)lo=m;else hi=m}
 if(ds[hi]===ds[lo])return hs[lo];
 const f=(x-ds[lo])/(ds[hi]-ds[lo]);return hs[lo]+(hs[hi]-hs[lo])*f;
}
const mean=a=>{let s=0,n=0;for(const v of a)if(Number.isFinite(v)){s+=v;n++}return n?s/n:NaN};
// i: this ray's index in rows (base heights on `distances`); step: degrees between rays.
// Lateral slope compares rays about ±SMOOTH_M/2 apart (at least ±1.5°), radial slope spans
// SMOOTH_M along the ray, both averaged over the three rays.
export function faceSlopes(segments,ray,distances,rows,i,step){
 const n=rows.length,row=r=>rows[((r%n)+n)%n],r=SMOOTH_M/2;
 for(const s of segments){
  const far=s.d,near=s.near>1?s.near:far,x=Math.max((near+far)/2,r+1);
  const k=Math.min(60,Math.max(6,Math.ceil(Math.atan2(r,x)/DEG/step)));
  const at=(rr,xx)=>mean([heightAt(distances,row(rr),xx-r/2),heightAt(distances,row(rr),xx),heightAt(distances,row(rr),xx+r/2)]);
  const a=at(i-k,x),b=at(i+k,x);
  const lateral=Number.isFinite(a)&&Number.isFinite(b)?(b-a)/(2*x*k*step*DEG):0;
  const radial=mean([i-k,i,i+k].map(rr=>(heightAt(distances,row(rr),x+r)-heightAt(distances,row(rr),x-r))/(2*r)));
  s.gx=clamp(lateral);s.gy=Number.isFinite(radial)?clamp(radial):0;
  const e0=heightAt(ray.distances,ray.heights,near),e1=heightAt(ray.distances,ray.heights,far);
  s.elev=Number.isFinite(e0)&&Number.isFinite(e1)?(e0+e1)/2:Number.isFinite(e1)?e1:NaN;
 }
 return segments;
}
