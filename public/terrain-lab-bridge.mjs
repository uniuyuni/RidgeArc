import {surfacePoint} from './terrain-lab-light.mjs';
export const SEARCH_RADIUS=1800;
export function bridgeQuery(o){
 const dy=SEARCH_RADIUS/6371000*180/Math.PI,dx=dy/Math.cos(o.lat*Math.PI/180);
 const box=[o.lat-dy,o.lon-dx,o.lat+dy,o.lon+dx].map(x=>x.toFixed(6)).join(',');
 return '[out:json][timeout:12];way('+box+')["railway"="rail"]["bridge"]["bridge"!="no"];out geom;';
}
export const BRIDGE_ENDPOINTS=['https://overpass.private.coffee/api/interpreter','https://overpass-api.de/api/interpreter'];
export function bridgeWays(json,o){
 if(!Array.isArray(json?.elements)||json.remark)throw Error('橋梁データが不完全です');
 const out=[];
 for(const w of json.elements){
  if(w.type!=='way'||w.tags?.railway!=='rail'||!w.tags?.bridge||['no','false','0'].includes(w.tags.bridge)||!Array.isArray(w.geometry)||w.geometry.length<2||w.geometry.length>300||!Array.isArray(w.nodes)||w.nodes.length!==w.geometry.length)continue;
  if(w.geometry.some(p=>!Number.isFinite(p?.lat)||!Number.isFinite(p?.lon)||Math.hypot(...surfacePoint(p.lat,p.lon,0,o).slice(0,2))>4000))continue;
  out.push({ids:[w.id],nodes:w.nodes.slice(),points:w.geometry.map(p=>({lat:p.lat,lon:p.lon})),name:w.tags.name??w.tags['bridge:name']??w.tags.name_ja??'鉄道橋',width:parseWidth(w.tags.width)});
 }
 // Merge unambiguous shared endpoints, since ways may be split by tags.
 const degree=new Map();for(const w of out)for(const id of [w.nodes[0],w.nodes.at(-1)])degree.set(id,(degree.get(id)??0)+1);
 let changed=true;
 while(changed){changed=false;outer:for(let i=0;i<out.length;i++)for(let j=i+1;j<out.length;j++){
  let a=out[i],b=out[j];if(a.nodes[0]===a.nodes.at(-1)||b.nodes[0]===b.nodes.at(-1))continue;
  for(const ar of [false,true])for(const br of [false,true]){
   const end=a.nodes[ar?0:a.nodes.length-1],start=b.nodes[br?b.nodes.length-1:0];
   if(end!==start||degree.get(end)!==2)continue;
   const oriented=(v,rev)=>rev?v.slice().reverse():v;
   const nodes=oriented(a.nodes,ar).concat(oriented(b.nodes,br).slice(1));
   if(nodes[0]===nodes.at(-1))continue;
   out[i]={ids:a.ids.concat(b.ids),nodes,points:oriented(a.points,ar).concat(oriented(b.points,br).slice(1)),name:a.name==='鉄道橋'?b.name:a.name,width:a.width===b.width?a.width:null};
   out.splice(j,1);changed=true;break outer;
  }
 }}
 return out;
}
function parseWidth(v){if(typeof v!=='string'||!/^\d+(?:\.\d+)?\s*(?:m)?$/.test(v.trim()))return null;const n=parseFloat(v);return n>=1.5&&n<=25?n:null}
export function bridgeMesh(way,heights,observer){
 if(heights.length!==2||!Array.from(heights).every(Number.isFinite))return null;
 const xy=way.points.map(p=>surfacePoint(p.lat,p.lon,0,observer)),distance=[0];
 for(let i=1;i<xy.length;i++)distance.push(distance.at(-1)+Math.hypot(xy[i][0]-xy[i-1][0],xy[i][1]-xy[i-1][1]));
 const length=distance.at(-1);if(length<5||length>2500||Math.abs(heights[1]-heights[0])/length>.12)return null;
 const width=way.width??4,thickness=1,offset=.5,positions=[],indices=[];
 for(let i=0;i<xy.length;i++){
  const p=way.points[i],z=heights[0]+(heights[1]-heights[0])*distance[i]/length+offset,c=surfacePoint(p.lat,p.lon,z,observer);
  const a=xy[Math.max(0,i-1)],b=xy[Math.min(i+1,xy.length-1)],dx=b[0]-a[0],dy=b[1]-a[1],norm=Math.hypot(dx,dy);if(norm<.001)return null;
  const ex=-dy/norm*width/2,ny=dx/norm*width/2;
  positions.push(c[0]+ex,c[1]+ny,c[2],c[0]-ex,c[1]-ny,c[2],c[0]+ex,c[1]+ny,c[2]-thickness,c[0]-ex,c[1]-ny,c[2]-thickness);
  if(i){const k=i*4-4,l=i*4;for(const [u,v] of [[0,1],[1,3],[3,2],[2,0]])indices.push(k+u,k+v,l+u,k+v,l+v,l+u)}
 }
 const k=(xy.length-1)*4;indices.push(0,2,1,1,2,3,k,k+1,k+2,k+1,k+3,k+2);
 return {positions:new Float32Array(positions),materials:new Uint8Array(positions.length/3),indices:new Uint32Array(indices),length,width,widthEstimated:way.width===null,ids:way.ids,name:way.name,heights:Array.from(heights),estimated:true};
}
// Explicit, bounded sequential failover; no concurrent requests or indefinite retry.
export async function loadBridgeWays(observer,fetcher=fetch,{onProgress=()=>{},timeout=18000,endpoints=BRIDGE_ENDPOINTS}={}){
 const query=encodeURIComponent(bridgeQuery(observer)),errors=[];
 for(const [i,endpoint] of endpoints.entries()){
  const host=new URL(endpoint).hostname;onProgress({host,attempt:i+1,total:endpoints.length});
  const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),timeout);
  try{
   const response=await fetcher(endpoint+'?data='+query,{signal:controller.signal});
   if(!response.ok)throw Error('HTTP '+response.status);
   const ways=bridgeWays(await response.json(),observer);
   onProgress({host,success:true,count:ways.length});
   return ways;
  }catch(e){errors.push(host+'：'+(controller.signal.aborted?'通信タイムアウト（'+timeout/1000+'秒）':String(e.message||e)))}
  finally{clearTimeout(timer)}
 }
 throw Error(errors.join(' ／ '));
}

// The GSI experimental railway centerline tiles identify bridge/elevated
// sections explicitly (railState="橋・高架"). The observed tile schema uses
// geographic LineStrings and stable route/feature IDs. No inferred bridge tag.
export const GSI_RADIUS=1200;
export function gsiRailTiles(o){
 const dy=GSI_RADIUS/6371000*180/Math.PI,dx=dy/Math.cos(o.lat*Math.PI/180),n=65536;
 const x=lon=>Math.floor((lon+180)/360*n),y=lat=>Math.floor((1-Math.asinh(Math.tan(lat*Math.PI/180))/Math.PI)/2*n);
 const out=[];for(let j=y(o.lat+dy);j<=y(o.lat-dy);j++)for(let i=x(o.lon-dx);i<=x(o.lon+dx);i++)out.push({x:i,y:j,key:'16/'+i+'/'+j});
 return out;
}
export function gsiBridgeWays(collections,o){
 const elements=[],seen=new Set(),n=65536;
 for(const j of collections){
  if(j?.type!=='FeatureCollection'||!Array.isArray(j.features))throw Error('地理院鉄道タイルの形式不明');
  for(const f of j.features){
   const p=f.properties,coords=f.geometry?.coordinates;
   if(p?.class!=='RailCL'||p.railState!=='橋・高架'||!p.rtCode||!p.rID||f.geometry?.type!=='LineString'||!Array.isArray(coords)||coords.length<2||coords.length>300)continue;
   if(!coords.every(c=>Array.isArray(c)&&Number.isFinite(c[0])&&Number.isFinite(c[1])))continue;
   const route=p.rtCode+'/'+p.type+'/'+p.lvOrder,points=coords.map(c=>({lon:c[0],lat:c[1]}));
   const nodes=points.map(c=>route+'/'+c.lon.toFixed(7)+'/'+c.lat.toFixed(7));
   const signature=nodes.join('|'),reverse=nodes.slice().reverse().join('|');if(seen.has(signature)||seen.has(reverse))continue;seen.add(signature);
   elements.push({type:'way',id:p.rID,nodes,geometry:points,tags:{railway:'rail',bridge:'yes',name:'鉄道橋・高架（地理院）'}});
  }
 }
 return bridgeWays({elements},o).map(q=>({...q,ids:[...new Set(q.ids)],source:'GSI'}));
}
export async function loadGsiBridgeWays(o,fetcher=fetch,{onProgress=()=>{},timeout=25000}={}){
 const tiles=gsiRailTiles(o),queue=tiles.slice(),collections=[],errors=[];
 const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),timeout);
 let done=0;
 try{
  await Promise.all(Array.from({length:4},async()=>{while(queue.length&&!controller.signal.aborted){
   const tile=queue.pop();
   try{
    const res=await fetcher('https://cyberjapandata.gsi.go.jp/xyz/experimental_railcl/'+tile.key+'.geojson',{signal:controller.signal});
    if(res.status!==404){if(!res.ok)throw Error('HTTP '+res.status);collections.push(await res.json())}
   }catch(e){errors.push(tile.key+' '+String(e.message||e))}
   onProgress({host:'国土地理院',attempt:++done,total:tiles.length});
  }}));
  if(controller.signal.aborted||errors.length)throw Error('地理院鉄道タイル未取得 '+(errors.length+queue.length)+'/'+tiles.length);
  const ways=gsiBridgeWays(collections,o);onProgress({host:'国土地理院',success:true,count:ways.length});
  return ways;
 }finally{clearTimeout(timer)}
}
export async function loadRailwayBridges(o,fetcher=fetch,options={}){
 let gsiError='';
 try{const ways=await loadGsiBridgeWays(o,fetcher,options);if(ways.length)return {ways,provider:'国土地理院（鉄道中心線提供実験）'};gsiError='地理院：該当する橋・高架の線なし'}catch(e){gsiError=String(e.message||e)}
 let provider='';
 try{const ways=await loadBridgeWays(o,fetcher,{...options,onProgress:p=>{if(p.success)provider=p.host;options.onProgress?.(p)}});return {ways,provider:'OSM '+provider}}
 catch(e){throw Error(gsiError+' ／ '+e.message)}
}
