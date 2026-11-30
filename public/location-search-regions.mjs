import {targetDirection} from './location-geometry.mjs';
export const candidateKey=p=>[p.date??'',p.minute??'',p.lat.toFixed(8),p.lon.toFixed(8)].join('/');
export function resultClass(p,kind){
 if(p.status==='geometry-pending')return 'pending';
 if(p.status==='blocked'||p.sunVisibility?.upper===0)return 'blocked';
 if(kind==='G4')return p.status==='sample-clear'?'visible':'unknown';
 return p.los?.status==='sample-clear'&&!p.sunVisibility?.uncertain&&p.sunVisibility?.estimate>0?'visible':'unknown';
}
// Conservative sampled interpolation: same time, neighboring grid/ray vertices only.
export function sampledTriangles(points,kind,{radialStep=50,gridStep=250}={}){
 const good=points.filter(p=>resultClass(p,kind)==='visible'),groups=new Map(),out=[];
 for(const p of good){const key=[p.date??'',kind==='G4'?'sunset':p.minute].join('/');if(!groups.has(key))groups.set(key,[]);groups.get(key).push(p)}
 const maxEdge=kind==='G4'?gridStep*1.45:radialStep*1.6;
 for(const group of groups.values()){
  // Local spatial buckets prevent cubic all-pairs work.
  const origin=group[0],cos=Math.cos(origin.lat*Math.PI/180),cell=maxEdge,loc=p=>[(p.lon-origin.lon)*111195*cos,(p.lat-origin.lat)*111195],bins=new Map(),ids=new Map(group.map((p,i)=>[p,i]));
  const bin=(x,y)=>Math.floor(x/cell)+','+Math.floor(y/cell);
  for(const p of group){const [x,y]=loc(p),k=bin(x,y);if(!bins.has(k))bins.set(k,[]);bins.get(k).push(p)}
  const d=(a,b)=>targetDirection({...a,height:0},{...b,height:0}).distance;
  for(const a of group){const [x,y]=loc(a),i=ids.get(a),neighbors=[];for(let dx=-1;dx<=1;dx++)for(let dy=-1;dy<=1;dy++)for(const b of bins.get(bin(x+dx*cell,y+dy*cell))??[])if(ids.get(b)>i&&d(a,b)<=maxEdge)neighbors.push(b);
   for(let j=0;j<neighbors.length;j++)for(let k=j+1;k<neighbors.length;k++){const b=neighbors[j],c=neighbors[k];if(d(b,c)>maxEdge)continue;
    if(kind==='G5'){const offsets=[a,b,c].map(p=>p.offset),distances=[a,b,c].map(p=>p.distance);if(!offsets.every(Number.isFinite)||!distances.every(Number.isFinite)||Math.max(...offsets)-Math.min(...offsets)>.100001||Math.max(...distances)-Math.min(...distances)>radialStep+.001)continue}
    const [bx,by]=loc(b),[cx,cy]=loc(c);if(Math.abs((bx-x)*(cy-y)-(by-y)*(cx-x))<1)continue;
    out.push({key:[a,b,c].map(candidateKey).sort().join('|'),points:[a,b,c]});
   }
  }
 }
 return out;
}
