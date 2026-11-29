import {loadBuildings,buildingMesh} from './terrain-lab-buildings.mjs';
import {sampleElevationBatch} from './terrain-store.mjs';
self.onmessage=async({data:{observer}})=>{
 try{const q=await loadBuildings(observer,fetch,{onProgress:(done,total)=>postMessage({type:'progress',message:'建物輪郭 '+done+'/'+total})});
  postMessage({type:'progress',message:'建物地表標高 '+q.footprints.length+' 件'});
  const heights=await sampleElevationBatch(q.footprints.map(b=>({...b.center,detail:'near'})),{strictNear:true,onProgress:message=>postMessage({type:'progress',message})});
  const mesh=buildingMesh(q.footprints,heights,observer);
  postMessage({type:'buildings',mesh,found:q.found,selected:q.footprints.length,skipped:q.skipped,failures:q.failures},[mesh.positions.buffer,mesh.indices.buffer,mesh.materials.buffer]);
 }catch(e){postMessage({type:'error',message:String(e.message||e)})}
};
