import {createMeshRenderer} from './terrain-lab-gl.mjs';
import {panoramaSource} from './terrain-lab-panorama.mjs';
import {region,OBSERVER} from './terrain-lab-mesh.mjs';
import {terrainSceneView,terrainComparisonParams} from './terrain-scene-config.mjs';
export function fieldMeshWaterMode(observer,requested='auto'){
 if(['analytic','continuous','mesh','off'].includes(requested))return requested;
 return Math.abs(observer.lat-OBSERVER.lat)<1e-6&&Math.abs(observer.lon-OBSERVER.lon)<1e-6?'continuous':'analytic';
}
// FIELD owns the solar overlay and the full-resolution search profile.
// This adapter shares Terrain Lab's mesh worker and renderer, never replaces
// the search profile with a display-dependent mesh.
export function createFieldMeshPreview(notify=()=>{}){
 let worker=null,renderer=null,surface=null,key='',ready=false,message='3D 準備中',ground=null,done=false,water=false,epoch=0,location=null,targetPoint=null,acquisitionBearing=null,lastOptions=null;
 function close(){
  epoch++;worker?.terminate();worker=null;
  renderer?.gl.getExtension('WEBGL_lose_context')?.loseContext();
  renderer=null;surface=null;ready=false;done=false;ground=null;water=false;
 }
 function sync(observer,bearing,enabled,canStart=true,subject=null){
  const target=subject&&Number.isFinite(subject.lat)&&Number.isFinite(subject.lon)?{lat:subject.lat,lon:subject.lon}:null;
  const near=region(1025,false,observer,target);
  // Distant subject changes that do not change the near footprint reuse it.
  const next=enabled?[observer.lat,observer.lon,near.x,near.y].join('/'): '';
  if(next===key)return;
  close();key='';if(!enabled||!canStart)return;key=next;location={...observer};targetPoint=target;acquisitionBearing=bearing;
  const token=epoch;message='3D 地形取得中';
  try{
   surface=document.createElement('canvas');
   renderer=createMeshRenderer(surface,observer,{transparentSky:true});
   worker=new Worker(new URL('./terrain-lab-worker.mjs',import.meta.url),{type:'module'});
   const fail=e=>{if(token!==epoch)return;close();message='3D 失敗：'+(e?.message||String(e));notify()};
   worker.onerror=fail;worker.onmessageerror=()=>fail(Error('Worker受信失敗'));
   worker.onmessage=({data:m})=>{
    if(token!==epoch)return;
    try{
     if(m.type==='progress'){message='3D '+m.source+' '+m.done+'/'+m.total}
     else if(m.type==='error'){fail(Error(m.message));return}
     else if(m.type==='mesh'){renderer.upload(m,m.key,m.layer);if(m.layer==='near'&&Number.isFinite(m.ground)){ground=m.ground;ready=true;surface.dataset.nearRegion=[m.region.x,m.region.y,m.region.size,m.region.z].join('/');surface.dataset.subjectHeight=String(m.subjectHeight??'unknown')}}
     else if(m.type==='seaMasks')renderer.setSeaMasks(m.fine,m.coarse);
     else if(m.type==='materialWaterMask'){renderer.setMaterialWaterMask(m.mask);water=true}
     else if(m.type==='done'){done=true;worker?.terminate();worker=null;message=ready?(m.nearMissing||m.missingSamples||m.tileFailures?'3D 一部欠損':'3D 取得完了'):'3D 視点標高未取得'}
     notify();
    }catch(e){fail(e)}
   };
   worker.postMessage({observer,subject:target,bearing,allAround:true,preserveRelief:false});
  }catch(e){close();message='3D 失敗：'+e.message;notify()}
 }
 function paint(ctx,w,h,view,profile,options={}){
  if(!renderer||!ready||!profile||!(w>0&&h>0))return false;
  // The perspective intermediate cannot represent a 180-degree frame or
  // some steep views. The existing FIELD renderer remains the fallback.
  try{panoramaSource(view,w,h)}catch{return false}
  try{
   const seaMode=fieldMeshWaterMode(location,options.seaMode),inspectStyle=options.inspectStyle??'normal';
   const d=Math.min(globalThis.devicePixelRatio||1,1.5),width=Math.max(1,Math.round(w*d)),height=Math.max(1,Math.round(h*d));
   if(surface.width!==width)surface.width=width;if(surface.height!==height)surface.height=height;
   lastOptions={date:options.date,minute:options.minute,lighting:options.lighting,style:options.style,meshStep:options.meshStep,seaMode,waterTexture:water&&options.waterTexture!==false,inspectStyle,ready:done,aspect:w/h};
   renderer.draw(terrainSceneView({az:view.az,pitch:view.pitch,fov:view.fov,height:view.height},location,ground,lastOptions));
   ctx.drawImage(surface,0,0,w,h);ctx.canvas.dataset.meshNearRegion=surface.dataset.nearRegion??'';ctx.canvas.dataset.meshSubjectHeight=surface.dataset.subjectHeight??'unknown';ctx.canvas.dataset.meshNearStep=lastOptions.meshStep;ctx.canvas.dataset.meshStyle=lastOptions.style;ctx.canvas.dataset.meshLighting=lastOptions.lighting;ctx.canvas.dataset.meshEye=String(ground+view.height);ctx.canvas.dataset.meshSeaMode=seaMode;ctx.canvas.dataset.meshInspectStyle=inspectStyle;ctx.canvas.dataset.meshGroundDelta=(ground-profile.ground).toFixed(2);return true;
  }catch(e){message='3D 描画失敗：'+e.message;return false}
 }
 return {sync,paint,close,status:()=>message,ground:()=>ground,ready:()=>ready,done:()=>done,comparison:view=>location&&lastOptions?'/terrain-lab/?'+terrainComparisonParams(location,targetPoint,acquisitionBearing,view,lastOptions):null,seaMode:requested=>location?fieldMeshWaterMode(location,requested):null};
}
