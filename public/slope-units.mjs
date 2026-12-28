// Slope units for the crisp light and shade of the GPU picture (gl-terrain.mjs): the
// terrain of a square height grid split into faces bounded by valley lines (channels)
// and the divides between them, each side of a valley a face of its own, and each face
// given its mean slope. A face is then one brightness, changing with the sun; its edges
// are fixed on the map, so turning the view never moves them. Display only.
//
// heights: Float32Array n*n, row 0 north, cell size c metres. Returns Float32Array n*n*2:
// the face's mean slope east and north (dz/dx, dz/dy) at each cell.
export function slopeUnits(heights,n,c,{channelCells=1500,maxRun=160,minCells=400}={}){
 const N=n*n,z=smooth(heights,n,2);
 // D8 steepest descent (receiver -1: a pit or a flat, or the grid's edge)
 const rcv=new Int32Array(N).fill(-1),DX=[1,1,0,-1,-1,-1,0,1],DY=[0,1,1,1,0,-1,-1,-1];
 for(let y=1;y<n-1;y++)for(let x=1;x<n-1;x++){const i=y*n+x;let best=0,r=-1;
  for(let k=0;k<8;k++){const j=i+DY[k]*n+DX[k],s=(z[i]-z[j])/((k&1)?1.4142:1);if(s>best){best=s;r=j}}rcv[i]=r}
 // upstream area (cells), in topological order (every donor before its receiver)
 const indeg=new Int32Array(N);for(let i=0;i<N;i++)if(rcv[i]>=0)indeg[rcv[i]]++;
 const order=new Int32Array(N);let h=0,t=0;for(let i=0;i<N;i++)if(!indeg[i])order[t++]=i;
 const acc=new Float32Array(N).fill(1);
 while(h<t){const i=order[h++],r=rcv[i];if(r<0)continue;acc[r]+=acc[i];if(!--indeg[r])order[t++]=r}
 // channels, cut into segments at heads, confluences and every maxRun cells
 const ch=i=>acc[i]>=channelCells,chDon=new Int32Array(N),lastDon=new Int32Array(N).fill(-1);
 for(let i=0;i<N;i++){const r=rcv[i];if(r>=0&&ch(i)&&ch(r)){chDon[r]++;lastDon[r]=i}}
 const seg=new Int32Array(N).fill(-1),run=new Int32Array(N);let segs=0;
 for(let q=0;q<t;q++){const i=order[q];if(!ch(i))continue;const d=lastDon[i];
  if(chDon[i]===1&&run[d]<maxRun){seg[i]=seg[d];run[i]=run[d]+1}else{seg[i]=segs++;run[i]=0}}
 // every other cell: the channel cell it drains to, and which side of the channel it is
 // on; cells draining to a pit without a channel: the pit's own face
 const entry=new Int32Array(N).fill(-1),unit=new Int32Array(N);
 for(let q=t-1;q>=0;q--){const i=order[q],r=rcv[i];entry[i]=ch(i)?i:r<0?i:entry[r]}
 for(let i=0;i<N;i++){const e=entry[i];
  if(seg[e]<0){unit[i]=2*segs+e;continue}
  const r=rcv[e];let side=0;if(r>=0&&i!==e){const dx=(r%n)-(e%n),dy=((r/n)|0)-((e/n)|0),vx=(i%n)-(e%n),vy=((i/n)|0)-((e/n)|0);side=dx*vy-dy*vx>0?1:0}
  unit[i]=2*seg[e]+side}
 splitMixed(unit,heights,n,c,2*segs+N,minCells);
 // the edges straightened: each cell takes the face most common around it (5 x 5, twice),
 // so the steps of the 8-direction flow paths do not show as zigzags
 for(let p=0;p<2;p++)modeFilter(unit,n,2);
 // mean slope per face (central differences on the smoothed heights)
 const sum=new Map();
 for(let y=1;y<n-1;y++)for(let x=1;x<n-1;x++){const i=y*n+x,gx=(z[i+1]-z[i-1])/(2*c),gy=(z[i-n]-z[i+n])/(2*c);let s=sum.get(unit[i]);if(!s)sum.set(unit[i],s=[0,0,0]);s[0]+=gx;s[1]+=gy;s[2]++}
 const out=new Float32Array(N*2),mean=new Map();
 for(let i=0;i<N;i++){let m=mean.get(unit[i]);if(!m){const s=sum.get(unit[i]);m=s&&s[2]?[s[0]/s[2],s[1]/s[2]]:[0,0];mean.set(unit[i],m)}out[2*i]=m[0];out[2*i+1]=m[1]}
 return out;
}
// Faces whose ground looks different ways, cut in two across the direction in which the slope
// varies most, twice over. One mean slope for such a face painted sunlit ground dark (up to
// 2% of the ground; half that after the cut). Slopes from more smoothing than the mean: no specks.
function splitMixed(unit,heights,n,c,firstFree,minCells){
 const N=n*n,z=smooth(heights,n,6),gx=new Float32Array(N),gy=new Float32Array(N),SPREAD=.2;let next=firstFree;
 for(let y=1;y<n-1;y++)for(let x=1;x<n-1;x++){const i=y*n+x;gx[i]=(z[i+1]-z[i-1])/(2*c);gy[i]=(z[i-n]-z[i+n])/(2*c)}
 // faces numbered 0.. (typed arrays by number: a Map look-up per cell takes most of the time)
 const num=new Int32Array(firstFree).fill(-1),label=[],face=new Int32Array(N);
 for(let i=0;i<N;i++){const u=unit[i];if(num[u]<0){num[u]=label.length;label.push(u)}face[i]=num[u]}
 for(let round=0;round<2;round++){
  const F=label.length,sums=new Float64Array(6*F),cuts=new Array(F);
  for(let i=0;i<N;i++){const a=gx[i],b=gy[i],q=6*face[i];sums[q]++;sums[q+1]+=a;sums[q+2]+=b;sums[q+3]+=a*a;sums[q+4]+=b*b;sums[q+5]+=a*b}
  for(let u=0;u<F;u++){const [k,sa,sb,saa,sbb,sab]=sums.subarray(6*u,6*u+6);if(k<2*minCells)continue;
   // the main axis of the slopes' spread, and the spread along it
   const a=sa/k,b=sb/k,xx=saa/k-a*a,yy=sbb/k-b*b,xy=sab/k-a*b,t=.5*Math.atan2(2*xy,xx-yy);
   if((xx+yy)/2+Math.hypot((xx-yy)/2,xy)>SPREAD**2){cuts[u]={a,b,ex:Math.cos(t),ey:Math.sin(t),id:label.length};label.push(next++)}}
  for(let i=0;i<N;i++){const k=cuts[face[i]];if(k&&(gx[i]-k.a)*k.ex+(gy[i]-k.b)*k.ey>0)face[i]=k.id}
 }
 for(let i=0;i<N;i++)unit[i]=label[face[i]];
}
// Box blur of radius r, twice (close to a Gaussian).
function smooth(a,n,r){
 let src=a,dst;
 for(let pass=0;pass<2;pass++){
  const tmp=new Float32Array(n*n);dst=new Float32Array(n*n);
  for(let y=0;y<n;y++){let s=0,c=0;for(let x=-r;x<n+r;x++){if(x+r<n){s+=src[y*n+x+r];c++}if(x-r-1>=0){s-=src[y*n+x-r-1];c--}if(x>=0)tmp[y*n+x]=s/c}}
  for(let x=0;x<n;x++){let s=0,c=0;for(let y=-r;y<n+r;y++){if(y+r<n){s+=tmp[(y+r)*n+x];c++}if(y-r-1>=0){s-=tmp[(y-r-1)*n+x];c--}if(y>=0)dst[y*n+x]=s/c}}
  src=dst;
 }
 return dst;
}
// Most common label within radius r (a square), in place via a copy. (Small arrays,
// not a Map: most cells have one or two labels around them.)
function modeFilter(u,n,r){
 const src=Int32Array.from(u),K=(2*r+1)**2,vals=new Int32Array(K),cnts=new Int32Array(K);
 // cells next to an edge, summed (an integral image): windows without any are skipped
 const I=new Int32Array((n+1)*(n+1));
 for(let y=0;y<n;y++){let row=0;for(let x=0;x<n;x++){const i=y*n+x,e=(x+1<n&&src[i+1]!==src[i])||(y+1<n&&src[i+n]!==src[i])?1:0;row+=e;I[(y+1)*(n+1)+x+1]=I[y*(n+1)+x+1]+row}}
 const edges=(x0,y0,x1,y1)=>I[(y1+1)*(n+1)+x1+1]-I[y0*(n+1)+x1+1]-I[(y1+1)*(n+1)+x0]+I[y0*(n+1)+x0];
 for(let y=r;y<n-r;y++)for(let x=r;x<n-r;x++){if(!edges(x-r,y-r,x+r,y+r))continue;const c0=src[y*n+x];let m=0,best=c0,bc=0;
  for(let dy=-r;dy<=r;dy++){const o=(y+dy)*n+x;for(let dx=-r;dx<=r;dx++){const v=src[o+dx];let j=0;while(j<m&&vals[j]!==v)j++;if(j===m){vals[m]=v;cnts[m++]=0}const c=++cnts[j];if(c>bc){bc=c;best=v}}}
  if(m>1)u[y*n+x]=best}
}
