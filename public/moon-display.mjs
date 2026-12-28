import {DEG,clamp,wrap} from './core.mjs';
import {project} from './field-engine.mjs';
import {SUN_MIN_DIAMETER} from './solar-display.mjs';

export const MOON_TRACK='#a9c4e6',MOON_TEXT='#d6e4f7';
// 0 with the sun 6 deg or more below the horizon, 1 by day: the Moon pales in a bright sky.
const skyLight=sunAlt=>clamp((sunAlt+6)/12,0,1);
export function moonDisplayRadius(m,view,w,minimum){
 const r=m.radius*w/view.fov/Math.max(.05,Math.cos(m.alt*DEG));
 return minimum?Math.max(SUN_MIN_DIAMETER/2,r):r;
}
// Lit part of the unit disk, x right and y up: the bright limb and the terminator.
export function litOutline(lit,limb,n=24){
 const s=[Math.sin(limb*DEG),Math.cos(limb*DEG)],e=[s[1],-s[0]],out=[];
 const add=(x,d)=>out.push([x*e[0]+d*s[0],x*e[1]+d*s[1]]);
 for(let i=0;i<=n;i++){const a=i*Math.PI/n;add(Math.cos(a),Math.sin(a))}
 for(let i=1;i<n;i++){const a=Math.PI*(1-i/n);add(Math.cos(a),(1-2*lit)*Math.sin(a))}
 return out;
}
// Unit-disk points on the sky, projected like the terrain; false across the view's back seam.
function trace(c,m,points,view,w,h,minimum){
 const a=m.az*DEG,b=m.alt*DEG,r=Math.tan(m.radius*DEG),center=project(m.az,m.alt,view,w,h);
 const f=[Math.cos(b)*Math.sin(a),Math.cos(b)*Math.cos(a),Math.sin(b)],right=[Math.cos(a),-Math.sin(a),0],up=[-Math.sin(b)*Math.sin(a),-Math.sin(b)*Math.cos(a),Math.cos(b)];
 const q=points.map(([x,y])=>{const v=f.map((k,i)=>k+r*(x*right[i]+y*up[i]));return project(wrap(Math.atan2(v[0],v[1])/DEG),Math.atan2(v[2],Math.hypot(v[0],v[1]))/DEG,view,w,h)});
 if(Math.max(...q.map(p=>p[0]))-Math.min(...q.map(p=>p[0]))>w/2)return false;
 const k=moonDisplayRadius(m,view,w,minimum)/moonDisplayRadius(m,view,w,false);
 c.beginPath();q.forEach(([x,y],i)=>{const px=center[0]+(x-center[0])*k,py=center[1]+(y-center[1])*k;if(i)c.lineTo(px,py);else c.moveTo(px,py)});c.closePath();
 return true;
}
const CIRCLE=Array.from({length:48},(_,i)=>[Math.cos(i*Math.PI/24),Math.sin(i*Math.PI/24)]);
export const moonDiskPath=(c,m,view,w,h,minimum=false)=>trace(c,m,CIRCLE,view,w,h,minimum);
// visible: fraction of the disk above the terrain (the glow fades with it).
export function drawMoon(c,m,view,w,h,{minimum=false,sunAlt=-90,visible=1}={}){
 const [x,y]=project(m.az,m.alt,view,w,h),r=moonDisplayRadius(m,view,w,minimum),day=skyLight(sunAlt),glow=.4*m.lit*(1-day)*visible;
 if(glow>.01){
  const outer=r+Math.max(14,r*1.2),g=c.createRadialGradient(x,y,r*.9,x,y,outer);
  g.addColorStop(0,`rgba(214,226,246,${glow})`);g.addColorStop(.4,`rgba(190,208,238,${glow*.35})`);g.addColorStop(1,'rgba(180,200,235,0)');
  c.save();c.fillStyle=g;c.fillRect(x-outer,y-outer,2*outer,2*outer);c.restore();
 }
 c.save();
 // The unlit part: faint at night (earthshine), the sky itself by day.
 if(day<1&&moonDiskPath(c,m,view,w,h,minimum)){c.fillStyle=`rgba(120,136,166,${.35*(1-day)})`;c.fill()}
 if(trace(c,m,litOutline(m.lit,m.limb),view,w,h,minimum)){c.fillStyle=`rgba(248,245,234,${1-.2*day})`;c.fill()}
 c.restore();
}
