import {region,loadGrid,buildMesh,fixtureGrid,triangleIndices} from './terrain-lab-mesh.mjs';
import {farRegions,loadNative,classifyNativeWater,ridgeCandidates,coverageForDetail,farMesh,outsideRegions} from './terrain-lab-far.mjs';
import {getTile} from './terrain-store.mjs';
import {meshLevels} from './terrain-lab-lod.mjs';
import {pixelXY,OBSERVER} from './terrain-lab-mesh.mjs';
function send(mesh,layer,key,extra={}){
 postMessage({type:'mesh',layer,key,...mesh,...extra},[mesh.positions.buffer,mesh.materials.buffer,mesh.indices.buffer,...Object.values(mesh.levels??{}).map(a=>a.buffer)]);
}
self.onmessage=async({data})=>{
 try{
  const t=performance.now(),r=region(data.fixture?257:1025,data.fixture);
  const g=data.fixture?fixtureGrid(r):await loadGrid(r,getTile,(source,done,total)=>postMessage({type:'progress',source,done,total}));
  const [ox,oy]=pixelXY(OBSERVER.lat,OBSERVER.lon,r.z),protect=(x,y,s)=>x<=ox-r.x+20&&x+s>=ox-r.x-20&&y<=oy-r.y+20&&y+s>=oy-r.y-20;
  const near=buildMesh(r,g.heights,g.sources);near.levels=meshLevels(g.heights,g.sources,r.size,undefined,protect);
  send(near,'near','near',{buildMs:performance.now()-t});
  if(data.fixture||data.nearOnly){postMessage({type:'done'});return}
  const patches=[],regions=farRegions(),start=performance.now();
  for(let i=0;i<regions.length;i++){
   const q=regions[i],grid=await classifyNativeWater(q,await loadNative(q,getTile),getTile);
   if(grid.heights.some(Number.isFinite)){
    const m=farMesh(q,grid,[r]);patches.push({r:q,grid,mesh:m,region:q,positions:m.positions,valid:grid.sources});
   }
   postMessage({type:'progress',source:'広域DEM z12',done:i+1,total:regions.length});
  }
  const detail=ridgeCandidates(patches,2),fine=[];
  for(let i=0;i<detail.length;i++){
   const q=detail[i],grid=await loadNative(q,getTile);
   if(coverageForDetail(q,grid))fine.push({r:q,grid});
   postMessage({type:'progress',source:'稜線詳細DEM z14',done:i+1,total:detail.length});
  }
  // Keep the full coarse reference available for A/B. In the fine view,
  // replace only fully covered coarse cells. Shared boundary stitching is
  // deliberately a later experiment, not concealed by artificial skirts.
  for(let i=0;i<patches.length;i++){
   const {r:q,grid,mesh}=patches[i],base=mesh.indices,baseInclude=outsideRegions(q,[r]),refinedInclude=outsideRegions(q,[r,...fine.map(p=>p.r)]),refined=triangleIndices(grid.heights,q.size,refinedInclude);
   const levels=meshLevels(grid.heights,grid.sources,q.size,baseInclude),refinedLevels=meshLevels(grid.heights,grid.sources,q.size,refinedInclude);
   // Transfer separate buffers because base and refined are independent.
   postMessage({type:'mesh',layer:'base',key:'b'+i,...mesh,refinedIndices:refined,levels,refinedLevels},[mesh.positions.buffer,mesh.materials.buffer,base.buffer,refined.buffer,...Object.values(levels).map(a=>a.buffer),...Object.values(refinedLevels).map(a=>a.buffer)]);
  }
  for(let i=0;i<fine.length;i++){const {r:q,grid}=fine[i],m=farMesh(q,grid);m.levels=meshLevels(grid.heights,grid.sources,q.size);send(m,'detail','d'+i)}
  postMessage({type:'done',base:patches.length,detail:fine.length,requested:detail.length,ms:performance.now()-start});
 }catch(e){postMessage({type:'error',message:String(e.message||e)})}
};
