import {loadBuildings,buildingMesh,buildingLocations} from './terrain-lab-buildings.mjs';
self.onmessage=async({data:{observer,groundGrids,bearing,fov}})=>{
 try{
  if(!groundGrids?.length)throw Error('地形グリッド未準備');
  const q=await loadBuildings(observer,fetch,{onProgress:(done,total)=>postMessage({type:'progress',message:'建物輪郭 '+done+'/'+total})});
  const mesh=buildingMesh(q.footprints,null,observer,groundGrids),locations=buildingLocations(mesh.locations,observer,bearing,fov);delete mesh.locations;
  postMessage({type:'buildings',mesh,locations,found:q.found,selected:q.footprints.length,skipped:q.skipped,failures:q.failures},[mesh.positions.buffer,mesh.indices.buffer,mesh.materials.buffer]);
 }catch(e){postMessage({type:'error',message:String(e.message||e)})}
};
