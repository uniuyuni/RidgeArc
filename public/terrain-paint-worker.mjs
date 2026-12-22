// Paints the painted (layered) terrain picture off the main thread, so a finished
// picture after a drag or a time change never stops the page (~0.3 s a picture).
// Same code as on the page (vector-terrain.mjs, painterly.mjs) on an OffscreenCanvas;
// the result comes back as an ImageBitmap.
import {vectorTerrainTexture} from './vector-terrain.mjs';
import {paintContext} from './painterly.mjs';
import {unpackSurfaces} from './profile-flat.mjs';
import {buildGeometry} from './gl-terrain.mjs';
let profile=null,revision=-1,fine=new Map();
// The GPU picture's geometry (gl-terrain.mjs) is built here too, off the page.
self.onmessage=e=>{
 const m=e.data;
 if(m.type==='profile'){if(m.point!==profile?.point)fine=new Map();revision=m.revision;profile={...m.profile,point:m.point,surfaces:unpackSurfaces(m.profile.packed)};return}
 // Fine rays k0.. for this point (kept until the point changes; at most 3000).
 if(m.type==='fine'){if(m.point!==profile?.point)return;const s=unpackSurfaces(m.packed);for(let j=0;j<m.count;j++)fine.set((((m.k0+j)%7200)+7200)%7200,s[j]);for(const k of fine.keys()){if(fine.size<=3000)break;fine.delete(k)}return}
 if(m.type==='geom'){
  if(m.revision!==revision||!profile){postMessage({type:'geom',id:m.id,missing:true});return}
  const g=buildGeometry(profile.surfaces,fine,m.eye);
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
