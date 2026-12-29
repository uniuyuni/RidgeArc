// The map's layer of places the subject can be seen from: a canvas over the sunlight and
// under the markers. It depends on the subject and the map only, not on the time.
import {MIN_ZOOM} from './map-visibility-core.mjs';

const MARGIN=.12,WAIT=200; // picture beyond the map's edge, for panning; ms of stillness before computing
// readState: {enabled, subject:{lat,lon}, sunlight}. onStatus: '' or what to tell the person.
// onPoint: true when the subject is too low for parts of it to mean anything.
export function mountMapVisibility(map,L,readState,onStatus=()=>{},onPoint=()=>{}){
 const pane=map.createPane('visibility');pane.style.zIndex=260;pane.style.pointerEvents='none';
 let canvas=null,worker=null,place=null,wait=0,id=0,asked='',askedAt=null,shown='',coming=null,retry=0;
 function start(){
  canvas=L.DomUtil.create('canvas','map-visibility leaflet-zoom-animated',pane);canvas.style.display='none';
  worker=new Worker(new URL('./map-visibility-worker.mjs',import.meta.url),{type:'module'});
  worker.onerror=()=>{asked='';onStatus('見える場所を計算できません')};
  worker.onmessage=({data:m})=>{
   if(m.id!==id||!readState().enabled)return;
   if(m.all){onStatus('地形を読み込み中 '+m.done+'/'+m.all);return}
   if(m.failed||m.empty){hide();onStatus(m.empty?'被写体から遠すぎます':'被写体の地形を取得できません')}
   else{canvas.width=m.w;canvas.height=m.h;canvas.getContext('2d').putImageData(new ImageData(m.data,m.w,m.h),0,0);
    place=coming;shown=place.subject;canvas.style.display='';put();onPoint(m.point);onStatus(m.missing?'地形の一部を取得できません':'')}
   clearTimeout(retry);if(m.failed||m.missing)retry=setTimeout(()=>{asked='';render()},31000);
  };
 }
 function put(){canvas.style.width=place.view.w+'px';canvas.style.height=place.view.h+'px';L.DomUtil.setPosition(canvas,map.latLngToLayerPoint(place.corner).round());
  // The picture of another zoom is stretched until the new one is ready.
  const s=map.getZoomScale(map.getZoom(),place.view.zoom);if(s!==1)L.DomUtil.setTransform(canvas,map.latLngToLayerPoint(place.corner).round(),s)}
 function hide(){if(canvas)canvas.style.display='none';shown=''}
 function stop(text=''){clearTimeout(wait);clearTimeout(retry);id++;asked='';hide();onStatus(text)}
 function render(){
  const {enabled,subject,sunlight}=readState(),{x,y}=map.getSize();
  map.getContainer().classList.toggle('visibilityOn',!!enabled&&!sunlight);
  if(!enabled||!x||!y){if(asked||shown)stop();return}
  const zoom=map.getZoom();if(zoom<MIN_ZOOM)return stop('地図を拡大すると見える場所を表示します');
  if(!canvas)start();
  const c=map.getCenter().wrap(),view={lat:c.lat,lon:c.lng,zoom,w:Math.round(x*(1+2*MARGIN)),h:Math.round(y*(1+2*MARGIN))},who=subject.lat.toFixed(6)+','+subject.lon.toFixed(6),key=[zoom,view.w,view.h,who].join('/'),at0=map.project(c,zoom);
  if(shown){if(shown!==who)hide();else put()} // never the colours of another subject
  // Leaflet rounds the centre by less than a pixel when the window is resized: the same picture.
  if(key===asked&&at0.distanceTo(askedAt)<1)return;asked=key;askedAt=at0;id++;clearTimeout(wait);
  onStatus('見える場所を計算中');
  const at={view,subject:who,corner:map.containerPointToLatLng([-(view.w-x)/2,-(view.h-y)/2])},target={lat:subject.lat,lon:subject.lon};
  wait=setTimeout(()=>{coming=at;worker.postMessage({id,view,subject:target})},WAIT);
 }
 const zoomanim=e=>{if(!canvas||!place||!shown)return;L.DomUtil.setTransform(canvas,map._latLngToNewLayerPoint(place.corner,e.zoom,e.center).round(),map.getZoomScale(e.zoom,place.view.zoom))};
 map.on('zoomanim',zoomanim);map.on('move zoomend resize',render);render();
 return {render};
}
