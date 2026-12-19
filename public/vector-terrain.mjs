import {R,DEG,panoramaY} from './core.mjs';
import {surfaceColor,duplicateWaterSlopes} from './coast-surface.mjs';
import {shadeColor} from './scene-light-engine.mjs';
import {textureSize} from './terrain-render-policy.mjs';
import {drawMist,drawGlitter,drawGrain} from './painterly.mjs';

// Geometry is reconstructed only for display. No new terrain elevations or
// visibility claims are returned to the analytical engine.
const angle=s=>Math.atan(s)/DEG;
const bucket=d=>Math.floor(Math.log(Math.max(2,d)/2)/Math.log(1.65));
const representative=k=>2*1.65**(k+.5);
const slopeAt=(d,m,b)=>d>0?m+b/d:b<0?-Infinity:Infinity;
function addInterval(out,kind,d,lo,hi){
 if(!(hi>lo)||!Number.isFinite(d)||d<=0)return;
 const key=kind+':'+bucket(d),row=out.get(key)??[];
 const last=row.at(-1);
 if(last&&lo<=last.hi+1e-9){last.hi=Math.max(hi,last.hi);last.distance=Math.min(d,last.distance)}
 else row.push({kind,distance:d,lo,hi});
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
    for(const [l,r] of remaining)addInterval(out,'land',Math.sqrt(a*b),l,r);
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
  result.push({key,kind:q.kind,distance:d,points});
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
 const neutral=paint?paint.land(20000,view.az,0):shadeColor([76,87,95],shade,0,0,w,h,null);c.fillStyle='rgb('+neutral.join(',')+')';let run=[];
 function flush(){if(run.length>=2){c.beginPath();c.moveTo(run[0][0],h);for(const p of run)c.lineTo(...p);c.lineTo(run.at(-1)[0],h);c.closePath();c.fill()}run=[]}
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
    // Lateral gradient from the top edge (both axes are angles at the same range).
    const az=view.az+(cx-w/2)/scale,top=pts.length===4?-(pts[1][1]-pts[0][1])/(pts[1][0]-pts[0][0]||1):0;
    // The layer's depth (not each face's own) keeps one colour per layer: no stripes.
    color=(poly.kind==='water'?paint.water(d,az):paint.land(d,az,top)).map(v=>Math.round(v/3)*3);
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
 const mists=[...(style?.mist??[])];
 // Water mask for the sun glitter: water faces add, nearer land faces remove.
 const mask=paint?document.createElement('canvas'):null,m=mask?.getContext('2d');
 if(m){mask.width=rw;mask.height=rh;m.setTransform(rw/w,0,0,rh/h,0,0)}
 for(const group of [...groups.values()].sort((a,b)=>b.depth-a.depth)){
  while(mists.length&&group.depth<mists[0]){mists.shift();drawMist(c,w,h,horizonY,degree,paint.haze(view.az))}
  if(style?.soften&&group.depth>20000)c.filter=`blur(${style.soften}px)`;
  for(const [fill,faces] of group.faces){
   c.fillStyle=fill;c.beginPath();
   for(const p of faces){c.moveTo(...p[0]);for(let i=1;i<p.length;i++)c.lineTo(...p[i]);c.closePath()}
   c.fill();
   if(m){m.globalCompositeOperation=group.kind==='water'?'source-over':'destination-out';m.fillStyle='#fff';m.fill(new Path2D(faces.map(p=>'M'+p.map(q=>q.join(' ')).join('L')+'Z').join('')))}
  }
  c.filter='none';
 }
 if(paint){
  const delta=((paint.sun.az-view.az)%360+540)%360-180;
  if(paint.sun.alt>-1)drawGlitter(c,mask,w,h,w/2+delta*scale,horizonY,degree,paint.light);
  drawGrain(c,w,h,style.grain);
 }
 return canvas;
}
