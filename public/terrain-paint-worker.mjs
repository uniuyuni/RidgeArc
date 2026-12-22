// Paints the painted (layered) terrain picture off the main thread, so a finished
// picture after a drag or a time change never stops the page (~0.3 s a picture).
// Same code as on the page (vector-terrain.mjs, painterly.mjs) on an OffscreenCanvas;
// the result comes back as an ImageBitmap.
import {vectorTerrainTexture} from './vector-terrain.mjs';
import {paintContext} from './painterly.mjs';
import {unpackSurfaces} from './profile-flat.mjs';
let profile=null,revision=-1;
self.onmessage=e=>{
 const m=e.data;
 if(m.type==='profile'){revision=m.revision;profile={...m.profile,surfaces:unpackSurfaces(m.profile.packed)};return}
 if(m.type!=='paint')return;
 if(m.revision!==revision||!profile){postMessage({type:'painted',id:m.id,missing:true});return}
 const t0=performance.now();
 const paint=paintContext(m.style,m.view,m.sun,m.eye,m.date,m.shading,m.shadow);
 const canvas=vectorTerrainTexture(profile,m.view,m.w,m.h,m.distanceColor,null,m.pixelRatio,m.step,paint);
 const data=canvas.getContext('2d').getImageData(0,0,canvas.width,canvas.height);
 postMessage({type:'painted',id:m.id,key:m.key,data,ms:performance.now()-t0},[data.data.buffer]);
};
