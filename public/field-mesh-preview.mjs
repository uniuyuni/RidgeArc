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
// Search Lab reuses a kept complete scene only within this distance of it:
// near-only acquisition beyond it, and as an underlay while loading or after a
// failure (farther away it would show coarse, edge-of-coverage terrain).
export const FAR_REUSE_M=10000;
export function distanceM(a,b){const k=Math.PI/180,x=(b.lon-a.lon)*k*Math.cos((a.lat+b.lat)/2*k),y=(b.lat-a.lat)*k;return Math.hypot(x,y)*6371000}
export const withinReuse=(kept,at)=>!!kept&&!!at&&distanceM(kept,at)<=FAR_REUSE_M;
// Height of the rendered surface at a point, from the grid vertices of the
// uploaded meshes ({region, positions} in the scene frame, z up from sea level
// at the scene origin). The finest mesh covering the point is the one drawn
// there; heights follow the mesh's own triangle split (groundAt). Null when no
// mesh covers the point.
function surfaceHeights(entry){if(entry.heights)return entry.heights;const p=entry.positions,n=entry.region.size*entry.region.size,h=new Float32Array(n);for(let i=0,k=0;i<n;i++,k+=3){const x=p[k],y=p[k+1],z=p[k+2];h[i]=x===0&&y===0&&z===0?NaN:Math.hypot(x,y,z+6371000)-6371000}entry.heights=h;return h}
export function surfaceHeightAt(surfaces,at){
 let best=null;
 for(const entry of surfaces?.values()??[]){const r=entry.region;if(best&&r.z<=best.z)continue;const [px,py]=pixelXY(at.lat,at.lon,r.z);if(px<r.x||py<r.y||px>=r.x+r.size-1||py>=r.y+r.size-1)continue;const h=groundAt(r,surfaceHeights(entry),at.lat,at.lon);if(Number.isFinite(h))best={z:r.z,h}}
 return best?.h??null;
}
// FIELD owns the solar overlay and the full-resolution search profile.
// This adapter shares Terrain Lab's mesh worker and renderer, never replaces
// the search profile with a display-dependent mesh.
export function createFieldMeshPreview(notify=()=>{}){
 let worker=null,renderer=null,surface=null,key='',ready=false,lodStep='1',acquiredLod='1',startedAt=0,firstFarMs=null,farEarly=false,message='3D 準備中',doneMessage='3D 取得完了',ground=null,done=false,water=false,epoch=0,location=null,targetPoint=null,acquisitionBearing=null,lastOptions=null,lastMainView=null,acquisition=null,cameraGrid=null,localGrids=[],viewLocation=null,moved=false,movableMode=false,coarseCamera=false;
 // Search Lab: the last complete scene stays visible while a new location loads
 // or after it fails, instead of leaving the landscape empty.
 let previous=null,lastPaint=0,idleTimer=0,meshRevision=0;
 // After a short move the kept complete scene remains the distant terrain
 // (its 85 km base still covers the new view), so only the near mesh around
 // the new observer is acquired. Farther moves rebuild everything.
 let nearOnly=false;
 // Rendered surfaces on the CPU (grid vertices of each uploaded mesh), so the
 // ground under a moved camera is a lookup rather than a GPU read-back.
 let surfaces=new Map(),incomplete=false,groundEstimated=false;
 // A failed acquisition is retried for the same location after a growing
 // delay (a different location starts at once).
 let failed=false,failedKey='',failures=0,retryAt=0,retryTimer=0;const RETRY_MS=[10000,30000,120000];
 const rendered=new WeakMap();
 function dropPrevious(){previous?.renderer.gl.getExtension('WEBGL_lose_context')?.loseContext();previous=null}
 function close(retainWorker=false,keepScene=false){
  epoch++;if(!retainWorker){worker?.terminate();worker=null;}
  // Only a complete scene replaces the kept one; a partial (near-only) scene
  // would hide the distant terrain the kept scene still provides.
  if(keepScene&&renderer&&ready&&!nearOnly&&(done||!previous)){dropPrevious();previous={renderer,surface,location,ground,acquisition,water,surfaces,incomplete,complete:done,lod:acquiredLod}}
  else renderer?.gl.getExtension('WEBGL_lose_context')?.loseContext();
  if(!keepScene)dropPrevious();
  renderer=null;surface=null;ready=false;done=false;ground=null;water=false;cameraGrid=null;localGrids=[];viewLocation=null;moved=false;coarseCamera=false;nearOnly=false;surfaces=new Map();incomplete=false;groundEstimated=false;
 }
 // The kept scene is drawn under a new location only while it still covers it.
 function dropFarPrevious(at){if(previous&&at&&!withinReuse(previous.location,at))dropPrevious()}
 function cachedGround(observer){for(const grid of [cameraGrid,...localGrids].filter(Boolean)){const r=grid.region,[x,y]=pixelXY(observer.lat,observer.lon,r.z),pad=grid===cameraGrid?24:2;if(x<r.x+pad||y<r.y+pad||x>=r.x+r.size-1-pad||y>=r.y+r.size-1-pad)continue;const h=groundAt(r,grid.heights,observer.lat,observer.lon);if(Number.isFinite(h))return {height:h,coarse:grid!==cameraGrid}}return null}
 // Coarse regional grids or the previous location's ground can put the eye
 // below the uploaded mesh, which back-face culls the whole landscape and
 // leaves only the sky; the eye stays on or above the rendered surface.
 const renderedSurface=(scene,at)=>surfaceHeightAt(scene?.surfaces,at);
 function cameraGround(scene,at,fallbackHeight){const h=renderedSurface(scene,at);return Number.isFinite(h)?(Number.isFinite(fallbackHeight)?Math.max(h,fallbackHeight):h):fallbackHeight}
 function sync(observer,bearing,enabled,canStart=true,subject=null,coverage='auto',movable=false,hold=false){
  // While the observer is dragged, only the camera moves over the terrain
  // already loaded; acquisition for the new point starts on release.
  if(hold&&movable&&enabled&&(renderer&&ready||previous)){const at={...observer};if(renderer&&ready){const h=cachedGround(at);moved=location.lat!==at.lat||location.lon!==at.lon;const g=moved?cameraGround({surfaces,location},at,h?.height??null):(h?.height??ground);groundEstimated=!Number.isFinite(g);if(!groundEstimated)ground=g;coarseCamera=!!h?.coarse}viewLocation=at;return}
  const target=subject&&Number.isFinite(subject.lat)&&Number.isFinite(subject.lon)?{lat:subject.lat,lon:subject.lon}:null;
  const near=region(1025,false,observer,target),plan=fieldMeshAcquisition(observer,bearing,coverage);
  if(movable&&enabled&&renderer&&ready&&cameraGrid&&acquiredLod===lodStep&&targetPoint?.lat===target?.lat&&targetPoint?.lon===target?.lon&&!acquisition.legacyCoast){const h=cachedGround(observer);if(h&&!h.coarse){viewLocation={...observer};ground=moved||location.lat!==observer.lat||location.lon!==observer.lon?cameraGround({surfaces,location},observer,h.height):h.height;groundEstimated=false;coarseCamera=h.coarse;moved=location.lat!==observer.lat||location.lon!==observer.lon;if(done)message=moved?(coarseCamera?'3D 地形再利用・広域プレビュー':'3D 地形再利用・視点移動')+(nearOnly?'（遠景は前の地形）':''):doneMessage;return}}
  // Distant subject changes that do not change the near footprint reuse it.
  const next=enabled?[observer.lat,observer.lon,near.x,near.y,plan.legacyCoast,lodStep].join('/'): '';
  if(next===key)return;
  if(next===failedKey&&Date.now()<retryAt)return;
  close(!!worker&&done&&enabled&&canStart,movable&&enabled&&canStart);key='';if(!enabled||!canStart)return;dropFarPrevious(observer);if(next!==failedKey){failedKey='';failures=0}failed=false;clearTimeout(retryTimer);key=next;location={...observer};viewLocation=location;movableMode=movable;targetPoint=target;acquisitionBearing=bearing;acquisition=plan;lastMainView=null;
  const token=epoch;acquiredLod=lodStep;startedAt=performance.now();firstFarMs=null;farEarly=false;nearOnly=!!(movable&&previous?.complete&&previous.lod===lodStep&&!plan.legacyCoast&&withinReuse(previous.location,observer));message=nearOnly?'3D 近景取得中':'3D 地形取得中';
  try{
   surface=document.createElement('canvas');
   renderer=createMeshRenderer(surface,observer,{transparentSky:true});
   worker??=new Worker(new URL('./terrain-lab-worker.mjs',import.meta.url),{type:'module'});
   const fail=e=>{if(token!==epoch)return;const keep=movable&&!!(previous||ready),at=viewLocation,lost=key;close(false,keep);dropFarPrevious(at);if(keep&&previous)viewLocation=at;
    // Not loading any more: say so, and let the same location load again later.
    const delay=RETRY_MS[Math.min(failures,RETRY_MS.length-1)];failures++;failed=true;failedKey=lost;key='';retryAt=Date.now()+delay;clearTimeout(retryTimer);retryTimer=setTimeout(notify,delay+50);
    message='3D 失敗：'+(e?.message||String(e))+'（'+Math.round(delay/1000)+'秒後に再試行）';notify()};
   worker.onerror=fail;worker.onmessageerror=()=>fail(Error('Worker受信失敗'));
   worker.onmessage=({data:m})=>{
    if(token!==epoch)return;
    meshRevision++;
    try{
     if(m.type==='progress'){message=(farEarly?'3D 遠景は粗い表示・':'3D ')+m.source+' '+m.done+'/'+m.total}
     else if(m.type==='error'){fail(Error(m.message));return}
     else if(m.type==='cameraGround'){cameraGrid=m}
     else if(m.type==='buildingGround'&&movableMode){localGrids=m.grids.filter(g=>g.region.z!==cameraGrid?.region.z).sort((a,b)=>b.region.z-a.region.z)}
     else if(m.type==='topology'){renderer.setTopology(m.key,m)}
     else if(m.type==='mesh'){renderer.upload(m,m.key,m.layer);if(m.layer==='base'&&firstFarMs===null)firstFarMs=Math.round(performance.now()-startedAt);if(m.early)farEarly=true;
      // A near-only acquisition has no regional base to recover a missing
      // observer sample from; the kept complete scene's surface stands in.
      if(m.region&&m.positions)surfaces.set(m.key,{region:m.region,positions:m.positions,heights:null});
      let substituted=false;if(m.layer==='near'&&!Number.isFinite(m.ground)&&nearOnly&&previous){const h=renderedSurface(previous,location);if(Number.isFinite(h)){m.ground=h;substituted=true}}
      if(m.layer==='near'&&Number.isFinite(m.ground)){if(!moved)ground=m.ground;if(substituted)coarseCamera=true;ready=true;surface.dataset.nearRegion=[m.region.x,m.region.y,m.region.size,m.region.z].join('/');surface.dataset.subjectHeight=String(m.subjectHeight??'unknown')}}
     else if(m.type==='seaMasks')renderer.setSeaMasks(m.fine,m.coarse);
     else if(m.type==='materialWaterMask'){renderer.setMaterialWaterMask(m.mask);water=true}
     else if(m.type==='done'){done=true;globalThis.__ridgearcMeshPhases={nearOnly,phases:m.phases,ms:m.ms,base:m.base,detail:m.detail,medium:m.medium};failedKey='';failures=0;if(nearOnly){incomplete=!!(m.nearMissing||m.tileFailures||previous?.incomplete);message=doneMessage=ready?(incomplete?'3D 一部欠損（遠景は再利用）':'3D 取得完了（遠景は再利用）'):'3D 視点標高未取得';notify();return}dropPrevious();incomplete=!!(m.nearMissing||m.missingSamples||m.tileFailures);message=doneMessage=ready?(incomplete?'3D 一部欠損':'3D 取得完了'):'3D 視点標高未取得'}
     notify();
    }catch(e){fail(e)}
   };
   worker.postMessage({observer,subject:target,bearing:plan.bearing,allAround:plan.allAround,preserveRelief:false,movable,nearOnly,earlyFar:true,lodSteps:lodStep==='1'?[]:[+lodStep]});
  }catch(e){close();failed=true;message='3D 失敗：'+e.message;notify()}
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
   globalThis.__ridgearcMeshDebug=()=>({ready,done,firstFarMs,nearOnly,ground,moved,underlay:!!underlay,viewLocation,location,previousLocation:previous?.location??null,previousGround:previous?.ground??null,previousViewGround:previous?.viewGround??null,probe:previous&&viewLocation?renderedSurface(previous,viewLocation):null});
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
 function inspect(x,y){if(!renderer||!lastMainView)return null;const width=surface.width,height=surface.height;try{surface.width=Math.max(1,Math.round(height*lastOptions.aspect));return renderer.inspect(lastMainView,x,y)}finally{if(surface.width!==width)surface.width=width;rendered.delete(surface)}}
 // The grid setting (1, 4, 16): coarser levels are built only once selected,
 // which loads the scene again.
 function setLodStep(step){lodStep=['4','16'].includes(String(step))?String(step):'1'}
 return {sync,setLodStep,paint,close,inspect,groundAtObserver:o=>viewLocation?.lat===o.lat&&viewLocation?.lon===o.lon&&ready&&!groundEstimated?ground:null,status:()=>failed?message+(previous&&viewLocation?'（前の地形を表示中）':''):previous&&!done&&viewLocation?message+'（取得中・前の地形を仮表示）':message,ground:()=>ground,ready:()=>ready,done:()=>done,comparison:view=>location&&lastOptions&&!moved?'/terrain-lab/?'+terrainComparisonParams(location,targetPoint,acquisitionBearing,view,lastOptions):null,seaMode:requested=>location?fieldMeshWaterMode(location,requested):null};
}
