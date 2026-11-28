import {region,loadGrid,buildMesh,fixtureGrid} from './terrain-lab-mesh.mjs';
import {getTile} from './terrain-store.mjs';
self.onmessage=async({data})=>{
 try{
  const t=performance.now(),r=region(data.fixture?257:1025,data.fixture);
  const g=data.fixture?fixtureGrid(r):await loadGrid(r,getTile,(source,done,total)=>postMessage({type:'progress',source,done,total}));
  const mesh=buildMesh(r,g.heights,g.sources);
  postMessage({type:'mesh',...mesh,buildMs:performance.now()-t},[mesh.positions.buffer,mesh.materials.buffer,mesh.indices.buffer]);
 }catch(e){postMessage({type:'error',message:String(e.message||e)})}
};
