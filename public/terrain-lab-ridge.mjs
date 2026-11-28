// Color-encoded view-forward depth, bottom-up as returned by WebGL.
// Zero alpha means no surface was rasterized (sky OR unknown/unloaded terrain).
export function depthAt(rgba,w,h,x,y){
 const i=((h-1-y)*w+x)*4;
 return rgba[i+3]===0?null:(rgba[i]*65536+rgba[i+1]*256+rgba[i+2])*120000/16777215;
}
export function extractRidges(rgba,w,h,{ratio=1.18,minJump=5}={}){
 const skyline=new Int32Array(w).fill(-1),edges=[];
 for(let x=0;x<w;x++){
  let prev=null;
  for(let y=0;y<h;y++){
   const d=depthAt(rgba,w,h,x,y);
   if(d!==null){
    if(skyline[x]===-1){if(y>0)skyline[x]=y;else skyline[x]=-2}
    if(prev!==null&&prev>d*ratio&&prev-d>=minJump)edges.push({x,y,near:d,far:prev});
   }
   prev=d;
  }
 }
 return {skyline,edges};
}
// Keep individual depth transitions rather than connecting different mountain
// layers across columns. Mark only the rendered near-side pixels.
export function paintRidges(canvas,rgba,w,h,mode='double'){
 const ctx=canvas.getContext('2d');canvas.width=w;canvas.height=h;
 const {skyline,edges}=extractRidges(rgba,w,h),im=ctx.createImageData(w,h),p=im.data;
 const dot=(x,y,c)=>{if(y<0||y>=h)return;const i=(y*w+x)*4;p.set(c,i)};
 if(mode==='double')for(const e of edges){dot(e.x,e.y,[255,146,58,245]);dot(e.x,e.y+1,[255,146,58,180])}
 for(let x=0;x<w;x++)if(skyline[x]>=0){
  dot(x,skyline[x],[20,28,36,255]);dot(x,skyline[x]-1,[20,28,36,160]);
 }
 ctx.putImageData(im,0,0);return {skyline:skyline.filter(y=>y>=0).length,edges:edges.length};
}
