import {R,DEG,wrap,clamp,destination,sunPosition,angleDelta} from './core.mjs';

// Sphere geometry at the same mean radius used by the existing field engine.
// Heights above the DEM reference surface; no refraction in terrain LOS.
export function targetDirection(from,to){
 const p=from.lat*DEG,q=to.lat*DEG,l=(to.lon-from.lon)*DEG;
 const a=Math.sin((q-p)/2)**2+Math.cos(p)*Math.cos(q)*Math.sin(l/2)**2;
 const central=2*Math.asin(Math.sqrt(clamp(a,0,1))),d=central*R;
 const az=wrap(Math.atan2(Math.sin(l)*Math.cos(q),Math.cos(p)*Math.sin(q)-Math.sin(p)*Math.cos(q)*Math.cos(l))/DEG);
 const horizontal=(R+to.height)*Math.sin(central),vertical=(to.height-from.height)-2*(R+to.height)*Math.sin(central/2)**2;
 return {az,alt:Math.atan2(vertical,horizontal)/DEG,distance:d};
}
// Height of the straight chord at a specified arc distance from the start.
export function chordHeight(fromHeight,toHeight,distance,along){
 if(along<=0)return fromHeight;if(along>=distance)return toHeight;
 const t=distance/R,a=along/R,b=t-a;
 const r1=R+fromHeight,r2=R+toHeight;
 // Interpolation along a spherical radial direction, not a flat plane.
 // Stable small-angle form avoids subtracting nearly equal Earth radii.
 const w1=Math.sin(b)/Math.sin(t),w2=Math.sin(a)/Math.sin(t);
 return (r1*r2)/(r2*w1+r1*w2)-R;
}
// Samples within targetFootprint metres of the target are not tested: they
// lie inside the target's own DEM cell (the 10 m grid is the coarsest the
// target ground can come from), so they describe the ground the target stands
// on, not something in front of it. With a target at 0 m they always graze
// the line and read as unknown or blocked. Relief farther out still blocks.
export const TARGET_FOOTPRINT=10;
// A sample with no height (water the sea test misses: a harbour, a river mouth; owner
// 2026-12-26, one or two such pixels left most Miura-Fuji lines unknown) is bounded by the
// known samples either side within GAP_REACH: at most 5 m above them where both are low
// coast (10 m or less, gap under 500 m), else 5 m plus half the gap's width (no ground
// steeper than 1:2 inside it). gapTop: that bound, or null where it cannot be set.
export const GAP_REACH=2000;
export function gapTop(samples,k){
 const side=dir=>{for(let j=k+dir;j>=0&&j<samples.length;j+=dir){const q=samples[j],dd=Math.abs(q.distance-samples[k].distance);if(dd>GAP_REACH)return null;if(Number.isFinite(q.height))return {h:q.height,dd}}return null};
 const a=side(-1),b=side(1);if(!a||!b)return null;
 const top=Math.max(a.h,b.h),span=Math.max(a.dd,b.dd);
 return top+(top<=10&&span<=500?5:5+.5*span);
}
export function finiteLOS(from,to,samples,{margin=.25,targetFootprint=TARGET_FOOTPRINT}={}){
 const direction=targetDirection(from,to);
 if(![from.height,to.height,direction.distance].every(Number.isFinite)||direction.distance<=0)return {status:'unknown',direction,clearance:null,missing:0};
 let minimum=Infinity,obstruction=null,missing=0;
 for(let k=0;k<samples.length;k++){const s=samples[k];
  if(!(s.distance>0&&s.distance<direction.distance-targetFootprint))continue;
  if(!Number.isFinite(s.height)){const top=gapTop(samples,k);if(top==null||chordHeight(from.height,to.height,direction.distance,s.distance)-top<=margin)missing++;continue}
  const clearance=chordHeight(from.height,to.height,direction.distance,s.distance)-s.height;
  // (a height from the coarser DEM, approx, can clear the line but never block it)
  if(s.approx){if(clearance<=margin)missing++;continue}
  if(clearance<minimum){minimum=clearance;obstruction=s.distance}
 }
 return {status:minimum< -margin?'blocked':missing||minimum<=margin||!Number.isFinite(minimum)?'unknown':'sample-clear',direction,clearance:Number.isFinite(minimum)?minimum:null,obstruction,missing};
}
export function angularSeparation(a,b){
 const da=(a.alt-b.alt)*DEG,db=angleDelta(a.az,b.az)*DEG;
 const h=Math.sin(da/2)**2+Math.cos(a.alt*DEG)*Math.cos(b.alt*DEG)*Math.sin(db/2)**2;
 return 2*Math.asin(Math.sqrt(clamp(h,0,1)))/DEG;
}
// G5 candidate generator: trace back from a fixed subject along the sun's
// local azimuth at the specified time. Recompute topocentric geometry at
// each candidate instead of claiming the reverse bearing is an exact match.
export function reverseCandidates(subject,date,minute,{minM=100,maxM=10000,radialStep=100,horizontalOffset=0,offsets=[-1,-.5,0,.5,1]}={}){
 if(!(minM>0&&maxM>=minM&&radialStep>0&&maxM<=70000))throw Error('Invalid search range');
 const sun=sunPosition(date,minute,subject.lat,subject.lon),points=[];
 for(let d=minM;d<=maxM+1e-8;d+=radialStep)for(const offset of offsets){
  const [lat,lon]=destination(subject.lat,subject.lon,sun.az+180-horizontalOffset+offset,d);
  if(lat<20||lat>46||lon<122||lon>154)continue;
  points.push({lat,lon,distance:d,offset});
 }
 return points;
}
export function evaluateAlignment(observer,subject,date,minute,{tolerance=.27,verticalOffset=0,horizontalOffset=0,centerOnly=false}={}){
 const target=targetDirection(observer,subject),sun=sunPosition(date,minute,observer.lat,observer.lon);
 const separation=angularSeparation({...target,az:wrap(target.az+horizontalOffset),alt:target.alt+verticalOffset},sun);
 return {target,sun,separation,matched:separation<=tolerance+(centerOnly?0:sun.radius)};
}
// G4: assess a sampled horizon against the geometric sea-level dip. Any
// known foreground obstruction is decisive; absent data is never "clear".
export function horizonCorridor({angles,complete,eye,az,radius=.27,step=.25,tolerance=.05}){
 const dip=-Math.acos(R/(R+Math.max(0,eye)))/DEG;
 let max=-Infinity,unknown=false,checked=0;
 const first=Math.floor((az-radius)/step),last=Math.ceil((az+radius)/step);
 for(let j=first;j<=last;j++){
  const i=((j%angles.length)+angles.length)%angles.length,v=angles[i];
  if(!Number.isFinite(v)){unknown=true;continue}
  checked++;max=Math.max(max,v);if(!complete[i])unknown=true;
 }
 return {status:max>dip+tolerance?'blocked':unknown||!checked?'unknown':'sample-clear',dip,max:Number.isFinite(max)?max:null,checked};
}
