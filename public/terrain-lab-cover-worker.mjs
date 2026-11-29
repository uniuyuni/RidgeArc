import {loadCover} from './terrain-lab-cover.mjs';
self.onmessage=async({data:{observer}})=>{
 try{const mask=await loadCover(observer);postMessage({type:'cover',mask},[mask.data.buffer])}
 catch(e){postMessage({type:'error',message:String(e.message||e)})}
};
