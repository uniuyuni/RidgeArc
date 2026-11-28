import {R,DEG,clamp} from './core.mjs';

// Display-only land/water material. GSI pale map fill sampled in Toyama Bay.
// Unknown/antialiased pixels never acquire a water label. Palette is not
// a hydrographic polygon, and rivers/lakes may share it.
export function isWaterPixel(rgba,i){
 return rgba?.[i]===190&&rgba[i+1]===210&&rgba[i+2]===255&&rgba[i+3]===255;
}
// A narrow cartographic annotation can replace the center pixel. Recover
// only strongly enclosed water (six of eight neighbors, both axes enclosed
// or both diagonals). Never bridge a tile boundary or use missing map data.
export function isMappedWaterPixel(rgba,i){
 if(isWaterPixel(rgba,i))return true;
 if(!rgba||rgba[i+3]!==255)return false;
 const pixel=i/4,x=pixel%256,y=Math.floor(pixel/256);
 if(x<1||x>254||y<1||y>254)return false;
 const offsets=[-257,-256,-255,-1,1,255,256,257];
 const matches=offsets.map(d=>isWaterPixel(rgba,i+4*d));
 const axes=matches[1]&&matches[6]&&matches[3]&&matches[4];
 const diagonals=matches[0]&&matches[7]&&matches[2]&&matches[5];
 return matches.filter(Boolean).length>=6&&(axes||diagonals);
}
export const SEA_LEVEL_TOLERANCE=.25;
export function waterRanges(distances,mask){
 const ranges=[];let start=null,last=null;
 for(let i=0;i<distances.length;i++){
  if(mask[i]){if(start===null)start=distances[i];last=distances[i];}
  else if(start!==null){if(last>start)ranges.push([start,last]);start=null;last=null;}
 }
 if(start!==null&&last>start)ranges.push([start,last]);
 return ranges;
}
// Near intersection with a sea-level sphere in the shared quadratic
// curvature approximation. Returns null above the sea horizon.
export function seaDistance(slope,eye){
 if(!(eye>0)||slope>=0)return null;
 const discriminant=slope*slope-2*eye/R;
 if(discriminant<0)return null;
 return 2*eye/(-slope+Math.sqrt(discriminant));
}
export function firstSurface(surface,slope){
 const a=surface.segments;if(!a.length||slope>a[a.length-1].hi)return null;
 let lo=0,hi=a.length-1;
 while(lo<hi){const mid=(lo+hi)>>1;if(a[mid].hi>=slope)hi=mid;else lo=mid+1;}
 const p=a[lo];
 // The old gap sentinel was a fabricated constant distance across an
 // entire angular interval. Only use a genuine continuous segment.
 if(p.near===p.d||Math.abs(slope-p.m)<1e-12||p.b===0)return null;
 const d=p.b/(slope-p.m);
 return d>=p.near-1e-6&&d<=p.d+1e-6?clamp(d,p.near,p.d):null;
}
// A mapped sea-level DEM and the analytic sea surface can differ by
// centimetres. They represent the same material, not two competing surfaces.
export function seaLevelAt(distance,slope,eye){
 return eye+slope*distance+distance*distance/(2*R);
}
const nearSea=z=>Math.abs(z)<=SEA_LEVEL_TOLERANCE+1e-8;
export function surfaceAt(surface,slope,eye){
 const land=firstSurface(surface,slope);
 const sea=seaDistance(slope,eye);
 if(sea!==null&&surface.water?.some(([a,b])=>sea>=a&&sea<=b&&
  (land===null||sea<=land||(land>=a&&land<=b&&nearSea(seaLevelAt(land,slope,eye)))))){
  return {kind:'water',distance:sea};
 }
 return land===null?null:{kind:'land',distance:land};
}
// Angular intervals where a DEM segment and confirmed water footprint
// describe the same near-zero surface. Used to remove duplicate vector land
// bands, without removing high rocks or a real nearer shoreline.
export function duplicateWaterSlopes(surface,p,eye){
 if(!(eye>0)||!surface.water?.length||!(p.d>p.near)||p.b===0)return [];
 const horizon=Math.sqrt(2*R*eye),s=d=>-eye/d-d/(2*R);
 const landSlope=d=>p.m+p.b/d;
 const elevation=d=>eye+p.m*d+p.b+d*d/(2*R);
 const out=[];
 for(const [start,end] of surface.water){
  const a=Math.max(2,p.near,start),b=Math.min(p.d,end,horizon);
  if(!(b>a))continue;
  const minAt=clamp(-p.m*R,a,b);
  if(![a,b,minAt].every(d=>nearSea(elevation(d))))continue;
  const lo=Math.max(landSlope(a),s(Math.max(2,start))),hi=Math.min(landSlope(b),s(Math.min(end,horizon)));
  if(hi>lo)out.push([lo,hi]);
 }
 return out;
}
// Do not interpolate distances/materials across unrelated surfaces.
export function blendSurface(a,b,f){
 if(!a||!b||a.kind!==b.kind||Math.max(a.distance,b.distance)>2*Math.min(a.distance,b.distance))return f<.5?a:b;
 return {kind:a.kind,distance:a.distance+(b.distance-a.distance)*f};
}
export function surfaceColor(hit,distanceColor=true){
 if(!hit)return [76,87,95];
 const d=hit.distance,t=distanceColor?clamp(Math.log1p(d/30)/Math.log1p(70000/30),0,1):.4;
 if(hit.kind==='water'){
  const q=clamp(Math.log1p(d/15)/Math.log1p(8000/15),0,1);
  return [Math.round(47+64*q),Math.round(75+57*q),Math.round(90+52*q)];
 }
 // Warm near-ground tint, progressively replaced by atmospheric blue.
 const ground=distanceColor?Math.exp(-d/250):0;
 return [Math.round(25+107*t+26*ground),Math.round(43+108*t+19*ground),Math.round(56+112*t-10*ground)];
}
