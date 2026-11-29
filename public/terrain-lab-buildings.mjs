import {readPolygonLayer} from './terrain-lab-mvt.mjs';
import {surfacePoint} from './terrain-lab-light.mjs';
export const BUILDING_RADIUS=1000,BUILDING_LIMIT=1500,ASSUMED_HEIGHT=6,Z=16;
const n=2**Z;
export function buildingTiles(o){
 const dy=BUILDING_RADIUS/6371000*180/Math.PI,dx=dy/Math.cos(o.lat*Math.PI/180);
 const x=lon=>Math.floor((lon+180)/360*n),y=lat=>Math.floor((1-Math.asinh(Math.tan(lat*Math.PI/180))/Math.PI)/2*n);
 const out=[];for(let j=y(o.lat+dy);j<=y(o.lat-dy);j++)for(let i=x(o.lon-dx);i<=x(o.lon+dx);i++)out.push({x:i,y:j,key:Z+'/'+i+'/'+j});return out;
}
const cross=(a,b,c)=>(b[0]-a[0])*(c[1]-a[1])-(b[1]-a[1])*(c[0]-a[0]);
const area=p=>p.reduce((s,a,i)=>{const b=p[(i+1)%p.length];return s+a[0]*b[1]-a[1]*b[0]},0)/2;
export function triangulateRing(points){
 if(points.length<3||points.length>256)return null;
 const sign=Math.sign(area(points));if(!sign)return null;
 const left=points.map((_,i)=>i),tri=[];
 while(left.length>3){
  let found=false;
  for(let i=0;i<left.length;i++){const a=left[(i+left.length-1)%left.length],b=left[i],c=left[(i+1)%left.length];
   if(sign*cross(points[a],points[b],points[c])<=1e-9)continue;
   if(left.some(j=>j!==a&&j!==b&&j!==c&&sign*cross(points[a],points[b],points[j])>=-1e-9&&sign*cross(points[b],points[c],points[j])>=-1e-9&&sign*cross(points[c],points[a],points[j])>=-1e-9))continue;
   tri.push(a,b,c);left.splice(i,1);found=true;break;
  }if(!found)return null;
 }
 if(Math.abs(cross(...left.map(i=>points[i])))<1e-9)return null;tri.push(...left);return tri;
}
function geo(tile,p,e){const x=(tile.x+p[0]/e)/n,y=(tile.y+p[1]/e)/n;return {lon:x*360-180,lat:Math.atan(Math.sinh(Math.PI*(1-2*y)))*180/Math.PI}}
export function footprints(features,tile,o){
 const out=[];let skipped=0;
 for(const {extent,rings} of features){
  // Do not fill courtyards, merge disjoint polygons, or extrude clipped fragments.
  if(rings.length!==1){skipped++;continue}
  const ring=rings[0].filter((p,i,a)=>p[0]!==a[(i+a.length-1)%a.length][0]||p[1]!==a[(i+a.length-1)%a.length][1]);
  if(ring.length<3||ring.some(p=>p.some(v=>v<=0||v>=extent))){skipped++;continue}
  const center=[ring.reduce((s,p)=>s+p[0],0)/ring.length,ring.reduce((s,p)=>s+p[1],0)/ring.length];
  const p=geo(tile,center,extent),q=surfacePoint(p.lat,p.lon,0,o),distance=Math.hypot(q[0],q[1]);if(distance>BUILDING_RADIUS)continue;
  const roof=triangulateRing(ring);if(!roof){skipped++;continue}
  out.push({center:p,points:ring.map(p=>geo(tile,p,extent)),roof,distance,height:ASSUMED_HEIGHT});
 }return {out,skipped};
}
export async function loadBuildings(o,fetcher=fetch,{onProgress=()=>{},timeout=25000}={}){
 const tiles=buildingTiles(o),queue=tiles.slice(),out=[],failures=[];let skipped=0,done=0;
 const c=new AbortController(),timer=setTimeout(()=>c.abort(),timeout);
 try{await Promise.all(Array.from({length:4},async()=>{while(queue.length&&!c.signal.aborted){const tile=queue.pop();try{
  const res=await fetcher('https://cyberjapandata.gsi.go.jp/xyz/optimal_bvmap-v1/'+tile.key+'.pbf',{signal:c.signal});if(res.status!==404){if(!res.ok)throw Error('HTTP '+res.status);const q=footprints(readPolygonLayer(await res.arrayBuffer()),tile,o);out.push(...q.out);skipped+=q.skipped}
 }catch(e){failures.push(tile.key+' '+e.message)}onProgress(++done,tiles.length)}}));
 if(c.signal.aborted||queue.length)failures.push('未完了 '+queue.length+' タイル');if(failures.length===tiles.length||!out.length&&failures.length)throw Error(failures.join(' ／ '));
 out.sort((a,b)=>a.distance-b.distance);return {footprints:out.slice(0,BUILDING_LIMIT),found:out.length,skipped,failures};
 }finally{clearTimeout(timer)}
}
export function buildingMesh(items,heights,o){
 const positions=[],indices=[];let built=0;
 for(let i=0;i<items.length;i++){const h=heights[i],b=items[i];if(!Number.isFinite(h))continue;const k=positions.length/3,n=b.points.length;
  for(const p of b.points)positions.push(...surfacePoint(p.lat,p.lon,h,o));for(const p of b.points)positions.push(...surfacePoint(p.lat,p.lon,h+b.height,o));
  for(const j of b.roof)indices.push(k+n+j);
  for(let j=0;j<n;j++){const l=(j+1)%n;indices.push(k+j,k+l,k+n+j,k+l,k+n+l,k+n+j)}built++;
 }
 return {positions:new Float32Array(positions),indices:new Uint32Array(indices),materials:new Uint8Array(positions.length/3),built};
}
