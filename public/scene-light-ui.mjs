import {sceneReceivers,ambientReference} from './scene-light-engine.mjs';
import {sunPosition} from './core.mjs';
export function createSceneLight(onChange,workerFactory=()=>new Worker(new URL('./scene-light-worker.mjs',import.meta.url),{type:'module'})){
 let worker=null,timer=0,id=0,key='',geometry=null,result=null,ambient=null,status='',pending=false;
 function stop(){
  clearTimeout(timer);if(pending){worker?.postMessage({id:++id,cancel:true});pending=false;}
 }
 // size: receiver grid {cols,rows}; the painted landscape asks for a finer one.
 function sync(profile,revision,view,w,h,date,enabled,size=null){
  if(!enabled||!profile||!w||!h){
   if(key){stop();key='';geometry=null;result=null;ambient=null;status='';}
   return null;
  }
  const gkey=[revision,view.lat,view.lon,view.az,view.pitch,view.fov,view.renderer,w,h,size?.cols,size?.rows].join('/');
  const minute=Math.floor(view.time*60),next=[gkey,date,minute].join('/');
  if(next!==key){
   stop();key=next;result=null;ambient={key:next+'/ambient',ambient:ambientReference(sunPosition(date,minute,view.lat,view.lon),profile.ground+profile.height)};status='日照概算：計算準備中';pending=true;
   const v={...view},p=profile,request=++id;
   timer=setTimeout(()=>{
    if(request!==id)return;
    try{
     if(!worker){
      worker=workerFactory();
      worker.onmessage=e=>{
       const m=e.data;if(m.id!==id)return;
       if(m.type==='progress'){status='日照概算：'+m.message;onChange();return;}
       pending=false;
       if(m.type==='error'){status='日照計算失敗：'+m.message;onChange();return;}
       if(m.type==='scene'){
        result={...geometry.grid,values:m.values,ambient:ambient.ambient,key};
        const known=m.values.filter(v=>v.value!==null).length;
        const provisional=m.values.filter(v=>v.kind==='provisional').length;
        status='日照概算 '+known+'/'+m.values.length+' 点'+(provisional?'（暫定 '+provisional+'）':'')+' · 不明は天空光の参考色';
        onChange();
       }
      };
      worker.onerror=e=>{pending=false;status='日照Workerエラー';worker.terminate();worker=null;onChange();};
     }
     if(geometry?.key!==gkey)geometry={key:gkey,grid:sceneReceivers(p,v,w,h,size?.cols,size?.rows)};
     worker.postMessage({id:request,key:gkey,points:geometry.grid.points,date,minute});
    }catch(e){pending=false;status='日照計算失敗：'+e.message;onChange();}
   },400);
  }
  return result??ambient;
 }
 return {sync,status:()=>status};
}
