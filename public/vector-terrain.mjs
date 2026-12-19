import {R,DEG,panoramaY} from './core.mjs';
import {surfaceColor,duplicateWaterSlopes} from './coast-surface.mjs';
import {shadeColor} from './scene-light-engine.mjs';
import {textureSize} from './terrain-render-policy.mjs';
import {drawGlitter} from './painterly.mjs';

// Geometry is reconstructed only for display. No new terrain elevations or
// visibility claims are returned to the analytical engine.
const angle=s=>Math.atan(s)/DEG;
const bucket=d=>Math.floor(Math.log(Math.max(2,d)/2)/Math.log(1.65));
const representative=k=>2*1.65**(k+.5);
// Mean slope of the parts whose height (s) lies in [lo,hi]; the nearest part if none.
function sliceSlope(parts,lo,hi){
 let w=0,gx=0,e=0,ew=0,best=null,gap=Infinity;
 for(const p of parts){
  if(p.s>=lo&&p.s<=hi){w+=p.w;gx+=p.gx*p.w;if(Number.isFinite(p.elev)){e+=p.elev*p.w;ew+=p.w}}
  const g=Math.min(Math.abs(p.s-lo),Math.abs(p.s-hi));if(g<gap){gap=g;best=p}
 }
 return w>0?{gx:gx/w,elev:ew>0?e/ew:NaN}:best;
}
function mergeSlope(a,b,w){const t=a.w+w,f=w/t,e=Number.isFinite(a.elev)&&Number.isFinite(b.elev)?a.elev+(b.elev-a.elev)*f:Number.isFinite(a.elev)?a.elev:b.elev;return {gx:a.gx+(b.gx-a.gx)*f,gy:a.gy+(b.gy-a.gy)*f,elev:e,w:t}}
const slopeAt=(d,m,b)=>d>0?m+b/d:b<0?-Infinity:Infinity;
// slope: optional face slope {gx,gy,elev}; merged intervals keep its extent-weighted mean.
function addInterval(out,kind,d,lo,hi,slope=null){
 if(!(hi>lo)||!Number.isFinite(d)||d<=0)return;
 const key=kind+':'+bucket(d),row=out.get(key)??[];
 const last=row.at(-1),w=hi-lo;
 if(last&&lo<=last.hi+1e-9){last.hi=Math.max(hi,last.hi);last.distance=Math.min(d,last.distance);if(slope&&last.slope){last.slope=mergeSlope(last.slope,slope,w);last.parts.push({s:(lo+hi)/2,w,...slope})}}
 else row.push({kind,distance:d,lo,hi,slope:slope&&{...slope,w},parts:slope?[{s:(lo+hi)/2,w,...slope}]:null});
 out.set(key,row);
}
export function rayBands(surface,eye){
 const out=new Map();let previous=-Infinity;
 for(const p of surface.segments){
  const lower=Math.max(previous,slopeAt(p.near,p.m,p.b));
  if(p.near<p.d&&p.b!==0&&p.hi>lower){
   // Split at logarithmic distance boundaries; neighboring radial samples
   // within the same depth group form one connected display interval.
   const near=Math.max(2,p.near),far=p.d,water=duplicateWaterSlopes(surface,p,eye);
   for(let k=bucket(near);k<=bucket(far);k++){
    const a=Math.max(near,2*1.65**k),b=Math.min(far,2*1.65**(k+1));
    if(b<=a)continue;
    const lo=Math.max(lower,slopeAt(a,p.m,p.b)),hi=Math.min(p.hi,slopeAt(b,p.m,p.b));
    let remaining=[[lo,hi]];
    for(const [u,v] of water){
     remaining=remaining.flatMap(([l,r])=>v<=l||u>=r?[[l,r]]:[[l,Math.min(r,u)],[Math.max(l,v),r]].filter(([a,b])=>b>a));
    }
    // Radial slope and elevation at this band from the segment's own line (h = m d + b
    // relative to the eye, curvature removed); lateral slope from the worker.
    const rd=Math.sqrt(a*b);
    for(const [l,r] of remaining)addInterval(out,'land',rd,l,r,p.gx===undefined?null:{gx:p.gx,gy:p.m+rd/R,elev:p.m*rd+p.b+eye+rd*rd/(2*R)});
   }
  }
  previous=Math.max(previous,p.hi);
 }
 if(eye>0){
  const horizonDistance=Math.sqrt(2*R*eye),s=d=>-eye/d-d/(2*R);
  // Every ray must use the same physical distance bins. Binning an entire
  // water range by its midpoint makes identical water split into unrelated
  // polygons when its far endpoint changes by even one DEM sample.
  for(const [start,end] of surface.water??[]){
   const near=Math.max(2,start),far=Math.min(horizonDistance,end);
   if(!(far>near))continue;
   for(let k=bucket(near);k<=bucket(far);k++){
    const a=Math.max(near,2*1.65**k),b=Math.min(far,2*1.65**(k+1));
    if(b>a)addInterval(out,'water',Math.sqrt(a*b),s(a),s(b));
   }
  }
 }
 return out;
}
// Connect overlapping angular intervals of comparable depth; an unmatched
// measured interval closes at the midpoint as a triangle, not a color smear.
// Vertical bounds are still the observed angular extents on the sampled ray.
export function connectBands(a,b,x0,x1){
 const result=[],mid=(x0+x1)/2;
 const left=[...a.values()].flat(),right=[...b.values()].flat(),used=new Set();
 const emit=(l,r)=>{
  const q=l??r,d=l&&r?Math.sqrt(l.distance*r.distance):q.distance;
  const key=q.kind+':'+bucket(d);
  // An unpaired water interval ends at the angular midpoint with its full
  // measured vertical extent. Tapering a planar surface to a vertex makes
  // holes/spikes extending all the way from the shoreline to the horizon.
  const points=l&&r?[[x0,l.hi],[x1,r.hi],[x1,r.lo],[x0,l.lo]]:
   q.kind==='water'?(l?[[x0,l.hi],[mid,l.hi],[mid,l.lo],[x0,l.lo]]:[[mid,r.hi],[x1,r.hi],[x1,r.lo],[mid,r.lo]]):
   l?[[x0,l.hi],[mid,l.lo],[x0,l.lo]]:[[mid,r.lo],[x1,r.hi],[x1,r.lo]];
  const slope=l?.slope&&r?.slope?mergeSlope({...l.slope,w:1},r.slope,1):(l??r).slope??null;
  result.push({key,kind:q.kind,distance:d,points,slope,left:l,right:r});
 };
 // Match water only within the same physical depth band; allow land across
 // an adjacent bin if the measured angular extents actually overlap and
 // the distances are compatible. This avoids a fake crack at a bin edge.
 for(const l of left){
  let best=-1,score=-Infinity;
  for(let i=0;i<right.length;i++){
   if(used.has(i))continue;
   const r=right[i];if(l.kind!==r.kind)continue;
   const ratio=Math.max(l.distance,r.distance)/Math.min(l.distance,r.distance);
   if(l.kind==='water'?bucket(l.distance)!==bucket(r.distance):ratio>1.65)continue;
   const overlap=Math.min(l.hi,r.hi)-Math.max(l.lo,r.lo);
   if(overlap<=0)continue;
   const union=Math.max(l.hi,r.hi)-Math.min(l.lo,r.lo);
   const v=overlap/union-Math.log(ratio);
   if(v>score){score=v;best=i}
  }
  if(best>=0){used.add(best);emit(l,right[best])}else emit(l,null);
 }
 right.forEach((r,i)=>{if(!used.has(i))emit(null,r)});
 return result;
}
// paint: a painterly.mjs paintContext, or null for the standard colours.
export function vectorTerrainTexture(profile,view,w,h,distanceColor=true,shade=null,pixelRatio=1,step=.25,paint=null){
 const {width:rw,height:rh}=textureSize(w,h,pixelRatio),canvas=document.createElement('canvas');canvas.width=rw;canvas.height=rh;
 const c=canvas.getContext('2d'),scale=w/view.fov,eye=profile.ground+profile.height;
 c.setTransform(rw/w,0,0,rh/h,0,0);
 const x=a=>w/2+(a-view.az)*scale,y=s=>h/2+(panoramaY(view.pitch)-panoramaY(angle(s)))*scale;
 const start=Math.floor((view.az-view.fov/2)/step),end=Math.ceil((view.az+view.fov/2)/step),N=profile.surfaces.length;
 const idx=i=>((i%N)+N)%N;
 // Unresolved spans beneath the analytical skyline are a neutral background.
 // Draw the continuous measured skyline as a polygon, never nearest-ray columns.
 const neutral=paint?paint.layer(20000).bottom:shadeColor([76,87,95],shade,0,0,w,h,null);c.fillStyle='rgb('+neutral.join(',')+')';let run=[];
 // Painted: the neutral fill sits 1.5 px below the skyline so its antialiased edge never
 // shows as a dark outline above the painted layers.
 const drop=paint?1.5:0;
 function flush(){if(run.length>=2){c.beginPath();c.moveTo(run[0][0],h);for(const p of run)c.lineTo(p[0],p[1]+drop);c.lineTo(run.at(-1)[0],h);c.closePath();c.fill()}run=[]}
 for(let i=start;i<=end;i++){const a=profile.total[idx(i)];if(a==null){flush();continue}run.push([x(i*step),h/2+(panoramaY(view.pitch)-panoramaY(a))*scale])}flush();
 // Build only visible angular strips. All polygons at a given depth/material
 // are batched; far surfaces are painted before near surfaces. No cross-depth
 // color interpolation. Canvas supplies edge antialiasing.
 let left=rayBands(profile.surfaces[idx(start)],eye);const groups=new Map();
 for(let i=start;i<end;i++){
  const right=rayBands(profile.surfaces[idx(i+1)],eye);
  for(const poly of connectBands(left,right,x(i*step),x((i+1)*step))){
   const pts=poly.points.map(([px,s])=>[px,y(s)]);
   if(pts.every(p=>p[1]<0)||pts.every(p=>p[1]>h))continue;
   const k=Number(poly.key.split(':')[1]),d=representative(k);
   const cx=pts.reduce((sum,p)=>sum+p[0],0)/pts.length,cy=pts.reduce((sum,p)=>sum+p[1],0)/pts.length;
   let color;
   if(paint){
    // Painted look (owner's sample): each depth layer is one shape with its own colour
    // ramp, split into sunlit and shaded sides by its ridges running down (lateral slope).
    const group=groups.get(poly.key)??{depth:d,kind:poly.kind,faces:new Map(),painted:[]};groups.set(poly.key,group);
    // Cut a quad into ~3 px slices up the face; each slice edge takes the lateral slope of
    // the terrain at that height, and the slice is split where the facing changes sign,
    // so the boundary between sides runs down the face along the ridge or valley.
    const x0=x(i*step),x1=x((i+1)*step),L=poly.left,Rt=poly.right;
    const facing=(gx,px)=>-gx*Math.sin((paint.sun.az-(view.az+(px-w/2)/scale))*DEG);
    if(pts.length===4&&L?.parts&&Rt?.parts){
     const n=Math.max(1,Math.min(32,Math.round(Math.max(pts[3][1]-pts[0][1],pts[2][1]-pts[1][1])/3)));
     const lerp=(p,q,t)=>[p[0]+(q[0]-p[0])*t,p[1]+(q[1]-p[1])*t];
     // Facing and elevation at height fraction t on a ray edge, averaged over ±3 slices.
     const at=(iv,t,px)=>{const e=iv.hi-iv.lo,c=iv.hi-e*t,pad=3*e/n,q=sliceSlope(iv.parts,c-pad,c+pad);return {f:facing(q?.gx??0,px),elev:q?.elev}};
     // Each slice boundary: where along it the side changes (u) and which side is on the left.
     const cut=t=>{const l=at(L,t,x0),r=at(Rt,t,x1),lit=l.f>=0;return {u:lit===(r.f>=0)?1:l.f/(l.f-r.f),lit,elev:Math.max(l.elev??-Infinity,r.elev??-Infinity)}};
     let upper=cut(0);
     for(let j=0;j<n;j++){
      const t0=j/n,t1=(j+1)/n,lower=cut(t1),a=lerp(pts[0],pts[3],t0),b=lerp(pts[1],pts[2],t0),c2=lerp(pts[1],pts[2],t1),d2=lerp(pts[0],pts[3],t1),elev=Math.max(upper.elev,lower.elev);
      if(upper.lit===lower.lit){
       // The dividing line runs from the upper boundary's cut to the lower one's.
       const tp=lerp(a,b,upper.u),bp=lerp(d2,c2,lower.u);
       group.painted.push({pts:[a,tp,bp,d2],lit:upper.lit,elev});
       if(upper.u<1||lower.u<1)group.painted.push({pts:[tp,b,c2,bp],lit:!upper.lit,elev});
      }else{const mid=cut((t0+t1)/2);group.painted.push({pts:[a,b,c2,d2],lit:mid.u>=.5?mid.lit:!mid.lit,elev})}
      upper=lower;
     }
    }else{const sl=poly.slope;group.painted.push({pts,lit:facing(sl?.gx??0,(x0+x1)/2)>=0,elev:sl?.elev})}
    continue;
   }else{
    const rgb=surfaceColor({kind:poly.kind,distance:poly.kind==='water'?600:d},distanceColor);
    // One illumination sample per displayed face. Use actual face depth for
    // receiver compatibility, rather than its logarithmic palette band.
    color=shadeColor(rgb,shade,cx,cy,w,h,{kind:poly.kind,distance:poly.distance});
   }
   const key=poly.key,group=groups.get(key)??{depth:d,kind:poly.kind,faces:new Map()};
   const fill='rgb('+color.join(',')+')',faces=group.faces.get(fill)??[];
   faces.push(pts);group.faces.set(fill,faces);groups.set(key,group);
  }
  left=right;
 }
 const style=paint?.style,degree=scale,horizonY=h/2+(panoramaY(view.pitch)-panoramaY(0))*scale;
 // Water mask for the sun glitter: water faces add, nearer land faces remove.
 const mask=paint?document.createElement('canvas'):null,m=mask?.getContext('2d');
 if(m){mask.width=rw;mask.height=rh;m.setTransform(rw/w,0,0,rh/h,0,0)}
 for(const group of [...groups.values()].sort((a,b)=>b.depth-a.depth)){
  if(group.painted?.length){
   // Two tones per layer: the side facing the sun and the side away from it.
   const tones=[new Path2D(),new Path2D()],snows=[new Path2D(),new Path2D()],all=new Path2D();let top=Infinity,bottom=-Infinity;
   for(const f of group.painted){
    const d=new Path2D('M'+f.pts.map(q=>q.join(' ')).join('L')+'Z');all.addPath(d);
    for(const q of f.pts){top=Math.min(top,q[1]);bottom=Math.max(bottom,q[1])}
    const k=f.lit?0:1;
    tones[k].addPath(d);if(group.kind==='land'&&paint.snowy(f.elev))snows[k].addPath(d);
   }
   bottom=Math.min(bottom,h);if(!(bottom>top))bottom=top+1;
   if(group.kind==='water'){c.fillStyle='rgb('+paint.water(group.depth,view.az).join(',')+')';c.fill(all)}
   else{
    const L=paint.layer(group.depth),ramp=(a,b)=>{const g=c.createLinearGradient(0,top,0,bottom);g.addColorStop(0,'rgb('+a.map(Math.round).join(',')+')');g.addColorStop(1,'rgb('+b.map(Math.round).join(',')+')');return g};
    c.save();
    // A hairline in the same fill closes the antialiased seams between the two sides.
    c.lineWidth=.6;L.tones.forEach((f,k)=>{c.fillStyle=c.strokeStyle=ramp(L.top.map(v=>v*f),L.bottom.map(v=>v*f));c.fill(tones[k]);c.stroke(tones[k]);c.fillStyle=ramp(L.snow.map(v=>v*f),L.snow.map(v=>v*f*.82));c.fill(snows[k])});
    c.restore();
   }
   if(m){m.globalCompositeOperation=group.kind==='water'?'source-over':'destination-out';m.fillStyle='#fff';m.fill(all)}
  }
  for(const [fill,faces] of group.faces){
   c.fillStyle=fill;c.beginPath();
   for(const p of faces){c.moveTo(...p[0]);for(let i=1;i<p.length;i++)c.lineTo(...p[i]);c.closePath()}
   c.fill();
  }
 }
 if(paint){
  const delta=((paint.sun.az-view.az)%360+540)%360-180;
  if(paint.sun.alt>-1)drawGlitter(c,mask,w,h,w/2+delta*scale,horizonY,degree,paint.light);
 }
 return canvas;
}
