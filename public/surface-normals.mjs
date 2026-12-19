// Slope of each visible face, from the measured heights (design 4.4): radial
// gradient along the ray, lateral gradient from the neighbouring rays at the same
// distance, and the face's mean elevation. Display only (painterly shading).
const DEG=Math.PI/180,LIMIT=5,clamp=x=>Math.max(-LIMIT,Math.min(LIMIT,x));
export function heightAt(ds,hs,x){
 let lo=0,hi=ds.length-1;if(!(hi>=0)||x<ds[0]||x>ds[hi])return NaN;
 while(hi-lo>1){const m=(lo+hi)>>1;if(ds[m]<=x)lo=m;else hi=m}
 if(ds[hi]===ds[lo])return hs[lo];
 const f=(x-ds[lo])/(ds[hi]-ds[lo]);return hs[lo]+(hs[hi]-hs[lo])*f;
}
// ray: {distances,heights} of this direction (refined); left/right: base heights of
// the directions on either side on `distances`; step: degrees from this ray to each.
export function faceSlopes(segments,ray,distances,left,right,step){
 for(const s of segments){
  const far=s.d,near=s.near>1?s.near:far,x=(near+far)/2;
  const e0=heightAt(ray.distances,ray.heights,near),e1=heightAt(ray.distances,ray.heights,far);
  const radial=far>near&&Number.isFinite(e0)&&Number.isFinite(e1)?(e1-e0)/(far-near):0;
  const a=heightAt(distances,left,x),b=heightAt(distances,right,x);
  const lateral=Number.isFinite(a)&&Number.isFinite(b)?(b-a)/(2*x*step*DEG):0;
  s.gx=clamp(lateral);s.gy=clamp(radial);
  s.elev=Number.isFinite(e0)&&Number.isFinite(e1)?(e0+e1)/2:Number.isFinite(e1)?e1:NaN;
 }
 return segments;
}
