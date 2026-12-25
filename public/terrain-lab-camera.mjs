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

// Rotation from a new camera's local ENU into the fixed mesh ENU frame.
export function cameraFrame(origin,observer){const p=observer.lat*DEG,q=origin.lat*DEG,d=(observer.lon-origin.lon)*DEG,sp=Math.sin(p),cp=Math.cos(p),sq=Math.sin(q),cq=Math.cos(q),sd=Math.sin(d),cd=Math.cos(d);return [[cd,sq*sd,-cq*sd],[-sp*sd,cq*cp+sq*sp*cd,sq*cp-cq*sp*cd],[cp*sd,cq*sp-sq*cp*cd,sq*sp+cq*cp*cd]]}
export function rotateCameraVector(frame,v){return frame[0].map((_,i)=>frame[0][i]*v[0]+frame[1][i]*v[1]+frame[2][i]*v[2])}
