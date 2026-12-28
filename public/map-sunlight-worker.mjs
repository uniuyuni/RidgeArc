// DEM tiles for the map's sunlight, and the picture itself where WebGL2 is missing.
import {loadTile} from './terrain-store.mjs';
import {encodeTile,shadeCPU,SEA} from './map-sunlight-core.mjs';
const kept=new Map();const loading=new Set();let queue=[],running=0,latest=0;
async function run(){
 while(queue.length){const {key,keep}=queue.shift();if(loading.has(key))continue;loading.add(key);
  try{const rgba=await loadTile('dem_png/'+key),{heights,top}=rgba?encodeTile(rgba):{heights:new Uint16Array(65536).fill(SEA),top:0};
   if(keep)kept.set(key,heights);
   postMessage({key,top,heights:keep?null:heights},keep?[]:[heights.buffer]);
  }catch(e){postMessage({key,failed:String(e?.message||e)})}
  loading.delete(key)}
}
self.onmessage=async({data:m})=>{
 if(m.drop)for(const k of m.drop)kept.delete(k);
 if(m.keys){queue=m.keys.map(key=>({key,keep:m.keep}));while(running<8&&running<queue.length){running++;run().finally(()=>running--)}}
 if(m.scene){latest=m.id;await new Promise(r=>setTimeout(r));if(m.id!==latest)return;postMessage({id:m.id,picture:shadeCPU({...m.scene,tiles:kept},m.step)})}
};
