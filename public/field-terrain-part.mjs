// Part worker: computes the rays of one direction range for field-terrain-worker.mjs.
import {handlePartRequest} from './field-terrain-worker.mjs';
self.onmessage=async e=>{
 const d=e.data,result=await handlePartRequest(d);
 if(d.cancel)return;
 const buffers=result?[result.heights.buffer,...(result.complete?[result.complete.buffer]:[])]:[];
 self.postMessage({type:'part',key:d.key,result},buffers);
};
