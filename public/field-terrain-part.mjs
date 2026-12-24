// Part worker: computes the rays of one direction range for field-terrain-worker.mjs.
import {handlePartRequest,fineHeights,unitsLevel} from './field-terrain-worker.mjs';
import {packedBuffers} from './profile-flat.mjs';
self.onmessage=async e=>{
 const d=e.data,result=d.phase==='fineHeights'?await fineHeights(d):d.phase==='unitsLevel'?await unitsLevel(d):await handlePartRequest(d);
 if(d.cancel)return;
 const buffers=!result?[]:d.phase==='unitsLevel'?[result.grads.buffer]:d.phase==='project'?packedBuffers(result):d.phase==='plan'?[result.key.buffer,result.ray.buffer,result.d.buffer,result.offset.buffer]:[result.heights.buffer,...(result.complete?[result.complete.buffer]:[])];
 self.postMessage({type:'part',key:d.key,result},buffers);
};
