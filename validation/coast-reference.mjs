import {PNG} from 'pngjs';
import {destination,tilePixel,decodeElevation,elevationAngle} from '../public/core.mjs';
// Reference points, not the exact screenshot pin.
const points=[{name:'station',lat:36.816525,lon:137.0373667},{name:'roadside',lat:36.815156,lon:137.041674}];
const cache=new Map();
async function tile(id,key){
 const k=id+'/'+key;
 if(!cache.has(k))cache.set(k,(async()=>{try{const r=await fetch('https://cyberjapandata.gsi.go.jp/xyz/'+k+'.png',{signal:AbortSignal.timeout(15000)});return r.ok?PNG.sync.read(Buffer.from(await r.arrayBuffer())).data:null}catch{return null}})());
 return cache.get(k);
}
async function sample(lat,lon,z,id='dem_png'){
 const p=tilePixel(lat,lon,z),a=await tile(id,p.key);return a?decodeElevation(a[p.i],a[p.i+1],a[p.i+2]):null;
}
for(const p of points){
 const g=await sample(p.lat,p.lon,14),eye=(g??.4)+1.6;
 for(const az of [105,115,120,125,130,135,140,145,150,155]){
  const distances=Array.from({length:Math.ceil(8000/10)},(_,i)=>(i+1)*10).concat(Array.from({length:620},(_,i)=>8100+i*100));
  const rows=await Promise.all(distances.map(async d=>{const [lat,lon]=destination(p.lat,p.lon,az,d);return {d,lat,lon,h:await sample(lat,lon,d<=8000?14:12)}}));
  const hits=rows.filter(x=>x.h!=null).map(x=>({...x,alt:elevationAngle(x.h,eye,x.d)})).sort((a,b)=>b.alt-a.alt);
  const q=hits[0],far=hits.find(x=>x.d>20000);
  console.log(JSON.stringify({point:p.name,ground:g,az,nearOrFar:q,far,valid:hits.length}));
 }
}
// Sample map raster palettes; not an analytical coastline source.
for(const [lat,lon] of [[36.84,137.10],[36.85,137.15],[36.805,137.03],[36.815,137.04]]){
 const p=tilePixel(lat,lon,14),a=await tile('pale',p.key);
 console.log('pale',lat,lon,a?Array.from(a.slice(p.i,p.i+4)):null);
}


 // Independent dense native-pixel sampling of the initial island and sightline.
 const observer={lat:36.816493,lon:137.039471},island={lat:36.8145056,lon:137.0452028};
 const rad=Math.PI/180,dlat=(island.lat-observer.lat)*rad,dlon=(island.lon-observer.lon)*rad;
 const d=6371000*2*Math.asin(Math.sqrt(Math.sin(dlat/2)**2+Math.cos(observer.lat*rad)*Math.cos(island.lat*rad)*Math.sin(dlon/2)**2));
 const az=(Math.atan2(Math.sin(dlon)*Math.cos(island.lat*rad),Math.cos(observer.lat*rad)*Math.sin(island.lat*rad)-Math.sin(observer.lat*rad)*Math.cos(island.lat*rad)*Math.cos(dlon))/rad+360)%360;
 console.log('ISLAND geometry',JSON.stringify({d,az}));
 for(const [id,z] of [['dem1a_png',17],['dem5a_png',15],['dem5b_png',15],['dem5c_png',15],['dem_png',14]]){
  const eye=await sample(observer.lat,observer.lon,z,id);
  const center=await sample(island.lat,island.lon,z,id);
  const points=[];
  for(let offset=-40;offset<=40;offset+=2)for(let cross=-40;cross<=40;cross+=2){
   const [lat,lon]=destination(island.lat,island.lon,0,offset);
   const [la,lo]=destination(lat,lon,90,cross);
   points.push({offset,cross,h:await sample(la,lo,z,id)});
  }
  const valid=points.filter(p=>p.h!=null).sort((a,b)=>b.h-a.h);
  const ray=[];for(let offset=-45;offset<=45;offset+=2){const [lat,lon]=destination(observer.lat,observer.lon,az,d+offset);ray.push({offset,h:await sample(lat,lon,z,id)})}
  console.log('ISLAND source',JSON.stringify({id,z,eye,center,valid:valid.length,peak:valid[0]??null,ray}));
 }

// User-reported near-grid vertices, using the same ingestion as the Lab.
// Small region with a halo; this logs actual source availability, not an
// assertion that the public tiles have not changed since the screenshot.
import {region,pixelLatLon,loadGrid} from '../public/terrain-lab-mesh.mjs';
import {enclosedWater} from '../public/terrain-lab-seams.mjs';
import {reconcileFallback} from '../public/terrain-lab-boundary.mjs';
{
 const full=region(),ids=[867012,868037,867013,863938,864962,864963],coords=ids.map(i=>[i%full.size,Math.floor(i/full.size)]);
 const x=Math.min(...coords.map(p=>p[0]))-12,y=Math.min(...coords.map(p=>p[1]))-12,r={x:full.x+x,y:full.y+y,size:32,z:17};
 const g=await loadGrid(r,async key=>{const [id,...rest]=key.split('/');return tile(id,rest.join('/'))});
 enclosedWater(g.heights,g.sources,r.size,256,g.flags);const q=reconcileFallback(g,r.size);
 console.log('WALL boundary reference',JSON.stringify({adjusted:q.adjusted,maxChange:q.maxChange,vertices:coords.map(([px,py],k)=>{const i=(py-y)*r.size+px-x;return {id:ids[k],latlon:pixelLatLon(full.x+px,full.y+py,17),source:g.sources[i],before:g.heights[i],after:q.heights[i],flags:g.flags[i]}})}));
}

// User's second experiment location: check actual map material coverage near
// the observer, and sample the eastward profile beyond the near grid.
import {markMappedWater} from '../public/terrain-lab-water.mjs';
{
 const observer={lat:36.7015,lon:137.272472},r=region(1025,false,observer,null),fetchTile=async key=>{const [id,...rest]=key.split('/');return tile(id,rest.join('/'))};
 const g=await loadGrid(r,fetchTile),q=await markMappedWater(r,g,fetchTile,17);
 console.log('INLAND WATER reference',JSON.stringify({observer,...q}));
 const profile=[];for(let d=0;d<=1500;d+=20){const [lat,lon]=destination(observer.lat,observer.lon,90,d),p=tilePixel(lat,lon,17),a=await tile('pale',p.key);if(a&&a[p.i]===190&&a[p.i+1]===210&&a[p.i+2]===255&&a[p.i+3]===255)profile.push({d,h:await sample(lat,lon,17,'dem1a_png')??await sample(lat,lon,15,'dem5a_png')??await sample(lat,lon,14)});}
 console.log('INLAND WATER east profile',JSON.stringify(profile));
}

// Real reference: independent GSI railway centerline, then bounded OSM fallback.
import {loadRailwayBridges,bridgeMesh} from '../public/terrain-lab-bridge.mjs';
try{
 const observer={lat:36.7015,lon:137.272472},q=await loadRailwayBridges(observer,fetch);
 const rows=[];
 for(const w of q.ways){
  const heights=await Promise.all([w.points[0],w.points.at(-1)].map(async p=>await sample(p.lat,p.lon,17,'dem1a_png')??await sample(p.lat,p.lon,15,'dem5a_png')??await sample(p.lat,p.lon,14)));
  const m=bridgeMesh(w,heights,observer);rows.push({ids:w.ids,points:w.points,heights,length:m?.length??null});
 }
 console.log('BRIDGE live reference',JSON.stringify({provider:q.provider,rows}));
}catch(e){console.log('BRIDGE live unavailable',e.message)}

import {loadBuildings,buildingMesh,buildingLocations} from '../public/terrain-lab-buildings.mjs';
try{const o={lat:36.7015,lon:137.272472},q=await loadBuildings(o);const subset=q.footprints.slice(0,12),heights=await Promise.all(subset.map(b=>sample(b.center.lat,b.center.lon,14)));const m=buildingMesh(subset,heights,o);console.log('BUILDING live reference',JSON.stringify({found:q.found,selected:q.footprints.length,skipped:q.skipped,failures:q.failures,builtSample:m.built,positions:buildingLocations(q.footprints,o,90,9)}))}catch(e){console.log('BUILDING live unavailable',e.message)}

// Actual source availability and reference elevation difference at the proposed all-round resolution.
import {allAroundRegions} from '../public/terrain-lab-far.mjs';
{
 const o={lat:36.7015,lon:137.272472},regions=allAroundRegions(o),rows=[];
 for(let az=0;az<360;az+=45)for(const d of [30000,70000,85000]){
  const [lat,lon]=destination(o.lat,o.lon,az,d);
  const [coarse,old]=await Promise.all([sample(lat,lon,11),sample(lat,lon,12)]);
  rows.push({az,d,coarse,old});
 }
 console.log('ALL AROUND live reference',JSON.stringify({patches:regions.length,validZ11:rows.filter(r=>r.coarse!=null).length,validZ12:rows.filter(r=>r.old!=null).length,rows}));
}

// User's picked z11 water-colored triangle, 2026-11-29. Compare the
// actual cartographic palette at the hit and vertices across resolutions;
// sample the entire footprint at fine resolution rather than assuming a pond.
{
 const corners=[[36.6951262,137.2594070],[36.6945757,137.2594070],[36.6951262,137.2600937]],hit=[36.695069,137.259447];
 const palette=async (lat,lon,z)=>{const p=tilePixel(lat,lon,z),a=await tile('pale',p.key);return a?Array.from(a.slice(p.i,p.i+4)):null};
 const rows=[];for(const [lat,lon] of [hit,...corners]){const colors=await Promise.all([11,12,14,15,16,17].map(z=>palette(lat,lon,z)));rows.push({lat,lon,colors})}
 const wet=c=>c?.[0]===190&&c[1]===210&&c[2]===255&&c[3]===255;
 const grid=[];let unknown=0,count=0,water=0;
 for(let i=0;i<=32;i++){let row='';for(let j=0;j<=32;j++){const a=i/32,b=j/32;if(a+b>1){row+=' ';continue}const lat=corners[0][0]+a*(corners[1][0]-corners[0][0]),lon=corners[0][1]+b*(corners[2][1]-corners[0][1]),c=await palette(lat,lon,17);count++;if(!c)unknown++;if(wet(c))water++;row+=!c?'?':wet(c)?'W':'.'}grid.push(row.trimEnd())}
 console.log('PUDDLE reference',JSON.stringify({rows,water,count,unknown,grid}));
}

// Confirm the chosen z16 material resolution at the user-picked position.
{
 const lat=36.695069,lon=137.259447,p=tilePixel(lat,lon,16),a=await tile('pale',p.key);
 console.log('MATERIAL WATER reference',JSON.stringify({lat,lon,z:16,color:a?Array.from(a.slice(p.i,p.i+4)):null,water:a?isWaterPixelReference(a,p.i):null}));
}
function isWaterPixelReference(a,i){return a[i]===190&&a[i+1]===210&&a[i+2]===255&&a[i+3]===255}

import {coverRequest,classifyCoverImage} from '../public/terrain-lab-cover.mjs';
try{const q=coverRequest({lat:36.7015,lon:137.272472});const res=await fetch(q.url,{signal:AbortSignal.timeout(25000)});if(!res.ok)throw Error('HTTP '+res.status);const a=PNG.sync.read(Buffer.from(await res.arrayBuffer()));const m=classifyCoverImage(a.data),hist=new Map();for(let i=0;i<a.data.length;i+=4){const k=a.data.readUInt32BE(i);hist.set(k,(hist.get(k)||0)+1)}console.log('COVER live reference',JSON.stringify({width:a.width,height:a.height,counts:m.counts,cors:res.headers.get('access-control-allow-origin'),colors:[...hist].sort((a,b)=>b[1]-a[1]).slice(0,40).map(([k,n])=>[k.toString(16).padStart(8,'0'),n])}))}catch(e){console.log('COVER live unavailable',e.message)}

try{const r=await fetch('https://esa-worldcover.s3.amazonaws.com/v100/2020/docs/ESAWorldCover_ColorLegend.qml',{signal:AbortSignal.timeout(10000)});const s=await r.text();console.log('COVER official palette',r.status,s.match(/<paletteEntry[^>]*>/g)?.slice(0,25)??s.slice(0,1000))}catch(e){console.log('COVER palette unavailable',e.message)}
