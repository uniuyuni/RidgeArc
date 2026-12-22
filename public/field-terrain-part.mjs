// Part worker: computes the rays of one direction range for field-terrain-worker.mjs.
import {handlePartRequest,fineHeights} from './field-terrain-worker.mjs';
import {packedBuffers} from './profile-flat.mjs';
self.onmessage=async e=>{
 const d=e.data,result=d.phase==='fineHeights'?await fineHeights(d):await handlePartRequest(d);
 if(d.cancel)return;
 const buffers=!result?[]:d.phase==='project'?packedBuffers(result):d.phase==='plan'?[result.key.buffer,result.ray.buffer,result.d.buffer,result.offset.buffer]:[result.heights.buffer,...(result.complete?[result.complete.buffer]:[])];
 self.postMessage({type:'part',key:d.key,result},buffers);
};
