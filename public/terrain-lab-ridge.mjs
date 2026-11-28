// Color-encoded view-forward depth, bottom-up as returned by WebGL.
// Zero alpha means no surface was rasterized (sky OR unknown/unloaded terrain).
export function depthAt(rgba,w,h,x,y){
 const i=((h-1-y)*w+x)*4;
 return rgba[i+3]===0?null:(rgba[i]*65536+rgba[i+1]*256+rgba[i+2])*120000/16777215;
}
export function extractRidges(rgba,w,h,{ratio=1.18,minJump=5,sensitive=false}={}){
 const skyline=new Int32Array(w).fill(-1),edges=[];
 for(let x=0;x<w;x++){
  let prev=null;
  for(let y=0;y<h;y++){
   const d=depthAt(rgba,w,h,x,y);
   if(d!==null){
    if(skyline[x]===-1){if(y>0)skyline[x]=y;else skyline[x]=-2}
    if(prev!==null){
     const jump=prev-d,strong=prev>d*ratio&&jump>=minJump;
     // Smaller jumps in distant terrain can separate mountain layers.
     // Compare the jump against slopes immediately above and below it.
     let weak=false;
     if(sensitive&&!strong&&d>=5000&&jump>=Math.max(100,d*.02)){
      const before=y>=2?depthAt(rgba,w,h,x,y-2):null,after=y+1<h?depthAt(rgba,w,h,x,y+1):null;
      if(before!==null&&after!==null){
       const local=Math.max(Math.abs(before-prev),Math.abs(d-after));
       weak=jump>=2.5*local+30;
      }
     }
     if(strong||weak)edges.push({x,y,near:d,far:prev,weak});
    }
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
 const {skyline,edges}=extractRidges(rgba,w,h,{sensitive:mode==='sensitive'||mode==='distance'}),im=ctx.createImageData(w,h),p=im.data;
 const dot=(x,y,c)=>{if(y<0||y>=h)return;const i=(y*w+x)*4;p.set(c,i)};
 // Independent distance diagnostic. These artificial 5km bands are not ridges.
 if(mode==='distance'){
  const palette=[[104,177,224],[218,178,107],[135,193,150],[197,143,202],[221,126,111],[129,170,205]];
  for(let y=0;y<h;y++)for(let x=0;x<w;x++){
   const d=depthAt(rgba,w,h,x,y);if(d===null||d<5000)continue;
   const c=palette[Math.floor(d/5000)%palette.length];dot(x,y,[...c,205]);
  }
 }
 if(mode==='double'||mode==='sensitive'||mode==='distance')for(const e of edges){dot(e.x,e.y,e.weak?[255,214,91,255]:[255,146,58,245]);dot(e.x,e.y+1,e.weak?[255,214,91,180]:[255,146,58,180])}
 for(let x=0;x<w;x++)if(skyline[x]>=0){
  dot(x,skyline[x],[20,28,36,255]);dot(x,skyline[x]-1,[20,28,36,160]);
 }
 ctx.putImageData(im,0,0);return {skyline:skyline.filter(y=>y>=0).length,edges:edges.length,weak:edges.filter(e=>e.weak).length};
}
