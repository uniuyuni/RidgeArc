import {DEG,panoramaY,panoramaAltitude,wrap,clamp} from './core.mjs';
// Same Mercator-altitude projection as FIELD. Render a conservative
// perspective envelope, then sample it in angular coordinates.
export function panoramaSource(view,w,h,limit=4096,samples=1){
 const half=view.fov*DEG/2,center=panoramaY(view.pitch)*DEG,halfY=half*h/w;
 const lo=panoramaAltitude((center-halfY)/DEG)*DEG,hi=panoramaAltitude((center+halfY)/DEG)*DEG;
 const p=(lo+hi)/2,c=Math.cos(p),s=Math.sin(p),t0=Math.tan(lo),t1=Math.tan(hi),cd=Math.cos(half);
 const denominator=c*cd+Math.min(s*t0,s*t1);
 if(denominator<=0||half>=Math.PI/2)throw Error('2D投影の範囲が広すぎます');
 // Use conservative extrema of numerator and denominator independently.
 const maxX=Math.sin(half)/denominator;
 const maxY=Math.max(...[t0,t1].flatMap(t=>[cd,1].map(d=>Math.abs(c*t-s*d))))/denominator;
 const margin=1.02;
 const x=Math.max(.001,maxX*margin),y=Math.max(.001,maxY*margin);
 // Native central angular density; cap both dimensions together.
 const density=w/(2*half)*Math.max(1,samples),factor=Math.min(density,limit/(2*x),limit/(2*y));
 // Bucket allocations so tiny zoom/tilt changes do not recreate the FBO.
 const bucket=v=>Math.max(2,Math.min(limit,Math.ceil(v/32)*32));
 const sw=bucket(2*x*factor),sh=bucket(2*y*factor);
 const scale=Math.min(1/x,sh/(y*sw));
 return {az:view.az,pitch:p/DEG,fov:2*Math.atan(1/scale)/DEG,w:sw,h:sh,center,half,halfY};
}
export function panoramaUV(x,y,source){
 const a=x*source.half,t=Math.sinh(source.center+y*source.halfY),p=source.pitch*DEG;
 const z=Math.cos(p)*Math.cos(a)+Math.sin(p)*t;
 const f=1/Math.tan(source.fov*DEG/2);
 return [.5+.5*Math.sin(a)*f/z,.5+.5*(Math.cos(p)*t-Math.sin(p)*Math.cos(a))*f*source.w/source.h/z];
}
export function panoramaDrag(start,dx,dy,w,fov){
 const k=fov/Math.max(1,w);
 return {az:wrap(start.az-dx*k),pitch:clamp(panoramaAltitude(panoramaY(start.pitch)+dy*k),-30,30)};
}
