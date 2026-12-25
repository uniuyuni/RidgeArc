import {region,loadGrid,buildMesh,fixtureGrid,triangleIndices} from './terrain-lab-mesh.mjs';
import {farRegions,allAroundRegions,ALL_AROUND_Z,BASE_Z,MEDIUM_LIMIT,mediumRegions,plansOverlap,loadNative,classifyNativeWater,ridgeCandidates,coverageForDetail,farMesh,outsideRegions} from './terrain-lab-far.mjs';
import {getTile as cachedTile,tileStats} from './terrain-store.mjs';
import {meshLevels,pairedMeshLevels} from './terrain-lab-lod.mjs';
import {pixelXY,OBSERVER,SUBJECT,groundAt} from './terrain-lab-mesh.mjs';
import {surfacePoint} from './terrain-lab-light.mjs';
import {enclosedWater,stitchPlan,stitchMesh,coarseLookup,outsideStitched,recoverDetailFromBase,recoveredLocationHeight,baseHeightAt} from './terrain-lab-seams.mjs';
import {markMappedWater,activateRecoveredWater,MATERIAL_WATER_Z,MATERIAL_WATER_TILES} from './terrain-lab-water.mjs';
import {reconcileFallback} from './terrain-lab-boundary.mjs';
import {loadSeaMask,waterMaskCoverage} from './terrain-lab-sea.mjs';
function send(mesh,layer,key,extra={}){
 postMessage({type:'mesh',layer,key,...mesh,...extra},[mesh.positions.buffer,mesh.materials.buffer,mesh.provenance.buffer,...(mesh.sampleInfo?[mesh.sampleInfo.buffer]:[]),mesh.indices.buffer,...Object.values(mesh.levels??{}).map(a=>a.buffer)]);
}
self.onmessage=async({data})=>{
 try{
  const failedTiles=new Map();
  const phases=[],phaseStart={t:performance.now(),hits:tileStats.cacheHits,net:tileStats.network},phase=name=>{const now=performance.now();phases.push({name,ms:Math.round(now-phaseStart.t),cacheHits:tileStats.cacheHits-phaseStart.hits,network:tileStats.network-phaseStart.net});phaseStart.t=now;phaseStart.hits=tileStats.cacheHits;phaseStart.net=tileStats.network};
  const getTile=async key=>{const tile=await cachedTile(key,{onFailure:({message})=>failedTiles.set(key,message)});if(tile)failedTiles.delete(key);return tile};
  const observer=data.observer??OBSERVER,subject=data.subject===undefined?SUBJECT:data.subject,bearing=data.bearing??null;
  const mappedWaterEnabled=bearing!==null||!!data.allAround,lodOptions={preserveRelief:!!data.preserveRelief,...(Array.isArray(data.lodSteps)?{steps:data.lodSteps}:{})};
  const t=performance.now(),r=region(data.fixture?257:1025,data.fixture,observer,subject);
  const g=data.fixture?fixtureGrid(r,observer):await loadGrid(r,getTile,(source,done,total)=>postMessage({type:'progress',source,done,total}));
  g.flags??=new Uint8Array(g.sources.length);
  const nearWaterRepair=data.fixture?0:enclosedWater(g.heights,g.sources,r.size,256,g.flags);
  // Keep observer/subject height queries based on the original grid, not the display reconstruction.
  const originalHeights=g.heights;
  const boundary=data.fixture||data.rawBoundary?{heights:g.heights,adjusted:0,maxChange:0}:reconcileFallback(g,r.size);
  g.heights=boundary.heights;
  const boundaryStats={adjusted:boundary.adjusted,maxChange:boundary.maxChange,enabled:!data.rawBoundary&&!data.fixture};
  // Preserve the accepted coastal experiment; enable the new material layer at custom sites.
  const mappedWater=data.fixture||!mappedWaterEnabled?null:await markMappedWater(r,g,getTile,17,{retainUnknown:g.heights.some(h=>!Number.isFinite(h))});
  const [ox,oy]=pixelXY(observer.lat,observer.lon,r.z),protectedPoints=[[ox,oy],...(subject?[pixelXY(subject.lat,subject.lon,r.z)]:[])],protect=(x,y,s)=>protectedPoints.some(([px,py])=>x<=px-r.x+20&&x+s>=px-r.x-20&&y<=py-r.y+20&&y+s>=py-r.y-20);
  let subjectHeight=subject?groundAt(r,originalHeights,subject.lat,subject.lon):null,subjectPoint=subjectHeight===null?null:surfacePoint(subject.lat,subject.lon,subjectHeight,observer);
  let ground=groundAt(r,originalHeights,observer.lat,observer.lon),subjectSource=subjectHeight===null?null:'near';
  let nearMissing=g.heights.reduce((n,h)=>n+(!Number.isFinite(h)?1:0),0);
  const tileStatus=()=>({nearMissing,tileFailures:failedTiles.size,tileFailureExamples:[...failedTiles].slice(0,3)});
  const near=buildMesh(r,g.heights,g.sources,observer,undefined,g.flags,g.sampleInfo);near.ground=ground;near.levels=meshLevels(g.heights,g.sources,r.size,undefined,protect,g.flags,lodOptions);
  phase('near');
  if(data.movable)postMessage({type:'cameraGround',region:r,heights:originalHeights});
  send(near,'near','near',{buildMs:performance.now()-t,waterRepair:nearWaterRepair,subjectPoint,subjectHeight,subjectSource,boundaryStats,mappedWater});
  if(data.fixture||data.nearOnly){postMessage({type:'done',phases,...tileStatus()});return}
  postMessage({type:'progress',source:'独立水域マスク',done:0,total:2});
  const fineMask=await loadSeaMask(14,6,getTile,observer);postMessage({type:'progress',source:'独立水域マスク',done:1,total:2});
  const coarseMask=await loadSeaMask(12,6,getTile,observer);
  postMessage({type:'seaMasks',fine:fineMask,coarse:coarseMask,coverage:[waterMaskCoverage(fineMask),waterMaskCoverage(coarseMask)]},[fineMask.data.buffer,coarseMask.data.buffer]);
  // A bounded, independent texture for positive-elevation inland water.
  // Keep the previous vertex material as explicit fallback and A/B.
  if(mappedWaterEnabled){
   try{
    const mask=await loadSeaMask(MATERIAL_WATER_Z,MATERIAL_WATER_TILES,getTile,observer,{repair:false,onProgress:(done,total)=>postMessage({type:'progress',source:'地表水域テクスチャ z'+MATERIAL_WATER_Z,done,total})});
    postMessage({type:'materialWaterMask',mask,coverage:waterMaskCoverage(mask),z:MATERIAL_WATER_Z},[mask.data.buffer]);
   }catch(e){postMessage({type:'materialWaterError',message:String(e.message||e)})}
  }
  phase('masks');
  const allAround=!!data.allAround,baseZ=allAround?ALL_AROUND_Z:BASE_Z;
  const patches=[],regions=allAround?allAroundRegions(observer):farRegions(observer,bearing,!!data.compactFar),start=performance.now();let waterRepair=nearWaterRepair,missingSamples=0,totalSamples=0;
  for(let i=0;i<regions.length;i++){
   const q=regions[i],grid=await classifyNativeWater(q,await loadNative(q,getTile),getTile);
   grid.flags=new Uint8Array(grid.sources.length);waterRepair+=enclosedWater(grid.heights,grid.sources,q.size,32,grid.flags);
   if(mappedWaterEnabled)await markMappedWater(q,grid,getTile,q.z);
   let validCount=0;for(const height of grid.heights)if(Number.isFinite(height))validCount++;
   totalSamples+=grid.heights.length;missingSamples+=grid.heights.length-validCount;
   if(validCount){
    const m=farMesh(q,grid,[r],observer);patches.push({r:q,grid,mesh:m,region:q,positions:m.positions,valid:grid.sources});
   }
   postMessage({type:'progress',source:'広域DEM z'+baseZ,done:i+1,total:regions.length});
  }
  phase('base z'+baseZ+' x'+regions.length);
  // Show the coarse far terrain now (B8): ridge detail, medium patches and
  // seams take longer. The vertices go once, as copies (the seams below still
  // read them); the final pass sends only the trimmed topology for the same key.
  const earlyFar=!!data.earlyFar&&!data.fixture;
  if(earlyFar)for(let i=0;i<patches.length;i++){const m=patches[i].mesh,c={positions:m.positions.slice(),materials:m.materials.slice(),provenance:m.provenance.slice(),waterGap:m.waterGap.slice(),indices:m.indices.slice()};postMessage({type:'mesh',layer:'base',key:'b'+i,early:true,...c,region:m.region,counts:m.counts},Object.values(c).map(a=>a.buffer))}
  const lookup=coarseLookup(patches);let recoveredDetail=0,recoveredNear=0;
  if(nearMissing){
   recoveredNear=recoverDetailFromBase(r,g,baseZ,lookup,{allowEmpty:true});
   nearMissing-=recoveredNear;
   if(recoveredNear){
    activateRecoveredWater(g,mappedWater);
    if(ground===null)ground=recoveredLocationHeight(r,originalHeights,g.heights,observer.lat,observer.lon)??(originalHeights===g.heights?groundAt(r,g.heights,observer.lat,observer.lon):null);
    if(subject&&subjectHeight===null){subjectHeight=recoveredLocationHeight(r,originalHeights,g.heights,subject.lat,subject.lon)??(originalHeights===g.heights?groundAt(r,g.heights,subject.lat,subject.lon):null);subjectPoint=subjectHeight===null?null:surfacePoint(subject.lat,subject.lon,subjectHeight,observer);if(subjectHeight!==null)subjectSource='recovered-near'}
   }
  }
  if(subject&&subjectHeight===null){const [sx,sy]=pixelXY(subject.lat,subject.lon,baseZ);subjectHeight=baseHeightAt(sx,sy,lookup);if(subjectHeight!==null){subjectSource='base z'+baseZ;subjectPoint=surfacePoint(subject.lat,subject.lon,subjectHeight,observer)}}
  const detail=ridgeCandidates(patches,(ground??0)+1.6,allAround?(bearing??113.4):bearing,{layered:allAround||bearing!==null,allAround}),fine=[];
  for(let i=0;i<detail.length;i++){
   const q=detail[i],grid=await loadNative(q,getTile);
   const recovered=recoverDetailFromBase(q,grid,baseZ,lookup);
   if(coverageForDetail(q,grid)){if(mappedWaterEnabled)await markMappedWater(q,grid,getTile,q.z);fine.push({r:q,grid,recovered})}
   postMessage({type:'progress',source:'稜線詳細DEM z14',done:i+1,total:detail.length});
  }
  phase('ridge detail x'+detail.length);
  // Build all replacement seams before transferring any coarse vertices.
  // Exact coarse boundary vertices are shared by the transition strips.
  const nearPlan=stitchPlan(r,baseZ),stitchedNear=nearPlan&&stitchMesh(buildMesh(r,g.heights,g.sources,observer,undefined,g.flags,g.sampleInfo),g,nearPlan,lookup,protect,true,lodOptions);
  if(stitchedNear||recoveredNear||subjectSource?.startsWith('base ')){const updated=stitchedNear??buildMesh(r,g.heights,g.sources,observer,undefined,g.flags,g.sampleInfo);updated.ground=ground;if(!stitchedNear)updated.levels=meshLevels(g.heights,g.sources,r.size,undefined,protect,g.flags,lodOptions);send(updated,'near','near',{buildMs:performance.now()-t,waterRepair:nearWaterRepair,subjectPoint,subjectHeight,subjectSource,boundaryStats,mappedWater})}
  const stitchedFine=[],fallbackFine=[];
  for(const f of fine){const p=stitchPlan(f.r,baseZ),m=p&&stitchMesh(farMesh(f.r,f.grid,[],observer),f.grid,p,lookup,undefined,false,lodOptions);if(m){stitchedFine.push({...f,p,m});recoveredDetail+=f.recovered}else if(!allAround&&(bearing===null||data.compactFar)){fallbackFine.push(f);recoveredDetail+=f.recovered}}
  const nearPlans=stitchedNear?[nearPlan]:[],detailPlans=stitchedFine.map(f=>f.p);
  // Insert medium-resolution patches only where they can replace the same
  // coarse cells without overlapping a near or high-detail replacement.
  const medium=[];let mediumTried=0;
  if(allAround&&!data.coarseAround){
   const candidates=mediumRegions(observer,bearing??113.4);
   for(const q of candidates){
    if(medium.length>=MEDIUM_LIMIT||mediumTried>=MEDIUM_LIMIT+12)break;
    const p=stitchPlan(q,baseZ);
    if(!p||[nearPlan,...detailPlans].some(a=>a&&plansOverlap(a,p)))continue;
    if(!stitchedNear&&!outsideRegions(q,[r])(0,0))continue;
    // A failed near stitch keeps its original fine mesh; do not overlap it.
    if(!stitchedNear){const k=2**(q.z-r.z),x0=(r.x+.5)*k,y0=(r.y+.5)*k,x1=(r.x+r.size-.5)*k,y1=(r.y+r.size-.5)*k;if(q.x+.5<x1&&q.x+q.size-.5>x0&&q.y+.5<y1&&q.y+q.size-.5>y0)continue}
    mediumTried++;
    const grid=await loadNative(q,getTile),recovered=recoverDetailFromBase(q,grid,baseZ,lookup);
    if(coverageForDetail(q,grid)){
     if(mappedWaterEnabled)await markMappedWater(q,grid,getTile,q.z);
     const m=stitchMesh(farMesh(q,grid,[],observer),grid,p,lookup,undefined,true,lodOptions);
     if(m){medium.push({r:q,grid,p,m});detailPlans.push(p);recoveredDetail+=recovered}
    }
    postMessage({type:'progress',source:'中間精細DEM z12 ('+medium.length+'件接続)',done:mediumTried,total:MEDIUM_LIMIT+12});
   }
  }
  phase('stitch+medium x'+mediumTried);
  // Retain just the displayed near grid and local base patches intersecting
  // the building search square. Structured clone keeps worker grids intact.
  const [bx,by]=pixelXY(observer.lat,observer.lon,baseZ),pad=1000/(2*Math.PI*6371000*Math.cos(observer.lat*Math.PI/180)/2**(baseZ+8))+2;
  const local=q=>{const k=2**(baseZ-q.z),x0=(q.x+.5)*k-.5,y0=(q.y+.5)*k-.5,x1=(q.x+q.size-.5)*k-.5,y1=(q.y+q.size-.5)*k-.5;return x0<=bx+pad&&x1>=bx-pad&&y0<=by+pad&&y1>=by-pad};
  const localGround=patches.filter(({r:q})=>local(q)).map(({r,grid})=>({region:r,heights:grid.heights}));
  const localMedium=medium.filter(({r:q})=>local(q)).map(({r,grid,p,m})=>({region:r,heights:grid.heights,plan:p,seamGround:m.seamGround}));
  postMessage({type:'buildingGround',grids:[{region:r,heights:g.heights,plan:stitchedNear?nearPlan:null,seamGround:stitchedNear?.seamGround??null},...localMedium,...localGround]});
  const nearFallback=stitchedNear?[]:[r],detailFallback=fallbackFine.map(f=>f.r);
  for(let i=0;i<patches.length;i++){
   const {r:q,grid,mesh}=patches[i],a=outsideStitched(q,nearPlans),b=outsideRegions(q,nearFallback),c=outsideStitched(q,detailPlans),d=outsideRegions(q,detailFallback),baseInclude=(x,y)=>a(x,y)&&b(x,y),refinedInclude=(x,y)=>baseInclude(x,y)&&c(x,y)&&d(x,y);
   const topology=pairedMeshLevels(grid.heights,grid.sources,q.size,baseInclude,refinedInclude,grid.flags,lodOptions,triangleIndices);
   if(earlyFar){const t=[topology.indices.buffer,topology.refinedIndices.buffer,...Object.values(topology.levels).map(a=>a.buffer),...Object.values(topology.refinedLevels).map(a=>a.buffer)];postMessage({type:'topology',key:'b'+i,...topology},[...new Set(t)]);continue}
   const transfers=[mesh.positions.buffer,mesh.materials.buffer,mesh.provenance.buffer,...(mesh.sampleInfo?[mesh.sampleInfo.buffer]:[]),topology.indices.buffer,topology.refinedIndices.buffer,...Object.values(topology.levels).map(a=>a.buffer),...Object.values(topology.refinedLevels).map(a=>a.buffer)];
   postMessage({type:'mesh',layer:'base',key:'b'+i,...mesh,...topology},[...new Set(transfers)]);
  }
  let i=0;for(const f of stitchedFine)send(f.m,'detail','d'+i++);
  for(const f of medium)send(f.m,'detail','d'+i++);
  for(const {r:q,grid} of fallbackFine){const m=farMesh(q,grid,[],observer);m.levels=meshLevels(grid.heights,grid.sources,q.size,undefined,undefined,grid.flags,lodOptions);send(m,'detail','d'+i++)}
  phase('base topology+send');
  postMessage({type:'done',phases,...tileStatus(),recoveredNear,recoveredDetail,baseZ,allAround,base:patches.length,baseRequested:regions.length,missingSamples,totalSamples,detail:stitchedFine.length+fallbackFine.length,requested:detail.length,medium:medium.length,mediumTried,seams:(stitchedNear?1:0)+stitchedFine.length+medium.length,seamFallback:(stitchedNear?0:1)+fallbackFine.length,waterRepair,ms:performance.now()-start});
 }catch(e){postMessage({type:'error',message:String(e.message||e)})}
};
