import {R,DEG,panoramaY} from './core.mjs';
import {surfaceColor,duplicateWaterSlopes} from './coast-surface.mjs';
import {shadeColor} from './scene-light-engine.mjs';
import {textureSize} from './terrain-render-policy.mjs';
import {drawGlitter,drawReflection} from './painterly.mjs';
// A 2D canvas on the page, or an OffscreenCanvas in a worker (the painted terrain is
// drawn in terrain-paint-worker.mjs).
const newCanvas=()=>typeof document!=='undefined'?document.createElement('canvas'):new OffscreenCanvas(1,1);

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
// um: where a dividing line was only carried on, not traced, a widening cone is painted
// white; there the faces are blended softly (shadeLand) instead of a hard straight edge.
function drawFacets(fm,um,all,pieces,paint,side,view,w,h,scale){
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
  const px=g.getImageData(0,0,W,H).data;
  // Facing, summed over a few px on each side of a point (left-facing +1, right -1), per
  // row from prefix sums: a ridge is where the left side faces left and the right side
  // faces right, even through small patches that face the other way.
  const WW=Math.max(3,Math.round(.06*scale)),rowSum=new Map();
  const sums=y=>{let a=rowSum.get(y);if(!a){a=new Int32Array(W+1);for(let x=0;x<W;x++){const i=(y*W+x)*4;a[x+1]=a[x]+(px[i+3]<128?0:px[i]>127?1:-1)}rowSum.set(y,a)}return a};
  const facingAt=(x,y,from,to)=>{const a=sums(y),lo=Math.max(0,Math.min(W,Math.round(x)-x0+from)),hi=Math.max(0,Math.min(W,Math.round(x)-x0+to));return hi>lo?(a[hi]-a[lo])/(hi-lo):0};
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
    for(let d=0;d<=5+miss&&best===null;d++)for(const xx of d?[x-d,x+d]:[x]){const l=facingAt(xx,y,-WW,0),rr=facingAt(xx,y,0,WW);if((want[0]?l>.2:l<-.2)&&(want[1]?rr>.2:rr<-.2)){best=xx;break}}
    if(best===null){if(++miss>14)break;continue}
    miss=0;x=best;pts.push([x,y]);
   }
   if(!pts.length)pts.push([x0+turn.i,ys]);
   const traced=pts.at(-1)[1],tx=pts.at(-1)[0];
   // Every summit and col gets a line at least as deep as its stretch rises: where the
   // ridge or valley fades early it carries on in its last direction (gently) that far.
   const need=Math.min(H-1,ys+Math.max(...[turn.prev,turn.next].filter(v=>v!=null).map(j=>1.5*Math.abs(top[j]-top[turn.i])),0));
   if(pts.at(-1)[1]<need){const k=Math.max(0,pts.length-12),[ax,ay]=pts[k],[bx,by]=pts.at(-1),slope=by>ay?Math.max(-.6,Math.min(.6,(bx-ax)/(by-ay))):0;for(let y=by+1;y<=need;y++)pts.push([bx+slope*(y-by),y])}
   const avg=list=>list.map((p,k)=>{let sx=0,n=0;for(let j=Math.max(0,k-R);j<=Math.min(list.length-1,k+R);j++){sx+=list[j][0];n++}return [sx/n,p[1]]});
   const xs=new Float64Array(H).fill(NaN),sm=avg(avg(pts));sm[0]=[x0+turn.i,ys];
   for(const [xx,yy] of sm)xs[yy]=xx;
   if(pts.at(-1)[1]>traced+1){
    const yr=pts.at(-1)[1],spread=.7*(yr-traced);
    um.beginPath();um.moveTo(tx,traced);um.lineTo(tx+spread,yr);um.lineTo(tx+spread,H);um.lineTo(tx-spread,H);um.lineTo(tx-spread,yr);um.closePath();um.fill();
   }
   return {ys,xs,end:traced,reach:pts.at(-1)[1]};
  }
  for(const r of runs){
   r.turns.forEach((t,k)=>{t.prev=r.turns[k-1]?.i??r.from;t.next=r.turns[k+1]?.i??r.to});
   // A run of skyline ends where the faces stop (a gap between them), not at a real
   // edge of the land: its end lines are blended softly too.
   const bw=Math.max(4,.08*scale);for(const e of [r.from,r.to])um.fillRect(x0+e-bw,Math.min(top[r.from],top[r.to])-2,2*bw,H);
   const lines=[{ys:-1,end:H,reach:H,xs:new Float64Array(H).fill(x0+r.from)},...r.turns.map(trace),{ys:-1,end:H,reach:H,xs:new Float64Array(H).fill(x0+r.to)}];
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
    // Past where a line was really traced (its carried-on part) the face fades out, so
    // no hard straight edge is drawn there.
    const A=lines[k],B=lines[k+1],yEnd=Math.min(A.reach,B.reach),yTraced=Math.min(A.end,B.end,yEnd),yTop=Math.min(top[ia],top[ib]);
    if(!(yEnd>yTop+2))continue;
    const fade=fm.createLinearGradient(0,yTop,0,yEnd);fade.addColorStop(0,`rgb(${v},${v},${v})`);fade.addColorStop(Math.max(0,Math.min(.75,(yTraced-yTop)/(yEnd-yTop)*.75)),`rgb(${v},${v},${v})`);fade.addColorStop(1,'rgb(128,128,128)');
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
function scratch(w,h){scratchCanvas??=newCanvas();const W=Math.ceil(w),H=Math.ceil(h);if(scratchCanvas.width!==W||scratchCanvas.height!==H){scratchCanvas.width=W;scratchCanvas.height=H}return scratchCanvas}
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
const mixc=(a,b,t)=>a.map((v,i)=>v+(b[i]-v)*t);
// Brush grain (256 x 128, values about -1..1): short strokes laid mostly along the
// contours, made once from a fixed seed so every draw is the same.
let brushTex=null;
function brushTexture(){
 if(brushTex)return brushTex;
 const W=256,H=128,t=new Float32Array(W*H);let seed=20261222;const rnd=()=>(seed=(seed*1664525+1013904223)>>>0)/4294967296;
 for(let k=0;k<1400;k++){
  const cx=rnd()*W,cy=rnd()*H,len=14+rnd()*40,ang=(rnd()-.5)*.35,wd=.5+rnd()*.9,v=(rnd()-.5)*2,ca=Math.cos(ang),sa=Math.sin(ang);
  for(let s=-len/2;s<=len/2;s+=.5)for(let q=-wd;q<=wd;q+=.5){const px=Math.round(cx+ca*s-sa*q),py=Math.round(cy+sa*s+ca*q),i=((py%H+H)%H)*W+((px%W+W)%W);t[i]+=v*.35*(1-Math.abs(2*s/len))}
 }
 let m=0;for(const v of t)m=Math.max(m,Math.abs(v));for(let i=0;i<t.length;i++)t[i]=Math.max(-1,Math.min(1,t[i]/(m*.5||1)));
 return brushTex=t;
}
function shadeLand(c,map,coverMap,facetMap,softMap,waterMask,belowSky,rw,rh,paint,geo){
 // Cast shadows: spots smaller than a few pixels (a gully, a knoll) would read as
 // mottling, so the mask is opened: blurred, then cut back at half. Edges stay crisp.
 // The wide blurs (shadow opening, soft facet edges) work at half size: they only shape
 // edges a few px wide, and a full-size blur is several times slower.
 const w2=Math.ceil(rw/2),h2=Math.ceil(rh/2),half=newCanvas();half.width=w2;half.height=h2;const hg=half.getContext('2d',{willReadFrequently:true});
 const blurOf=(src,px)=>{hg.clearRect(0,0,w2,h2);hg.filter=`blur(${Math.max(1,px/2)}px)`;hg.drawImage(src,0,0,w2,h2);hg.filter='none';return hg.getImageData(0,0,w2,h2).data};
 // Cast shadows keep their projected edge; islands of shadow and lit holes smaller than
 // about 0.2 deg across are dropped (blur, then cut back at half). The size is an angle,
 // so zooming or turning the view does not make small ones appear or vanish suddenly.
 // Worked at a quarter of the size: only shapes of about 0.2 deg matter here, and a
 // wide blur at full or half size is several times slower.
 const w4=Math.ceil(rw/4),h4=Math.ceil(rh/4),qc=newCanvas();qc.width=w4;qc.height=h4;const qg=qc.getContext('2d',{willReadFrequently:true});
 qg.filter=`blur(${Math.max(.5,Math.min(8,.1*geo.degree/4))}px)`;qg.drawImage(map,0,0,w4,h4);qg.filter='none';
 const cast=qg.getImageData(0,0,w4,h4).data;
 // Bilinear read of a half-size map at a full-size pixel: value (premultiplied → 0..1
 // of white) and coverage, so edges stay smooth rather than stepping every 2 px.
 const bil=(d,x,y,out,ch=0)=>{const fx=Math.max(0,Math.min(w2-1.001,x/2-.25)),fy=Math.max(0,Math.min(h2-1.001,y/2-.25)),x0=fx|0,y0=fy|0,u=fx-x0,v=fy-y0;
  const q=(y0*w2+x0)*4,q2=q+w2*4,a00=(1-u)*(1-v),a10=u*(1-v),a01=(1-u)*v,a11=u*v;
  out[0]=d[q+ch]*a00+d[q+4+ch]*a10+d[q2+ch]*a01+d[q2+4+ch]*a11;out[1]=d[q+3]*a00+d[q+7]*a10+d[q2+3]*a01+d[q2+7]*a11;return out};
 const tmp=[0,0];
 // Bilinear read of the quarter-size shadow map (green channel) at a full-size pixel.
 const bil4=(d,x,y)=>{const fx=Math.max(0,Math.min(w4-1.001,x/4-.375)),fy=Math.max(0,Math.min(h4-1.001,y/4-.375)),x0=fx|0,y0=fy|0,u=fx-x0,v=fy-y0,q=(y0*w4+x0)*4+1,q2=q+w4*4;
  return d[q]*(1-u)*(1-v)+d[q+4]*u*(1-v)+d[q2]*(1-u)*v+d[q2+4]*u*v};
 const facet=facetMap.getContext('2d').getImageData(0,0,rw,rh).data;
 const soft=blurOf(softMap,Math.max(3,Math.round(rw/150)));
 const blurred=newCanvas();blurred.width=rw;blurred.height=rh;const b=blurred.getContext('2d',{willReadFrequently:true});
 // Colour uses a light blur only: enough to hide the steps between slices, not the layers.
 b.filter='blur(2px)';b.drawImage(map,0,0);b.filter='none';
 const fine=b.getImageData(0,0,rw,rh).data;b.clearRect(0,0,rw,rh);
 const raw=map.getContext('2d').getImageData(0,0,rw,rh).data,cover=coverMap.getContext('2d').getImageData(0,0,rw,rh).data
 // The light-to-dark ramp runs simply from the top of the land to the bottom of the view,
 // the same everywhere, whatever the shading (the owner's direction, 2026-12-19).
 let yTop=rh;for(let i=0;i<cover.length;i+=4)if(cover[i+3]){yTop=Math.floor((i>>2)/rw);break}
 const span=Math.max(1,rh-yTop);
 // Depth and elevation step from strip to strip (vertical streaks): average them along
 // each row only, within one surface, so the ridge lines between layers stay sharp.
 const across=rowAverage(raw,rw,rh,Math.max(4,Math.round(rw/160)));
 const lut=Array.from({length:256},(_,k)=>paint.tone(k/255));
 // Sunlit sides warm, shaded sides cool, as in the sample; strength stays low.
 const lit=mixc(paint.style.warm,paint.light.map(v=>Math.max(v,120)),.4),dark=paint.style.cool,out=b.createImageData(rw,rh),o=out.data;
 const hazeCol=Array.from({length:rw},(_,x)=>paint.veilColor(geo.az0+(x+.5)*geo.degPerPx)),gs=paint.glowStrength,gc=paint.glowColor;
 const brush=brushTexture(),brushShift=Math.round(geo.az0/geo.degPerPx);
 for(let i=0;i<raw.length;i+=4){
  const a=cover[i+3];if(!a||!(raw[i+3]||fine[i+3]))continue;
  // Colour from the lightly blurred map (no banding between slices); strength, snow and
  // coverage unblurred.
  const src=fine[i+3]?fine:raw,j=(i>>2)*3,ok=across[j]>=0,D=ok?Math.round(across[j+1]):src[i+2],T=lut[D],k=Math.max(0,Math.min(1,1-(((i>>2)/rw|0)-yTop)/span));let r,g,bl;
  r=T.bottom[0]+(T.top[0]-T.bottom[0])*k;g=T.bottom[1]+(T.top[1]-T.bottom[1])*k;bl=T.bottom[2]+(T.top[2]-T.bottom[2])*k;
  // Snow from the red channel, its antialiased edge kept as a blend.
  const sn=raw[i]/255;if(sn>0){const f=(.82+.18*k)*sn;r=r*(1-sn)+T.snow[0]*f;g=g*(1-sn)+T.snow[1]*f;bl=bl*(1-sn)+T.snow[2]*f}
  // Shadow cast by other mountains: the occluding ridge projected along the sun's rays
  // (crisp edge, terrain-shadow.mjs), a constant darkening, cool; the sunlit side of a
  // face loses its light inside it.
  const pix=i>>2,px_=pix%rw,py_=pix/rw|0;
  const sv=bil4(cast,px_,py_)/255,sh=Math.max(0,Math.min(1,(sv-.47)/.06));
  // Where a dividing line was only carried on (not traced), the faces' light and shade
  // fade out to even light: blending them instead left triangular glows and streaks.
  let fv=128;if(facet[i+3]){bil(soft,px_,py_,tmp);const u=tmp[1]/255;fv=facet[i]*(1-u)+128*u}
  const strength=facet[i+3]?Math.abs(fv-128)/127:0;
  if(strength>.01){const up=fv>=128,col=up?lit:dark,w=strength*(up?.16*(1-sh):.2);r+=(col[0]-r)*w;g+=(col[1]-g)*w;bl+=(col[2]-bl)*w}
  // Far shadows are lighter: the air between softens them, as in the sample's backlit ranges.
  if(sh>0){const sd=sh*(1-.6*(D*D/65025)),f=1-.3*sd;r=(r*f)*(1-.14*sd)+dark[0]*.14*sd;g=(g*f)*(1-.14*sd)+dark[1]*.14*sd;bl=(bl*f)*(1-.14*sd)+dark[2]*.14*sd}
 // Aerial perspective toward the sky in this column's direction, then the sun's glow,
  // then a faint brush grain that moves with the land.
  const vt=paint.veilAt(D/255),hz=hazeCol[px_];r+=(hz[0]-r)*vt;g+=(hz[1]-g)*vt;bl+=(hz[2]-bl)*vt;
  if(gs>0){const dx=(px_-geo.sunX)/geo.degree,dy=(py_-geo.sunY)/geo.degree,q=gs*Math.exp(-(dx*dx+2.2*dy*dy)/(2*10*10))*(D*D/65025);if(q>.004){r+=(gc[0]-r)*q;g+=(gc[1]-g)*q;bl+=(gc[2]-bl)*q}}
  const gn=paint.plain?1:1+.035*brush[((py_&127)<<8)|(((px_+brushShift)%256+256)%256)];
  o[i]=r*gn;o[i+1]=g*gn;o[i+2]=bl*gn;o[i+3]=a;
 }
 // Gaps with no face (an interval seen on one ray only, a notch in a skyline) would show
 // the dark background as black wedges: below the measured skyline or the first land in a
 // column, a run of pixels with no land and no water takes one neighbour's colour. Of the
 // land on its left and right, the farther one: a gap in a skyline is the far range
 // going on behind (Fuji's foot), not the near ridge rising. Water beside it gives the
 // water's colour (gaps between water faces); with neither, the colour above.
 const base=c.getImageData(0,0,rw,rh).data,water=waterMask?waterMask.getContext('2d').getImageData(0,0,rw,rh).data:null,sky=belowSky.getContext('2d').getImageData(0,0,rw,rh).data,seen=new Uint8Array(rw);
 const isGap=(x,y,i)=>!(o[i+3]>=250)&&!(y<yTop&&sky[i+3]<=128)&&(seen[x]||sky[i+3]>128)&&!(water&&water[i+3]>0);
 for(let y=0;y<rh;y++){
  for(let x=0;x<rw;x++){
   const i=(y*rw+x)*4;
   if(o[i+3]>=250&&raw[i+3]){seen[x]=1;continue}
   if(!isGap(x,y,i))continue;
   let x1=x;while(x1+1<rw&&isGap(x1+1,y,(y*rw+x1+1)*4))x1++;
   const L=x>0?i-4:-1,Rr=x1+1<rw?(y*rw+x1+1)*4:-1,land=j=>j>=0&&o[j+3]>=250&&raw[j+3]>0,wet=j=>j>=0&&water&&water[j+3]>0;
   let arr=null,from=-1;
   if(land(L)&&land(Rr)){from=raw[Rr+2]>raw[L+2]?Rr:L;arr=o}
   else if(land(L)||land(Rr)){from=land(L)?L:Rr;arr=o}
   else if(wet(L)||wet(Rr)){from=wet(L)?L:Rr;arr=base}
   else if(y>0&&o[i-rw*4+3]>=250){from=i-rw*4;arr=o}
   if(from>=0)for(let xx=x;xx<=x1;xx++){const k=(y*rw+xx)*4;o[k]=arr[from];o[k+1]=arr[from+1];o[k+2]=arr[from+2];o[k+3]=255;seen[xx]=1}
   x=x1;
  }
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
  if((va>=0)!==(vb>=0)){const t=va/(va-vb),v={p:[a.p[0]+(b.p[0]-a.p[0])*t,a.p[1]+(b.p[1]-a.p[1])*t]};for(const k of ['f','g','e','dd','sh'])v[k]=a[k]+(b[k]-a[k])*t;out.push(v)}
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
// Water as drawn: the map's water along a ray is broken by labels and lines printed on
// the sea (gaps of a few to tens of metres), which showed as dark bands across the water.
// Gaps up to max(40 m, 12% of the distance) are closed for display only; the analysis
// keeps the measured ranges.
export function displayWater(ranges){
 const out=[];
 for(const [a,b] of ranges??[]){const last=out.at(-1);if(last&&a-last[1]<=Math.max(40,.12*last[1]))last[1]=Math.max(last[1],b);else out.push([a,b])}
 return out;
}
// Distances of the land seen from this point, all directions: the 5th and 95th
// percentile, once per profile (keyed by its surfaces, which stay the same object). Sets the painted depth scale.
const depthRanges=new WeakMap();
export function depthRange(profile){
 let r=depthRanges.get(profile.surfaces);if(r)return r;
 const ds=[];
 for(let i=0;i<profile.surfaces.length;i+=2){let previous=-Infinity;for(const p of profile.surfaces[i].segments){if(p.hi>previous&&p.d>200)ds.push(p.d);previous=Math.max(previous,p.hi)}}
 ds.sort((a,b)=>a-b);
 r=ds.length>20?[ds[Math.floor(ds.length*.05)],ds[Math.floor(ds.length*.95)]]:[500,60000];
 depthRanges.set(profile.surfaces,r);return r;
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
  for(const [start,end] of displayWater(surface.water)){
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
   // Distances 1.2x apart that touch only at an edge are two surfaces: a near ridge's
   // end and the far range behind it (joined, they drew a spike up the far range).
   if(ratio>1.2&&overlap<.3*Math.min(l.hi-l.lo,r.hi-r.lo))continue;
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
 // Painted: soft colour fields need no Retina resolution; 0.6 MP keeps a redraw fast
 // (the measured skyline is drawn at full resolution by the ridge outline layer).
 const {width:rw,height:rh}=textureSize(w,h,pixelRatio,paint?600000:undefined),canvas=newCanvas();canvas.width=rw;canvas.height=rh;
 const c=canvas.getContext('2d'),scale=w/view.fov,eye=profile.ground+profile.height;
 c.setTransform(rw/w,0,0,rh/h,0,0);
 const x=a=>w/2+(a-view.az)*scale,y=s=>h/2+(panoramaY(view.pitch)-panoramaY(angle(s)))*scale;
 // Painted: faces are built half a view past each edge, so a layer's summits and cols
 // do not depend on where the view's edges fall.
 // (An all-round picture, fov 360, needs none.)
 const margin=paint?Math.min(view.fov/2,Math.max(0,(360-view.fov)/2)):0,start=Math.floor((view.az-view.fov/2-margin)/step),end=Math.ceil((view.az+view.fov/2+margin)/step),N=profile.surfaces.length;
 const idx=i=>((i%N)+N)%N;
 // Unresolved spans beneath the analytical skyline are a neutral background.
 // Draw the continuous measured skyline as a polygon, never nearest-ray columns.
 if(paint){const [lo,hi]=depthRange(profile);paint.setDepthRange(lo,hi)}
 const neutral=paint?paint.tone(paint.depthT(20000)).bottom.map(Math.round):shadeColor([76,87,95],shade,0,0,w,h,null);c.fillStyle='rgb('+neutral.join(',')+')';let run=[];
 // Painted: the neutral fill sits 1.5 px below the skyline so its antialiased edge never
 // shows as a dark outline above the painted layers.
 const drop=paint?1.5:0;
 // Painted: the same area (below the measured skyline) is also kept as a mask, so gaps
 // in it with no face can be filled with the colour beside them (shadeLand).
 const below=paint?newCanvas():null,bm=below?.getContext('2d',{willReadFrequently:true});if(bm){below.width=rw;below.height=rh;bm.setTransform(rw/w,0,0,rh/h,0,0);bm.fillStyle='#fff'}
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
    const shadowAt=(ray,d)=>{const v=paint.shadowMargin&&Number.isFinite(d)?paint.shadowMargin(((ray%N)+N)%N,d):NaN;return Number.isFinite(v)?v:-1};
    const piece_=(pc,left,snow,shaded=false)=>{let e=0,n=0,dd=0;for(const v of pc){dd+=v.dd/pc.length;if(Number.isFinite(v.e)){e+=v.e;n++}}return {pts:pc.map(v=>v.p),left,snow,shaded,elev:n?e/n:NaN,dist:dd}};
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
     // Shadow margin at the slice's own height (no widening: the edge is the projected ridge).
     const at=(iv,t,px,ray)=>{const e=iv.hi-iv.lo,c=iv.hi-e*t,pad=3*e/n,q=sliceSlope(iv.parts,c-pad,c+pad),q0=sliceSlope(iv.parts,c-e/(2*n),c+e/(2*n));return {f:q?.gx??0,g:snowG(q),e:q?.elev??NaN,dd:q?.dist??poly.distance,sh:shadowAt(ray,q0?.dist)}};
     let ua=at(L,0,x0,i),ub=at(Rt,0,x1,i+1);
     for(let j=0;j<n;j++){
      const t0=j/n,t1=(j+1)/n,la=at(L,t1,x0,i),lb=at(Rt,t1,x1,i+1);
      const poly4=[{p:lerp(pts[0],pts[3],t0),...ua},{p:lerp(pts[1],pts[2],t0),...ub},{p:lerp(pts[1],pts[2],t1),...lb},{p:lerp(pts[0],pts[3],t1),...la}];
      for(const [sideOf,left] of [[clip(poly4,'f',1),true],[clip(poly4,'f',-1),false]])
       for(const [piece0,snow] of [[clip(sideOf,'g',1),true],[clip(sideOf,'g',-1),false]])
        for(const [piece,shaded] of [[clip(piece0,'sh',1),true],[clip(piece0,'sh',-1),false]])
         if(piece.length>=3)group.painted.push(piece_(piece,left,snow,shaded));
      ua=la;ub=lb;
     }
    }else if(!L||!Rt){
     // An interval seen on one ray only closes as a triangle; on its own it shows as a
     // spike (the dark wedges). Painted, it is left out and the gap takes the colour
     // beside it (shadeLand).
    }else{
     // Other faces without slope parts: each vertex takes its values from the
     // interval on its side at its own height, then the same clipping applies.
     const vert=([px,py])=>{const iv=(px<=(x0+x1)/2?L:Rt)??L??Rt;if(!iv?.parts){const sl=poly.slope;return {p:[px,py],f:sl?.gx??0,g:snowG(sl),e:sl?.elev??NaN,dd:poly.distance,sh:-1}}
      const top=y(iv.hi),bot=y(iv.lo),t=bot>top?Math.max(0,Math.min(1,(py-top)/(bot-top))):0,c=iv.hi-(iv.hi-iv.lo)*t,pad=(iv.hi-iv.lo)/4,q=sliceSlope(iv.parts,c-pad,c+pad);return {p:[px,py],f:q?.gx??0,g:snowG(q),e:q?.elev??NaN,dd:q?.dist??poly.distance,sh:-1}};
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
 const mask=paint?newCanvas():null,m=mask?.getContext('2d');
 if(m){mask.width=rw;mask.height=rh;m.setTransform(rw/w,0,0,rh/h,0,0)}
 // Painted land is shaded per pixel (deferred): the faces are drawn into a surface map
 // (R: which way and how strongly the face turns to the sun around 128, G: elevation in
 // 16 m steps, B: depth, alpha: land nearest here) and a snow map, then coloured at once.
 const mk=()=>{const cv=newCanvas();cv.width=rw;cv.height=rh;const g=cv.getContext('2d',{willReadFrequently:true});g.setTransform(rw/w,0,0,rh/h,0,0);g.lineWidth=.6;return [cv,g]};
 const [surfaceMap,sm]=paint?mk():[],[coverMap,cm]=paint?mk():[],[facetMap,fm]=paint?mk():[],[softMap,um]=paint?mk():[];
 for(const group of [...groups.values()].sort((a,b)=>b.depth-a.depth)){
  if(group.painted?.length){
   const all=new Path2D();
   for(const f of group.painted){
    const d=new Path2D();d.moveTo(f.pts[0][0],f.pts[0][1]);for(let k=1;k<f.pts.length;k++)d.lineTo(f.pts[k][0],f.pts[k][1]);d.closePath();all.addPath(d);
    if(group.kind!=='land')continue;
    // One map for all per-face values: red snow, green cast shadow, blue depth.
    sm.fillStyle=`rgb(${f.snow?255:0},${f.shaded?255:0},${Math.round(255*paint.depthT(f.dist))})`;sm.fill(d);
   }
   // Coverage from each layer's whole outline in one fill: no seams between its faces.
   cm.save();cm.globalCompositeOperation=group.kind==='land'?'source-over':'destination-out';cm.fillStyle='#fff';cm.fill(all);cm.restore();
   if(group.kind==='land'){um.save();um.clip(all);um.fillStyle='#fff';drawFacets(fm,um,all,group.painted,paint,paint.sideAt(group.depth),view,w,h,scale);um.restore()}else{fm.save();fm.globalCompositeOperation='destination-out';fm.fill(all);fm.restore()}
   // Water faces are stroked in their own colour too: the antialiased seams between
   // distance bins otherwise showed as thin lines across the water.
   if(group.kind==='water'){c.fillStyle=c.strokeStyle='rgb('+paint.water(group.depth,view.az).join(',')+')';c.lineWidth=.8;c.fill(all);c.stroke(all);sm.save();sm.globalCompositeOperation='destination-out';sm.fill(all);sm.restore()}
   if(m){m.globalCompositeOperation=group.kind==='water'?'source-over':'destination-out';m.fillStyle=m.strokeStyle='#fff';m.lineWidth=.8;m.fill(all);if(group.kind==='water')m.stroke(all)}
  }
  for(const [fill,faces] of group.faces){
   c.fillStyle=fill;c.beginPath();
   for(const p of faces){c.moveTo(...p[0]);for(let i=1;i<p.length;i++)c.lineTo(...p[i]);c.closePath()}
   c.fill();
  }
 }
 if(paint){
  // Screen geometry for the per-pixel painting: azimuth of a pixel column, the sun's place.
  const sunSx=x(paint.sun.az+360*Math.round((view.az-paint.sun.az)/360)),sunSy=y(Math.tan(paint.sun.alt*DEG));
  shadeLand(c,surfaceMap,coverMap,facetMap,softMap,mask,below,rw,rh,paint,{az0:view.az-w/2/scale,degPerPx:w/scale/rw,sunX:sunSx*rw/w,sunY:sunSy*rh/h,degree:scale*rw/w});
  const delta=((paint.sun.az-view.az)%360+540)%360-180;
  drawReflection(c,mask,w,h,view.az-w/2/scale,degree,horizonY,paint.sun,w/2+delta*scale,sunSy,paint.light);
  if(paint.sun.alt>-1)drawGlitter(c,mask,w,h,w/2+delta*scale,horizonY,degree,paint.light);
 }
 return canvas;
}
