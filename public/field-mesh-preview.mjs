import {createMeshRenderer} from './terrain-lab-gl.mjs';
import {panoramaSource} from './terrain-lab-panorama.mjs';
import {cameraFrame,rotateCameraVector} from './terrain-lab-camera.mjs';
import {surfacePoint} from './terrain-lab-light.mjs';
import {region,OBSERVER,groundAt,pixelXY} from './terrain-lab-mesh.mjs';
import {terrainSceneView,terrainComparisonParams,fieldMeshAcquisition} from './terrain-scene-config.mjs';
export function fieldMeshWaterMode(observer,requested='auto'){
 if(['analytic','continuous','mesh','off'].includes(requested))return requested;
 return Math.abs(observer.lat-OBSERVER.lat)<1e-6&&Math.abs(observer.lon-OBSERVER.lon)<1e-6?'continuous':'analytic';
}
// FIELD owns the solar overlay and the full-resolution search profile.
// This adapter shares Terrain Lab's mesh worker and renderer, never replaces
// the search profile with a display-dependent mesh.
export function createFieldMeshPreview(notify=()=>{}){
 let worker=null,renderer=null,surface=null,key='',ready=false,message='3D 準備中',ground=null,done=false,water=false,epoch=0,location=null,targetPoint=null,acquisitionBearing=null,lastOptions=null,lastMainView=null,acquisition=null,cameraGrid=null,localGrids=[],viewLocation=null,moved=false,movableMode=false,coarseCamera=false;
 // Search Lab: the last complete scene stays visible while a new location loads
 // or after it fails, instead of leaving the landscape empty.
 let previous=null,lastPaint=0,idleTimer=0,meshRevision=0;
 // After a short move the kept complete scene remains the distant terrain
 // (its 85 km base still covers the new view), so only the near mesh around
 // the new observer is acquired. Farther moves rebuild everything.
 let nearOnly=false;const FAR_REUSE_M=10000;
 const distanceM=(a,b)=>{const k=Math.PI/180,x=(b.lon-a.lon)*k*Math.cos((a.lat+b.lat)/2*k),y=(b.lat-a.lat)*k;return Math.hypot(x,y)*6371000};const rendered=new WeakMap();
 function dropPrevious(){previous?.renderer.gl.getExtension('WEBGL_lose_context')?.loseContext();previous=null}
 function close(retainWorker=false,keepScene=false){
  epoch++;if(!retainWorker){worker?.terminate();worker=null;}
  // Only a complete scene replaces the kept one; a partial (near-only) scene
  // would hide the distant terrain the kept scene still provides.
  if(keepScene&&renderer&&ready&&!nearOnly&&(done||!previous)){dropPrevious();previous={renderer,surface,location,ground,acquisition,water,complete:done}}
  else renderer?.gl.getExtension('WEBGL_lose_context')?.loseContext();
  if(!keepScene)dropPrevious();
  renderer=null;surface=null;ready=false;done=false;ground=null;water=false;cameraGrid=null;localGrids=[];viewLocation=null;moved=false;coarseCamera=false;nearOnly=false;
 }
 function cachedGround(observer){for(const grid of [cameraGrid,...localGrids].filter(Boolean)){const r=grid.region,[x,y]=pixelXY(observer.lat,observer.lon,r.z),pad=grid===cameraGrid?24:2;if(x<r.x+pad||y<r.y+pad||x>=r.x+r.size-1-pad||y>=r.y+r.size-1-pad)continue;const h=groundAt(r,grid.heights,observer.lat,observer.lon);if(Number.isFinite(h))return {height:h,coarse:grid!==cameraGrid}}return null}
 // Height of the rendered surface below a moved camera. Coarse regional grids
 // or the previous location's ground can put the eye below the uploaded mesh,
 // which back-face culls the whole landscape and leaves only the sky.
 function renderedSurface(scene,at){
  if(!scene?.renderer)return null;const top=9000;
  try{const hit=scene.renderer.inspect({projection:'perspective',az:0,pitch:-90,fov:1,mode:'detail',meshStep:'1',seaMode:'mesh',eye:top,camera:{frame:cameraFrame(scene.location,at),position:surfacePoint(at.lat,at.lon,top,scene.location)}},0,0);return hit&&Number.isFinite(hit.distance)?top-hit.distance:null}catch{return null}
 }
 function cameraGround(scene,at,fallbackHeight){const h=renderedSurface(scene,at);return Number.isFinite(h)?(Number.isFinite(fallbackHeight)?Math.max(h,fallbackHeight):h):fallbackHeight}
 function sync(observer,bearing,enabled,canStart=true,subject=null,coverage='auto',movable=false,hold=false){
  // While the observer is dragged, only the camera moves over the terrain
  // already loaded; acquisition for the new point starts on release.
  if(hold&&movable&&enabled&&(renderer&&ready||previous)){const at={...observer};if(renderer&&ready){const h=cachedGround(at);moved=location.lat!==at.lat||location.lon!==at.lon;ground=moved?cameraGround({renderer,location},at,h?.height??null)??ground:(h?.height??ground);coarseCamera=!!h?.coarse}viewLocation=at;return}
  const target=subject&&Number.isFinite(subject.lat)&&Number.isFinite(subject.lon)?{lat:subject.lat,lon:subject.lon}:null;
  const near=region(1025,false,observer,target),plan=fieldMeshAcquisition(observer,bearing,coverage);
  if(movable&&enabled&&renderer&&ready&&cameraGrid&&targetPoint?.lat===target?.lat&&targetPoint?.lon===target?.lon&&!acquisition.legacyCoast){const h=cachedGround(observer);if(h&&!h.coarse){viewLocation={...observer};ground=moved||location.lat!==observer.lat||location.lon!==observer.lon?cameraGround({renderer,location},observer,h.height):h.height;coarseCamera=h.coarse;moved=location.lat!==observer.lat||location.lon!==observer.lon;if(done)message=(moved?(coarseCamera?'3D 地形再利用・広域プレビュー':'3D 地形再利用・視点移動'):'3D 地形再利用')+(nearOnly?'（遠景は前の地形）':'');return}}
  // Distant subject changes that do not change the near footprint reuse it.
  const next=enabled?[observer.lat,observer.lon,near.x,near.y,plan.legacyCoast].join('/'): '';
  if(next===key)return;
  close(!!worker&&done&&enabled&&canStart,movable&&enabled&&canStart);key='';if(!enabled||!canStart)return;key=next;location={...observer};viewLocation=location;movableMode=movable;targetPoint=target;acquisitionBearing=bearing;acquisition=plan;lastMainView=null;
  const token=epoch;nearOnly=!!(movable&&previous?.complete&&!plan.legacyCoast&&distanceM(previous.location,observer)<=FAR_REUSE_M);message=nearOnly?'3D 近景取得中':'3D 地形取得中';
  try{
   surface=document.createElement('canvas');
   renderer=createMeshRenderer(surface,observer,{transparentSky:true});
   worker??=new Worker(new URL('./terrain-lab-worker.mjs',import.meta.url),{type:'module'});
   const fail=e=>{if(token!==epoch)return;const keep=movable&&!!(previous||ready),at=viewLocation;close(false,keep);if(keep)viewLocation=at;message='3D 失敗：'+(e?.message||String(e));notify()};
   worker.onerror=fail;worker.onmessageerror=()=>fail(Error('Worker受信失敗'));
   worker.onmessage=({data:m})=>{
    if(token!==epoch)return;
    meshRevision++;
    try{
     if(m.type==='progress'){message='3D '+m.source+' '+m.done+'/'+m.total}
     else if(m.type==='error'){fail(Error(m.message));return}
     else if(m.type==='cameraGround'){cameraGrid=m}
     else if(m.type==='buildingGround'&&movableMode){localGrids=m.grids.filter(g=>g.region.z!==cameraGrid?.region.z).sort((a,b)=>b.region.z-a.region.z)}
     else if(m.type==='mesh'){renderer.upload(m,m.key,m.layer);
      // A near-only acquisition has no regional base to recover a missing
      // observer sample from; the kept complete scene's surface stands in.
      if(m.layer==='near'&&!Number.isFinite(m.ground)&&nearOnly&&previous){const h=renderedSurface(previous,location);if(Number.isFinite(h))m.ground=h}
      if(m.layer==='near'&&Number.isFinite(m.ground)){if(!moved)ground=m.ground;ready=true;surface.dataset.nearRegion=[m.region.x,m.region.y,m.region.size,m.region.z].join('/');surface.dataset.subjectHeight=String(m.subjectHeight??'unknown')}}
     else if(m.type==='seaMasks')renderer.setSeaMasks(m.fine,m.coarse);
     else if(m.type==='materialWaterMask'){renderer.setMaterialWaterMask(m.mask);water=true}
     else if(m.type==='done'){done=true;globalThis.__ridgearcMeshPhases={nearOnly,phases:m.phases,ms:m.ms,base:m.base,detail:m.detail,medium:m.medium};if(nearOnly){message=ready?(m.nearMissing||m.tileFailures?'3D 一部欠損（遠景は再利用）':'3D 取得完了（遠景は再利用）'):'3D 視点標高未取得';notify();return}dropPrevious();message=ready?(m.nearMissing||m.missingSamples||m.tileFailures?'3D 一部欠損':'3D 取得完了'):'3D 視点標高未取得'}
     notify();
    }catch(e){fail(e)}
   };
   worker.postMessage({observer,subject:target,bearing:plan.bearing,allAround:plan.allAround,preserveRelief:false,movable,nearOnly});
  }catch(e){close();message='3D 失敗：'+e.message;notify()}
 }
 function paint(ctx,w,h,view,profile,options={}){
  const current=renderer&&ready,underlay=previous&&viewLocation&&(!done||nearOnly);
  if((!current&&!underlay)||!(w>0&&h>0))return false;
  // The perspective intermediate cannot represent a 180-degree frame or
  // some steep views. The existing FIELD renderer remains the fallback.
  try{panoramaSource(view,w,h)}catch{return false}
  try{
   // Rapid successive repaints (time scrubbing, panning, dragging) render at
   // reduced resolution; one full-resolution repaint follows when input stops.
   const now=performance.now(),interactive=ctx.canvas.id==='ridge'&&now-lastPaint<200;if(ctx.canvas.id==='ridge'){lastPaint=now;clearTimeout(idleTimer);if(interactive)idleTimer=setTimeout(()=>{lastPaint=0;notify()},220)}
   const d=Math.min(globalThis.devicePixelRatio||1,1.5)*(interactive?.5:1),width=Math.max(1,Math.round(w*d)),height=Math.max(1,Math.round(h*d));
   const inspectStyle=options.inspectStyle??'normal';
   // While a new location loads, the previous complete scene (with its distant
   // terrain) is drawn first from the new camera; the new near mesh is drawn on
   // top as soon as it exists. Both renderers use a transparent sky.
   if(underlay&&previous.groundKey!==viewLocation.lat+','+viewLocation.lon){previous.groundKey=viewLocation.lat+','+viewLocation.lon;previous.viewGround=cameraGround(previous,viewLocation,null)??previous.ground}
   globalThis.__ridgearcMeshDebug=()=>({ready,done,nearOnly,ground,moved,underlay:!!underlay,viewLocation,location,previousLocation:previous?.location??null,previousGround:previous?.ground??null,previousViewGround:previous?.viewGround??null,probe:previous&&viewLocation?renderedSurface(previous,viewLocation):null});
   const scenes=[];
   // The kept scene's coarse surface can sit above the fine ground at the new
   // point; an eye below it would fill the view with the inside of a hill.
   if(underlay)scenes.push({...previous,ground:current&&Number.isFinite(ground)?Math.max(ground,previous.viewGround??-Infinity):previous.viewGround,moved:true,underlay:true});
   if(current)scenes.push({renderer,surface,location,ground,acquisition,water,moved,underlay:false});
   let top=null;
   for(const scene of scenes){
    const seaMode=fieldMeshWaterMode(scene.location,options.seaMode),surface=scene.surface;
    if(surface.width!==width)surface.width=width;if(surface.height!==height)surface.height=height;
    const settings={legacyCoast:scene.acquisition.legacyCoast,date:options.date,minute:options.minute,lighting:options.lighting,style:options.style,meshStep:options.meshStep,seaMode,waterTexture:scene.water&&options.waterTexture!==false,inspectStyle,ready:done,aspect:w/h,...(interactive?{panoramaSamples:1}:{})};
    const renderView=terrainSceneView({az:view.az,pitch:view.pitch,fov:view.fov,height:view.height},viewLocation??scene.location,scene.ground,settings);
    if(scene.moved&&viewLocation){const frame=cameraFrame(scene.location,viewLocation);renderView.camera={frame,position:surfacePoint(viewLocation.lat,viewLocation.lon,renderView.eye,scene.location)};if(renderView.solarFrame){for(const k of ['sun','right','up','apparent'])if(renderView.solarFrame[k])renderView.solarFrame[k]=rotateCameraVector(frame,renderView.solarFrame[k])}renderView.castShadows=false;}
    if(movableMode)renderView.castShadows=false;
    // Identical consecutive frames (UI-only redraws) reuse the preserved buffer.
    const frameKey=JSON.stringify([renderView,width,height,meshRevision,scene.underlay]);
    if(rendered.get(surface)!==frameKey){scene.renderer.draw(renderView);rendered.set(surface,frameKey)}
    ctx.drawImage(surface,0,0,w,h);top={scene,settings,renderView,seaMode};
   }
   const {scene,settings,renderView,seaMode}=top;
   if(ctx.canvas.id==='ridge'&&!scene.underlay){lastOptions=settings;lastMainView=renderView}
   ctx.canvas.dataset.meshCameraReuse=String(scene.moved);ctx.canvas.dataset.meshCameraQuality=scene.underlay?'previous':coarseCamera?'regional':'near';ctx.canvas.dataset.meshUnderlay=String(underlay);
   ctx.canvas.dataset.meshNearRegion=scene.surface.dataset.nearRegion??'';ctx.canvas.dataset.meshSubjectHeight=scene.surface.dataset.subjectHeight??'unknown';ctx.canvas.dataset.meshNearStep=settings.meshStep;ctx.canvas.dataset.meshStyle=settings.style;ctx.canvas.dataset.meshLighting=settings.lighting;ctx.canvas.dataset.meshEye=String(scene.ground+view.height);ctx.canvas.dataset.meshSeaMode=seaMode;ctx.canvas.dataset.meshInspectStyle=inspectStyle;ctx.canvas.dataset.meshCoverage=scene.acquisition.legacyCoast?'legacyCoast':'allAround';ctx.canvas.dataset.meshGroundDelta=profile? (scene.ground-profile.ground).toFixed(2):'pending';return true;
  }catch(e){message='3D 描画失敗：'+e.message;return false}
 }
 function inspect(x,y){if(!renderer||!lastMainView)return null;const width=surface.width,height=surface.height;try{surface.width=Math.max(1,Math.round(height*lastOptions.aspect));return renderer.inspect(lastMainView,x,y)}finally{if(surface.width!==width)surface.width=width}}
 return {sync,paint,close,inspect,groundAtObserver:o=>viewLocation?.lat===o.lat&&viewLocation?.lon===o.lon&&ready?ground:null,status:()=>previous&&!done&&viewLocation?message+'（取得中・前の地形を仮表示）':message,ground:()=>ground,ready:()=>ready,done:()=>done,comparison:view=>location&&lastOptions&&!moved?'/terrain-lab/?'+terrainComparisonParams(location,targetPoint,acquisitionBearing,view,lastOptions):null,seaMode:requested=>location?fieldMeshWaterMode(location,requested):null};
}
