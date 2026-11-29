// Renderer settings that must agree between FIELD and Terrain Lab.
import {solarFrame} from './terrain-lab-light.mjs';
export function terrainSceneView(view,observer,ground,{date,minute,lighting='solar',ready=false,style='landscape',meshStep='1',seaMode='analytic',waterTexture=false,inspectStyle='normal',panoramaSamples=1.5,projection='panorama',mode='detail',filterShadow=true,reliefLighting=true,coolPalette=false,shadowStrength=.65,...extra}={}){
 return {...view,eye:(ground??0)+view.height,projection,mode,style,meshStep,seaMode,waterTexture,inspectStyle,panoramaSamples,solarFrame:lighting==='fixed'?null:solarFrame(date,minute,observer),castShadows:lighting==='solar'&&ready,filterShadow,reliefLighting,coolPalette,shadowStrength,...extra};
}
export function terrainComparisonParams(observer,subject,bearing,view,options){
 const p=new URLSearchParams({lat:String(observer.lat),lon:String(observer.lon),bearing:String(bearing),allAround:'1',az:String(view.az),pitch:String(view.pitch),fov:String(view.fov),height:String(view.height),date:options.date,minute:String(options.minute),style:options.style,lighting:options.lighting,meshStep:options.meshStep,seaMode:options.seaMode,waterTexture:options.waterTexture?'1':'0',inspectStyle:options.inspectStyle??'normal'});
 if(Number.isFinite(options.aspect)&&options.aspect>0)p.set('aspect',String(options.aspect));
 if(subject&&Number.isFinite(subject.lat)&&Number.isFinite(subject.lon)){p.set('subjectLat',subject.lat);p.set('subjectLon',subject.lon)}
 return p;
}
