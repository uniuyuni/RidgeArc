// Painted terrain drawn by the GPU (WebGL2) — the owner's choice (2026-12-23): fine
// directions drawn by the GPU, first without the sunlit/shaded split of the faces.
//
// The faces between neighbouring rays (rayBands/connectBands, as the 2D painter builds
// them) become triangles in azimuth/slope space with per-vertex distance and elevation
// (buildGeometry, run in terrain-paint-worker.mjs). Every frame the GPU places them for
// the view and colours each pixel: the layer's depth colour with the top-to-bottom ramp,
// cast shadows from a margin table (one row per ray, one column per distance sample),
// snow, aerial perspective, the low sun's glow, and on water the mirrored sky, the sun's
// reflection and glitter. Rays are 0.05 deg apart where the fine rays are in, 0.25 deg
// elsewhere. Display only: nothing here is analysed or stored.
import {rayBands,connectBands,sliceSlope} from './vector-terrain.mjs';

const DEG=Math.PI/180;
export const GL_STRIDE=8;           // az, slope, distance, elevation, shadow row, pair az, kind, colour distance
export const SHADOW_COLS=1035;      // distance samples of the terrain rays
export const FINE=.05,FINE_N=7200;  // fine ray spacing (deg) and count all round

// A growable Float32Array.
function sink(){let a=new Float32Array(1<<20),n=0;return {push(...v){if(n+v.length>a.length){const b=new Float32Array(a.length*2);b.set(a);a=b}for(const x of v)a[n++]=x},done:()=>a.slice(0,n)}}

// Triangles between rays from..to-1 and their right neighbours. ray(i): the surface of
// ray i; az(i): its azimuth; row(i): its row in the shadow table.
function buildPairs(out,ray,az,row,from,to,eye,fine=false){
 let left=rayBands(ray(from),eye);
 for(let i=from;i<to;i++){
  const right=rayBands(ray(i+1),eye),aL=az(i),aR=az(i+1),rL=row(i),rR=row(i+1);
  for(const poly of connectBands(left,right,aL,aR)){
   const kind=poly.kind==='water'?1:0,L=poly.left,R=poly.right,bk=+poly.key.split(':')[1],rep=2*1.65**(bk+.5);
   // Colour by a distance halfway (on a log scale) between the point's own and its layer's:
   // neighbouring rays then differ little (no vertical streaks), and the layer still
   // darkens and lightens with the terrain within it.
   const cd=d=>Math.sqrt(Math.max(1,d)*rep);
   let NS=1;
   // Values at height fraction t of an interval: slope, distance, elevation.
   const at=(iv,t)=>{const e=iv.hi-iv.lo,c=iv.hi-e*t,q=iv.parts?sliceSlope(iv.parts,c-e/(2*NS),c+e/(2*NS)):null;return [c,q?.dist??iv.distance,q?.elev??iv.slope?.elev??NaN]};
   if(L&&R){
    // Slices up the face, so distance (shadows, depth colour) and elevation (snow)
    // follow the terrain within it.
    // (The 0.25 deg rays, away from the view, are not sliced: fewer vertices.)
    const hA=Math.max(Math.atan(L.hi)-Math.atan(L.lo),Math.atan(R.hi)-Math.atan(R.lo))/DEG;NS=fine?Math.max(1,Math.min(8,Math.ceil(hA/.15))):1;
    for(let j=0;j<NS;j++){
     const a0=at(L,j/NS),a1=at(L,(j+1)/NS),b0=at(R,j/NS),b1=at(R,(j+1)/NS);
     const v=[[aL,a0,rL],[aR,b0,rR],[aR,b1,rR],[aL,a1,rL]];
     for(const k of [0,1,2,0,2,3]){const [x,q,r]=v[k];out.push(x,q[0],q[1],q[2],r,aL,kind,cd(q[1]))}
    }
   }else{
    // Seen on one ray only: closes at the midpoint, land as a wedge, water as a block.
    const iv=L??R,isL=!!L,ax=isL?aL:aR,mid=(aL+aR)/2,r=isL?rL:rR,top=at(iv,0),bot=at(iv,1);
    // Between fine rays a land interval missing on the next ray (one ray's gap, or a
    // layer's end) is carried across the whole step as a block: two wedges meeting at the
    // midpoint would leave a V-shaped hole down to the neutral fill.
    const ox=fine?(isL?aR:aL):mid;
    const pts=kind||fine?[[ax,top],[ox,top],[ox,bot],[ax,bot]]:isL?[[ax,top],[mid,bot],[ax,bot]]:[[mid,bot],[ax,top],[ax,bot]];
    for(const k of pts.length===4?[0,1,2,0,2,3]:[0,1,2]){const [x,q]=pts[k];out.push(x,q[0],q[1],q[2],r,aL,kind,cd(q[1]))}
   }
  }
  left=right;
 }
}
// Geometry for the 0.25 deg rays all round (surfaces, N of them) with the fine rays
// where they are in: fine: Map(k -> surface) of fine ray indices (k*FINE degrees, k in
// 0..FINE_N-1). Runs of consecutive fine rays replace the 0.25 deg pairs they cover.
export function buildGeometry(surfaces,fine,eye){
 const t0=performance.now(),out=sink(),N=surfaces.length,step=360/N,r=FINE_N/N,mod=(i,n)=>((i%n)+n)%n;
 // Fine runs, each from a 0.25 deg ray to a 0.25 deg ray.
 const has=k=>fine?.has(mod(k,FINE_N)),runs=[];
 if(fine?.size){
  for(let i=0;i<N;i++){
   const k=i*r;if(!has(k))continue;
   let j=i;while(j-i<N&&[...Array(r)].every((_,u)=>has((j*r)+u+1)))j++;
   if(j>i){runs.push([i,j]);i=j-1}
  }
 }
 const covered=new Uint8Array(N);for(const [a,b] of runs)for(let i=a;i<b;i++)covered[mod(i,N)]=1;
 const coarse=i=>surfaces[mod(i,N)];
 // 0.25 deg pairs not covered by a fine run.
 for(let i=0;i<N;){if(covered[i]){i++;continue}let j=i;while(j<N&&!covered[j])j++;buildPairs(out,coarse,i2=>i2*step,i2=>mod(i2,N),i,j,eye);i=j}
 for(const [a,b] of runs){const k0=a*r,k1=b*r;buildPairs(out,k=>fine.get(mod(k,FINE_N)),k=>k*FINE,k=>N+mod(k,FINE_N),k0,k1,eye,true)}
 return {data:out.done(),runs,ms:performance.now()-t0};
}

const VS=`#version 300 es
precision highp float;
in float aAz;in float aS;in float aDist;in float aElev;in float aRow;in float aPair;in float aKind;in float aCD;
uniform float uViewAz,uPitchY,uScale,uW,uH;
out float vDist;out float vElev;out float vRow;out float vKind;out float vAz;out float vCD;
const float DEG=0.017453292519943295;
void main(){
 float k=floor((aPair-uViewAz)/360.0+0.5);
 float x=uW*0.5+(aAz-uViewAz-360.0*k)*uScale;
 float y=uH*0.5+(uPitchY-asinh(aS)/DEG)*uScale;
 float z=clamp(log(max(aDist,1.0))/log(200000.0),0.0,1.0);
 gl_Position=vec4(x/uW*2.0-1.0,1.0-y/uH*2.0,z*2.0-1.0,1.0);
 vDist=aDist;vElev=aElev;vRow=aRow;vKind=aKind;vAz=aAz-360.0*k;vCD=aCD;
}`;
const FS=`#version 300 es
precision highp float;
in float vDist;in float vElev;in float vRow;in float vKind;in float vAz;in float vCD;
uniform sampler2D uLut;uniform sampler2D uHaze;uniform sampler2D uShadow;uniform sampler2D uSky;
uniform float uDebug,uDLo,uDHi,uYTop,uSpan,uH,uW,uDusk,uSnowLine,uGs,uSunX,uSunY,uDegree,uShadowOn,uRows,uHorizonY,uSunAlt,uSunLit;
uniform vec3 uDark,uGlow,uDeep,uLight;
out vec4 o;
const float DEG=0.017453292519943295;
float distIndex(float d){
 if(d<=800.0)return (d-2.0)/2.0;
 if(d<=1000.0)return 399.0+(d-800.0)/5.0;
 if(d<=2000.0)return 439.0+(d-1000.0)/10.0;
 if(d<=8000.0)return 539.0+(d-2000.0)/40.0;
 return 689.0+(d-7985.0)/180.0;
}
void main(){
 float t=clamp(log(max(vCD,1.0)/uDLo)/log(uDHi/uDLo),0.0,1.0),D=t;
 float px=gl_FragCoord.x,py=uH-gl_FragCoord.y;
 vec3 hz=texture(uHaze,vec2(mod(vAz,360.0)/360.0,0.5)).rgb*255.0;
 vec3 c;
 if(vKind>0.5){
  // Water: the sky above it, darker and bluer near; then the mirrored sky, the sun's
  // reflection and glitter (painterly.mjs drawReflection / drawGlitter).
  c=mix(uDeep,hz,clamp(0.55+0.4*(1.0-exp(-vDist/3000.0)),0.0,1.0))*uDusk;
  if(py>uHorizonY){
   vec3 sky=texture(uSky,vec2(px/uW,clamp(2.0*uHorizonY-py,0.0,uH)/uH)).rgb*255.0;
   vec3 refl=sky;
   if(uSunLit>0.5){float my=2.0*uHorizonY-uSunY,r=1.6*uDegree,q=1.0-clamp(length(vec2(px-uSunX,py-my))/r,0.0,1.0);refl=mix(refl,uLight,0.9*q);}
   c=mix(c,refl,0.35);
   if(uSunLit>0.5){float g=1.0-clamp(abs(px-uSunX)/(2.2*uDegree),0.0,1.0);vec3 gl=uLight/255.0*0.75*g;c=255.0*(1.0-(1.0-c/255.0)*(1.0-gl));}
  }
 }else{
  vec3 top=texture(uLut,vec2(D,1.0/6.0)).rgb*255.0,bot=texture(uLut,vec2(D,0.5)).rgb*255.0,snow=texture(uLut,vec2(D,5.0/6.0)).rgb*255.0;
  float k=clamp(1.0-(py-uYTop)/uSpan,0.0,1.0);
  c=mix(bot,top,k);
  if(vElev-uSnowLine>0.0)c=snow*(0.82+0.18*k);
  // Cast shadow: the terrain toward the sun rises above this point (margin > 0); the
  // edge is the projected ridge, antialiased over one pixel.
  if(uShadowOn>0.5){
   float m=texture(uShadow,vec2((distIndex(vDist)+0.5)/1035.0,(vRow+0.5)/uRows)).r;
   // the edge spread over the sun's disk (0.53 deg), no rounding blur
   if(m==m&&m>-4.0){float sh=smoothstep(-0.27,0.27,m);
    if(sh>0.0){float sd=sh*(1.0-0.6*D*D),f=1.0-0.3*sd;c=(c*f)*(1.0-0.14*sd)+uDark*0.14*sd;}}
  }
  float vt=clamp(0.12*D*D*D,0.0,0.12)*max(0.25,uDusk);c+=(hz-c)*vt;
  if(uGs>0.0){float dx=(px-uSunX)/uDegree,dy=(py-uSunY)/uDegree,q=uGs*exp(-(dx*dx+2.2*dy*dy)/200.0)*D*D;if(q>0.004)c+=(uGlow-c)*q;}
 }
 if(uDebug>0.5){float m=texture(uShadow,vec2((distIndex(vDist)+0.5)/1035.0,(vRow+0.5)/uRows)).r;c=m>0.0?vec3(255.0,60.0,60.0):vec3(60.0,60.0,255.0);c*=0.5+0.5*clamp(abs(m)/2.0,0.0,1.0);if(uDebug>1.5)c=vec3(fract(vRow/5.0)*255.0,fract(distIndex(vDist)/10.0)*255.0,0.0);}
 o=vec4(c/255.0,1.0);
}`;

// Cast shadows, worked out by the GPU into the margin table (one texel per ray and
// distance sample): from the receiving point, along the sun's azimuth, the highest
// angle of the terrain (heights from three levels around the point: ±5 km at ~10 m,
// ±20 km at ~40 m, ±80 km at ~160 m, bilinear), with the earth's curvature, as the
// 2D painter's margins (terrain-shadow.mjs) but on the DEM itself rather than the
// 0.25 deg rays. Out: degrees the terrain rises above the sun (-5: nothing).
const QVS=`#version 300 es
in vec2 aQ;void main(){gl_Position=vec4(aQ,0.0,1.0);}`;
const SFS=`#version 300 es
precision highp float;
uniform sampler2D uH0,uH1,uH2;uniform vec3 uHalf;uniform float uN,uSunAz,uSunAlt,uTop;
out vec4 o;
const float DEG=0.017453292519943295,R=6371000.0;
float lvl(sampler2D t,float hs,vec2 p){return texture(t,vec2((p.x+hs)/(2.0*hs),(hs-p.y)/(2.0*hs))).r;}
float hAt(vec2 p){float m=max(abs(p.x),abs(p.y));if(m<uHalf.x*0.995)return lvl(uH0,uHalf.x,p);if(m<uHalf.y*0.995)return lvl(uH1,uHalf.y,p);if(m<uHalf.z*0.995)return lvl(uH2,uHalf.z,p);return -1e4;}
void main(){
 float c=floor(gl_FragCoord.x),row=floor(gl_FragCoord.y);
 float d=c<400.0?2.0+2.0*c:c<440.0?805.0+5.0*(c-400.0):c<540.0?1010.0+10.0*(c-440.0):c<690.0?2025.0+40.0*(c-540.0):8080.0+180.0*(c-690.0);
 float az=(row<uN?row*360.0/uN:(row-uN)*0.05)*DEG;
 vec2 p=vec2(sin(az),cos(az))*d,s=vec2(sin(uSunAz*DEG),cos(uSunAz*DEG));
 float e=hAt(p),tanSun=tan(uSunAlt*DEG),best=-1e9;
 for(float t=300.0;t<160000.0;t*=1.06){
  if((uTop-e)/t-t/(2.0*R)<max(tanSun,best))break;
  float h=hAt(p+s*t);if(h<-9000.0)break;
  best=max(best,(h-e)/t-t/(2.0*R));
  if(best>tanSun+0.02)break;
 }
 o=vec4(best<-1e8?-5.0:atan(best)/DEG-uSunAlt,0.0,0.0,1.0);
}`;

// The renderer on the page. null when WebGL2 is missing.
export function createGLTerrain(){
 const canvas=document.createElement('canvas');
 const gl=canvas.getContext('webgl2',{premultipliedAlpha:true,antialias:true,alpha:true,preserveDrawingBuffer:false});
 if(!gl)return null;
 const sh=(type,src)=>{const s=gl.createShader(type);gl.shaderSource(s,src);gl.compileShader(s);if(!gl.getShaderParameter(s,gl.COMPILE_STATUS))throw Error(gl.getShaderInfoLog(s));return s};
 const prog=gl.createProgram();gl.attachShader(prog,sh(gl.VERTEX_SHADER,VS));gl.attachShader(prog,sh(gl.FRAGMENT_SHADER,FS));gl.linkProgram(prog);
 if(!gl.getProgramParameter(prog,gl.LINK_STATUS))throw Error(gl.getProgramInfoLog(prog));
 const U={},u=n=>U[n]??=gl.getUniformLocation(prog,n),vao=gl.createVertexArray(),buf=gl.createBuffer();
 const cbf=gl.getExtension('EXT_color_buffer_float');
 const sprog=gl.createProgram();gl.attachShader(sprog,sh(gl.VERTEX_SHADER,QVS));gl.attachShader(sprog,sh(gl.FRAGMENT_SHADER,SFS));gl.linkProgram(sprog);
 if(!gl.getProgramParameter(sprog,gl.LINK_STATUS))throw Error(gl.getProgramInfoLog(sprog));
 const SU={},su=n=>SU[n]??=gl.getUniformLocation(sprog,n),qvao=gl.createVertexArray(),qbuf=gl.createBuffer(),fb=gl.createFramebuffer();
 gl.bindVertexArray(qvao);gl.bindBuffer(gl.ARRAY_BUFFER,qbuf);gl.bufferData(gl.ARRAY_BUFFER,new Float32Array([-1,-1,1,-1,-1,1,1,1]),gl.STATIC_DRAW);
 {const l=gl.getAttribLocation(sprog,'aQ');gl.enableVertexAttribArray(l);gl.vertexAttribPointer(l,2,gl.FLOAT,false,0,0)}
 gl.bindVertexArray(vao);gl.bindBuffer(gl.ARRAY_BUFFER,buf);
 gl.bindVertexArray(vao);gl.bindBuffer(gl.ARRAY_BUFFER,buf);
 ['aAz','aS','aDist','aElev','aRow','aPair','aKind','aCD'].forEach((n,i)=>{const l=gl.getAttribLocation(prog,n);if(l<0)return;gl.enableVertexAttribArray(l);gl.vertexAttribPointer(l,1,gl.FLOAT,false,GL_STRIDE*4,i*4)});
 const tex=filter=>{const t=gl.createTexture();gl.bindTexture(gl.TEXTURE_2D,t);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,filter);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,filter);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE);return t};
 const lutT=tex(gl.LINEAR),hazeT=tex(gl.LINEAR),shadowT=tex(gl.LINEAR),skyT=tex(gl.LINEAR),hT=[tex(gl.LINEAR),tex(gl.LINEAR),tex(gl.LINEAR)];let hm=null;
 let count=0,rows=1;
 const lut=new Uint8Array(256*3*4),haze=new Uint8Array(3600*4);let lutKey='',hazeKey='';
 return {
  canvas,
  setGeometry(data){gl.bindBuffer(gl.ARRAY_BUFFER,buf);gl.bufferData(gl.ARRAY_BUFFER,data,gl.STATIC_DRAW);count=data.length/GL_STRIDE},
  // The shadow table: nRows rows (rays) of SHADOW_COLS margins (deg, NaN unknown).
  resetShadow(nRows){rows=nRows;gl.bindTexture(gl.TEXTURE_2D,shadowT);gl.texImage2D(gl.TEXTURE_2D,0,gl.R16F,SHADOW_COLS,nRows,0,gl.RED,gl.FLOAT,new Float32Array(SHADOW_COLS*nRows).fill(-5))},
  // Unknown margins as no shadow (-5): a NaN would spread over its neighbours in the
  // filtered lookup and cut straight edges.
  // The heights around the point (three levels, Float32Array n x n each, row 0 north).
  setHeights(m){hm=m;m.levels.forEach((a,i)=>{gl.bindTexture(gl.TEXTURE_2D,hT[i]);gl.texImage2D(gl.TEXTURE_2D,0,gl.R16F,m.n,m.n,0,gl.RED,gl.FLOAT,a)})},
  hasHeights:()=>!!hm,canShadow:()=>!!cbf,
  // Cast shadows for table rows r0..r1-1 for the sun (az, alt in degrees).
  shadowRows(r0,r1,sunAz,sunAlt,nCoarse){
   if(!hm||!cbf||r1<=r0)return;
   gl.bindFramebuffer(gl.FRAMEBUFFER,fb);gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.COLOR_ATTACHMENT0,gl.TEXTURE_2D,shadowT,0);
   gl.viewport(0,0,SHADOW_COLS,rows);gl.enable(gl.SCISSOR_TEST);gl.scissor(0,r0,SHADOW_COLS,r1-r0);gl.disable(gl.DEPTH_TEST);
   gl.useProgram(sprog);gl.bindVertexArray(qvao);
   hT.forEach((t,i)=>{gl.activeTexture(gl.TEXTURE0+i);gl.bindTexture(gl.TEXTURE_2D,t);gl.uniform1i(su('uH'+i),i)});
   gl.uniform3f(su('uHalf'),hm.halves[0],hm.halves[1],hm.halves[2]);gl.uniform1f(su('uN'),nCoarse);gl.uniform1f(su('uSunAz'),sunAz);gl.uniform1f(su('uSunAlt'),sunAlt);gl.uniform1f(su('uTop'),hm.top);
   gl.drawArrays(gl.TRIANGLE_STRIP,0,4);
   gl.disable(gl.SCISSOR_TEST);gl.bindFramebuffer(gl.FRAMEBUFFER,null);gl.bindVertexArray(vao);
  },
  setShadowRows(row0,margins){margins=margins.map(v=>Number.isFinite(v)?v:-5);gl.bindTexture(gl.TEXTURE_2D,shadowT);gl.texSubImage2D(gl.TEXTURE_2D,0,0,row0,SHADOW_COLS,margins.length/SHADOW_COLS,gl.RED,gl.FLOAT,margins)},
  draw(p){
   const W=Math.round(p.w*p.dpr),H=Math.round(p.h*p.dpr);if(canvas.width!==W||canvas.height!==H){canvas.width=W;canvas.height=H}
   gl.viewport(0,0,W,H);gl.clearColor(0,0,0,0);gl.clear(gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT);
   gl.enable(gl.DEPTH_TEST);gl.depthFunc(gl.LEQUAL);gl.useProgram(prog);gl.bindVertexArray(vao);
   const pa=p.paint,scale=W/p.view.fov;
   // Colours by depth (top, bottom, snow) and the veil colour by azimuth: uploaded only
   // when the light changes.
   if(p.lutKey!==lutKey){lutKey=p.lutKey;for(let k=0;k<256;k++){const T=pa.tone(k/255);[T.top,T.bottom,T.snow].forEach((c,r)=>{const o=(r*256+k)*4;lut[o]=Math.min(255,c[0]);lut[o+1]=Math.min(255,c[1]);lut[o+2]=Math.min(255,c[2]);lut[o+3]=255})}gl.bindTexture(gl.TEXTURE_2D,lutT);gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,256,3,0,gl.RGBA,gl.UNSIGNED_BYTE,lut)}
   if(p.hazeKey!==hazeKey){hazeKey=p.hazeKey;for(let k=0;k<3600;k++){const c=pa.veilColor(k/10);haze[k*4]=c[0];haze[k*4+1]=c[1];haze[k*4+2]=c[2];haze[k*4+3]=255}gl.bindTexture(gl.TEXTURE_2D,hazeT);gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,3600,1,0,gl.RGBA,gl.UNSIGNED_BYTE,haze)}
   if(p.sky){gl.bindTexture(gl.TEXTURE_2D,skyT);gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,gl.RGBA,gl.UNSIGNED_BYTE,p.sky)}
   [[lutT,'uLut'],[hazeT,'uHaze'],[shadowT,'uShadow'],[skyT,'uSky']].forEach(([t,n],i)=>{gl.activeTexture(gl.TEXTURE0+i);gl.bindTexture(gl.TEXTURE_2D,t);gl.uniform1i(u(n),i)});
   const f=(n,v)=>gl.uniform1f(u(n),v),v3=(n,v)=>gl.uniform3f(u(n),v[0],v[1],v[2]);
   f('uViewAz',p.view.az);f('uPitchY',Math.asinh(Math.tan(p.view.pitch*DEG))/DEG);f('uScale',scale);f('uW',W);f('uH',H);f('uRows',rows);
   f('uDLo',p.dLo);f('uDHi',p.dHi);f('uYTop',p.yTop*p.dpr);f('uSpan',Math.max(1,H-p.yTop*p.dpr));
   f('uDusk',p.dusk);f('uDebug',p.debug||0);f('uSnowLine',Number.isFinite(pa.snowLine)?pa.snowLine:1e9);f('uGs',pa.glowStrength);
   f('uSunX',p.sunX*p.dpr);f('uSunY',p.sunY*p.dpr);f('uDegree',scale);f('uShadowOn',p.shadowOn?1:0);f('uHorizonY',p.horizonY*p.dpr);
   f('uSunAlt',pa.sun.alt);f('uSunLit',pa.sun.alt>-1&&pa.light.some(v=>v>20)?1:0);
   v3('uDark',pa.style.cool);v3('uGlow',pa.light.map(v=>Math.max(v,1)));v3('uDeep',[38,58,78]);v3('uLight',pa.light);
   gl.drawArrays(gl.TRIANGLES,0,count);
   return canvas;
  },
  lost:()=>gl.isContextLost()
 };
}
