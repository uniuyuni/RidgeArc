import {targetDirection} from './location-geometry.mjs';
import {sampleGroundOrSea} from './terrain-store.mjs';
import {angleDelta,destination,wrap,sunPosition} from './core.mjs';
import {pointTolerance,areaCell} from './location-search-engine.mjs';
import {areaClass,candidateKey,resultClass,regionalEvidence,evidenceColor,evidenceCellKey} from './location-search-regions.mjs';
export function compositionOffsets(target,anchor){return {horizontalOffset:angleDelta(target.az,anchor.az),verticalOffset:target.alt-anchor.alt}}
// Default search end: two months after start, clamped to the last day of that
// month (12-31 -> 02-28/29, not 03-03). An invalid start gives ''.
export function defaultEndDate(start){
 const m=/^(\d{4})-(\d{2})-(\d{2})$/.exec(start??'');if(!m)return '';
 const y=+m[1],mo=+m[2]-1+2,d=+m[3],last=new Date(Date.UTC(y,mo+1,0)).getUTCDate(),t=new Date(Date.UTC(y,mo,Math.min(d,last)));
 return Number.isFinite(t.getTime())&&new Date(Date.UTC(y,+m[2]-1,d)).getUTCDate()===d?t.toISOString().slice(0,10):'';
}
// Below this the sun no longer lights the sky (civil twilight ends).
export const NIGHT_SUN_ALT=-6;
// Composition sun when none has been placed: the sun now; when it is below
// NIGHT_SUN_ALT, the sun on the horizon (alt 0) at the sunrise or sunset
// nearest in time, before or after now.
export function initialSunTarget(date,minute,lat,lon){
 const at=m=>sunPosition(date,m,lat,lon),now=at(minute);
 if(now.alt>=NIGHT_SUN_ALT)return {az:now.az,alt:now.alt};
 const cross=dir=>{for(let o=5;o<=1440;o+=5)if(at(minute+dir*o).alt>=0){let lo=o-5,hi=o;while(hi-lo>1/60){const mid=(lo+hi)/2;if(at(minute+dir*mid).alt>=0)hi=mid;else lo=mid}return minute+dir*hi}return null},
 c=[cross(1),cross(-1)].filter(m=>m!==null).sort((a,b)=>Math.abs(a-minute)-Math.abs(b-minute))[0];
 return c===undefined?{az:now.az,alt:now.alt}:{az:at(c).az,alt:0};
}
export function mountSearchLab({getState,getTarget,getDate,getTime,getMap,project,select,setDateTime,moveObserver,preview,refresh,active,fitDates,dateAt,dayNum}){
 const $=id=>document.getElementById(id),panel=$('searchLabPanel'),kind=$('searchLabKind'),status=$('searchLabStatus');
 let center=null,anchor=null,anchorKey='',generation=0,worker=null,area=null,pins=null,rows=[],radiusM=1000,centerHandle=null,ringHit=null,running=false,anchorPromise=null,relative=null,selected=null,regions=null,records=new Map(),triangles=new Map(),searchRequest=null,renderFrame=0,inspectWorker=null,inspectEpoch=0,inspectLabel='',dragging=false,searchKey='',selectedDate=null,currentKey='';
 // v1 composition search: the camera direction relative to the subject when
 // the composition was set, the subject's absolute height, and the sampled
 // ground of the searched area (for drags and clicks inside it).
 let viewOffset=null,subjectZ=null,lastGround=null,areaGround=null,areaResults=[],areaMissing=0,areaReason='',cells=null;
 const point=()=>{const s=getState();return {lat:s.lat,lon:s.lon}};
 function refreshBar(){const run=$('labRunSearch'),n=$('labCandidates');run.disabled=!running&&$('searchLabReference').value==='subject'&&!getTarget();run.textContent=running?'停止':'構図を探索';run.title=run.textContent;n.disabled=!rows.length;n.textContent='候補 '+(rows.length||'—')}
 function stop(){generation++;worker?.terminate();worker=null;running=false;refreshBar()}
 function cancelInspect(){inspectEpoch++;inspectWorker?.terminate();inspectWorker=null;inspectLabel=''}
 function clear(){cancelInspect();if(renderFrame)cancelAnimationFrame(renderFrame);renderFrame=0;records.clear();triangles.clear();regions?.clearLayers();cells?.clearLayers();areaGround=null;areaResults=[];selectedDate=null;currentKey='';dayIndex=new Map();areaMissing=0;areaReason='';rows=[];pins?.clearLayers();$('searchLabResults').replaceChildren();$('searchLabResults').hidden=true;refreshBar()}
 function invalidate(resetComposition=false){stop();clear();if(resetComposition===true){relative=null;viewOffset=null}selected=null;searchRequest=null;searchKey='';status.textContent='条件変更・未探索'}
 // Conditions a finished search depends on that are edited outside the panel:
 // the subject position (composition search) and the camera height.
 function conditionKey(){const s=getState();return [$('searchLabReference').value,s.height,...($('searchLabReference').value==='subject'?[s.subject.lat,s.subject.lon]:[])].join('/')}
 function setCenter(p){center={lat:p.lat,lon:p.lng??p.lon};area.setLatLng([center.lat,center.lon]);ringHit.setLatLng([center.lat,center.lon])}
 function renderArea(){const map=getMap();if(!map)return;const enabled=active()&&kind.value==='location';$('searchLabArea').hidden=!enabled;
 if(!area){area=L.circle([0,0],{color:'#e34c53',weight:2,fillOpacity:.11,interactive:false});regions=L.layerGroup().addTo(map);pins=L.layerGroup().addTo(map);
 const icon=(className)=>L.divIcon({className,iconSize:[16,16],iconAnchor:[8,8]});
 centerHandle=L.marker([0,0],{draggable:true,icon:icon('searchLabCenter'),zIndexOffset:1200,title:'探索中心を移動'});
 centerHandle.on('click',e=>{if(e.originalEvent)pickAt(map.mouseEventToLatLng(e.originalEvent))}).on('dragstart',invalidate).on('drag',()=>setCenter(centerHandle.getLatLng())).on('dragend',()=>renderArea());
 ringHit=L.circle([0,0],{color:'#e34c53',opacity:0,weight:24,fill:false,interactive:true,className:'searchLabRingHit'});
 ringHit.on('add',()=>{const el=ringHit.getElement();if(!el)return;L.DomEvent.disableClickPropagation(el);let drag=null;
 const finish=e=>{if(!drag||e.pointerId!==drag.id)return;const old=drag;drag=null;el.classList.remove('dragging');if(old.mapDragging)map.dragging.enable();if(el.hasPointerCapture?.(e.pointerId))el.releasePointerCapture(e.pointerId);e.stopPropagation()};
 el.addEventListener('pointerdown',e=>{if(e.button!==0||drag)return;e.preventDefault();e.stopPropagation();drag={id:e.pointerId,mapDragging:map.dragging.enabled(),x:e.clientX,y:e.clientY,moved:false};map.dragging.disable();el.setPointerCapture(e.pointerId);el.classList.add('dragging')});
 el.addEventListener('pointermove',e=>{if(!drag||e.pointerId!==drag.id)return;e.preventDefault();e.stopPropagation();if(!drag.moved){if(Math.hypot(e.clientX-drag.x,e.clientY-drag.y)<6)return;drag.moved=true;invalidate()}const p=map.mouseEventToLatLng(e),c=center??point(),d=targetDirection({...c,height:0},{lat:p.lat,lon:p.lng,height:0});radiusM=Math.max(100,Math.min(5000,Math.round(d.distance/10)*10));area.setRadius(radiusM);ringHit.setRadius(radiusM);$('searchLabArea').textContent='探索半径 '+(radiusM/1000).toFixed(2)+' km'});
 for(const event of ['pointerup','pointercancel','lostpointercapture'])el.addEventListener(event,finish);
 el.addEventListener('click',e=>{e.preventDefault();e.stopPropagation()});
 ringHit.once('remove',()=>{if(drag&&drag.mapDragging)map.dragging.enable();drag=null});
 });
 }
 if(enabled){const p=center??point();area.setLatLng([p.lat,p.lon]).setRadius(radiusM).addTo(map);ringHit.setLatLng([p.lat,p.lon]).setRadius(radiusM).addTo(map);ringHit.bringToFront();centerHandle.setLatLng([p.lat,p.lon]).addTo(map);$('searchLabArea').textContent='探索半径 '+(radiusM/1000).toFixed(2)+' km'}else{area.remove();ringHit.remove();centerHandle.remove();pins.clearLayers();regions?.clearLayers()}}
 async function updateAnchor(){const s=getState(),height=+$('searchLabHeight').value,subject=[s.subject.lat,s.subject.lon,height].join('/'),key=[s.lat,s.lon,s.height,subject].join('/');if(key===anchorKey)return anchorPromise??anchor;if(!anchorKey.endsWith('/'+subject))subjectZ=null;anchorKey=key;
 anchorPromise=(async()=>{const q=await sampleGroundOrSea([{...point(),detail:'fine'},{lat:s.subject.lat,lon:s.subject.lon,detail:'fine'}],{strictNear:true});if(key!==anchorKey)return null;if(q&&Number.isFinite(q[1]))subjectZ=q[1]+height;anchor=q&&Number.isFinite(q[0])&&Number.isFinite(q[1])?targetDirection({...point(),height:q[0]+s.height},{...s.subject,height:q[1]+height}):null;refresh();return anchor})();return anchorPromise}
 function dateRange(){return [dayNum($('searchLabDate').value),dayNum($('searchLabEndDate').value)]}
 function datesChanged(fit=true){let [a,b]=dateRange();if(!Number.isFinite(a+b))return;if(b<a){b=a;$('searchLabEndDate').value=dateAt(b)}invalidate();if(fit)fitDates(a,b);refresh()}
 function mode(){stop();clear();searchRequest=null;searchKey='';status.textContent='未探索';panel.hidden=!active();$('searchLabLocation').hidden=kind.value!=='location';$('searchLabDateHint').hidden=kind.value!=='date';$('searchLabReferenceControls').hidden=$('searchLabReference').value!=='subject';$('searchLabCompositionHint').textContent=$('searchLabReference').value==='subject'?'太陽を配置・ドラッグして構図を指定':'水平線への日没（時刻は日没から計算）';if(active()&&kind.value==='location'){const o=point();if(!center||targetDirection({...center,height:0},{...o,height:0}).distance>radiusM)center=o;$('searchLabDate').value ||= getDate();if(!$('searchLabEndDate').value)$('searchLabEndDate').value=defaultEndDate($('searchLabDate').value)||$('searchLabDate').value;if($('searchLabReference').value==='horizon')$('searchLabEndDate').value=$('searchLabDate').value;$('searchLabTime').value ||= '00:00';$('searchLabEndTime').value ||= '23:59';const [a,b]=dateRange();if(Number.isFinite(a+b))fitDates(a,b);if($('searchLabReference').value==='subject')updateAnchor().catch(e=>status.textContent=e.message)}renderArea();refresh()}
 kind.onchange=mode;$('searchLabReference').onchange=mode;for(const k of ['searchLabDate','searchLabEndDate'])$(k).onchange=()=>datesChanged();for(const k of ['searchLabTime','searchLabEndTime'])$(k).onchange=invalidate;
 const minuteOf=v=>{const [h,m]=v.split(':').map(Number);return h*60+m},timeOf=v=>{v=Math.max(0,Math.min(1439,Math.round(v)));return String(Math.floor(v/60)).padStart(2,'0')+':'+String(v%60).padStart(2,'0')};
 for(const button of panel.querySelectorAll('[data-search-time]'))button.onclick=()=>{const now=minuteOf(getTime()),ranges={around:[now-30,now+30],morning:[240,600],evening:[900,1200],all:[0,1439]},[a,b]=ranges[button.dataset.searchTime];$('searchLabTime').value=timeOf(a);$('searchLabEndTime').value=timeOf(b);invalidate()};
 $('searchLabHeight').onchange=()=>{invalidate();anchorKey='';updateAnchor().catch(e=>status.textContent=e.message)};
 function drawBand(c,w,h,scale,off){const [a,b]=dateRange();if(!Number.isFinite(a+b))return;const x=off+a*scale,z=off+(b+1)*scale;c.fillStyle='#e35b5b44';c.fillRect(x,0,z-x,h);c.fillStyle='#e36e76';c.fillRect(x-3,0,6,h);c.fillRect(z-3,0,6,h);c.textAlign='center';c.fillStyle='#f9d4d4';c.fillText(dayIndex.size?'時間軸をドラッグして日付を選ぶ':'探索期間',Math.max(38,Math.min(w-38,(x+z)/2)),Math.max(36,h/2));
  // One mark per day in the class colour; hidden-only days faint (never
  // snapped to); days without candidates a faint tick. White line: the date
  // under it is the one the drag selects.
  if(dayIndex.size){const y=h-18,mh=12,mw=Math.max(1,scale-1);for(let d=a;d<=b;d++){const px=off+d*scale;if(px+mw<0||px>w)continue;const date=dateAt(d),k=daySummary(date);c.globalAlpha=!k?.25:k==='blocked'||k==='subject'?.35:1;c.fillStyle=!k?'#9eb0bb':k==='subject'?SUBJECT_HIDDEN_COLOR:AREA_COLORS[k];c.fillRect(px,k?y:y+mh-3,mw,k?mh:3);if(date===selectedDate){c.globalAlpha=1;c.strokeStyle='#fff';c.lineWidth=2;c.strokeRect(px-1,y-2,mw+2,mh+4)}}c.globalAlpha=1;c.fillStyle='#ffffff';c.fillRect(w/2-1,24,2,h-24)}}
 function hitEdge(x,scale,off){const [a,b]=dateRange(),l=Math.abs(x-(off+a*scale)),r=Math.abs(x-(off+(b+1)*scale));return Math.min(l,r)<=12?(l<=r?'start':'end'):null}
 function moveEdge(edge,v){let [a,b]=dateRange();if(edge==='start')$('searchLabDate').value=dateAt(Math.min(b,Math.round(v)));else $('searchLabEndDate').value=dateAt(Math.max(a,Math.round(v)-1));datesChanged(false)}
 function mapClick(){return false}
 function previewMove(p,finished=false){if(!active()||kind.value!=='location'||!searchRequest)return false;const loc={lat:p.lat,lon:p.lng??p.lon};if(!finished){if(!dragging){cancelInspect();if(selectedDate){selectedDate=null;currentKey='';styleCells()}}dragging=true;const s=getState(),view=viewFor(loc);if(view){s.az=view.az;s.pitch=view.pitch}const c=candidateNear(loc);if(c)setDateTime(c.date,c.minute);return true}dragging=false;const c=candidateNear(loc);if(c){choose({...c,lat:loc.lat,lon:loc.lon});return true}inspectAt(loc);return true}
 const AREA_TOLERANCE=.2;
 function maxAngle(){const v=+$('searchLabMaxAngle')?.value;return Number.isFinite(v)&&v>0?Math.min(5,v):1}
 function maxAngleHint(){const el=$('searchLabMaxAngleHint');if(el)el.textContent='1km先で約'+Math.round(1000*Math.tan(maxAngle()*Math.PI/180))+'m'}
 // Ground of the searched grid point nearest to a location, or null outside it.
 function groundNear(loc){if(!areaGround)return null;const {i,j}=areaCell(areaGround.center,areaGround.spacing,loc);return areaGround.map.get(i+','+j)??null}
 function candidateNear(loc){if(!areaGround||!areaResults.length)return null;const {i,j}=areaCell(areaGround.center,areaGround.spacing,loc);return areaResults.find(p=>p.cell.i===i&&p.cell.j===j)??null}
 // The view that puts the subject where it was in the composition.
 function viewFor(loc,ground){const s=getState();if($('searchLabReference').value!=='subject'||!viewOffset||!Number.isFinite(subjectZ))return null;const g=Number.isFinite(ground)?ground:groundNear(loc)??(Number.isFinite(s.ground)?s.ground:lastGround);if(!Number.isFinite(g))return null;lastGround=g;const d=targetDirection({lat:loc.lat,lon:loc.lon,height:g+s.height},{lat:s.subject.lat,lon:s.subject.lon,height:subjectZ});anchor=d;return {az:wrap(d.az+viewOffset.az),pitch:d.alt+viewOffset.pitch}}
 function cellCorners(c,cell){const k=Math.PI/180,R=6371000,h=cell.spacing/2,e=cell.i*cell.spacing,n=cell.j*cell.spacing,dlat=x=>x/R/k,dlon=x=>x/(R*Math.cos(c.lat*k))/k;return [[c.lat+dlat(n-h),c.lon+dlon(e-h)],[c.lat+dlat(n+h),c.lon+dlon(e+h)]]}
 function renderArea5(data,final){const map=getMap();if(data.grid){areaGround={center:data.grid.center,spacing:data.grid.spacing,map:new Map(data.grid.points.map(p=>[p.i+','+p.j,p.ground]))}}
  if(map&&!cells)cells=L.layerGroup().addTo(map);
  // Same classes as the point search: a result whose subject sight line or sun
  // disc could not be fully sampled is shown as unknown, never as a match.
  for(const p of data.results??[]){const key=candidateKey(p),cls=areaClass(p),strength=Math.max(0,1-Math.min(1,p.deviation??1)),hiddenSubject=cls==='blocked'&&p.status==='blocked',label=(p.sea?'海上 · ':'')+(cls==='blocked'?(hiddenSubject?'被写体が隠れる':'太陽が隠れる'):AREA_LABELS[cls])+' · '+p.date+' '+timeLabel(p.minute)+' · ずれ '+p.align.separation.toFixed(2)+'°';
   let r=records.get(key);if(!r){const button=document.createElement('button');button.onclick=()=>choose(r.p);$('searchLabResults').append(button);r={p,button,rect:null};records.set(key,r);if(cells&&areaGround)r.rect=L.rectangle(cellCorners(areaGround.center,p.cell),{weight:0,bubblingMouseEvents:false}).addTo(cells).bindTooltip('').on('click',()=>choose(r.p))}
   const i=areaResults.findIndex(q=>candidateKey(q)===key);if(i>=0)areaResults[i]=p;else areaResults.push(p);
   r.p=p;r.cls=cls;r.key=key;r.hiddenSubject=hiddenSubject;r.strength=strength;p.hidden=cls==='blocked';r.button.textContent=label;r.button.style.borderLeft='6px solid '+(hiddenSubject?SUBJECT_HIDDEN_COLOR:AREA_COLORS[cls]);styleRecord(r);r.rect?.setTooltipContent(label)}
  rows=areaResults;rebuildDays();if(data.missingGround!==undefined)areaMissing=data.missingGround;if(data.reason!==undefined)areaReason=data.reason;
  // List: matches first, then unverified, unknown, hidden; smaller deviation first.
  const rank={visible:0,pending:1,unknown:2,blocked:3},dev=r=>r.p.deviation??r.p.align?.separation??0;$('searchLabResults').append(...[...records.values()].sort((a,b)=>(rank[a.cls]??4)-(rank[b.cls]??4)||dev(a)-dev(b)).map(r=>r.button));
  if(final)inspectLabel='';if(!inspectWorker&&!inspectLabel||final)status.textContent=(final?'探索完了':'探索中')+' · 候補 '+areaResults.length+'区画 / 検証 '+(data.checked??0)+' / '+(data.sampled??0)+'点探索'+(areaMissing?' / 標高未取得 '+areaMissing+'点（未評価）':'')+(areaReason?' / '+areaReason:'');refreshBar();if(final)refresh()}
 // Cell style. With a date chosen on the timeline: the cell the observer is on
 // keeps its colour with a white frame, other cells that match on that date
 // are orange candidates, hidden ones are faint and the rest nearly clear.
 function styleRecord(r){if(!r.rect)return;const p=r.p,base=r.hiddenSubject?SUBJECT_HIDDEN_COLOR:AREA_COLORS[r.cls],sea={color:SEA_EDGE_COLOR,weight:2,dashArray:'4 3'};
  if(!selectedDate){r.rect.setStyle({fillColor:base,fillOpacity:r.cls==='visible'?.12+.68*r.strength:r.cls==='pending'?.25:.45,...(p.sea?sea:{color:base,weight:r.cls==='pending'?1:0,dashArray:r.cls==='pending'?'2 3':null})});return}
  const d=p.days?.find(q=>q.date===selectedDate),cls=d?dayClass(r,d):null;
  const dayColor=cls==='blocked'?(p.los?.status==='blocked'?SUBJECT_HIDDEN_COLOR:AREA_COLORS.blocked):AREA_COLORS[cls]??base;
  if(r.key===currentKey){r.rect.setStyle({fillColor:dayColor,fillOpacity:.75,color:'#ffffff',weight:3,dashArray:null});r.rect.bringToFront();return}
  const style=!d?{fillColor:base,fillOpacity:.04}:cls==='blocked'?{fillColor:dayColor,fillOpacity:.18}:{fillColor:DAY_CANDIDATE_COLOR,fillOpacity:.55};
  r.rect.setStyle({...style,...(p.sea?sea:{color:style.fillColor,weight:0,dashArray:null})})}
 function styleCells(){for(const r of records.values())styleRecord(r)}
 // Timeline: date -> the cells that match on it. A date's class is the best
 // among its cells; the observer goes to the match with the smallest
 // deviation, or to the closest unknown when the date has no match.
 let dayIndex=new Map();
 function dayClass(r,d){if(r.p.status==='geometry-pending')return 'pending';if(r.p.los?.status==='blocked')return 'blocked';if(d.sunVisibility===undefined)return 'pending';return areaClass({status:r.p.status,los:r.p.los,sunVisibility:d.sunVisibility})}
 function rebuildDays(){dayIndex=new Map();for(const r of records.values())for(const d of r.p.days??[]){let list=dayIndex.get(d.date);if(!list)dayIndex.set(d.date,list=[]);list.push({r,d,cls:dayClass(r,d)})}}
 function dayTarget(date){const list=dayIndex.get(date)??[],best=cls=>list.filter(e=>cls.includes(e.cls)).sort((a,b)=>a.d.deviation-b.d.deviation)[0];return best(['visible'])??best(['unknown','pending'])??null}
 function daySummary(date){const list=dayIndex.get(date);if(!list?.length)return null;for(const c of ['visible','unknown','pending'])if(list.some(e=>e.cls===c))return c;return list.every(e=>e.r.p.los?.status==='blocked')?'subject':'blocked'}
 const DAY_CANDIDATE_COLOR='#f39c3c';
 // The timeline was dragged to day value v (days since epoch, fractional).
 // While dragging only the camera moves over the loaded terrain; on release
 // the cell is chosen as from the map. Returns the snapped value or null.
 function scrub(v,finished=false){if(!active()||kind.value!=='location'||!dayIndex.size)return null;
  let t=dayTarget(dateAt(Math.floor(v)));
  if(!t&&finished){let bestGap=Infinity;for(const date of dayIndex.keys()){const c=dayTarget(date);if(!c)continue;const gap=Math.abs(dayNum(date)+c.d.minute/1440-v);if(gap<bestGap){bestGap=gap;t=c}}}
  if(!t){if(finished&&dragging){dragging=false;refresh()}return null}
  const {r,d}=t,loc={lat:r.p.lat,lon:r.p.lon},value=dayNum(d.date)+d.minute/1440;selectedDate=d.date;currentKey=r.key;
  const label=d.date+' '+timeLabel(d.minute)+' · '+(t.cls==='visible'?'構図一致':'未確定')+' · ずれ '+d.separation.toFixed(2)+'° · この日の候補 '+dayIndex.get(d.date).filter(e=>e.cls!=='blocked').length+'区画';
  if(!finished){cancelInspect();dragging=true;moveObserver(loc);const s=getState(),view=viewFor(loc,r.p.observer?r.p.observer.height-s.height:null);if(view){s.az=view.az;s.pitch=view.pitch}setDateTime(d.date,d.minute);styleCells();status.textContent='日付を選択中 · '+label;preview();return value}
  dragging=false;const date=selectedDate,key=currentKey;choose({...r.p,date:d.date,minute:d.minute,align:{...r.p.align,sun:d.sun,separation:d.separation}});selectedDate=date;currentKey=key;styleCells();status.textContent='日付で選択 · '+label;return value}
 // Grey is the sun hidden by terrain; a hidden subject is purple. Cells whose
 // observer stands on the sea (ground filled as 0 m) keep their fill and get a
 // dashed cyan outline.
 const SUBJECT_HIDDEN_COLOR='#9b5de5',SEA_EDGE_COLOR='#3fc1e8',AREA_COLORS={visible:'#2f9e6e',unknown:'#d8a848',blocked:'#8d939c',pending:'#a6afbf'},AREA_LABELS={visible:'構図一致',unknown:'未確定（標高欠損で遮蔽判定不能）',pending:'構図一致・遮蔽未検証'};
 function timeLabel(m){m=Math.round(m);return String(Math.floor(m/60)).padStart(2,'0')+':'+String(m%60).padStart(2,'0')}
 function inspectAt(loc){if(!searchRequest)return;cancelInspect();const id=inspectEpoch,req={...searchRequest,location:loc,reference:$('searchLabReference').value};if(searchRequest.areaRadiusM&&Number.isFinite(subjectZ)){const s=getState();req.tolerance=pointTolerance(targetDirection({...loc,height:0},{...s.subject,height:0}).distance,searchRequest.areaRadiusM,{areaTolerance:AREA_TOLERANCE,maxAngle:searchRequest.maxAngle??1})}inspectLabel='指定座標を検証中';status.textContent=inspectLabel;const view=viewFor(loc);select({...loc,preview:true,view});inspectWorker=new Worker(new URL('./location-search-worker.mjs',import.meta.url),{type:'module'});const own=inspectWorker;own.onmessage=({data:d})=>{if(id!==inspectEpoch)return;if(d.type==='progress'){status.textContent=d.message;return}if(d.type==='result'){own.terminate();inspectWorker=null;const results=d.result.results??[],type=req.reference==='horizon'?'G4':'G5',rank=p=>({visible:0,unknown:1,blocked:2,pending:3}[resultClass(p,type)]??3);results.sort((a,b)=>rank(a)-rank(b)||(a.align?.separation??0)-(b.align?.separation??0));const best=results[0];if(best)select({...best,...loc,view:view??viewFor(loc,best.observer?best.observer.height-getState().height:null)});inspectLabel=results.length?'指定地点 '+({visible:'サンプル上可視',unknown:'未確定',blocked:'遮蔽'}[resultClass(results[0],type)]??'未確定')+' · '+results.length+'日時':d.result.reason??'指定地点では構図不成立';status.textContent=inspectLabel}else if(d.type==='error'){own.terminate();inspectWorker=null;status.textContent=inspectLabel='地点検証失敗：'+d.message}};own.onerror=()=>{if(id===inspectEpoch){own.terminate();inspectWorker=null;status.textContent=inspectLabel='地点検証Worker失敗'}};own.postMessage({id,kind:'inspect',request:req})}
 function drawAnchor(c,w,h){if(!active()||kind.value!=='location'||$('searchLabReference').value!=='subject'||!anchor)return;const [x,y]=project(anchor,w,h);c.save();c.strokeStyle='#fff';c.lineWidth=1.5;c.beginPath();c.moveTo(x-8,y);c.lineTo(x+8,y);c.moveTo(x,y-8);c.lineTo(x,y+8);c.stroke();c.fillStyle='#fff';c.font='11px system-ui';c.fillText('被写体',x+10,y+4);c.restore()}
 function pickAt(p){if(!active()||kind.value!=='location')return false;const c=candidateNear({lat:p.lat,lon:p.lng??p.lon});if(!c)return false;choose(c);return true}
 function choose(p){cancelInspect();selected=p;if(p.cell){currentKey=[...records.values()].find(r=>r.p.cell?.i===p.cell.i&&r.p.cell?.j===p.cell.j)?.key??'';selectedDate=p.date??null;styleCells()}status.textContent='候補表示中 · '+(p.date??$('searchLabDate').value)+' '+(Number.isFinite(p.minute)?timeOf(p.minute):'');select({...p,view:viewFor(p,p.observer?p.observer.height-getState().height:null)})}
 function render(data,final=false){if(data.kind==='G5A'){renderArea5(data,final);return}const map=getMap();for(const p of data.results??[]){const key=candidateKey(p),cls=resultClass(p,data.kind),color={pending:'#a6afbf',unknown:'#d8a848',blocked:'#df777c',visible:'#37a878'}[cls],label={pending:'構図一致・遮蔽未検証',unknown:'未確定',blocked:'遮蔽',visible:'サンプル上可視'}[cls];let r=records.get(key);if(r){r.p=p;r.cls=cls;r.marker?.setStyle({color,fillColor:color,fillOpacity:cls==='pending'?.25:.8});r.marker?.setRadius(cls==='pending'?3:5);r.marker?.setTooltipContent(label);r.button.textContent=label+' '+p.lat.toFixed(4)+', '+p.lon.toFixed(4);r.button.disabled=cls==='pending';continue}
 const button=document.createElement('button');button.textContent=label+' '+p.lat.toFixed(4)+', '+p.lon.toFixed(4)+(p.align?' / '+p.align.separation.toFixed(2)+'°':'');button.disabled=cls==='pending';r={p,cls,button,marker:null};button.onclick=()=>choose(r.p);$('searchLabResults').append(button);if(map&&pins)r.marker=L.circleMarker([p.lat,p.lon],{radius:cls==='pending'?3:5,color,fillColor:color,fillOpacity:cls==='pending'?.25:.8,weight:1,bubblingMouseEvents:false}).addTo(pins).bindTooltip(label).on('click',()=>{if(r.cls!=='pending')choose(r.p)});records.set(key,r)}
 rows=[...records.values()].filter(r=>r.cls!=='pending').map(r=>r.p);if(final)inspectLabel='';if(!inspectWorker&&!inspectLabel||final)status.textContent=(final?'探索完了':'探索中')+' · 構図一致 '+records.size+'点 / 検証 '+rows.length+'点 / '+data.sampled+'点探索'+(data.reason?' / '+data.reason:'');refreshBar();
 if(!renderFrame)renderFrame=requestAnimationFrame(()=>{renderFrame=0;const cells=regionalEvidence(rows,data.kind,searchRequest??{}),keys=new Set(cells.map(c=>c.key));for(const [key,poly] of triangles)if(!keys.has(key)){regions.removeLayer(poly);triangles.delete(key)}for(const cell of cells){const color=evidenceColor(cell.cls,cell.date,searchRequest.date,searchRequest.days),label=cell.cls==='visible'?'期間内の可視候補が複数ある区画（面内は未検証）':'期間内の未確定候補が複数ある区画（面内は未検証）';let poly=triangles.get(cell.key);if(!poly){poly=L.polygon(cell.corners,{color,weight:1,fillColor:color,fillOpacity:.65,dashArray:'3 3',bubblingMouseEvents:false}).addTo(regions).bindTooltip(label);poly.on('click',ev=>inspectAt({lat:ev.latlng.lat,lon:ev.latlng.lng}));triangles.set(cell.key,poly)}poly.evidence=cell;poly.setStyle({color,fillColor:color});poly.setTooltipContent(label+' · 最早 '+(cell.date??'不明'))}for(const r of records.values()){if(!r.marker)continue;const covered=keys.has(evidenceCellKey(r.p,searchRequest,data.kind));if(covered)pins.removeLayer(r.marker);else if(!pins.hasLayer(r.marker))pins.addLayer(r.marker);if(!covered)r.marker.bringToFront();}});
 }
 async function run(){if(running){stop();status.textContent='停止しました';return}stop();clear();const id=generation,s=getState(),ref=$('searchLabReference').value,t=getTarget();running=true;refreshBar();status.textContent='探索準備中';try{
 const minuteOf=v=>{const [h,m]=v.split(':').map(Number);return h*60+m};const first=minuteOf($('searchLabTime').value),last=minuteOf($('searchLabEndTime').value),[a,b]=dateRange(),days=b-a+1,r=radiusM,windowMinutes=0;
 if(!Number.isFinite(first)||!Number.isFinite(last))throw Error('撮影時間の開始・終了時刻を入力してください');if(!Number.isFinite(days)||days<1||days>366)throw Error('日付範囲は1〜366日です');if(ref==='subject'&&last<first)throw Error('終了時刻は開始時刻以降にしてください');
 const req={subject:{lat:s.subject.lat,lon:s.subject.lon},center:center??point(),date:$('searchLabDate').value,minute:first,minuteEnd:last,subjectHeight:+$('searchLabHeight').value,eyeHeight:s.height,days,windowMinutes,areaRadiusM:r,minM:50,maxM:Math.min(30000,Math.ceil(targetDirection({...center??point(),height:0},{...s.subject,height:0}).distance+r)),tolerance:.12,centerOnly:true,progressive:true};
 if(ref==='subject'){if(!t)throw Error('風景の長押しで太陽を配置してください');const a=await updateAnchor();if(id!==generation)return;if(!a&&!(relative&&viewOffset))throw Error('被写体または観測点の標高を取得できません');relative??=compositionOffsets(t,a);if(a)viewOffset={az:angleDelta(s.az,a.az),pitch:s.pitch-a.alt};Object.assign(req,relative);const d=targetDirection({...req.center,height:0},{...req.subject,height:0}).distance;req.minM=50;$('searchLabMaxAngle').value=req.maxAngle=maxAngle();maxAngleHint();req.areaTolerance=AREA_TOLERANCE;if(Math.abs(req.horizontalOffset)>30||Math.abs(req.verticalOffset)>10)throw Error('現在の試験範囲は被写体から左右30°、上下10°までです')}
 else{if(days!==1)throw Error('水平線への日没探索は現在1日ずつです');req.radiusM=r;req.gridStep=Math.max(100,Math.ceil(r/4));req.days=1;req.windowMinutes=0}
 if(id!==generation)return;searchRequest=req;searchKey=conditionKey();worker=new Worker(new URL('./location-search-worker.mjs',import.meta.url),{type:'module'});worker.onmessage=({data:d})=>{if(id!==generation)return;if(d.type==='progress'){if(!inspectWorker&&!inspectLabel)status.textContent=d.message}else if(d.type==='partial')render(d.partial);else if(d.type==='error'){stop();status.textContent=d.message+' · 途中結果を保持'}else if(d.type==='result'){stop();render(d.result,true)}};worker.onerror=e=>{stop();status.textContent=e.message};worker.postMessage({id,kind:ref==='subject'?'G5A':'G4',request:req});
 }catch(e){if(id===generation){stop();status.textContent=e.message}}};
 maxAngleHint();$('searchLabMaxAngle')?.addEventListener('input',maxAngleHint);$('searchLabMaxAngle')?.addEventListener('change',e=>{e.target.value=maxAngle();maxAngleHint();invalidate()});
 return {mode,mapClick,previewMove,cellAt:p=>active()&&kind.value==='location'&&!!candidateNear({lat:p.lat,lon:p.lng??p.lon}),pickAt,dragging:()=>dragging,drawAnchor,stop,previewTarget:()=>relative&&anchor?{az:(anchor.az+relative.horizontalOffset+360)%360,alt:anchor.alt+relative.verticalOffset}:getTarget(),kind:()=>kind.value,refreshBar,run,drawBand,scrub,hitEdge,moveEdge,showResults:()=>{$('searchLabResults').hidden=!$('searchLabResults').hidden},update:()=>{if(!active()||kind.value!=='location')return;if((searchKey||running)&&searchKey!==conditionKey())invalidate();if($('searchLabReference').value==='subject')updateAnchor().catch(()=>{})},invalidate};
}
