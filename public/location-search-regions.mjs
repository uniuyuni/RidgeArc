import {targetDirection} from './location-geometry.mjs';
export const candidateKey=p=>[p.date??'',p.minute??'',p.lat.toFixed(8),p.lon.toFixed(8)].join('/');
export function resultClass(p,kind){
 if(p.status==='geometry-pending')return 'pending';
 if(p.status==='blocked'||p.sunVisibility?.upper===0)return 'blocked';
 if(kind==='G4')return p.status==='sample-clear'?'visible':'unknown';
 return p.los?.status==='sample-clear'&&!p.sunVisibility?.uncertain&&p.sunVisibility?.estimate>0?'visible':'unknown';
}
// Area composition search (G5A). A sliver of sun over a ridge is not the
// composition: half the disk or more must show. upper is the most of the
// disk that can show (missing samples counted as visible), so upper < 0.5 is
// hidden for certain. Anything not fully sampled is unknown, never a match.
export const SUN_SHOWN_MIN=.5;
export function areaClass(p){
 if(p.status==='geometry-pending')return 'pending';
 const v=p.sunVisibility;
 if(p.status==='blocked'||Number.isFinite(v?.upper)&&v.upper<SUN_SHOWN_MIN)return 'blocked';
 return p.los?.status==='sample-clear'&&v&&!v.uncertain&&Number.isFinite(v.estimate)&&v.estimate>=SUN_SHOWN_MIN?'visible':'unknown';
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

// A regional search asks whether a composition exists at ANY selected time.
// Use a fixed local grid to aggregate evidence from different times, never
// infer continuous visibility from a lone point or join across empty cells.
export function regionalEvidence(points,kind,{radialStep=50,gridStep=250,center,areaRadiusM,radiusM}={}){
 if(!center)return [];
 const size=kind==='G4'?gridStep:radialStep,latScale=111195,lonScale=latScale*Math.cos(center.lat*Math.PI/180),cells=new Map(),out=[];
 for(const p of points){const cls=resultClass(p,kind),x=(p.lon-center.lon)*lonScale,y=(p.lat-center.lat)*latScale,i=Math.floor(x/size),j=Math.floor(y/size),key=i+','+j;
 let c=cells.get(key);if(!c){c={i,j,points:[],blocked:false};cells.set(key,c)}
 if(cls==='blocked'){c.blocked=true;continue}if(cls!=='pending')c.points.push({p,cls,x,y});
 }
 for(const [key,c] of cells){if(c.blocked)continue;const unique=[];for(const q of c.points){if(!unique.some(a=>Math.hypot(a.x-q.x,a.y-q.y)<2))unique.push(q)}
 if(unique.length<2)continue;
 const visible=unique.filter(q=>q.cls==='visible'),support=visible.length>=2?visible:unique,cls=visible.length>=2?'visible':'unknown';
 const corners=[[c.i,c.j],[c.i+1,c.j],[c.i+1,c.j+1],[c.i,c.j+1]].map(([i,j])=>[center.lat+j*size/latScale,center.lon+i*size/lonScale]);
 const radius=areaRadiusM??radiusM;if(radius&&corners.some(([lat,lon])=>targetDirection({...center,height:0},{lat,lon,height:0}).distance>radius))continue;
 out.push({key,cls,corners,points:support.map(q=>q.p),date:support.map(q=>q.p.date).filter(Boolean).sort()[0]});
 }
 return out;
}

export function evidenceColor(cls,date,start,days=1){const fraction=Math.max(0,Math.min(1,(Date.parse(date)-Date.parse(start))/86400000/Math.max(1,days-1)))||0;const a=cls==='visible'?[17,92,69]:[139,88,18],b=cls==='visible'?[167,213,188]:[246,218,151];return '#'+a.map((v,i)=>Math.round(v+(b[i]-v)*fraction).toString(16).padStart(2,'0')).join('')}
export function evidenceCellKey(p,{center,radialStep=50,gridStep=250}={},kind='G5'){if(!center)return null;const size=kind==='G4'?gridStep:radialStep;return Math.floor((p.lon-center.lon)*111195*Math.cos(center.lat*Math.PI/180)/size)+','+Math.floor((p.lat-center.lat)*111195/size)}
