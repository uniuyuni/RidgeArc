// Painted terrain drawn by the GPU (WebGL2) — the owner's choice (2026-12-23); for now
// only with ?gl=1.
//
// The terrain is one continuous surface: a grid of rays (azimuth) by distance samples,
// with each ray's heights as the terrain worker samples them (a height table on the GPU,
// one row per ray, one column per distance). The GPU places every grid vertex for the
// view (azimuth, angle above the horizon with the earth's curvature) and the depth test
// keeps the nearest terrain in front, so nothing is matched between neighbouring rays
// and no face can be joined to the wrong one. Rays are 0.05 deg apart where the fine
// rays are in, 0.25 deg elsewhere. Each pixel is coloured with the depth colour of its
// distance group and the top-to-bottom ramp, snow, aerial perspective, the low sun's
// glow, cast shadows (trial) and on water the mirrored sky, the sun's reflection and
// glitter. Display only: nothing here is analysed or stored.

const DEG=Math.PI/180;
export const SHADOW_COLS=1435;      // distance samples of the terrain rays (to 342.4 km)
export const FINE=.05,FINE_N=7200;  // fine ray spacing (deg) and count all round

// One strip per pair of neighbouring rays (instance), two vertices per distance sample
// (gl_VertexID). Rays: idx = uIdx0 + instance (+1 for the right one), table row
// uBase + idx mod uCount, azimuth uAz0 + (idx - uIdx0) * uStep (unwrapped near the view).
const VS=`#version 300 es
precision highp float;
precision highp sampler2D;
uniform sampler2D uHeights;
uniform float uViewAz,uPitchY,uScale,uW,uH,uEye,uStep,uAz0,uShadeOn,uSunAz,uSunAlt,uSnowOn;
uniform int uBase,uCount,uIdx0,uIdxEnd,uCoarseN;uniform float uDay;
out float vRock;out float vDist;out float vElev;out float vRow;out float vKind;out float vAz;out float vShade;out float vSnowAdj;
const float DEG=0.017453292519943295,R=6371000.0;
float distAt(int c){float x=float(c);return c<400?2.0+2.0*x:c<440?805.0+5.0*(x-400.0):c<540?1010.0+10.0*(x-440.0):c<690?2025.0+40.0*(x-540.0):c<1035?8080.0+180.0*(x-690.0):c<1195?70500.0+500.0*(x-1035.0):150800.0+800.0*(x-1195.0);}
float stepAt(int c){return c<400?2.0:c<440?5.0:c<540?10.0:c<690?40.0:c<1035?180.0:c<1195?500.0:800.0;}
int rowOf(int idx){return uBase+((idx%uCount)+uCount)%uCount;}
// Mapped water (or no height) within 72 m to one side, across the line of sight.
bool waterBeside(int c,int idx,int st){for(int k=1;k<=6;k++){float h=texelFetch(uHeights,ivec2(c,rowOf(idx+k*st)),0).r;if(!(h>-9000.0))return true;}return false;}
float hAt(int c,int row){float h=texelFetch(uHeights,ivec2(c,row),0).r;return h==h&&h>-9000.0?h:0.0;}
void main(){
 int c=gl_VertexID>>1,side=gl_VertexID&1,idx=uIdx0+gl_InstanceID+side,row=rowOf(idx);
 // The first and last ray of a run of fine rays are the 0.25 deg rays there: the run meets
 // the 0.25 deg strips beside it on the same vertices (no wall or crack at the seam).
 if(uBase>0&&(idx==uIdx0||idx==uIdxEnd))row=((idx/5)%uCoarseN+uCoarseN)%uCoarseN;
 float d=distAt(c),h=texelFetch(uHeights,ivec2(c,row),0).r,az=uAz0+float(gl_InstanceID+side)*uStep;
 float water=h==h&&h>-9000.0?0.0:1.0;if(water>0.5)h=0.0;
 float s=(h-uEye-d*d/(2.0*R))/d;
 float x=uW*0.5+(az-uViewAz)*uScale,y=uH*0.5+(uPitchY-asinh(s)/DEG)*uScale;
 float z=clamp(log(max(d,1.0))/log(400000.0),0.0,1.0);
 gl_Position=vec4(x/uW*2.0-1.0,1.0-y/uH*2.0,z*2.0-1.0,1.0);
 vDist=d;vElev=h;vRow=float(row);vKind=water;vAz=az;vShade=0.0;vSnowAdj=0.0;vRock=0.0;
 // A small rock in the sea (water close by on both sides): rock-coloured by day, not green.
 if(uDay>0.0&&water<0.5&&d<8000.0&&h<60.0){int st=max(1,int(12.0/(d*uStep*DEG)));if(waterBeside(c,idx,st)&&waterBeside(c,idx,-st))vRock=1.0;}
 if((uShadeOn>0.5||uSnowOn>0.5)&&water<0.5){
  // The face's slope east and north, from the heights around this point over a width
  // that grows with the distance (no noise of single samples or rays), so the light
  // belongs to the place, not to the direction it is seen from.
  float S=max(40.0,0.012*d),lat=d*uStep*DEG;
  int m=int(clamp(floor(S/stepAt(c)+0.5),1.0,8.0)),L=int(clamp(floor(S/lat+0.5),1.0,6.0));
  int c0=max(c-m,0),c1=min(c+m,1434);
  float gr=(hAt(c1,row)-hAt(c0,row))/(distAt(c1)-distAt(c0));
  float gl=(hAt(c,rowOf(idx+L))-hAt(c,rowOf(idx-L)))/(2.0*float(L)*lat);
  float a=az*DEG;vec2 g=gr*vec2(sin(a),cos(a))+gl*vec2(cos(a),-sin(a));
  vec3 n=normalize(vec3(-g,1.0)),sun=vec3(cos(uSunAlt*DEG)*sin(uSunAz*DEG),cos(uSunAlt*DEG)*cos(uSunAz*DEG),sin(uSunAlt*DEG));
  vShade=clamp(dot(n,sun)-sun.z,-0.6,0.6);
  // the snow line here, relative to the month's: lower in gullies (below the mean of the
  // heights around), higher on spurs; lower on slopes turned north; higher on steep ones
  float lap=hAt(c,row)-0.25*(hAt(c1,row)+hAt(c0,row)+hAt(c,rowOf(idx+L))+hAt(c,rowOf(idx-L)));
  float sl=length(g),north=sl>1e-4?-g.y/sl:0.0;
  vSnowAdj=4.0*clamp(lap,-60.0,60.0)-200.0*north*min(1.0,sl/0.3)+400.0*smoothstep(0.6,1.2,sl);
  // (far off, a step is hundreds of metres: the line follows the height alone, no teeth)
  vSnowAdj*=1.0-smoothstep(40000.0,90000.0,d);
 }
}`;
const FS=`#version 300 es
precision highp float;
precision highp sampler2D;
in float vRock;in float vDist;in float vElev;in float vRow;in float vKind;in float vAz;in float vShade;in float vSnowAdj;
uniform sampler2D uU0,uU1,uU2;uniform vec3 uUHalf,uUN,uUHave,uUFade;uniform vec2 uUOff0,uUOff1,uUOff2;uniform float uCrisp,uSunAz,uUnits;

uniform sampler2D uLut;uniform sampler2D uHaze;uniform sampler2D uShadow;uniform sampler2D uSky;
uniform float uShadeK,uDebug,uDLo,uDHi,uYTop,uSpan,uH,uW,uDusk,uSnowLine,uGs,uSunX,uSunY,uDegree,uShadowOn,uRows,uHorizonY,uSunAlt,uSunLit;
uniform float uDay;uniform vec3 uRock;uniform vec3 uDark,uGlow,uDeep,uLight;
const float DEG_=0.017453292519943295;
// The face under uv: of the four cells around it, the bilinear weights of cells with the
// same face (same mean slope) added up; g1 the heaviest face, g2 the next, d half their
// difference (0 on the edge between them). Faces are never blended.
void faceAt(sampler2D t,float n,vec2 uv,out vec2 g1,out vec2 g2,out float d){
 // 3 x 3 cells around, Gaussian weights (0.75 cell): the edge is the smoothed outline of
 // the cells, not their steps
 vec2 f=uv*n,c=floor(f);
 vec2 v[9];float w[9],tw=0.0;
 for(int k=0;k<9;k++){vec2 o=vec2(float(k%3-1),float(k/3-1)),q=c+o;v[k]=texelFetch(t,ivec2(clamp(q,0.0,n-1.0)),0).rg;vec2 p=q+0.5-f;w[k]=exp(-dot(p,p)/(2.0*0.75*0.75));tw+=w[k];}
 float s[9];for(int k=0;k<9;k++){s[k]=0.0;for(int j=0;j<9;j++)if(all(lessThan(abs(v[j]-v[k]),vec2(1e-4))))s[k]+=w[j];}
 int b=0;for(int k=1;k<9;k++)if(s[k]>s[b])b=k;
 int cc=-1;for(int k=0;k<9;k++)if(any(greaterThanEqual(abs(v[k]-v[b]),vec2(1e-4)))&&(cc<0||s[k]>s[cc]))cc=k;
 g1=v[b];g2=cc<0?v[b]:v[cc];d=cc<0?1.0:0.5*(s[b]-s[cc])/tw;
}
// How squarely the sun meets a face (cosine), and the light and shade made of it.
float faceSun(vec2 g){return dot(normalize(vec3(-g,1.0)),vec3(cos(uSunAlt*DEG_)*sin(uSunAz*DEG_),cos(uSunAlt*DEG_)*cos(uSunAz*DEG_),sin(uSunAlt*DEG_)));}
float faceShade(vec2 g){return clamp(1.6*(faceSun(g)-sin(uSunAlt*DEG_)),-0.6,0.6);}
out vec4 o;
const float DEG=0.017453292519943295;
float distIndex(float d){
 if(d<=800.0)return (d-2.0)/2.0;
 if(d<=1000.0)return 399.0+(d-800.0)/5.0;
 if(d<=2000.0)return 439.0+(d-1000.0)/10.0;
 if(d<=8000.0)return 539.0+(d-2000.0)/40.0;
 if(d<=70000.0)return 689.0+(d-7985.0)/180.0;
 if(d<=150000.0)return 1034.0+(d-70000.0)/500.0;
 return 1194.0+(d-150000.0)/800.0;
}
void main(){
 // depth colour: halfway (log) between the point's distance and its distance group's
 // (2*1.65^k .. 2*1.65^(k+1), as the 2D painter's layers)
 float bk=floor(log(max(2.0,vDist)/2.0)/log(1.65)),cd=sqrt(max(1.0,vDist)*2.0*pow(1.65,bk+0.5));
 float t=clamp(log(cd/uDLo)/log(uDHi/uDLo),0.0,1.0),D=t;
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
  if(uDay>0.0)c=mix(c,uRock*mix(0.78,1.06,k),uDay*smoothstep(0.4,0.6,vRock));
  // the face (slope unit) under the point once the faces are in: the level covering it
  // (the finest), switched over a narrow band; g1 the face, g2 the next one, d > 0 inside
  vec2 g1=vec2(0.0),g2=vec2(0.0);float d=-1.0;
  // (each level centred on its own point on the map: uUOff* is this point from it)
  bool covered=false;float lf=1.0;
  if(uUnits>0.5){float a=vAz*DEG;vec2 w=vec2(sin(a),cos(a))*vDist;vec3 hs=uUHalf;
   vec2 w0=w+uUOff0,w1=w+uUOff1,w2=w+uUOff2;
   float m0=max(abs(w0.x),abs(w0.y)),m1=max(abs(w1.x),abs(w1.y)),m2=max(abs(w2.x),abs(w2.y));
   if(uUHave.x>0.5&&m0<0.9*hs.x){faceAt(uU0,uUN.x,vec2((w0.x+hs.x)/(2.0*hs.x),(hs.x-w0.y)/(2.0*hs.x)),g1,g2,d);covered=true;lf=uUFade.x;}
   else if(uUHave.y>0.5&&m1<0.9*hs.y){faceAt(uU1,uUN.y,vec2((w1.x+hs.y)/(2.0*hs.y),(hs.y-w1.y)/(2.0*hs.y)),g1,g2,d);covered=true;lf=uUFade.y;}
   else if(uUHave.z>0.5&&m2<0.95*hs.z){faceAt(uU2,uUN.z,vec2((w2.x+hs.z)/(2.0*hs.z),(hs.z-w2.y)/(2.0*hs.z)),g1,g2,d);covered=true;lf=uUFade.z;}}
  // the edge between the two faces antialiased over about one screen pixel
  float de=max(fwidth(d),1e-4),fk=d>=0.0?0.5+0.5*smoothstep(-de,de,d):1.0,ee=max(fwidth(vElev),0.5);
  // snow above the month's snow line, lower on faces turned north, less on steep faces
  // (per face, so its edge follows the ridges and is fixed on the map); a little whiter
  // (before sunrise and after sunset snow is just a little lighter and cooler than the rock)
  if(uSnowLine<1e8){vec3 sc=mix(min(c*1.1+vec3(3.0,5.0,9.0),vec3(255.0)),min(mix(max(snow*(0.82+0.18*k),c*1.15),uLight,0.25),vec3(255.0)),uSunLit);
   float t=vElev-(uSnowLine+vSnowAdj),te=max(fwidth(t),0.5),sn=smoothstep(-te,te,t);
   c=mix(c,sc,sn);}
  // the face toward or away from the sun: gentle, weaker far away
  if(uShadeK>0.0){float sh=vShade;
   // crisp: the face's light; until its faces are in, no light and shade at all (the
   // smooth shading in its place would look like a flat sheet)
   // (a level just in fades in over 0.2 s)
   if(uCrisp>0.5)sh=covered?lf*mix(faceShade(g2),faceShade(g1),fk):0.0;
   float f=uShadeK*sh*(1.0-(uCrisp>0.5?0.35:0.7)*D);c*=1.0+f;}
  // Cast shadow: the terrain toward the sun rises above this point (margin > 0); the
  // edge is the projected ridge, antialiased over one pixel.
  // A shadow takes away only the light the face would get: next to none where the sun
  // grazes it or is behind it. Full strength there would show every bump as a patch.
  if(uShadowOn>0.0){
   float lit=covered?mix(faceSun(g2),faceSun(g1),fk):sin(uSunAlt*DEG_);
   float m=texture(uShadow,vec2((distIndex(vDist)+0.5)/1435.0,(vRow+0.5)/uRows)).r;
   // the edge spread over the sun's disk (0.53 deg), no rounding blur
   if(m==m&&m>-4.0){float sh=smoothstep(-0.27,0.27,m);
    if(sh>0.0){float sd=uShadowOn*smoothstep(0.0,0.35,lit)*sh*(1.0-0.6*D*D),f=1.0-0.3*sd;c=(c*f)*(1.0-0.14*sd)+uDark*0.14*sd;}}
  }
  float vt=clamp(0.12*D*D*D,0.0,0.12)*max(0.25,uDusk);c+=(hz-c)*vt;
  if(uGs>0.0){float dx=(px-uSunX)/uDegree,dy=(py-uSunY)/uDegree,q=uGs*exp(-(dx*dx+2.2*dy*dy)/200.0)*D*D;if(q>0.004)c+=(uGlow-c)*q;}
 }
 if(uDebug>0.5&&uDebug<2.5){float m=texture(uShadow,vec2((distIndex(vDist)+0.5)/1435.0,(vRow+0.5)/uRows)).r;c=m>0.0?vec3(255.0,60.0,60.0):vec3(60.0,60.0,255.0);c*=0.5+0.5*clamp(abs(m)/2.0,0.0,1.0);if(uDebug>1.5)c=vec3(fract(vRow/5.0)*255.0,fract(distIndex(vDist)/10.0)*255.0,0.0);}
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
const float DEG=0.017453292519943295,R=6371000.0/(1.0-0.13);
// Bilinear by hand: full float heights cannot be filtered everywhere, and half floats
// (1 m steps above 1024 m) would make false shadows from near ground.
float lvl(sampler2D t,float hs,vec2 p){
 ivec2 n=textureSize(t,0);vec2 q=clamp(vec2(p.x+hs,hs-p.y)/(2.0*hs)*vec2(n)-0.5,vec2(0),vec2(n)-1.001),f=fract(q);ivec2 i=ivec2(q);
 return mix(mix(texelFetch(t,i,0).r,texelFetch(t,i+ivec2(1,0),0).r,f.x),mix(texelFetch(t,i+ivec2(0,1),0).r,texelFetch(t,i+ivec2(1,1),0).r,f.x),f.y);
}
float hAt(vec2 p){float m=max(abs(p.x),abs(p.y));if(m<uHalf.x*0.995)return lvl(uH0,uHalf.x,p);if(m<uHalf.y*0.995)return lvl(uH1,uHalf.y,p);if(m<uHalf.z*0.995)return lvl(uH2,uHalf.z,p);return -1e4;}
void main(){
 float c=floor(gl_FragCoord.x),row=floor(gl_FragCoord.y);
 float d=c<400.0?2.0+2.0*c:c<440.0?805.0+5.0*(c-400.0):c<540.0?1010.0+10.0*(c-440.0):c<690.0?2025.0+40.0*(c-540.0):c<1035.0?8080.0+180.0*(c-690.0):c<1195.0?70500.0+500.0*(c-1035.0):150800.0+800.0*(c-1195.0);
 float az=(row<uN?row*360.0/uN:(row-uN)*0.05)*DEG;
 vec2 p=vec2(sin(az),cos(az))*d,s=vec2(sin(uSunAz*DEG),cos(uSunAz*DEG));
 float e=hAt(p),tanSun=tan(uSunAlt*DEG),best=-1e9,q=max(abs(p.x),abs(p.y));
 // Start as near as the heights and this table's own columns tell ridges apart.
 float cell=q<uHalf.x*0.995?uHalf.x/float(textureSize(uH0,0).x):q<uHalf.y*0.995?uHalf.y/float(textureSize(uH1,0).x):uHalf.z/float(textureSize(uH2,0).x);
 float column=c<440.0?5.0:c<540.0?10.0:c<690.0?40.0:c<1035.0?180.0:300.0;
 for(float t=min(300.0,max(3.0*cell,column));t<160000.0;t*=1.06){
  if((uTop-e)/t-t/(2.0*R)<max(tanSun,best))break;
  float h=hAt(p+s*t);if(h<-9000.0)break;
  best=max(best,(h-e)/t-t/(2.0*R));
  if(best>tanSun+0.02)break;
 }
 o=vec4(best<-1e8?-5.0:atan(best)/DEG-uSunAlt,0.0,0.0,1.0);
}`;

// Software WebGL (SwiftShader, llvmpipe, a "major performance caveat"): the GPU picture
// would stall the page there, so the page draws the previous way instead.
export function softwareGL(){
 try{const c=document.createElement('canvas');if(!c.getContext('webgl2',{failIfMajorPerformanceCaveat:true}))return 'caveat';
  const g=document.createElement('canvas').getContext('webgl2');if(!g)return 'no webgl2';
  const i=g.getExtension('WEBGL_debug_renderer_info'),r=String(i?g.getParameter(i.UNMASKED_RENDERER_WEBGL):g.getParameter(g.RENDERER));
  g.getExtension('WEBGL_lose_context')?.loseContext();
  return /swiftshader|llvmpipe|softpipe|software|microsoft basic render/i.test(r)?r:''}catch(e){return String(e)}
}
// The renderer on the page. null when WebGL2 is missing.
export function createGLTerrain(){
 const canvas=document.createElement('canvas');
 const gl=canvas.getContext('webgl2',{premultipliedAlpha:true,antialias:true,alpha:true,preserveDrawingBuffer:false});
 if(!gl)return null;
 const sh=(type,src)=>{const s=gl.createShader(type);gl.shaderSource(s,src);gl.compileShader(s);if(!gl.getShaderParameter(s,gl.COMPILE_STATUS))throw Error(gl.getShaderInfoLog(s));return s};
 const prog=gl.createProgram();gl.attachShader(prog,sh(gl.VERTEX_SHADER,VS));gl.attachShader(prog,sh(gl.FRAGMENT_SHADER,FS));gl.linkProgram(prog);
 if(!gl.getProgramParameter(prog,gl.LINK_STATUS))throw Error(gl.getProgramInfoLog(prog));
 const U={},u=n=>U[n]??=gl.getUniformLocation(prog,n),vao=gl.createVertexArray();
 const cbf=gl.getExtension('EXT_color_buffer_float');
 const sprog=gl.createProgram();gl.attachShader(sprog,sh(gl.VERTEX_SHADER,QVS));gl.attachShader(sprog,sh(gl.FRAGMENT_SHADER,SFS));gl.linkProgram(sprog);
 if(!gl.getProgramParameter(sprog,gl.LINK_STATUS))throw Error(gl.getProgramInfoLog(sprog));
 const SU={},su=n=>SU[n]??=gl.getUniformLocation(sprog,n),qvao=gl.createVertexArray(),qbuf=gl.createBuffer(),fb=gl.createFramebuffer();
 gl.bindVertexArray(qvao);gl.bindBuffer(gl.ARRAY_BUFFER,qbuf);gl.bufferData(gl.ARRAY_BUFFER,new Float32Array([-1,-1,1,-1,-1,1,1,1]),gl.STATIC_DRAW);
 {const l=gl.getAttribLocation(sprog,'aQ');gl.enableVertexAttribArray(l);gl.vertexAttribPointer(l,2,gl.FLOAT,false,0,0)}
 const tex=filter=>{const t=gl.createTexture();gl.bindTexture(gl.TEXTURE_2D,t);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,filter);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,filter);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE);return t};
 const lutT=tex(gl.LINEAR),hazeT=tex(gl.LINEAR),shadowT=tex(gl.LINEAR),skyT=tex(gl.LINEAR),heightsT=tex(gl.NEAREST),uT=[tex(gl.LINEAR),tex(gl.LINEAR),tex(gl.LINEAR)],hT=[tex(gl.NEAREST),tex(gl.NEAREST),tex(gl.NEAREST)];let hm=null;
 let rows=1,units=null;
 const lut=new Uint8Array(256*3*4),haze=new Uint8Array(3600*4);let lutKey='',hazeKey='';
 return {
  canvas,
  // The height table: nRows rays of SHADOW_COLS heights (m; water -20000, NaN unknown).
  resetHeights(nRows){gl.bindTexture(gl.TEXTURE_2D,heightsT);gl.texImage2D(gl.TEXTURE_2D,0,gl.R32F,SHADOW_COLS,nRows,0,gl.RED,gl.FLOAT,null)},
  // Slope units (slope-units.mjs): per level a grid n x n of the face's mean slope.
  // One level of faces (n x n, the face's mean slope per cell), centred on (lat, lon).
  setUnitsLevel(m){const a=m.grads;units??=[null,null,null];units[m.level]={lat:m.lat,lon:m.lon,n:m.n,half:m.half,at:performance.now()};gl.bindTexture(gl.TEXTURE_2D,uT[m.level]);gl.texImage2D(gl.TEXTURE_2D,0,gl.RG16F,m.n,m.n,0,gl.RG,a instanceof Float32Array?gl.FLOAT:gl.HALF_FLOAT,a instanceof Float32Array?a:new Uint16Array(a.buffer,a.byteOffset,a.length))},
  unitsLevels:()=>units,unitsFading:()=>!!units?.some(q=>q&&performance.now()-q.at<200),
  setHeightRows(row0,heights){gl.bindTexture(gl.TEXTURE_2D,heightsT);gl.texSubImage2D(gl.TEXTURE_2D,0,0,row0,SHADOW_COLS,heights.length/SHADOW_COLS,gl.RED,gl.FLOAT,heights)},
  // The shadow table: nRows rows (rays) of SHADOW_COLS margins (deg, NaN unknown).
  resetShadow(nRows){rows=nRows;gl.bindTexture(gl.TEXTURE_2D,shadowT);gl.texImage2D(gl.TEXTURE_2D,0,gl.R16F,SHADOW_COLS,nRows,0,gl.RED,gl.FLOAT,new Float32Array(SHADOW_COLS*nRows).fill(-5))},
  // Unknown margins as no shadow (-5): a NaN would spread over its neighbours in the
  // filtered lookup and cut straight edges.
  // The heights around the point (three levels, Float32Array n x n each, row 0 north).
  setHeights(m){hm=m;m.levels.forEach((a,i)=>{gl.bindTexture(gl.TEXTURE_2D,hT[i]);gl.texImage2D(gl.TEXTURE_2D,0,gl.R32F,m.ns[i],m.ns[i],0,gl.RED,gl.FLOAT,a)})},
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
   [[lutT,'uLut'],[hazeT,'uHaze'],[shadowT,'uShadow'],[skyT,'uSky'],[heightsT,'uHeights'],[uT[0],'uU0'],[uT[1],'uU1'],[uT[2],'uU2']].forEach(([t,n],i)=>{gl.activeTexture(gl.TEXTURE0+i);gl.bindTexture(gl.TEXTURE_2D,t);gl.uniform1i(u(n),i)});
   const f=(n,v)=>gl.uniform1f(u(n),v),v3=(n,v)=>gl.uniform3f(u(n),v[0],v[1],v[2]);
   f('uViewAz',p.view.az);f('uDay',pa.day);v3('uRock',pa.style.rock);f('uEye',p.eye);f('uShadeOn',p.shade>0?1:0);f('uShadeK',p.shade||0);f('uCrisp',p.crisp?1:0);f('uSnowOn',Number.isFinite(pa.snowLine)?1:0);f('uUnits',units?1:0);
   {const L=units??[null,null,null],off=(q,i)=>{const v=q?[(p.lon-q.lon)*111320*Math.cos(q.lat*DEG),(p.lat-q.lat)*111320]:[0,0];gl.uniform2f(u('uUOff'+i),v[0],v[1])};L.forEach(off);
    const fa=q=>q?Math.min(1,(performance.now()-q.at)/200):1;gl.uniform3f(u('uUFade'),fa(L[0]),fa(L[1]),fa(L[2]));
    gl.uniform3f(u('uUHave'),L[0]?1:0,L[1]?1:0,L[2]?1:0);gl.uniform3f(u('uUHalf'),L[0]?.half??5000,L[1]?.half??20000,L[2]?.half??80000);gl.uniform3f(u('uUN'),L[0]?.n??1024,L[1]?.n??1024,L[2]?.n??2048)}f('uSunAz',p.sunAz);f('uSunAlt',pa.sun.alt);f('uPitchY',Math.asinh(Math.tan(p.view.pitch*DEG))/DEG);f('uScale',scale);f('uW',W);f('uH',H);f('uRows',rows);
   f('uDLo',p.dLo);f('uDHi',p.dHi);f('uYTop',p.yTop*p.dpr);f('uSpan',Math.max(1,H-p.yTop*p.dpr));
   f('uDusk',p.dusk);f('uDebug',p.debug||0);f('uSnowLine',Number.isFinite(pa.snowLine)?pa.snowLine:1e9);f('uGs',pa.glowStrength);
   f('uSunX',p.sunX*p.dpr);f('uSunY',p.sunY*p.dpr);f('uDegree',scale);f('uShadowOn',p.shadow);f('uHorizonY',p.horizonY*p.dpr);
   f('uSunAlt',pa.sun.alt);f('uSunLit',pa.sun.alt>-1&&pa.light.some(v=>v>20)?1:0);
   v3('uDark',pa.style.cool);v3('uGlow',pa.light.map(v=>Math.max(v,1)));v3('uDeep',[38,58,78]);v3('uLight',pa.light);
   // p.runs: [base row, row count, first ray index, rays, first azimuth, step]
   const iu=(n,v)=>gl.uniform1i(u(n),v);
   for(const [base,cnt,idx0,n,az0,step] of p.runs){iu('uBase',base);iu('uCount',cnt);iu('uIdx0',idx0);iu('uIdxEnd',idx0+n);iu('uCoarseN',p.coarseN||1440);f('uAz0',az0);f('uStep',step);gl.drawArraysInstanced(gl.TRIANGLE_STRIP,0,2*SHADOW_COLS,n)}
   return canvas;
  },
  lost:()=>gl.isContextLost()
 };
}
