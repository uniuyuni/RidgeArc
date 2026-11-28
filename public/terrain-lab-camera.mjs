import {DEG} from './core.mjs';
// AABB rejection against the exact perspective frustum. Conservative:
// a box crossing any plane remains drawable. Never used for shadow casters.
export function cameraPlanes(az,pitch,fov,aspect,eye){
 const a=az*DEG,p=pitch*DEG,c=Math.cos(p),s=Math.sin(p),f=1/Math.tan(fov*DEG/2);
 const right=[Math.cos(a),-Math.sin(a),0],up=[-Math.sin(a)*s,-Math.cos(a)*s,c],forward=[Math.sin(a)*c,Math.cos(a)*c,s];
 const plane=(v,offset=0)=>[...v,offset-v[2]*eye],mix=(v,k)=>forward.map((x,i)=>x+v[i]*k);
 return [plane(forward,-.25),plane(forward.map(x=>-x),120000),plane(mix(right,f)),plane(mix(right,-f)),plane(mix(up,f*aspect)),plane(mix(up,-f*aspect))];
}
export function outsideFrustum(b,planes){
 return planes.some(([x,y,z,k])=>x*b[x>=0?3:0]+y*b[y>=0?4:1]+z*b[z>=0?5:2]+k<-.05);
}
export function dragAngles(start,dx,dy,width,fov){
 const k=2*Math.tan(fov*DEG/2)/Math.max(1,width);
 const az=((start.az-Math.atan(dx*k)/DEG)%360+360)%360;
 return {az,pitch:Math.max(-30,Math.min(30,start.pitch+Math.atan(dy*k)/DEG))};
}
