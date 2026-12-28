// The map's sunlight layer: a canvas between the map tiles and the markers.
import {planLevels,levelTiles,sunOver,slopeSpan,perRadian,MIN_ZOOM,SUNLIGHT_FS,VEIL,VEIL_ALPHA} from './map-sunlight-core.mjs';

const KEEP=320,MARGIN=.12; // tiles kept in memory; picture beyond the map's edge, for panning
const VS='#version 300 es\nin vec2 a;void main(){gl_Position=vec4(a,0.0,1.0);}';

// Draws a scene into its own canvas; throws without WebGL2.
export function createSunlightGL(canvas=document.createElement('canvas')){
 const gl=canvas.getContext('webgl2',{alpha:true,premultipliedAlpha:true,antialias:false,depth:false});if(!gl)throw Error('no webgl2');
 const program=gl.createProgram();
 for(const [type,source] of [[gl.VERTEX_SHADER,VS],[gl.FRAGMENT_SHADER,SUNLIGHT_FS]]){const s=gl.createShader(type);gl.shaderSource(s,source);gl.compileShader(s);if(!gl.getShaderParameter(s,gl.COMPILE_STATUS)&&!gl.isContextLost())throw Error(gl.getShaderInfoLog(s));gl.attachShader(program,s)}
 gl.linkProgram(program);gl.useProgram(program);
 gl.bindBuffer(gl.ARRAY_BUFFER,gl.createBuffer());gl.bufferData(gl.ARRAY_BUFFER,new Float32Array([-1,-1,1,-1,-1,1,1,1]),gl.STATIC_DRAW);
 const a=gl.getAttribLocation(program,'a');gl.enableVertexAttribArray(a);gl.vertexAttribPointer(a,2,gl.FLOAT,false,0,0);
 const u=n=>gl.getUniformLocation(program,n),grids=[0,1,2].map(()=>({texture:gl.createTexture(),key:'',have:new Set()}));
 gl.pixelStorei(gl.UNPACK_ALIGNMENT,2);
 return {canvas,gl,
  draw({view,sun,levels,tiles,top,night=false},w,h){
   if(canvas.width!==w||canvas.height!==h){canvas.width=w;canvas.height=h}
   levels.forEach((l,i)=>{const g=grids[i];gl.activeTexture(gl.TEXTURE0+i);gl.bindTexture(gl.TEXTURE_2D,g.texture);
    if(g.key!==l.key){g.key=l.key;g.have.clear();gl.texImage2D(gl.TEXTURE_2D,0,gl.R16UI,l.nx*256,l.ny*256,0,gl.RED_INTEGER,gl.UNSIGNED_SHORT,null);
     for(const p of [gl.TEXTURE_MIN_FILTER,gl.TEXTURE_MAG_FILTER])gl.texParameteri(gl.TEXTURE_2D,p,gl.NEAREST)}
    for(let k=0;k<l.nx*l.ny;k++){if(g.have.has(k))continue;const x=k%l.nx,y=Math.floor(k/l.nx),t=tiles.get(l.z+'/'+(l.x0+x)+'/'+(l.y0+y));if(t){g.have.add(k);gl.texSubImage2D(gl.TEXTURE_2D,0,x*256,y*256,256,256,gl.RED_INTEGER,gl.UNSIGNED_SHORT,t)}}
    gl.uniform1i(u('uT'+i),i);gl.uniform4f(u('uL['+i+']'),l.S,l.cx,l.cy,0);gl.uniform2i(u('uN['+i+']'),l.nx*256,l.ny*256)});
   const S=perRadian(view.zoom);
   gl.viewport(0,0,w,h);gl.uniform2f(u('uSize'),w,h);gl.uniform2f(u('uHalf'),view.w/2/S,view.h/2/S);
   gl.uniform1f(u('uLat'),view.lat*Math.PI/180);gl.uniform1f(u('uTop'),top);gl.uniform1f(u('uSpan'),slopeSpan(view));
   gl.uniform3f(u('uAz'),sun.az,sun.azX,sun.azY);gl.uniform3f(u('uAlt'),sun.alt,sun.altX,sun.altY);gl.uniform1f(u('uRadius'),sun.radius);gl.uniform1f(u('uNight'),night?1:0);
   gl.drawArrays(gl.TRIANGLE_STRIP,0,4);
  }};
}

// readState: {enabled, date, minute}. onStatus: '' or what to tell the person.
export function mountMapSunlight(map,L,readState,onStatus=()=>{}){
 const pane=map.createPane('sunlight');pane.style.zIndex=250;pane.style.pointerEvents='none';
 let softwareGL=null,renderer=null,cpu=false,canvas=null,worker=null,frame=0,settle=0,drawnKey='',place=null,jobId=0,busy=false,cpuPlace=null,lastDraw=0,coarse=false,ready=false;
 const tiles=new Map(),tops=new Map(),asked=new Set(),failed=new Map();
 function start(){
  canvas=L.DomUtil.create('canvas','map-sunlight leaflet-zoom-animated',pane);
  // Software WebGL takes seconds a picture and holds up the page: the worker draws there.
  try{const slow=softwareGL();if(slow)throw Error(slow);renderer=createSunlightGL(canvas);
   canvas.addEventListener('webglcontextlost',e=>{e.preventDefault();canvas.remove();renderer=null;canvas=null;drawnKey='';render()});
  }catch{cpu=true;tiles.clear();asked.clear();canvas.remove();canvas=L.DomUtil.create('canvas','map-sunlight leaflet-zoom-animated',pane)}
  worker??=new Worker(new URL('./map-sunlight-worker.mjs',import.meta.url),{type:'module'});
  worker.onmessage=({data:m})=>{
   if(m.picture){busy=false;if(m.id===jobId&&canvas){canvas.width=m.picture.w;canvas.height=m.picture.h;canvas.getContext('2d').putImageData(new ImageData(m.picture.data,m.picture.w,m.picture.h),0,0);put(cpuPlace)}return}
   asked.delete(m.key);if(m.failed)failed.set(m.key,Date.now());else{failed.delete(m.key);tiles.set(m.key,m.heights??true);tops.set(m.key,m.top)}
   drawnKey='';render();
  };
 }
 function put(p){place=p;canvas.style.width=p.view.w+'px';canvas.style.height=p.view.h+'px';L.DomUtil.setPosition(canvas,map.latLngToLayerPoint(p.corner).round())}
 function hide(text=''){if(canvas)canvas.style.display='none';drawnKey='';onStatus(text)}
 function draw(){
  frame=0;const {enabled,date,minute}=readState(),{x,y}=map.getSize();
  if(!enabled||!x||!y)return hide();
  const zoom=map.getZoom(),c=map.getCenter().wrap(),view={lat:c.lat,lon:c.lng,zoom,w:Math.round(x*(1+2*MARGIN)),h:Math.round(y*(1+2*MARGIN))},sun=sunOver(view,date,minute);
  // The sun's centre 1 deg below the horizon, refraction aside: only the very highest peaks
  // could still be lit. The whole map is as dark as shadow (the owner, 2026-12-28).
  const night=sun.geo<-1;
  if(!night&&zoom<MIN_ZOOM)return hide('地図を拡大すると日照を表示します');
  // Loaded when first needed: the page must not wait for the landscape's renderer.
  if(!softwareGL){softwareGL=()=>'';import('./gl-terrain.mjs').then(m=>{softwareGL=m.softwareGL}).catch(()=>{}).then(()=>{ready=true;render()})}
  if(!ready)return;
  if(!canvas)start();canvas.style.display='';
  const levels=night?[]:planLevels(view,sun),wanted=new Set(levels.flatMap(levelTiles)),missing=[...wanted].filter(k=>!tiles.has(k));
  for(const k of wanted)if(tiles.has(k)){const v=tiles.get(k);tiles.delete(k);tiles.set(k,v)}
  const drop=[];for(const k of tiles.keys()){if(tiles.size<=Math.max(KEEP,wanted.size))break;if(!wanted.has(k)){tiles.delete(k);tops.delete(k);drop.push(k)}}
  const ask=missing.filter(k=>!(Date.now()-failed.get(k)<30000)),fresh=ask.some(k=>!asked.has(k));
  if(fresh||drop.length)worker.postMessage({keys:fresh?ask:undefined,keep:cpu,drop:cpu?drop:undefined});
  if(fresh){asked.clear();for(const k of ask)asked.add(k)}
  const top=Math.max(0,...[...wanted].map(k=>tops.get(k)??0)),scene={view,sun,levels,top,night};
  onStatus(night?(minute<720?'日の出前':'日の入り後'):ask.length?'地形を読み込み中 '+(wanted.size-missing.length)+'/'+wanted.size:missing.length?'地形の一部を取得できません':'');
  const key=[view.lat,view.lon,zoom,view.w,view.h,night||date+'/'+minute,missing.length].join('/');
  if(key===drawnKey&&!coarse)return;
  // While the time or the map moves: half the size; full once still.
  const now=performance.now(),moving=key!==drawnKey&&now-lastDraw<150,scale=moving?.5:1;lastDraw=now;drawnKey=key;coarse=moving;
  const at={view,corner:map.containerPointToLatLng([-(view.w-x)/2,-(view.h-y)/2])};
  if(cpu&&night){jobId++;canvas.width=canvas.height=1;const g=canvas.getContext('2d');g.fillStyle=`rgba(${VEIL.map(v=>Math.round(v/VEIL_ALPHA*255))},${VEIL_ALPHA})`;g.fillRect(0,0,1,1);put(at)}
  else if(cpu){if(busy){coarse=true;clearTimeout(settle);settle=setTimeout(render,120);return}busy=true;cpuPlace=at;worker.postMessage({id:++jobId,scene,step:moving?8:3})}
  else{renderer.draw({...scene,tiles},Math.round(view.w*scale),Math.round(view.h*scale));put(at)}
  if(moving){clearTimeout(settle);settle=setTimeout(render,180)}
 }
 function render(){if(!frame)frame=requestAnimationFrame(draw)}
 // While the map zooms the last picture is stretched with it.
 const zoomanim=e=>{if(!canvas||!place)return;const s=map.getZoomScale(e.zoom,place.view.zoom);L.DomUtil.setTransform(canvas,map._latLngToNewLayerPoint(place.corner,e.zoom,e.center).round(),s)};
 map.on('zoomanim',zoomanim);map.on('move zoomend resize',render);render();
 return {render};
}
