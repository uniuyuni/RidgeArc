// Renderer settings that must agree between FIELD and Terrain Lab.
import {solarFrame} from './terrain-lab-light.mjs';
import {OBSERVER} from './terrain-lab-mesh.mjs';
export function isCoastalReference(observer){return Math.abs(observer.lat-OBSERVER.lat)<1e-6&&Math.abs(observer.lon-OBSERVER.lon)<1e-6}
// The original reference scene uses z12 sector and no broad water material.
// Keep that exact acquisition path available, not just similar render colors.
export function fieldMeshAcquisition(observer,bearing,requested='auto'){
 const legacyCoast=requested!=='allAround'&&isCoastalReference(observer);
 return {legacyCoast,allAround:!legacyCoast,bearing:legacyCoast?null:bearing};
}
export function terrainSceneView(view,observer,ground,{date,minute,lighting='solar',ready=false,style='landscape',meshStep='1',seaMode='analytic',waterTexture=false,inspectStyle='normal',panoramaSamples=1.5,projection='panorama',mode='detail',filterShadow=true,reliefLighting=true,coolPalette=false,shadowStrength=.65,...extra}={}){
 return {...view,eye:(ground??0)+view.height,projection,mode,style,meshStep,seaMode,waterTexture,inspectStyle,panoramaSamples,solarFrame:lighting==='fixed'?null:solarFrame(date,minute,observer),castShadows:lighting==='solar'&&ready,filterShadow,reliefLighting,coolPalette,shadowStrength,...extra};
}
export function terrainComparisonParams(observer,subject,bearing,view,options){
 const p=new URLSearchParams({lat:String(observer.lat),lon:String(observer.lon),bearing:String(bearing),allAround:'1',az:String(view.az),pitch:String(view.pitch),fov:String(view.fov),height:String(view.height),date:options.date,minute:String(options.minute),style:options.style,lighting:options.lighting,meshStep:options.meshStep,seaMode:options.seaMode,waterTexture:options.waterTexture?'1':'0',inspectStyle:options.inspectStyle??'normal'});
 if(options.legacyCoast){p.delete('allAround');p.set('legacyCoast','1')}
 if(Number.isFinite(options.aspect)&&options.aspect>0)p.set('aspect',String(options.aspect));
 if(subject&&Number.isFinite(subject.lat)&&Number.isFinite(subject.lon)){p.set('subjectLat',subject.lat);p.set('subjectLon',subject.lon)}
 return p;
}
