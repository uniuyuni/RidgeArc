import {DEG,R,sunPosition} from './core.mjs';
import {OBSERVER} from './terrain-lab-mesh.mjs';
export const LIGHT_RANGE=160000;
export function direction(az,alt){const a=az*DEG,h=alt*DEG,c=Math.cos(h);return [Math.sin(a)*c,Math.cos(a)*c,Math.sin(h)]}
export function solarFrame(date,minute,observer=OBSERVER){
 const s=sunPosition(date,minute,observer.lat,observer.lon);
 const sun=direction(s.az,s.geo),a=s.az*DEG,h=s.geo*DEG;
 const right=[Math.cos(a),-Math.sin(a),0],up=[-Math.sin(a)*Math.sin(h),-Math.cos(a)*Math.sin(h),Math.cos(h)];
 return {...s,sun,right,up,apparent:direction(s.az,s.alt)};
}
export const dot=(a,b)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2];
export function earthBlocks(p,sun){
 const [x,y,z]=p,b=x*sun[0]+y*sun[1]+(R+z)*sun[2],c=2*R*z+x*x+y*y+z*z;
 return b<0&&b*b>Math.max(0,c);
}
export function lightCoordinates(p,frame,half){
 return [dot(p,frame.right)/half*.5+.5,dot(p,frame.up)/half*.5+.5,.5-dot(p,frame.sun)/(2*LIGHT_RANGE)];
}
export function surfacePoint(lat,lon,height,observer=OBSERVER){
 const p=lat*DEG,p0=observer.lat*DEG,l=(lon-observer.lon)*DEG,r=R+height;
 return [r*Math.cos(p)*Math.sin(l),r*(Math.cos(p0)*Math.sin(p)-Math.sin(p0)*Math.cos(p)*Math.cos(l)),r*(Math.sin(p0)*Math.sin(p)+Math.cos(p0)*Math.cos(p)*Math.cos(l))-R];
}
// Artistic illumination, not a radiometric sky model.
export function skyPalette(alt){
 const t=Math.max(0,Math.min(1,(alt+8)/20)),q=Math.max(0,Math.min(1,(alt+8)/8));
 return [.055+(.49-.055)*t,.075+(.64-.075)*t,.13+(.74-.13)*t].map((x,i)=>x+[.12,.045,0][i]*q*(1-t));
}

// Conservative projection of loaded mesh AABBs. A narrow light-space
// vertical extent at low solar altitude avoids wasting shadow texels.
export function shadowRect(bounds,frame,pad=300){
 if(!bounds.length)return [0,0,90000,90000];
 let lo=[Infinity,Infinity],hi=[-Infinity,-Infinity];
 for(const b of bounds)for(const x of [b[0],b[3]])for(const y of [b[1],b[4]])for(const z of [b[2],b[5]]){
  const p=[x,y,z],v=[dot(p,frame.right),dot(p,frame.up)];
  for(let i=0;i<2;i++){lo[i]=Math.min(lo[i],v[i]);hi[i]=Math.max(hi[i],v[i])}
 }
 return [(lo[0]+hi[0])/2,(lo[1]+hi[1])/2,Math.max(1500,(hi[0]-lo[0])/2+pad),Math.max(1500,(hi[1]-lo[1])/2+pad)];
}
export function rectLightCoordinates(p,frame,r){
 return [(dot(p,frame.right)-r[0])/(2*r[2])+.5,(dot(p,frame.up)-r[1])/(2*r[3])+.5,.5-dot(p,frame.sun)/(2*LIGHT_RANGE)];
}
