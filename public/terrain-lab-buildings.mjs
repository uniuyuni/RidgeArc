import {readPolygonLayer} from './terrain-lab-mvt.mjs';
import {surfacePoint} from './terrain-lab-light.mjs';
import {groundAt,pixelXY} from './terrain-lab-mesh.mjs';
import {seamGroundAt} from './terrain-lab-seams.mjs';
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
  // MVT exterior rings have positive signed area in tile coordinates,
  // followed by their negative-area holes. Keep independent exteriors
  // even if another polygon in the feature has a courtyard.
  const groups=[];
  for(const points of rings){
   const sign=area(points);
   if(sign>0)groups.push({points,holes:false});
   else if(sign<0&&groups.length)groups.at(-1).holes=true;
   else skipped++;
  }
  for(const group of groups){
  if(group.holes){skipped++;continue}
  const ring=group.points.filter((p,i,a)=>p[0]!==a[(i+a.length-1)%a.length][0]||p[1]!==a[(i+a.length-1)%a.length][1]);
  if(ring.length<3||ring.some(p=>p.some(v=>v<=0||v>=extent))){skipped++;continue}
  const center=[ring.reduce((s,p)=>s+p[0],0)/ring.length,ring.reduce((s,p)=>s+p[1],0)/ring.length];
  const p=geo(tile,center,extent),q=surfacePoint(p.lat,p.lon,0,o),distance=Math.hypot(q[0],q[1]);if(distance>BUILDING_RADIUS)continue;
  const roof=triangulateRing(ring);if(!roof){skipped++;continue}
  out.push({center:p,points:ring.map(p=>geo(tile,p,extent)),roof,distance,height:ASSUMED_HEIGHT});
  }
 }return {out,skipped};
}
export async function loadBuildings(o,fetcher=fetch,{onProgress=()=>{},timeout=25000}={}){
 const tiles=buildingTiles(o),queue=tiles.slice(),out=[],failures=[];let skipped=0,done=0;
 const c=new AbortController(),timer=setTimeout(()=>c.abort(),timeout);
 try{await Promise.all(Array.from({length:4},async()=>{while(queue.length&&!c.signal.aborted){const tile=queue.pop();try{
  const res=await fetcher('https://cyberjapandata.gsi.go.jp/xyz/optimal_bvmap-v1/'+tile.key+'.pbf',{signal:c.signal});if(res.status!==404){if(!res.ok)throw Error('HTTP '+res.status);const q=footprints(readPolygonLayer(await res.arrayBuffer()),tile,o);out.push(...q.out);skipped+=q.skipped}
 }catch(e){failures.push(tile.key+' '+e.message)}onProgress(++done,tiles.length)}}));
 if(c.signal.aborted||queue.length)failures.push('未完了 '+queue.length+' タイル');if(failures.length===tiles.length||!out.length&&failures.length)throw Error(failures.join(' ／ '));
 out.sort((a,b)=>a.distance-b.distance||a.center.lat-b.center.lat||a.center.lon-b.center.lon);return {footprints:out.slice(0,BUILDING_LIMIT),found:out.length,skipped,failures};
 }finally{clearTimeout(timer)}
}
// Use the same terrain grids as the preview, not a second elevation source.
// Query stitched transition triangles when available, rather than
// excluding buildings on the transition band.
export function displayGround(grids,p){
 for(const g of grids){
  const r=g.region,[x,y]=pixelXY(p.lat,p.lon,r.z),u=x-r.x,v=y-r.y;
  if(u<0||v<0||u>=r.size-1||v>=r.size-1)continue;
  if(g.plan){
   const q=g.plan;if(u<q.ix0||u>=q.ix1||v<q.iy0||v>=q.iy1){
    if(Number.isFinite(q.z)){const k=2**(r.z-q.z),left=(q.x0+.5)*k-.5-r.x,right=(q.x1+.5)*k-.5-r.x,top=(q.y0+.5)*k-.5-r.y,bottom=(q.y1+.5)*k-.5-r.y;
     if(u<left||u>right||v<top||v>bottom)continue;
    }
    return seamGroundAt(g.seamGround,u,v);
   }
  }
  return groundAt(r,g.heights,p.lat,p.lon);
 }
 return null;
}
export function buildingLocations(items,o,bearing=90,fov=9){
 const rows=items.map(b=>{const p=surfacePoint(b.center.lat,b.center.lon,0,o);return {distance:b.distance,az:(Math.atan2(p[0],p[1])*180/Math.PI+360)%360,lat:b.center.lat,lon:b.center.lon}});
 const nearest=rows.reduce((a,b)=>!a||b.distance<a.distance?b:a,null);
 const front=rows.filter(q=>Math.abs(((q.az-bearing+540)%360)-180)<=fov/2);
 return {nearest,forward:front.reduce((a,b)=>!a||b.distance<a.distance?b:a,null),forwardCount:front.length,bins:[100,250,500,1000].map((max,i)=>rows.filter(q=>q.distance>([0,100,250,500][i])&&q.distance<=max).length)};
}
export function buildingMesh(items,heights,o,groundGrids=null){
 const positions=[],indices=[],locations=[];let built=0,groundSkipped=0,steepSkipped=0;
 for(let i=0;i<items.length;i++){
  const b=items[i],h=groundGrids?displayGround(groundGrids,b.center):heights[i],bottom=groundGrids?b.points.map(p=>displayGround(groundGrids,p)):b.points.map(()=>h);
  if(!Number.isFinite(h)||!bottom.every(Number.isFinite)){groundSkipped++;continue}
  const roof=h+b.height;
  if(bottom.some(z=>z>=roof)){steepSkipped++;continue}
  const k=positions.length/3,n=b.points.length;
  // Follow the displayed ground at wall vertices; small buried foot for
  // raster/triangle approximation. Keep the assumed roof level horizontal.
  for(let j=0;j<n;j++){const p=b.points[j];positions.push(...surfacePoint(p.lat,p.lon,bottom[j]-(groundGrids?0.25:0),o))}
  for(const p of b.points)positions.push(...surfacePoint(p.lat,p.lon,roof,o));
  for(const j of b.roof)indices.push(k+n+j);
  for(let j=0;j<n;j++){const l=(j+1)%n;indices.push(k+j,k+l,k+n+j,k+l,k+n+l,k+n+j)}built++;locations.push(b);
 }
 return {positions:new Float32Array(positions),indices:new Uint32Array(indices),materials:new Uint8Array(positions.length/3),built,groundSkipped,steepSkipped,locations};
}
