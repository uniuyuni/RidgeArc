// Paints the painted (layered) terrain picture off the main thread, so a finished
// picture after a drag or a time change never stops the page (~0.3 s a picture).
// Same code as on the page (vector-terrain.mjs, painterly.mjs) on an OffscreenCanvas;
// the result comes back as an ImageBitmap.
import {vectorTerrainTexture} from './vector-terrain.mjs';
import {paintContext} from './painterly.mjs';
import {unpackSurfaces} from './profile-flat.mjs';
let profile=null,revision=-1,fine=new Map();
// The GPU picture's geometry (gl-terrain.mjs) is built here too, off the page.
self.onmessage=async e=>{
 const m=e.data;
 if(m.type==='profile'){if(m.point!==profile?.point)fine=new Map();revision=m.revision;profile={...m.profile,point:m.point,surfaces:unpackSurfaces(m.profile.packed)};return}
 // Fine rays are kept packed (chunks); unpacked only while a geometry is built.
 // Fine rays k0.. for this point (kept until the point changes; at most 3000).
 if(m.type==='fine'){if(m.point!==profile?.point)return;const chunk={packed:m.packed};for(let j=0;j<m.count;j++)fine.set((((m.k0+j)%7200)+7200)%7200,{chunk,j});for(const k of fine.keys()){if(fine.size<=1500)break;fine.delete(k)}return}
 if(m.type==='geom'){
  if(m.revision!==revision||!profile){postMessage({type:'geom',id:m.id,missing:true});return}
  // Loaded on first use: only the GPU version (?gl=1) asks for geometry.
  const {buildGeometry}=await import('./gl-terrain.mjs');
  // Fresh unpacked views for this build only, so their objects are freed after it.
  const views=new Map(),view=c=>{let v=views.get(c);if(!v){v=unpackSurfaces(c.packed);views.set(c,v)}return v};
  const fineNow={size:fine.size,has:k=>fine.has(k),get:k=>{const e=fine.get(k);return e&&view(e.chunk)[e.j]}};
  const g=buildGeometry(unpackSurfaces(profile.packed),fineNow,m.eye);
  postMessage({type:'geom',id:m.id,data:g.data,runs:g.runs,ms:g.ms},[g.data.buffer]);return;
 }
 if(m.type!=='paint')return;
 if(m.revision!==revision||!profile){postMessage({type:'painted',id:m.id,missing:true});return}
 const t0=performance.now();
 const paint=paintContext(m.style,m.view,m.sun,m.eye,m.date,m.shading,m.shadow);
 const canvas=vectorTerrainTexture(profile,m.view,m.w,m.h,m.distanceColor,null,m.pixelRatio,m.step,paint);
 const image=canvas.transferToImageBitmap();
 postMessage({type:'painted',id:m.id,key:m.key,image,ms:performance.now()-t0},[image]);
};
