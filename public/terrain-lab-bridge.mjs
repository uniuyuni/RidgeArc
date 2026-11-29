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
