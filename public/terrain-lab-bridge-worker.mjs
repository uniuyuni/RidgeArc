import {loadBridgeWays,bridgeMesh} from './terrain-lab-bridge.mjs';
import {sampleElevationBatch} from './terrain-store.mjs';
self.onmessage=async({data:{observer}})=>{
 try{
  let provider='';const ways=await loadBridgeWays(observer,fetch,{onProgress:p=>{if(p.success)provider=p.host;postMessage({type:'bridgeProgress',...p})}}),points=ways.flatMap(w=>[w.points[0],w.points.at(-1)].map(p=>({...p,detail:'fine'})));
  const heights=await sampleElevationBatch(points,{strictNear:true}),meshes=[];let skipped=0;
  for(let i=0;i<ways.length;i++){const m=bridgeMesh(ways[i],heights.subarray(i*2,i*2+2),observer);if(m)meshes.push(m);else skipped++}
  postMessage({type:'bridges',meshes,found:ways.length,skipped,provider},meshes.flatMap(m=>[m.positions.buffer,m.materials.buffer,m.indices.buffer]));
 }catch(e){postMessage({type:'error',message:String(e.message||e)})}
};
