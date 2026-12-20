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
 let w=0,gx=0,gy=0,e=0,ew=0,dist=0,best=null,gap=Infinity;
 for(const p of parts){
  if(p.s>=lo&&p.s<=hi){w+=p.w;gx+=p.gx*p.w;gy+=p.gy*p.w;dist+=p.dist*p.w;if(Number.isFinite(p.elev)){e+=p.elev*p.w;ew+=p.w}}
  const g=Math.min(Math.abs(p.s-lo),Math.abs(p.s-hi));if(g<gap){gap=g;best=p}
 }
 return w>0?{gx:gx/w,gy:gy/w,elev:ew>0?e/ew:NaN,dist:dist/w}:best;
}
// Colour the painted land from the surface map. Colour by depth; among ground at about
// the same depth, high ground towards the light top colour and low ground towards the
// dark bottom one, so each ridge stands out against the foot of the range behind it.
// The sunlit/shaded side keeps the faces' own straight divides (a light blur only).
// Box average of the elevation (G) and depth (B) channels along each row, over opaque
// pixels whose depth is close to this one's: a different surface breaks the run.
// Returns [G, B, side strength |R-128|] per pixel, -1 where transparent.
// Sunlit and shaded faces from a layer's own skyline, as a painter splits a range: each
// stretch of skyline between a summit and a col is one face. A stretch rising to the
// right faces left, so it is sunlit when the sun is to the left. A face hangs from its
// stretch of skyline down to the ridge traced from its summit and a foot up to its col. Written to the facet map (R about 128).
function drawFacets(fm,all,pieces,paint,side,view,w,h,scale){
 fm.save();fm.clip(all);fm.fillStyle='rgb(128,128,128)';fm.fillRect(-w,0,3*w,h);
 if(side>.01){
  // Top envelope of the layer: the highest face point in each pixel column. The faces
  // reach past both screen edges (see the margin in vectorTerrainTexture), so summits
  // and cols are found the same way wherever the view is turned.
  let x0=Infinity,x1=-Infinity;for(const f of pieces)for(const q of f.pts){x0=Math.min(x0,q[0]);x1=Math.max(x1,q[0])}
  x0=Math.floor(x0);x1=Math.ceil(x1);if(!(x1>x0)){fm.restore();return}
  const top=new Float64Array(x1-x0+1).fill(Infinity);
  for(const f of pieces)for(let k=0;k<f.pts.length;k++){
   const a=f.pts[k],b=f.pts[(k+1)%f.pts.length],lo=Math.max(x0,Math.ceil(Math.min(a[0],b[0]))),hi=Math.min(x1,Math.floor(Math.max(a[0],b[0])));
   for(let x=lo;x<=hi;x++){const t=b[0]===a[0]?0:(x-a[0])/(b[0]-a[0]),y=a[1]+(b[1]-a[1])*t;if(y<top[x-x0])top[x-x0]=y}
  }
  // Summits and cols that stand out by at least 0.05° (whatever the zoom); smaller
  // rises are bumps on one face. Runs of columns with land are handled separately.
  const P=Math.max(2,.05*scale),runs=[];let run=null;
  for(let i=0;i<top.length;i++){
   if(!Number.isFinite(top[i])){run=null;continue}
   if(!run){run={from:i,to:i,turns:[]};runs.push(run)}run.to=i;
  }
  for(const r of runs){let dir=1,cand=r.from;
   for(let i=r.from+1;i<=r.to;i++){const y=top[i];
    if(dir>0){if(y<top[cand])cand=i;else if(y-top[cand]>P){r.turns.push({i:cand,summit:true});dir=-1;cand=i}}
    else{if(y>top[cand])cand=i;else if(top[cand]-y>P){r.turns.push({i:cand,summit:false});dir=1;cand=i}}
   }
  }
  // Which way the terrain faces, drawn from the pieces: white facing left, black right.
  const W=x1-x0+1,H=Math.ceil(h),sc=scratch(W,H),g=sc.getContext('2d');g.setTransform(1,0,0,1,-x0,0);g.clearRect(x0,0,W,H);
  for(const f of pieces){g.fillStyle=f.left?'#fff':'#000';g.beginPath();for(const q of f.pts)g.lineTo(q[0],q[1]);g.closePath();g.fill()}
  const px=g.getImageData(0,0,W,H).data,at=(x,y)=>{x=Math.round(x)-x0;if(x<0||y<0||x>=W||y>=H)return -1;const i=(y*W+x)*4;return px[i+3]<128?-1:px[i]>127?1:0};
  // The faces are divided only by lines running down from each summit (a ridge: ground
  // facing left on its left, right on its right) and each col (a valley: the reverse),
  // traced one pixel row at a time within a few px of the last point, bridging short
  // gaps, and smoothed over about one direction-spacing into a curve. No other edges
  // are drawn.
  const R=Math.max(6,Math.round(.25*scale*.75));
  function trace(turn){
   const want=turn.summit?[1,0]:[0,1],ys=Math.ceil(top[turn.i]),pts=[];let x=x0+turn.i,miss=0;
   for(let y=ys;y<H;y++){
    let best=null;
    for(let d=0;d<=3+miss&&best===null;d++)for(const xx of d?[x-d,x+d]:[x])if(at(xx-1,y)===want[0]&&at(xx,y)===want[1]){best=xx;break}
    if(best===null){if(++miss>6)break;continue}
    miss=0;x=best;pts.push([x,y]);
   }
   if(!pts.length)pts.push([x0+turn.i,ys]);
   const avg=list=>list.map((p,k)=>{let sx=0,n=0;for(let j=Math.max(0,k-R);j<=Math.min(list.length-1,k+R);j++){sx+=list[j][0];n++}return [sx/n,p[1]]});
   const xs=new Float64Array(H).fill(NaN),sm=avg(avg(pts));sm[0]=[x0+turn.i,ys];
   for(const [xx,yy] of sm)xs[yy]=xx;
   return {ys,xs,end:pts.at(-1)[1]};
  }
  for(const r of runs){
   const lines=[{ys:-1,end:H,xs:new Float64Array(H).fill(x0+r.from)},...r.turns.map(trace),{ys:-1,end:H,xs:new Float64Array(H).fill(x0+r.to)}];
   const at0=[r.from,...r.turns.map(t=>t.i),r.to];
   // Lines stay in order left to right, so faces never cross.
   for(let y=0;y<H;y++)for(let k=1;k<lines.length;k++){const a=lines[k-1].xs[y],b=lines[k].xs[y];if(Number.isFinite(a)&&Number.isFinite(b)&&b<a)lines[k].xs[y]=a}
   for(let k=0;k+1<lines.length;k++){
    const ia=at0[k],ib=at0[k+1];if(ib<=ia)continue;
    const rising=top[ib]<top[ia],xm=x0+(ia+ib)/2,az=view.az+(xm-w/2)/scale,sinRel=Math.sin((paint.sun.az-az)*Math.PI/180);
    // How much the face turns to the sun, continuous in the sun's direction: it fades
    // through even light as the sun passes, rather than flipping at once.
    const toward=rising?-sinRel:sinRel,v=Math.round(128+127*side*Math.max(-1,Math.min(1,toward)));
    // A face reaches only as far down as both its dividing lines were traced, and fades
    // to even light over its lowest quarter: where a ridge or valley cannot be followed
    // there is no straight edge invented for it.
    const A=lines[k],B=lines[k+1],yEnd=Math.min(A.end,B.end),yTop=Math.min(top[ia],top[ib]);
    if(!(yEnd>yTop+2))continue;
    const fade=fm.createLinearGradient(0,yTop,0,yEnd);fade.addColorStop(0,`rgb(${v},${v},${v})`);fade.addColorStop(.75,`rgb(${v},${v},${v})`);fade.addColorStop(1,'rgb(128,128,128)');
    fm.fillStyle=fade;fm.beginPath();
    for(let i=ia;i<=ib;i++)fm.lineTo(x0+i,top[i]-1);
    for(let y=Math.max(0,Math.ceil(top[ib]));y<=yEnd;y++)if(Number.isFinite(B.xs[y]))fm.lineTo(B.xs[y],y);
    for(let y=yEnd;y>=Math.max(0,Math.ceil(top[ia]));y--)if(Number.isFinite(A.xs[y]))fm.lineTo(A.xs[y],y);
    fm.closePath();fm.fill();
   }
  }
 }
 fm.restore();
}
let scratchCanvas=null;
function scratch(w,h){scratchCanvas??=document.createElement('canvas');const W=Math.ceil(w),H=Math.ceil(h);if(scratchCanvas.width!==W||scratchCanvas.height!==H){scratchCanvas.width=W;scratchCanvas.height=H}return scratchCanvas}
// Cast shadows from the scene-light receiver grid (how much of the sun the terrain toward
// it hides, per cell, whichever way the ground faces; design: painted 'shadows between mountains'). Per pixel: a distance-weighted
// bilinear blend of the neighbouring cells whose receiver depth matches this pixel's
// depth, then a smooth step, so the edge is a soft curve rather than the cell blocks.
// Unknown cells count as no shadow. Returns null without a computed grid.
function castShadows(grid,rw,rh,paint){
 if(!grid?.values||!grid.cols||!grid.rows)return null;
 const {cols,rows}=grid,cell=new Float32Array(cols*rows).fill(NaN);
 for(let k=0;k<cols*rows;k++){const v=grid.values[grid.index[k]];if(v&&v.hidden!=null)cell[k]=v.hidden}
 // A cell keeps its shadow only where most of its neighbours at a similar depth agree:
 // single cells (a gully, a bump) would read as scattered spots, not mountain shadows.
 const raw=cell.slice();
 for(let y=0;y<rows;y++)for(let x=0;x<cols;x++){const k=y*cols+x;if(!Number.isFinite(raw[k]))continue;let s=0,n=0;
  for(let dy=-1;dy<=1;dy++)for(let dx=-1;dx<=1;dx++){const xx=x+dx,yy=y+dy;if(xx<0||yy<0||xx>=cols||yy>=rows)continue;const q=yy*cols+xx,v=raw[q];if(!Number.isFinite(v))continue;const a=grid.depth[k],b=grid.depth[q];if(!a||!b||Math.max(a,b)/Math.min(a,b)>1.85)continue;s+=v;n++}
  cell[k]=n?s/n:raw[k]}
 const L=Math.log1p(60000/500),dist=D=>500*Math.expm1(D/255*L);
 return (j,x,y,D)=>{
  const fx=x/rw*cols-.5,fy=y/rh*rows-.5,cx=Math.floor(fx),cy=Math.floor(fy),d=dist(D);let s=0,wsum=0;
  for(const [ix,iy,w] of [[cx,cy,(1-(fx-cx))*(1-(fy-cy))],[cx+1,cy,(fx-cx)*(1-(fy-cy))],[cx,cy+1,(1-(fx-cx))*(fy-cy)],[cx+1,cy+1,(fx-cx)*(fy-cy)]]){
   if(ix<0||iy<0||ix>=cols||iy>=rows)continue;const k=iy*cols+ix,v=cell[k],rd=grid.depth[k];
   if(!Number.isFinite(v)||!rd)continue;
   const ratio=Math.max(rd,d)/Math.min(rd,d),m=w*Math.max(0,Math.min(1,(1.85-ratio)/.6));
   s+=v*m;wsum+=m;
  }
  if(!(wsum>.05))return 0;
  const t=Math.max(0,Math.min(1,(s/wsum-.35)/.3));return t*t*(3-2*t);
 };
}
function rowAverage(px,rw,rh,radius){
 const out=new Float32Array(rw*rh*3).fill(-1);
 for(let y=0;y<rh;y++){
  const base=y*rw;
  for(let x=0;x<rw;x++){
   const i=(base+x)*4;if(px[i+3]<128)continue;
   let g=0,b=0,s=0,n=0;const d=px[i+2];
   for(let k=Math.max(0,x-radius);k<=Math.min(rw-1,x+radius);k++){const q=(base+k)*4;if(px[q+3]<128||Math.abs(px[q+2]-d)>16)continue;g+=px[q+1];b+=px[q+2];s+=Math.abs(px[q]-128);n++}
   const o=(base+x)*3;out[o]=g/n;out[o+1]=b/n;out[o+2]=s/n;
  }
 }
 return out;
}
function shadeLand(c,map,snowMap,coverMap,facetMap,waterMask,belowSky,rw,rh,paint,shade=null){
 const cast=castShadows(shade,rw,rh,paint);
 const facet=facetMap.getContext('2d').getImageData(0,0,rw,rh).data;
 const blurred=document.createElement('canvas');blurred.width=rw;blurred.height=rh;const b=blurred.getContext('2d');
 // Colour uses a light blur only: enough to hide the steps between slices, not the layers.
 b.filter='blur(2px)';b.drawImage(map,0,0);b.filter='none';
 const fine=b.getImageData(0,0,rw,rh).data;b.clearRect(0,0,rw,rh);
 b.filter='blur(1px)';b.drawImage(snowMap,0,0);b.filter='none';
 const snow=b.getImageData(0,0,rw,rh).data,raw=map.getContext('2d').getImageData(0,0,rw,rh).data,cover=coverMap.getContext('2d').getImageData(0,0,rw,rh).data
 // The light-to-dark ramp runs simply from the top of the land to the bottom of the view,
 // the same everywhere, whatever the shading (the owner's direction, 2026-12-19).
 let yTop=rh;for(let i=0;i<cover.length;i+=4)if(cover[i+3]){yTop=Math.floor((i>>2)/rw);break}
 const span=Math.max(1,rh-yTop);
 // Depth and elevation step from strip to strip (vertical streaks): average them along
 // each row only, within one surface, so the ridge lines between layers stay sharp.
 const across=rowAverage(raw,rw,rh,Math.max(4,Math.round(rw/160)));
 const lut=Array.from({length:256},(_,k)=>paint.tone(k/255));
 const lit=paint.light.map(v=>Math.max(v,120)),dark=[28,22,46],out=b.createImageData(rw,rh),o=out.data;
 for(let i=0;i<raw.length;i+=4){
  const a=cover[i+3];if(!a||!(raw[i+3]||fine[i+3]))continue;
  // Colour from the lightly blurred map (no banding between slices); strength, snow and
  // coverage unblurred.
  const src=fine[i+3]?fine:raw,j=(i>>2)*3,ok=across[j]>=0,D=ok?Math.round(across[j+1]):src[i+2],T=lut[D],k=Math.max(0,Math.min(1,1-(((i>>2)/rw|0)-yTop)/span));let r,g,bl;
  if(snow[i]>127){const f=.82+.18*k;r=T.snow[0]*f;g=T.snow[1]*f;bl=T.snow[2]*f}
  else{r=T.bottom[0]+(T.top[0]-T.bottom[0])*k;g=T.bottom[1]+(T.top[1]-T.bottom[1])*k;bl=T.bottom[2]+(T.top[2]-T.bottom[2])*k}
  // Shadow cast by other mountains (no direct sun): a constant darkening, cool, and the
  // sunlit side of a face loses its light inside it.
  const sh=cast?cast(i>>2,(i>>2)%rw,((i>>2)/rw)|0,D):0;
  const strength=facet[i+3]?Math.abs(facet[i]-128)/127:0;
  if(strength>.01){const up=facet[i]>=128,col=up?lit:dark,w=strength*(up?.12*(1-sh):.16);r+=(col[0]-r)*w;g+=(col[1]-g)*w;bl+=(col[2]-bl)*w}
  if(sh>0){const f=1-.32*sh;r=(r*f)*(1-.1*sh)+dark[0]*.1*sh;g=(g*f)*(1-.1*sh)+dark[1]*.1*sh;bl=(bl*f)*(1-.1*sh)+dark[2]*.1*sh}
  o[i]=r;o[i+1]=g;o[i+2]=bl;o[i+3]=a;
 }
 // Gaps with no face (an interval seen on one ray only, a notch in a skyline) would show
 // the dark background as black wedges: below the measured skyline or the first land in a
 // column, a pixel with no land and no water takes the colour on its left (or above).
 const water=waterMask?waterMask.getContext('2d').getImageData(0,0,rw,rh).data:null,sky=belowSky.getContext('2d').getImageData(0,0,rw,rh).data,seen=new Uint8Array(rw);
 for(let y=0;y<rh;y++)for(let x=0;x<rw;x++){
  const i=(y*rw+x)*4;
  if(o[i+3]>=250){seen[x]=1;continue}
  if(!(seen[x]||sky[i+3]>128)||(water&&water[i+3]>0))continue;
  const from=x>0&&o[i-1]>=0&&o[i+3-4]>=250?i-4:y>0&&o[i-rw*4+3]>=250?i-rw*4:-1;
  if(from<0)continue;o[i]=o[from];o[i+1]=o[from+1];o[i+2]=o[from+2];o[i+3]=255;
 }
 b.putImageData(out,0,0);
 c.save();c.setTransform(1,0,0,1,0,0);c.drawImage(blurred,0,0);c.restore();
}
// Keep the part of a polygon where value[key]*sign >= 0; vertices carry their values,
// which are interpolated linearly where an edge crosses zero (Sutherland-Hodgman).
function clip(poly,key,sign){
 const out=[];
 for(let i=0;i<poly.length;i++){
  const a=poly[i],b=poly[(i+1)%poly.length],va=a[key]*sign,vb=b[key]*sign;
  if(va>=0)out.push(a);
  if((va>=0)!==(vb>=0)){const t=va/(va-vb),v={p:[a.p[0]+(b.p[0]-a.p[0])*t,a.p[1]+(b.p[1]-a.p[1])*t]};for(const k of ['f','g','e','dd'])v[k]=a[k]+(b[k]-a[k])*t;out.push(v)}
 }
 return out;
}
function mergeSlope(a,b,w){const t=a.w+w,f=w/t,e=Number.isFinite(a.elev)&&Number.isFinite(b.elev)?a.elev+(b.elev-a.elev)*f:Number.isFinite(a.elev)?a.elev:b.elev;return {gx:a.gx+(b.gx-a.gx)*f,gy:a.gy+(b.gy-a.gy)*f,elev:e,w:t}}
const slopeAt=(d,m,b)=>d>0?m+b/d:b<0?-Infinity:Infinity;
// slope: optional face slope {gx,gy,elev}; merged intervals keep its extent-weighted mean.
function addInterval(out,kind,d,lo,hi,slope=null){
 if(!(hi>lo)||!Number.isFinite(d)||d<=0)return;
 const key=kind+':'+bucket(d),row=out.get(key)??[];
 const last=row.at(-1),w=hi-lo;
 if(last&&lo<=last.hi+1e-9){last.hi=Math.max(hi,last.hi);last.distance=Math.min(d,last.distance);if(slope&&last.slope){last.slope=mergeSlope(last.slope,slope,w);last.parts.push({s:(lo+hi)/2,w,dist:d,...slope})}}
 else row.push({kind,distance:d,lo,hi,slope:slope&&{...slope,w},parts:slope?[{s:(lo+hi)/2,w,dist:d,...slope}]:null});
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
    // Elevation at this band from the segment's own line (h = m d + b relative to the
    // eye, curvature removed); smoothed slopes from the worker.
    const rd=Math.sqrt(a*b);
    for(const [l,r] of remaining)addInterval(out,'land',rd,l,r,p.gx===undefined?null:{gx:p.gx,gy:p.gy,elev:p.m*rd+p.b+eye+rd*rd/(2*R)});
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
 // Painted: faces are built half a view past each edge, so a layer's summits and cols
 // do not depend on where the view's edges fall.
 const margin=paint?view.fov/2:0,start=Math.floor((view.az-view.fov/2-margin)/step),end=Math.ceil((view.az+view.fov/2+margin)/step),N=profile.surfaces.length;
 const idx=i=>((i%N)+N)%N;
 // Unresolved spans beneath the analytical skyline are a neutral background.
 // Draw the continuous measured skyline as a polygon, never nearest-ray columns.
 const neutral=paint?paint.tone(paint.depthT(20000)).bottom.map(Math.round):shadeColor([76,87,95],shade,0,0,w,h,null);c.fillStyle='rgb('+neutral.join(',')+')';let run=[];
 // Painted: the neutral fill sits 1.5 px below the skyline so its antialiased edge never
 // shows as a dark outline above the painted layers.
 const drop=paint?1.5:0;
 // Painted: the same area (below the measured skyline) is also kept as a mask, so gaps
 // in it with no face can be filled with the colour beside them (shadeLand).
 const below=paint?document.createElement('canvas'):null,bm=below?.getContext('2d');if(bm){below.width=rw;below.height=rh;bm.setTransform(rw/w,0,0,rh/h,0,0);bm.fillStyle='#fff'}
 function flush(){if(run.length>=2){const p=new Path2D();p.moveTo(run[0][0],h);for(const q of run)p.lineTo(q[0],q[1]+drop);p.lineTo(run.at(-1)[0],h);p.closePath();c.fill(p);bm?.fill(p)}run=[]}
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
    // Cut a quad into ~3 px slices up the face. Each slice corner carries two values from
    // the terrain at that height: how much it faces the sun (f) and its height above the
    // snow line (g). The slice is clipped along f = 0 and g = 0, interpolated along its
    // edges, so the divides follow ridges, valleys and the snow line as smooth lines.
    const x0=x(i*step),x1=x((i+1)*step),L=poly.left,Rt=poly.right;
    const piece_=(pc,left,snow)=>{let e=0,n=0,dd=0;for(const v of pc){dd+=v.dd/pc.length;if(Number.isFinite(v.e)){e+=v.e;n++}}return {pts:pc.map(v=>v.p),left,snow,elev:n?e/n:NaN,dist:dd}};
    // Pieces are split where the terrain turns from facing left (lateral slope rising to
    // the right, f > 0) to facing right: the ridges and valleys that the facets follow.
    const snowG=q=>Number.isFinite(q?.elev)&&Number.isFinite(paint.snowLine)?q.elev-paint.snowLine:-1000;
    // A quad whose top edge rises more than 4 px per px across one strip is a spike: an
    // interval on one ray paired with a much lower one on the next (the dark wedges).
    // Painted, it is left out and the gap takes the colour beside it (shadeLand).
    if(pts.length===4&&Math.abs(pts[1][1]-pts[0][1])>4*Math.max(1,Math.abs(pts[1][0]-pts[0][0]))){}
    else if(pts.length===4&&L?.parts&&Rt?.parts){
     const n=Math.max(1,Math.min(32,Math.round(Math.max(pts[3][1]-pts[0][1],pts[2][1]-pts[1][1])/3)));
     const lerp=(p,q,t)=>[p[0]+(q[0]-p[0])*t,p[1]+(q[1]-p[1])*t];
     // Values at height fraction t on a ray edge, averaged over ±3 slices.
     const at=(iv,t,px)=>{const e=iv.hi-iv.lo,c=iv.hi-e*t,pad=3*e/n,q=sliceSlope(iv.parts,c-pad,c+pad);return {f:q?.gx??0,g:snowG(q),e:q?.elev??NaN,dd:q?.dist??poly.distance}};
     let ua=at(L,0,x0),ub=at(Rt,0,x1);
     for(let j=0;j<n;j++){
      const t0=j/n,t1=(j+1)/n,la=at(L,t1,x0),lb=at(Rt,t1,x1);
      const poly4=[{p:lerp(pts[0],pts[3],t0),...ua},{p:lerp(pts[1],pts[2],t0),...ub},{p:lerp(pts[1],pts[2],t1),...lb},{p:lerp(pts[0],pts[3],t1),...la}];
      for(const [sideOf,left] of [[clip(poly4,'f',1),true],[clip(poly4,'f',-1),false]])
       for(const [piece,snow] of [[clip(sideOf,'g',1),true],[clip(sideOf,'g',-1),false]])
        if(piece.length>=3)group.painted.push(piece_(piece,left,snow));
      ua=la;ub=lb;
     }
    }else if(!L||!Rt){
     // An interval seen on one ray only closes as a triangle; on its own it shows as a
     // spike (the dark wedges). Painted, it is left out and the gap takes the colour
     // beside it (shadeLand).
    }else{
     // Other faces without slope parts: each vertex takes its values from the
     // interval on its side at its own height, then the same clipping applies.
     const vert=([px,py])=>{const iv=(px<=(x0+x1)/2?L:Rt)??L??Rt;if(!iv?.parts){const sl=poly.slope;return {p:[px,py],f:sl?.gx??0,g:snowG(sl),e:sl?.elev??NaN,dd:poly.distance}}
      const top=y(iv.hi),bot=y(iv.lo),t=bot>top?Math.max(0,Math.min(1,(py-top)/(bot-top))):0,c=iv.hi-(iv.hi-iv.lo)*t,pad=(iv.hi-iv.lo)/4,q=sliceSlope(iv.parts,c-pad,c+pad);return {p:[px,py],f:q?.gx??0,g:snowG(q),e:q?.elev??NaN,dd:q?.dist??poly.distance}};
     const tri=pts.map(vert);
     for(const [sideOf,left] of [[clip(tri,'f',1),true],[clip(tri,'f',-1),false]])
      for(const [piece,snow] of [[clip(sideOf,'g',1),true],[clip(sideOf,'g',-1),false]])
       if(piece.length>=3)group.painted.push(piece_(piece,left,snow));
    }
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
 // Painted land is shaded per pixel (deferred): the faces are drawn into a surface map
 // (R: which way and how strongly the face turns to the sun around 128, G: elevation in
 // 16 m steps, B: depth, alpha: land nearest here) and a snow map, then coloured at once.
 const mk=()=>{const cv=document.createElement('canvas');cv.width=rw;cv.height=rh;const g=cv.getContext('2d');g.setTransform(rw/w,0,0,rh/h,0,0);g.lineWidth=.6;return [cv,g]};
 const [surfaceMap,sm]=paint?mk():[],[snowMap,nm]=paint?mk():[],[coverMap,cm]=paint?mk():[],[facetMap,fm]=paint?mk():[];
 for(const group of [...groups.values()].sort((a,b)=>b.depth-a.depth)){
  if(group.painted?.length){
   const all=new Path2D();
   for(const f of group.painted){
    const d=new Path2D('M'+f.pts.map(q=>q.join(' ')).join('L')+'Z');all.addPath(d);
    if(group.kind!=='land')continue;
    const v=128,e=Number.isFinite(f.elev)?Math.max(0,Math.min(255,Math.round(f.elev/16))):0;
    sm.fillStyle=`rgb(${v},${e},${Math.round(255*paint.depthT(f.dist))})`;sm.fill(d);
    nm.fillStyle=nm.strokeStyle=f.snow?'#fff':'#000';nm.fill(d);nm.stroke(d);
   }
   // Coverage from each layer's whole outline in one fill: no seams between its faces.
   cm.save();cm.globalCompositeOperation=group.kind==='land'?'source-over':'destination-out';cm.fillStyle='#fff';cm.fill(all);cm.restore();
   if(group.kind==='land')drawFacets(fm,all,group.painted,paint,paint.sideAt(group.depth),view,w,h,scale);else{fm.save();fm.globalCompositeOperation='destination-out';fm.fill(all);fm.restore()}
   if(group.kind==='water'){c.fillStyle='rgb('+paint.water(group.depth,view.az).join(',')+')';c.fill(all);sm.save();sm.globalCompositeOperation='destination-out';sm.fill(all);sm.restore();nm.fillStyle='#000';nm.fill(all)}
   if(m){m.globalCompositeOperation=group.kind==='water'?'source-over':'destination-out';m.fillStyle='#fff';m.fill(all)}
  }
  for(const [fill,faces] of group.faces){
   c.fillStyle=fill;c.beginPath();
   for(const p of faces){c.moveTo(...p[0]);for(let i=1;i<p.length;i++)c.lineTo(...p[i]);c.closePath()}
   c.fill();
  }
 }
 if(paint){
  shadeLand(c,surfaceMap,snowMap,coverMap,facetMap,mask,below,rw,rh,paint,paint.shading?shade:null);
  const delta=((paint.sun.az-view.az)%360+540)%360-180;
  if(paint.sun.alt>-1)drawGlitter(c,mask,w,h,w/2+delta*scale,horizonY,degree,paint.light);
 }
 return canvas;
}
