import {alternateCellDiagonal} from './terrain-lab-mesh.mjs';
import {waterVertex} from './terrain-lab-water.mjs';
// Experimental uniform grid simplification. Keep all original samples
// resident; select different triangle connectivity for visual A/B tests.
// Full resolution around missing samples, mixed land/water and clipped cells.
// Stitch coarse blocks to their fine neighbors and to the patch perimeter.
// Conservative sample-space relief guard: all vertices must lie within
// 0.5 m of one affine height plane. Any emitted triangle and native
// triangle then differ by at most 1 m in interpolated DEM height at the
// same grid coordinate (not a bound on projected angular error).
export const LOD_PLANE_TOLERANCE=.5;
export function simplifiedIndices(heights,sources,n,stride,include=()=>true,protect=()=>false,provenanceFlags=null,{preserveRelief=true}={}){
 if(stride<2||stride%2||(n-1)%stride)throw Error('invalid grid stride');
 const blocks=(n-1)/stride,flags=new Uint8Array(blocks*blocks);
 const allowed=new Uint8Array((n-1)*(n-1)),cells=n-1;
 for(let y=0;y<cells;y++)for(let x=0;x<cells;x++)allowed[y*cells+x]=include(x,y)?1:0;
 for(let by=0;by<blocks;by++)for(let bx=0;bx<blocks;bx++){
  const x=bx*stride,y=by*stride,water=waterVertex(sources[y*n+x],provenanceFlags?.[y*n+x]);
  let ok=!protect(x,y,stride),flat=true;
  const h0=heights[y*n+x],dx=(heights[y*n+x+stride]-h0)/stride,dy=(heights[(y+stride)*n+x]-h0)/stride;
  for(let j=0;ok&&j<=stride;j++)for(let i=0;ok&&i<=stride;i++){
   const k=(y+j)*n+x+i;
   if(!Number.isFinite(heights[k])||waterVertex(sources[k],provenanceFlags?.[k])!==water||i<stride&&j<stride&&!allowed[(y+j)*cells+x+i])ok=false;
   if(preserveRelief&&Math.abs(heights[k]-(h0+i*dx+j*dy))>LOD_PLANE_TOLERANCE)flat=false;
  }
  flags[by*blocks+bx]=ok?(flat?1:2):0;
 }
 let out=new Uint32Array(Math.min(cells*cells*6,Math.max(1024,blocks*blocks*12))),len=0;
 function add(a,b,c){
  if(!Number.isFinite(heights[a])||!Number.isFinite(heights[b])||!Number.isFinite(heights[c]))return;
  if(len+3>out.length){const next=new Uint32Array(Math.max(len+3,out.length*2));next.set(out);out=next}
  out[len++]=a;out[len++]=b;out[len++]=c;
 }
 const coarse=(bx,by)=>bx>=0&&by>=0&&bx<blocks&&by<blocks&&flags[by*blocks+bx]===1;
 for(let by=0;by<blocks;by++)for(let bx=0;bx<blocks;bx++){
  const x=bx*stride,y=by*stride,s=stride,a=y*n+x,b=a+s,c=a+s*n,d=c+s;
  if(!coarse(bx,by)){
   // A relief-only rejection can use smaller blocks, with a fully
   // sampled perimeter matching the adjacent coarse fan or native block.
   if((flags[by*blocks+bx]===2||!preserveRelief)&&s>4&&s%4===0){
    const side=s+1,h=new Float32Array(side*side),src=new Uint8Array(side*side),pf=provenanceFlags?new Uint8Array(side*side):null;
    for(let j=0;j<side;j++){
     h.set(heights.subarray((y+j)*n+x,(y+j)*n+x+side),j*side);
     src.set(sources.subarray((y+j)*n+x,(y+j)*n+x+side),j*side);if(pf)pf.set(provenanceFlags.subarray((y+j)*n+x,(y+j)*n+x+side),j*side);
    }
    // Sub-blocks keep the real water classes, clipping and camera protection.
    const idx=simplifiedIndices(h,src,side,4,(i,j)=>!!allowed[(y+j)*cells+x+i],(i,j,k)=>protect(x+i,y+j,k),pf,{preserveRelief}),global=k=>(y+Math.floor(k/side))*n+x+k%side;
    for(let i=0;i<idx.length;i+=3)add(global(idx[i]),global(idx[i+1]),global(idx[i+2]));
    continue;
   }
   for(let j=0;j<s;j++)for(let i=0;i<s;i++)if(allowed[(y+j)*cells+x+i]){
    const k=(y+j)*n+x+i;if(alternateCellDiagonal(heights,k,k+1,k+n,k+n+1)){add(k,k+n,k+n+1);add(k,k+n+1,k+1)}else{add(k,k+n,k+1);add(k+1,k+n,k+n+1)}
   }
   continue;
  }
  const left=!coarse(bx-1,by),bottom=!coarse(bx,by+1),right=!coarse(bx+1,by),top=!coarse(bx,by-1);
  if(!left&&!bottom&&!right&&!top){add(a,c,b);add(b,c,d);continue}
  const ring=[a];
  for(let i=left?1:s;i<=s;i+=left?1:s)ring.push(a+i*n);
  for(let i=bottom?1:s;i<=s;i+=bottom?1:s)ring.push(c+i);
  for(let i=right?1:s;i<=s;i+=right?1:s)ring.push(d-i*n);
  for(let i=top?1:s;i<s;i+=top?1:s)ring.push(b-i);
  const center=(y+s/2)*n+x+s/2;
  for(let i=0;i<ring.length;i++)add(center,ring[i],ring[(i+1)%ring.length]);
 }
 return out.slice(0,len);
}
// Coarser display levels (the grid setting's 4 and 16). options.steps limits
// which are built: FIELD asks for none until the setting selects one.
export function meshLevels(h,s,n,include,protect,flags,options){
 return Object.fromEntries((options?.steps??[4,16]).map(k=>[k,simplifiedIndices(h,s,n,k,include,protect,flags,options)]));
}

// Evaluate clipping once for the two render modes. If the masks are equal,
// share native/LOD index buffers rather than generating an identical copy.
export function pairedMeshLevels(h,s,n,baseInclude,refinedInclude,flags,options,native){
 const width=n-1,baseMask=new Uint8Array(width*width),refinedMask=new Uint8Array(width*width);
 let changed=false;
 for(let y=0;y<width;y++)for(let x=0;x<width;x++){
  const k=y*width+x,a=baseInclude(x,y)?1:0,b=refinedInclude(x,y)?1:0;
  baseMask[k]=a;refinedMask[k]=b;if(a!==b)changed=true;
 }
 const base=(x,y)=>!!baseMask[y*width+x],refined=(x,y)=>!!refinedMask[y*width+x];
 const indices=native(h,n,base),levels=meshLevels(h,s,n,base,undefined,flags,options);
 if(!changed)return {indices,refinedIndices:indices,levels,refinedLevels:levels};
 return {indices,refinedIndices:native(h,n,refined),levels,refinedLevels:meshLevels(h,s,n,refined,undefined,flags,options)};
}
