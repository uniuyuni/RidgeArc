import {DEG} from './core.mjs';
import {materialWaterAt,WATER_SURFACE_TOLERANCE,WATER_GAP_SCALE} from './terrain-lab-water.mjs';
import {OBSERVER} from './terrain-lab-mesh.mjs';
import {cameraPlanes,outsideFrustum,rotateCameraVector} from './terrain-lab-camera.mjs';
import {selectMesh,viewRay,rayBox,intersectMesh,geographic,edgeIndices,uniqueIndex,referencedBounds} from './terrain-lab-diagnostics.mjs';
import {panoramaSource} from './terrain-lab-panorama.mjs';
import {LIGHT_RANGE,earthBlocks,rectLightCoordinates,shadowRect,skyPalette} from './terrain-lab-light.mjs';
const vs=`#version 300 es
precision highp float;
layout(location=0) in vec3 position;
layout(location=1) in float material;
layout(location=2) in float provenance;
layout(location=3) in float waterGap;
out vec3 sourceColor,flagColor;out float seamWeight;out float surfaceGap;
uniform vec3 eye,right,up,forward;
uniform vec2 scale;
out vec3 world;out float water;out float depthZ;
void main(){
 vec3 p=position-eye;
 float z=dot(p,forward);
 float near=.25,far=120000.;
 gl_Position=vec4(dot(p,right)*scale.x,dot(p,up)*scale.y,((far+near)*z-2.*far*near)/(far-near),z);
 world=position;water=material;depthZ=z;surfaceGap=waterGap/${WATER_GAP_SCALE.toFixed(1)};
 int code=int(provenance+.5),src=code&7;
 sourceColor=src==1?vec3(.25,.85,.36):src>=2&&src<=4?vec3(1.,.65,.15):src==5?vec3(.7,.48,1.):src==6?vec3(.13,.65,.95):vec3(.55);
 seamWeight=(code&32)!=0?1.:0.;
 flagColor=(code&64)!=0?vec3(.95,.9,.18):(code&16)!=0?vec3(.1,.95,.9):(code&8)!=0?vec3(1.,.65,.15):vec3(.5,.53,.56);
}`;
const fs=`#version 300 es
precision highp float;
in vec3 world;in float water;in float depthZ;
in vec3 sourceColor,flagColor;in float seamWeight;in float surfaceGap;
uniform int inspectStyle,previewObject;uniform bool maskLayer;uniform bool wirePass,hideWater;
uniform vec3 eye;
uniform bool diagnostic,landscape;
uniform float shadeStrength;
uniform bool solar,shadows,reliefLighting,coolPalette;
uniform float shadowStrength;
uniform vec3 sunDir,lightRight,lightUp;
uniform sampler2D nearShadow,farShadow;
uniform vec4 nearRect,farRect;
uniform bool filterShadow;
uniform bool edgeFog;
uniform vec2 coverageDirection;
uniform vec3 fogColor;
uniform bool useMaterialWater;
uniform sampler2D materialWaterMask;
uniform vec4 materialWaterRect;
uniform float materialWaterFactor,materialObserverLat;
uniform bool useCover;
uniform sampler2D coverMask;
uniform vec4 coverRect;
uniform float coverFactor;
out vec4 color;
// Presentation-only fade at the planned sector boundary, not atmospheric visibility.
vec3 fogged(vec3 rgb){
 if(!edgeFog)return rgb;
 float d=length(world.xy);
 float align=dot(world.xy/max(d,1.),coverageDirection);
 float lateral=(1.-smoothstep(cos(radians(35.)),cos(radians(25.)),align))*smoothstep(2000.,6500.,d);
 float radial=smoothstep(70000.,85000.,d);
 return mix(rgb,fogColor,max(lateral,radial));
}
float shadowDepth(sampler2D t,vec2 uv){vec3 q=texture(t,uv).rgb;return dot(q,vec3(65536.,256.,1.))*255./16777215.;}
vec2 shadowUV(vec4 r,vec3 p){return (vec2(dot(p,lightRight),dot(p,lightUp))-r.xy)/(2.*r.zw)+.5;}
float blocked(sampler2D t,vec4 r,vec3 p,vec3 n,float bias){
 vec2 uv=shadowUV(r,p),size=vec2(textureSize(t,0)),pixel=uv*size-.5;
 if(any(lessThanEqual(uv,vec2(0.)))||any(greaterThanEqual(uv,vec2(1.))))return 0.;
 float z=.5-dot(p,sunDir)/320000.;
 if(!filterShadow)return step(shadowDepth(t,uv)+bias/320000.,z);
 // Compare at the actual texel centers on the receiver plane.
 // The bounded slope correction avoids self-shadowing due to a coarse texel.
 vec2 base=floor(pixel+.5),frac=pixel-base,stepM=2.*r.zw/size;
 vec2 slope=vec2(dot(n,lightRight),dot(n,lightUp))/max(.12,dot(n,sunDir));
 slope=clamp(slope,vec2(-5.),vec2(5.));
 float sum=0.,weight=0.;
 for(int y=-1;y<=1;y++)for(int x=-1;x<=1;x++){
  vec2 k=base+vec2(float(x),float(y)),sampleUV=(k+.5)/size;
  if(any(lessThan(sampleUV,vec2(0.)))||any(greaterThan(sampleUV,vec2(1.))))continue;
  vec2 delta=k-pixel;float w=(2.-abs(delta.x))*(2.-abs(delta.y));
  float receiver=z+dot(slope,delta*stepM)/320000.;
  sum+=w*step(shadowDepth(t,sampleUV)+bias/320000.,receiver);weight+=w;
 }
 return sum/max(weight,.001);
}
bool globeShadow(vec3 p){float b=dot(p,sunDir)+6371000.*sunDir.z;float c=12742000.*p.z+dot(p,p);return b<0.&&b*b>max(0.,c);}
// Stable local Mercator displacement from the actual 3D fragment.
// Taylor terms through second order suffice over the bounded local atlas.
vec2 materialDelta(){
 float cs=cos(materialObserverLat),sn=sin(materialObserverLat),radial=6371000.+world.z;
 float eq=radial*cs-world.y*sn;
 float delta=world.x*world.x/(length(vec2(eq,world.x))+eq);
 float dl=atan(world.x,eq),dp=atan(world.y-sn*delta,radial+cs*delta);
 float merc=dp/cs+.5*sn/(cs*cs)*dp*dp;
 return vec2(dl,-merc);
}
// The map water texture is finer than coarse (far) layers, whose faces span
// cliffs and sea; those use the per-vertex water. On fine layers the texture
// paints only faces within the tolerance of the nearby water surface.
float surfaceWater(){
 if(!useMaterialWater||previewObject!=0||!maskLayer||surfaceGap>${WATER_SURFACE_TOLERANCE.toFixed(1)})return step(.5,water);
 vec2 uv=(materialWaterRect.xy+materialWaterFactor*materialDelta())/materialWaterRect.zw;
 if(any(lessThan(uv,vec2(0.)))||any(greaterThanEqual(uv,vec2(1.))))return step(.5,water);
 float m=texture(materialWaterMask,uv).r;
 return m<.001?step(.5,water):step(.9,m);
}
// Display-only reflectance proxy. No seasonal color or tree height.
int coverClass(){
 if(!useCover||previewObject!=0)return 0;
 vec2 uv=(coverRect.xy+coverFactor*materialDelta())/coverRect.zw;
 if(any(lessThan(uv,vec2(0.)))||any(greaterThanEqual(uv,vec2(1.))))return 0;
 return int(texture(coverMask,uv).r*255.+.5);
}
vec3 coverTint(int k){
 if(k==10||k==95)return vec3(.67,.88,.62);
 if(k==20)return vec3(.86,.94,.65);
 if(k==30||k==90)return vec3(.90,1.03,.72);
 if(k==40)return vec3(1.02,.98,.76);
 if(k==50)return vec3(1.02,.99,.96);
 if(k==60||k==100)return vec3(1.08,1.02,.90);
 if(k==70)return vec3(1.15);
 return vec3(1.);
}
void main(){
 float wet=surfaceWater();
 if(hideWater&&wet>=.5)discard;
 gl_FragDepth=log2(1.+max(0.,depthZ))/log2(120001.);
 if(wirePass){gl_FragDepth=max(0.,gl_FragDepth-0.0000002);color=vec4(.09,.12,.16,1.);return;}
 if(diagnostic){
  float q=floor(clamp(depthZ/120000.,0.,1.)*16777215.+.5);
  color=vec4(floor(q/65536.),floor(mod(q,65536.)/256.),mod(q,256.),255.)/255.;return;
 }
 if(inspectStyle==4){color=vec4(wet>=.5?vec3(0.,.85,.95):vec3(.35,.37,.39),1.);return;}
 if(inspectStyle==1||inspectStyle==2){color=vec4(seamWeight>0.00001?vec3(1.,.12,.64):inspectStyle==1?sourceColor:flagColor,1.);return;}
 float d=length(world-eye);
 float t=clamp(log(1.+d/30.)/log(1.+70000./30.),0.,1.);
 vec3 land=vec3(25.,43.,56.)+vec3(107.,108.,112.)*t+vec3(26.,19.,-10.)*exp(-d/250.);
 if(!landscape&&previewObject==0){color=vec4(fogged(mix(land,vec3(82.,109.,132.),wet)/255.),1.);return;}
 // Face normal from the rendered triangle; no vertex duplication.
 // Orient upward regardless of triangle winding.
 vec3 n=cross(dFdx(world),dFdy(world));
 float len=length(n);n=len>1e-8?n/len:vec3(0.,0.,1.);
 if(n.z<0.)n=-n;
 if(previewObject!=0){float diffuse=.55+.45*max(0.,dot(n,solar?sunDir:normalize(vec3(-.45,.55,.70))));vec3 base=previewObject==2?vec3(.69,.67,.63):vec3(.48,.40,.30);color=vec4(fogged(base*diffuse),1.);return;}
 if(inspectStyle==3){float slope=acos(clamp(n.z,0.,1.))/1.57079632679;color=vec4(mix(vec3(.18,.65,.3),vec3(1.,.12,.12),slope),1.);return;}
 float diffuse=max(0.,dot(n,normalize(vec3(-.45,.55,.70))));
 float shade=.60+.40*floor(diffuse*6.+.5)/6.;
 // Reserve most of the distance palette for the mountain region.
 float nearMix=clamp(log(1.+d/150.)/log(1.+15000./150.),0.,1.);
 float farMix=clamp((d-15000.)/65000.,0.,1.);
 land=mix(vec3(48.,65.,78.),vec3(98.,119.,139.),nearMix);
 land=mix(land,vec3(174.,193.,208.),farMix);
 shade=mix(shade,1.,.15*farMix);
 // Strength changes contrast only, not the geometry or distance palette.
 land=land*mix(.84,shade,shadeStrength);
 if(solar){
  float ndl=max(0.,dot(n,sunDir));float visibility=globeShadow(world)?0.:1.;float direct=ndl*visibility;
  if(shadows&&direct>0.){
   vec2 uv=shadowUV(nearRect,world);
   float edge=min(min(uv.x,uv.y),min(1.-uv.x,1.-uv.y));
   // The near map includes every loaded caster along those light rays.
   // Do not let a coarse map override a valid high-resolution result.
   float nearWeight=smoothstep(0.,3./float(textureSize(nearShadow,0).x),edge);
   float farB=blocked(farShadow,farRect,world,n,filterShadow?14.+16.*(1.-ndl):95.+100.*(1.-ndl));
   float nearB=nearWeight>0.?blocked(nearShadow,nearRect,world,n,3.+4.*(1.-ndl)):0.;
   visibility*=1.-mix(farB,nearB,nearWeight);direct=ndl*visibility;
  }
  // Maintain the existing distance palette but relight it. Warmth and ambient are display approximations.
  float day=smoothstep(-8.,3.,degrees(asin(sunDir.z)));
  float warm=1.-smoothstep(1.,20.,degrees(asin(sunDir.z)));
  vec3 base=mix(mix(vec3(48.,65.,78.),vec3(98.,119.,139.),nearMix),vec3(174.,193.,208.),farMix);
  vec3 ambient=vec3(.19,.25,.36)*(.35+.65*day);
  vec3 directColor=mix(vec3(1.,.97,.90),vec3(1.25,.77,.47),warm);
  if(reliefLighting){
   // Preserve the independent relief channel in both lit and occluded areas.
   // Direct sunlight is additive; cast shadow modulates it and adds a tint,
   // never replaces the terrain's local contrast with a constant color.
   float twilight=.22+.78*day;
   float occlusion=1.-visibility;
   if(coolPalette){
    // Exact 07.2 palette for visual comparison, not observed snow.
    vec3 relief=land*twilight*vec3(.82,.88,.98);
    vec3 tint=mix(vec3(1.),vec3(.66,.76,.90),shadowStrength*occlusion);
    land=relief*tint+base*directColor*direct*.42;
   }else{
    // Neutral proxy reflectance: preserve the original luminance/relief,
    // but do not encode seasonal surface colors without surface data.
    float gray=dot(base,vec3(.2126,.7152,.0722));
    float relief=gray*mix(.84,shade,shadeStrength)*twilight*.88;
    // No blue tint on directly lit surfaces. A slight blue tint in
    // terrain shadow is a display approximation of diffuse skylight.
    vec3 tint=mix(vec3(1.),vec3(.69,.75,.84),shadowStrength*occlusion);
    land=vec3(relief)*tint+gray*directColor*direct*.42;
   }
  }else land=base*(ambient+direct*directColor*.85);
  land*=coverTint(coverClass());
  // Display aerial perspective after illumination, so distant shadows
  // do not become opaque navy silhouettes. No change to occlusion.
  float haze=(1.-exp(-d/55000.))*.42*day;
  vec3 hazeColor=reliefLighting&&!coolPalette?vec3(139.,143.,148.):vec3(112.,143.,166.);
  land=mix(land,hazeColor*(.45+.55*day),haze);
 }
 if(!solar)land*=coverTint(coverClass());
 // Water uses one neutral color. Unknown regions are not painted as water.
 vec3 sea=vec3(91.,126.,151.);if(solar)sea*=.35+.65*smoothstep(-8.,8.,degrees(asin(sunDir.z)));
 color=vec4(fogged(mix(land,sea,wet)/255.),1.);
}`;
const seaVS=`#version 300 es
precision highp float;
out vec2 ndc;
void main(){vec2 p=vec2(float((gl_VertexID<<1)&2),float(gl_VertexID&2))*2.-1.;ndc=p;gl_Position=vec4(p,0.,1.);}
`;
const seaFS=`#version 300 es
precision highp float;
in vec2 ndc;
uniform vec3 eye,right,up,forward;
uniform vec2 scale;
uniform sampler2D fineMask,coarseMask;
uniform vec4 fineRect,coarseRect;
uniform vec2 factors;
uniform bool diagnostic,landscape,fillBackground,waterInspect;
uniform float seaBrightness,observerLat;
uniform vec3 seaUp;
uniform float seaHeight;
out vec4 color;
float lookupMask(sampler2D m,vec4 rect,float factor,vec2 delta){
 vec2 uv=(rect.xy+factor*delta)/rect.zw;
 if(any(lessThan(uv,vec2(0.)))||any(greaterThanEqual(uv,vec2(1.))))return 0.;
 return texture(m,uv).r;
}
void main(){
 vec3 ray=normalize(forward+right*ndc.x/scale.x+up*ndc.y/scale.y);
 const float R=6371000.;
 float h=seaHeight,rz=dot(ray,seaUp);if(h<=0.||rz>=0.)discard;
 float b=(R+h)*rz,c=h*(2.*R+h),disc=b*b-c;if(disc<0.)discard;
 float d=c/(-b+sqrt(disc));vec3 p=eye+d*ray;
 float z=dot(p-eye,forward);if(z<.25||z>120000.)discard;
 // Display-only completion of unmeasured pixels below the sea horizon.
 // The depth test admits only untouched background; no inferred depth is written.
 if(fillBackground){gl_FragDepth=1.;color=vec4((landscape?vec3(91.,126.,151.):vec3(82.,109.,132.))*seaBrightness/255.,1.);return;}
 // Exact spherical ENU to geographic offsets, then local Mercator.
 float lat0=observerLat;
 float cs=cos(lat0),sn=sin(lat0);
 float radial=R+p.z;
 float east=p.x,north=p.y,eq=radial*cs-north*sn;
 float lon=atan(east,eq);
 // Stable local latitude difference: rotate the meridian back to lat0.
 float horizontal=length(vec2(eq,east));
 float deltaLat=atan((radial*sn+north*cs)*cs-horizontal*sn,(radial*sn+north*cs)*sn+horizontal*cs);
 float lat=lat0+deltaLat;
 float merc=log(tan(.7853981633974483+lat*.5)/tan(.7853981633974483+lat0*.5));
 vec2 delta=vec2(lon,-merc);
 float fine=lookupMask(fineMask,fineRect,factors.x,delta),coarse=lookupMask(coarseMask,coarseRect,factors.y,delta);
 // Fine confirmed water wins; fine non-water vetoes coarse water.
 // Inferred gaps must additionally agree with the coarse map.
 bool wet=fine>.9||(fine>.4&&coarse>.9)||(fine<.001&&coarse>.9);
 if(!wet)discard;
 gl_FragDepth=log2(1.+z)/log2(120001.);
 if(diagnostic){float q=floor(clamp(z/120000.,0.,1.)*16777215.+.5);color=vec4(floor(q/65536.),floor(mod(q,65536.)/256.),mod(q,256.),255.)/255.;return;}
 color=waterInspect?vec4(1.,.64,.05,1.):vec4((landscape?vec3(91.,126.,151.):vec3(82.,109.,132.))*seaBrightness/255.,1.);
}`;
const lightVS=`#version 300 es
precision highp float;
layout(location=0) in vec3 position;
uniform vec3 sunDir,lightRight,lightUp;
uniform vec4 shadowRect;
void main(){gl_Position=vec4((vec2(dot(position,lightRight),dot(position,lightUp))-shadowRect.xy)/shadowRect.zw,-dot(position,sunDir)/160000.,1.);}
`;
const lightFS=`#version 300 es
precision highp float;
out vec4 color;
void main(){float q=floor(clamp(gl_FragCoord.z,0.,1.)*16777215.+.5);color=vec4(floor(q/65536.),floor(mod(q,65536.)/256.),mod(q,256.),255.)/255.;}
`;
const skyFS=`#version 300 es
precision highp float;
in vec2 ndc;
uniform vec3 right,up,forward,apparent;
uniform vec2 scale;
uniform vec3 skyColor;
uniform float sunRadius;
out vec4 color;
void main(){
 vec3 ray=normalize(forward+right*ndc.x/scale.x+up*ndc.y/scale.y);
 float d=length(ray-apparent),r=2.*sin(sunRadius*.5);
 float disk=1.-smoothstep(r*.96,r*1.04,d);
 color=vec4(mix(skyColor,vec3(1.,.91,.68),disk),1.);
}
`;
const panoramaFS=`#version 300 es
precision highp float;
in vec2 ndc;
uniform sampler2D source;
uniform vec3 angles;
uniform vec2 sourceScale;
uniform float sourcePitch;
uniform bool diagnostic;
uniform bool transparentSky;
out vec4 color;
void main(){
 float a=ndc.x*angles.x,t=sinh(angles.y+ndc.y*angles.z);
 float c=cos(sourcePitch),s=sin(sourcePitch);
 float z=c*cos(a)+s*t;
 vec2 uv=.5+.5*sourceScale*vec2(sin(a),c*t-s*cos(a))/z;
 if(z<=0.||any(lessThan(uv,vec2(0.)))||any(greaterThan(uv,vec2(1.)))){color=diagnostic||transparentSky?vec4(0.):vec4(.49,.64,.74,1.);return;}
 vec4 q=texture(source,uv);
 if(!diagnostic||q.a<.5){color=q;return;}
 // Source packs forward depth. Convert to distance along the actual
 // viewing ray, preserving alpha=0 as unknown and never filtering RGB24.
 float forwardDepth=dot(q.rgb,vec3(65536.,256.,1.))*255.;
 float distanceCode=floor(clamp(forwardDepth*sqrt(1.+t*t)/z,0.,16777215.)+.5);
 color=vec4(floor(distanceCode/65536.),floor(mod(distanceCode,65536.)/256.),mod(distanceCode,256.),255.)/255.;
}
`;
export function createMeshRenderer(canvas,observer=OBSERVER,{transparentSky=false}={}){
 const gl=canvas.getContext('webgl2',{antialias:true,depth:true,alpha:transparentSky,preserveDrawingBuffer:true});
 if(!gl)throw Error('WebGL2 が利用できません');
 const shader=(kind,src)=>{const s=gl.createShader(kind);gl.shaderSource(s,src);gl.compileShader(s);if(!gl.getShaderParameter(s,gl.COMPILE_STATUS))throw Error(gl.getShaderInfoLog(s));return s};
 const program=gl.createProgram();gl.attachShader(program,shader(gl.VERTEX_SHADER,vs));gl.attachShader(program,shader(gl.FRAGMENT_SHADER,fs));gl.linkProgram(program);
 if(!gl.getProgramParameter(program,gl.LINK_STATUS))throw Error(gl.getProgramInfoLog(program));
 const seaProgram=gl.createProgram();gl.attachShader(seaProgram,shader(gl.VERTEX_SHADER,seaVS));gl.attachShader(seaProgram,shader(gl.FRAGMENT_SHADER,seaFS));gl.linkProgram(seaProgram);
 if(!gl.getProgramParameter(seaProgram,gl.LINK_STATUS))throw Error(gl.getProgramInfoLog(seaProgram));
 const seaVAO=gl.createVertexArray(),seaLocations=Object.fromEntries(['eye','right','up','forward','scale','diagnostic','landscape','fineMask','coarseMask','fineRect','coarseRect','factors','fillBackground','waterInspect','seaBrightness','observerLat','seaUp','seaHeight'].map(n=>[n,gl.getUniformLocation(seaProgram,n)]));
 let seaMasks=null,materialMask=null,cover=null;
 const emptyMaterial=gl.createTexture();gl.bindTexture(gl.TEXTURE_2D,emptyMaterial);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.NEAREST);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.NEAREST);gl.texImage2D(gl.TEXTURE_2D,0,gl.R8,1,1,0,gl.RED,gl.UNSIGNED_BYTE,new Uint8Array(1));
 function uploadMaskTexture(mask){
  const tex=gl.createTexture();gl.activeTexture(gl.TEXTURE5);gl.bindTexture(gl.TEXTURE_2D,tex);gl.pixelStorei(gl.UNPACK_ALIGNMENT,1);
  gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.NEAREST);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.NEAREST);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE);
  gl.texImage2D(gl.TEXTURE_2D,0,gl.R8,mask.n,mask.n,0,gl.RED,gl.UNSIGNED_BYTE,mask.data);gl.pixelStorei(gl.UNPACK_ALIGNMENT,4);gl.activeTexture(gl.TEXTURE0);
  if(gl.getError()!==gl.NO_ERROR){gl.deleteTexture(tex);throw Error('地表水域テクスチャのGPU転送失敗')}
  return {...mask,tex};
 }
 function setMaterialWaterMask(mask){const next=uploadMaskTexture(mask);if(materialMask)gl.deleteTexture(materialMask.tex);materialMask=next}
 function setCoverMask(mask){const next=uploadMaskTexture(mask);if(cover)gl.deleteTexture(cover.tex);cover=next}
 function setSeaMasks(fine,coarse){
  if(seaMasks)for(const m of seaMasks)gl.deleteTexture(m.tex);
  seaMasks=[fine,coarse].map(m=>{
   const tex=gl.createTexture();gl.bindTexture(gl.TEXTURE_2D,tex);gl.pixelStorei(gl.UNPACK_ALIGNMENT,1);
   gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.NEAREST);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.NEAREST);
   gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE);
   gl.texImage2D(gl.TEXTURE_2D,0,gl.R8,m.n,m.n,0,gl.RED,gl.UNSIGNED_BYTE,m.data);
   gl.pixelStorei(gl.UNPACK_ALIGNMENT,4);
   return {...m,data:null,tex};
  });
  if(gl.getError()!==gl.NO_ERROR)throw Error('水域マスクのGPU転送失敗');
 }
 function drawSea(eye,a,c,s,f,w,h,style,diagnostic,fill=false,brightness=1,waterInspect=false,camera=null){
  if(!seaMasks)return;
  const l=seaLocations;gl.useProgram(seaProgram);gl.bindVertexArray(seaVAO);
  const rot=v=>camera?rotateCameraVector(camera.frame,v):v;
  gl.uniform3fv(l.eye,camera?.position??[0,0,eye]);gl.uniform3fv(l.right,rot([Math.cos(a),-Math.sin(a),0]));
  gl.uniform3fv(l.up,rot([-Math.sin(a)*s,-Math.cos(a)*s,c]));gl.uniform3fv(l.forward,rot([Math.sin(a)*c,Math.cos(a)*c,s]));gl.uniform3fv(l.seaUp,rot([0,0,1]));gl.uniform1f(l.seaHeight,eye);
  gl.uniform2f(l.scale,f,f*w/h);gl.uniform1i(l.diagnostic,diagnostic?1:0);gl.uniform1i(l.landscape,style==='distance'?0:1);gl.uniform1i(l.fillBackground,fill?1:0);gl.uniform1i(l.waterInspect,waterInspect?1:0);gl.uniform1f(l.seaBrightness,brightness);gl.uniform1f(l.observerLat,observer.lat*DEG);
  for(let i=0;i<2;i++){gl.activeTexture(gl.TEXTURE0+i);gl.bindTexture(gl.TEXTURE_2D,seaMasks[i].tex)}
  gl.uniform1i(l.fineMask,0);gl.uniform1i(l.coarseMask,1);gl.uniform4fv(l.fineRect,seaMasks[0].rect);gl.uniform4fv(l.coarseRect,seaMasks[1].rect);gl.uniform2f(l.factors,seaMasks[0].factor,seaMasks[1].factor);
  gl.drawArrays(gl.TRIANGLES,0,3);gl.activeTexture(gl.TEXTURE0);
 }
 const makeProgram=(v,f)=>{const p=gl.createProgram();gl.attachShader(p,shader(gl.VERTEX_SHADER,v));gl.attachShader(p,shader(gl.FRAGMENT_SHADER,f));gl.linkProgram(p);if(!gl.getProgramParameter(p,gl.LINK_STATUS))throw Error(gl.getProgramInfoLog(p));return p};
 const lightProgram=makeProgram(lightVS,lightFS),skyProgram=makeProgram(seaVS,skyFS),panoramaProgram=makeProgram(seaVS,panoramaFS);
 const panoramaL=Object.fromEntries(['source','angles','sourceScale','sourcePitch','diagnostic','transparentSky'].map(n=>[n,gl.getUniformLocation(panoramaProgram,n)]));
 const lightL=Object.fromEntries(['sunDir','lightRight','lightUp','shadowRect'].map(n=>[n,gl.getUniformLocation(lightProgram,n)]));
 const skyL=Object.fromEntries(['right','up','forward','apparent','scale','skyColor','sunRadius'].map(n=>[n,gl.getUniformLocation(skyProgram,n)]));
 const emptyShadow=gl.createTexture();gl.activeTexture(gl.TEXTURE2);gl.bindTexture(gl.TEXTURE_2D,emptyShadow);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.NEAREST);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.NEAREST);gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA8,1,1,0,gl.RGBA,gl.UNSIGNED_BYTE,new Uint8Array([255,255,255,255]));gl.activeTexture(gl.TEXTURE0);
 const meshes=new Map();let revision=0,shadowKey='',shadowTargets=null;
 function shadowTarget(width,height,rect){
  const fb=gl.createFramebuffer(),tex=gl.createTexture(),depth=gl.createRenderbuffer();
  gl.bindTexture(gl.TEXTURE_2D,tex);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.NEAREST);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.NEAREST);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE);gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA8,width,height,0,gl.RGBA,gl.UNSIGNED_BYTE,null);
  gl.bindRenderbuffer(gl.RENDERBUFFER,depth);gl.renderbufferStorage(gl.RENDERBUFFER,gl.DEPTH_COMPONENT24,width,height);
  gl.bindFramebuffer(gl.FRAMEBUFFER,fb);gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.COLOR_ATTACHMENT0,gl.TEXTURE_2D,tex,0);gl.framebufferRenderbuffer(gl.FRAMEBUFFER,gl.DEPTH_ATTACHMENT,gl.RENDERBUFFER,depth);
  if(gl.checkFramebufferStatus(gl.FRAMEBUFFER)!==gl.FRAMEBUFFER_COMPLETE)throw Error('日照深度マップの初期化失敗');
  return {width,height,rect,fb,tex,depth};
 }
 function prepareShadows(frame,mode){
  const key=[revision,mode,...frame.sun].join('/');if(key===shadowKey)return;
  try{
   const maxSize=gl.getParameter(gl.MAX_TEXTURE_SIZE);
   if(!shadowTargets)shadowTargets=[shadowTarget(1024,1024,[0,0,1500,1500]),shadowTarget(Math.min(4096,maxSize),2048,[0,0,90000,90000])];
   shadowTargets[1].rect=shadowRect([...meshes.values()].filter(m=>m.layer!=='preview'&&!(mode==='near'&&m.layer!=='near'||mode==='base'&&m.layer==='detail')).map(m=>m.bounds),frame);
   gl.enable(gl.DEPTH_TEST);gl.depthFunc(gl.LESS);gl.depthMask(true);gl.disable(gl.CULL_FACE);gl.disable(gl.DITHER);
   gl.useProgram(lightProgram);gl.uniform3fv(lightL.sunDir,frame.sun);gl.uniform3fv(lightL.lightRight,frame.right);gl.uniform3fv(lightL.lightUp,frame.up);
   for(const t of shadowTargets){
    gl.bindFramebuffer(gl.FRAMEBUFFER,t.fb);gl.viewport(0,0,t.width,t.height);gl.clearColor(1,1,1,1);gl.clearDepth(1);gl.clear(gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT);gl.uniform4fv(lightL.shadowRect,t.rect);
    for(const m of meshes.values()){
     if(m.layer==='preview'||mode==='near'&&m.layer!=='near'||mode==='base'&&m.layer==='detail')continue;
     const refined=mode==='detail'&&m.refined,count=refined?m.refinedCount:m.count;if(!count)continue;
     gl.bindVertexArray(m.vao);gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER,refined?m.refined:m.index);gl.drawElements(gl.TRIANGLES,count,gl.UNSIGNED_INT,0);
    }
   }
   if(gl.getError()!==gl.NO_ERROR)throw Error('日照深度マップ描画失敗');shadowKey=key;
  }finally{gl.bindFramebuffer(gl.FRAMEBUFFER,null);gl.enable(gl.DITHER)}
 }
 function subjectLight(point,frame,mode='detail'){
  if(!point)return 'unknown';if(earthBlocks(point,frame.sun))return 'earth';
  if(!shadowTargets||shadowKey!==[revision,mode,...frame.sun].join('/'))return 'unknown';
  const bytes=new Uint8Array(4);try{
   for(const [i,t] of shadowTargets.entries()){
    const [u,v,z]=rectLightCoordinates(point,frame,t.rect);if(u<=0||u>=1||v<=0||v>=1)continue;
    gl.bindFramebuffer(gl.FRAMEBUFFER,t.fb);gl.readPixels(Math.floor(u*t.width),Math.floor(v*t.height),1,1,gl.RGBA,gl.UNSIGNED_BYTE,bytes);
    const depth=(bytes[0]*65536+bytes[1]*256+bytes[2])/16777215;
    return z>depth+(i===0?7:30)/(2*LIGHT_RANGE)?'shadow':'provisional-lit';
   }
   return 'provisional-lit';
  }finally{gl.bindFramebuffer(gl.FRAMEBUFFER,null)}
 }
 function drawSky(frame,a,c,s,f,w,h){
  gl.disable(gl.DEPTH_TEST);gl.depthMask(false);gl.useProgram(skyProgram);gl.bindVertexArray(seaVAO);
  gl.uniform3f(skyL.right,Math.cos(a),-Math.sin(a),0);gl.uniform3f(skyL.up,-Math.sin(a)*s,-Math.cos(a)*s,c);gl.uniform3f(skyL.forward,Math.sin(a)*c,Math.cos(a)*c,s);
  gl.uniform2f(skyL.scale,f,f*w/h);gl.uniform3fv(skyL.apparent,frame.apparent);gl.uniform3fv(skyL.skyColor,skyPalette(frame.geo));gl.uniform1f(skyL.sunRadius,frame.radius*DEG);
  gl.drawArrays(gl.TRIANGLES,0,3);gl.depthMask(true);gl.enable(gl.DEPTH_TEST);
 }
 let wireBytes=0;const wires=new Map(),WIRE_BUDGET=64*1024*1024;
 function dropWire(key){const q=wires.get(key);if(q){gl.deleteBuffer(q.buffer);wireBytes-=q.bytes;wires.delete(key)}}
 function dispose(m){if(!m)return;gl.deleteVertexArray(m.vao);for(const b of m.buffers){dropWire(b);gl.deleteBuffer(b)}}
 function readBuffer(buffer,data){gl.bindBuffer(gl.COPY_READ_BUFFER,buffer);try{gl.getBufferSubData(gl.COPY_READ_BUFFER,0,data);return data}finally{gl.bindBuffer(gl.COPY_READ_BUFFER,null)}}
 function wireFor(q){
  const key=q.index,old=wires.get(key);if(old){wires.delete(key);wires.set(key,old);return old}
  const edges=edgeIndices(readBuffer(key,new Uint32Array(q.count))),buffer=gl.createBuffer(),bytes=edges.byteLength;
  // WebGL element buffers must first be bound as element buffers, not as generic copy buffers.
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER,buffer);gl.bufferData(gl.ELEMENT_ARRAY_BUFFER,edges,gl.STATIC_DRAW);
  while(wires.size&&wireBytes+bytes>WIRE_BUDGET)dropWire(wires.keys().next().value);
  const item={buffer,count:edges.length,bytes,transient:bytes>WIRE_BUDGET};if(!item.transient){wires.set(key,item);wireBytes+=bytes}return item;
 }
 function upload(mesh,key='near',layer='near'){
  if(layer!=='preview')revision++;dispose(meshes.get(key));
  const vao=gl.createVertexArray();gl.bindVertexArray(vao);
  const vertex=gl.createBuffer(),material=gl.createBuffer(),provenance=gl.createBuffer(),buffers=[vertex,material,provenance],topologies=[],indexBuffers=[];
  // Without a per-vertex water gap (bridges, buildings, far patches) the
  // generic attribute value 0 applies: no height limit, as before.
  if(mesh.waterGap){const b=gl.createBuffer();buffers.push(b);gl.bindBuffer(gl.ARRAY_BUFFER,b);gl.bufferData(gl.ARRAY_BUFFER,mesh.waterGap,gl.STATIC_DRAW);gl.enableVertexAttribArray(3);gl.vertexAttribPointer(3,1,gl.UNSIGNED_BYTE,false,0,0)}else{gl.disableVertexAttribArray(3)}
  gl.bindBuffer(gl.ARRAY_BUFFER,vertex);gl.bufferData(gl.ARRAY_BUFFER,mesh.positions,gl.STATIC_DRAW);gl.enableVertexAttribArray(0);gl.vertexAttribPointer(0,3,gl.FLOAT,false,0,0);
  gl.bindBuffer(gl.ARRAY_BUFFER,material);gl.bufferData(gl.ARRAY_BUFFER,mesh.materials,gl.STATIC_DRAW);gl.enableVertexAttribArray(1);gl.vertexAttribPointer(1,1,gl.UNSIGNED_BYTE,false,0,0);
  gl.bindBuffer(gl.ARRAY_BUFFER,provenance);gl.bufferData(gl.ARRAY_BUFFER,mesh.provenance??Uint8Array.from(mesh.materials,m=>m?6:0),gl.STATIC_DRAW);gl.enableVertexAttribArray(2);gl.vertexAttribPointer(2,1,gl.UNSIGNED_BYTE,false,0,0);
  function register(a){
   const old=uniqueIndex(topologies,a);if(old)return old.index;
   const b=gl.createBuffer();buffers.push(b);indexBuffers.push(b);gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER,b);gl.bufferData(gl.ELEMENT_ARRAY_BUFFER,a,gl.STATIC_DRAW);
   topologies.push({array:a,index:b});return b;
  }
  const index=register(mesh.indices),refined=mesh.refinedIndices?register(mesh.refinedIndices):null;
  function loadLevels(levels){return Object.fromEntries(Object.entries(levels??{}).map(([k,a])=>[k,{index:register(a),count:a.length}]))}
  const levels=loadLevels(mesh.levels),refinedLevels=loadLevels(mesh.refinedLevels);
  if(gl.getError()!==gl.NO_ERROR){for(const b of buffers)gl.deleteBuffer(b);gl.deleteVertexArray(vao);meshes.delete(key);throw Error('地形メッシュのGPU転送失敗')}
  const bounds=referencedBounds(mesh.positions,mesh.refinedIndices?[mesh.indices,mesh.refinedIndices]:[mesh.indices]);
  const gpuBytes=mesh.positions.byteLength+mesh.materials.byteLength+(mesh.provenance?.byteLength??mesh.materials.length)+topologies.reduce((n,q)=>n+q.array.byteLength,0);
  meshes.set(key,{vao,buffers,index,count:mesh.indices.length,refined,refinedCount:mesh.refinedIndices?.length??0,layer,previewKind:key.startsWith('building-')?2:1,levels,refinedLevels,bounds,vertex,provenance,gpuBytes,vertexCount:mesh.positions.length/3,sampleInfo:mesh.sampleInfo??null,region:mesh.region,positions:mesh.positions,indexBuffers});return gpuBytes;
 }
 // Replace only the triangles of an uploaded mesh (same vertices): the early
 // coarse far terrain is trimmed where near, detail and medium patches stitch in.
 function setTopology(key,t){
  const m=meshes.get(key);if(!m)return false;revision++;
  for(const b of m.indexBuffers){dropWire(b);gl.deleteBuffer(b)}
  m.buffers=m.buffers.filter(b=>!m.indexBuffers.includes(b));const topologies=[],indexBuffers=[];
  gl.bindVertexArray(m.vao);
  const register=a=>{const old=uniqueIndex(topologies,a);if(old)return old.index;const b=gl.createBuffer();m.buffers.push(b);indexBuffers.push(b);gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER,b);gl.bufferData(gl.ELEMENT_ARRAY_BUFFER,a,gl.STATIC_DRAW);topologies.push({array:a,index:b});return b};
  const levels=l=>Object.fromEntries(Object.entries(l??{}).map(([k,a])=>[k,{index:register(a),count:a.length}]));
  Object.assign(m,{index:register(t.indices),count:t.indices.length,refined:t.refinedIndices?register(t.refinedIndices):null,refinedCount:t.refinedIndices?.length??0,levels:levels(t.levels),refinedLevels:levels(t.refinedLevels),bounds:referencedBounds(m.positions,t.refinedIndices?[t.indices,t.refinedIndices]:[t.indices]),indexBuffers});
  gl.bindVertexArray(null);return true;
 }
 // Layers coarser than this (z11 base, z12 medium) do not use the map water texture.
 const MASK_MIN_Z=14;
 const locations=Object.fromEntries(['maskLayer','eye','right','up','forward','scale','diagnostic','landscape','inspectStyle','wirePass','hideWater','previewObject','shadeStrength','solar','shadows','reliefLighting','coolPalette','shadowStrength','sunDir','lightRight','lightUp','nearShadow','farShadow','nearRect','farRect','filterShadow','edgeFog','coverageDirection','fogColor','useMaterialWater','materialWaterMask','materialWaterRect','materialWaterFactor','materialObserverLat','useCover','coverMask','coverRect','coverFactor'].map(n=>[n,gl.getUniformLocation(program,n)]));
 const targets=new Map();
 function depthTarget(w,h,key='diagnostic'){
  const target=targets.get(key);
  if(target&&target.w===w&&target.h===h)return target;
  if(target){gl.deleteFramebuffer(target.fb);gl.deleteTexture(target.tex);gl.deleteRenderbuffer(target.depth);targets.delete(key)}
  const fb=gl.createFramebuffer(),tex=gl.createTexture(),depth=gl.createRenderbuffer();
  gl.bindTexture(gl.TEXTURE_2D,tex);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.NEAREST);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.NEAREST);gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA8,w,h,0,gl.RGBA,gl.UNSIGNED_BYTE,null);
  gl.bindRenderbuffer(gl.RENDERBUFFER,depth);gl.renderbufferStorage(gl.RENDERBUFFER,gl.DEPTH_COMPONENT24,w,h);
  gl.bindFramebuffer(gl.FRAMEBUFFER,fb);gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.COLOR_ATTACHMENT0,gl.TEXTURE_2D,tex,0);gl.framebufferRenderbuffer(gl.FRAMEBUFFER,gl.DEPTH_ATTACHMENT,gl.RENDERBUFFER,depth);
  if(gl.checkFramebufferStatus(gl.FRAMEBUFFER)!==gl.FRAMEBUFFER_COMPLETE){gl.bindFramebuffer(gl.FRAMEBUFFER,null);gl.deleteFramebuffer(fb);gl.deleteTexture(tex);gl.deleteRenderbuffer(depth);throw Error('投影／診断バッファの初期化失敗')}
  gl.bindFramebuffer(gl.FRAMEBUFFER,null);const result={fb,tex,depth,w,h};targets.set(key,result);return result;
 }
 function drawPerspective({az,pitch,fov,eye,mode='detail',style='distance',meshStep='1',nearMeshStep=meshStep,seaMode='analytic',solarFrame=null,castShadows=false,filterShadow=true,reliefLighting=true,coolPalette=false,shadowStrength=.65,cull=true,inspectLayer='all',inspectStyle='normal',coverageBearing=null,edgeFog=false,showBridges=false,showBuildings=false,waterTexture=false,showCover=false,camera=null},diagnostic=false,destination=null){
  const w=destination?.w??canvas.width,h=destination?.h??canvas.height,a=az*DEG,p=pitch*DEG,c=Math.cos(p),s=Math.sin(p),f=1/Math.tan(fov*DEG/2);
  const solar=!!solarFrame&&!diagnostic&&inspectStyle==='normal',shadows=solar&&castShadows;
  if(shadows)prepareShadows(solarFrame,mode);
  const day=solar?Math.max(0,Math.min(1,(solarFrame.geo+8)/16)):1,brightness=solar?.35+.65*day*day*(3-2*day):1;
  gl.bindFramebuffer(gl.FRAMEBUFFER,destination?.fb??(diagnostic?depthTarget(w,h).fb:null));
  if(diagnostic)gl.disable(gl.DITHER);else gl.enable(gl.DITHER);
  gl.viewport(0,0,w,h);if(diagnostic)gl.clearColor(0,0,0,0);else if(inspectStyle==='water')gl.clearColor(.85,.15,.65,1);else if(transparentSky)gl.clearColor(0,0,0,0);else gl.clearColor(.49,.64,.74,1);gl.clearDepth(1);gl.enable(gl.DEPTH_TEST);gl.depthFunc(gl.LESS);gl.disable(gl.CULL_FACE);gl.clear(gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT);
  if(solar&&!transparentSky)drawSky(solarFrame,a,c,s,f,w,h);
  if(seaMode==='analytic'||seaMode==='continuous')drawSea(eye,a,c,s,f,w,h,style,diagnostic,false,brightness,!diagnostic&&inspectStyle==='water',camera);
  gl.useProgram(program);gl.uniform1i(locations.diagnostic,diagnostic?1:0);gl.uniform1i(locations.inspectStyle,diagnostic?0:({sources:1,flags:2,slope:3,wire:1,water:4}[inspectStyle]??0));gl.uniform1i(locations.wirePass,0);gl.uniform1i(locations.previewObject,0);gl.uniform1i(locations.hideWater,seaMode==='off'?1:0);gl.uniform1i(locations.landscape,style==='distance'&&!solar&&inspectStyle==='normal'?0:1);gl.uniform1i(locations.solar,solar?1:0);gl.uniform1i(locations.shadows,shadows?1:0);gl.uniform1i(locations.reliefLighting,reliefLighting?1:0);gl.uniform1i(locations.coolPalette,coolPalette?1:0);gl.uniform1f(locations.shadowStrength,Math.max(0,Math.min(1,shadowStrength)));
  gl.uniform1i(locations.edgeFog,edgeFog&&Number.isFinite(coverageBearing)&&!diagnostic&&inspectStyle==='normal'?1:0);
  const fogAz=(coverageBearing??0)*DEG;gl.uniform2f(locations.coverageDirection,Math.sin(fogAz),Math.cos(fogAz));gl.uniform3fv(locations.fogColor,solar?skyPalette(solarFrame.geo):[.49,.64,.74]);
  if(solar){gl.uniform3fv(locations.sunDir,solarFrame.sun);gl.uniform3fv(locations.lightRight,solarFrame.right);gl.uniform3fv(locations.lightUp,solarFrame.up)}
  // Active samplers must never reference the diagnostic framebuffer attachment,
  // even when their conditional shader branch is disabled.
  for(let i=0;i<2;i++){gl.activeTexture(gl.TEXTURE2+i);gl.bindTexture(gl.TEXTURE_2D,shadows?shadowTargets[i].tex:emptyShadow)}
  gl.activeTexture(gl.TEXTURE5);gl.bindTexture(gl.TEXTURE_2D,materialMask?.tex??emptyMaterial);gl.uniform1i(locations.materialWaterMask,5);gl.uniform1i(locations.useMaterialWater,waterTexture&&materialMask?1:0);gl.uniform4fv(locations.materialWaterRect,materialMask?.rect??[0,0,1,1]);gl.uniform1f(locations.materialWaterFactor,materialMask?.factor??1);gl.uniform1f(locations.materialObserverLat,observer.lat*DEG);
  gl.activeTexture(gl.TEXTURE6);gl.bindTexture(gl.TEXTURE_2D,cover?.tex??emptyMaterial);gl.uniform1i(locations.coverMask,6);gl.uniform1i(locations.useCover,showCover&&cover?1:0);gl.uniform4fv(locations.coverRect,cover?.rect??[0,0,1,1]);gl.uniform1f(locations.coverFactor,cover?.factor??1);
  gl.uniform1i(locations.nearShadow,2);gl.uniform1i(locations.farShadow,3);gl.uniform1i(locations.filterShadow,filterShadow?1:0);if(shadows){gl.uniform4fv(locations.nearRect,shadowTargets[0].rect);gl.uniform4fv(locations.farRect,shadowTargets[1].rect)}gl.activeTexture(gl.TEXTURE0);gl.uniform1f(locations.shadeStrength,style==='natural'?.45:style==='soft'?.2:1);
  const rot=v=>camera?rotateCameraVector(camera.frame,v):v;
  gl.uniform3fv(locations.eye,camera?.position??[0,0,eye]);gl.uniform3fv(locations.right,rot([Math.cos(a),-Math.sin(a),0]));
  gl.uniform3fv(locations.up,rot([-Math.sin(a)*s,-Math.cos(a)*s,c]));
  gl.uniform3fv(locations.forward,rot([Math.sin(a)*c,Math.cos(a)*c,s]));
  gl.uniform2f(locations.scale,f,f*w/h);
  const planes=cull?cameraPlanes(az,pitch,fov,w/h,camera?0:eye).map(([x,y,z,k])=>{if(!camera)return [x,y,z,k];const v=rot([x,y,z]);return [...v,k-v.reduce((a,b,i)=>a+b*camera.position[i],0)]}):null;
  let triangles=0,culled=0;const visible=[];
  for(const m of meshes.values()){
   const q=m.layer==='preview'?(!diagnostic&&inspectStyle==='normal'&&inspectLayer==='all'&&(m.previewKind===2?showBuildings:showBridges)&&mode!=='near'?{index:m.index,count:m.count}:null):selectMesh(m,{mode,meshStep:m.layer==='near'?nearMeshStep:meshStep,inspectLayer});if(!q?.count)continue;
   if(planes&&outsideFrustum(m.bounds,planes)){culled+=q.count/3;continue}
   gl.uniform1i(locations.previewObject,m.layer==='preview'?m.previewKind:0);gl.uniform1i(locations.maskLayer,(m.region?.z??0)>=MASK_MIN_Z?1:0);gl.vertexAttrib1f(3,0);gl.bindVertexArray(m.vao);gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER,q.index);gl.drawElements(gl.TRIANGLES,q.count,gl.UNSIGNED_INT,0);triangles+=q.count/3;visible.push([m,q]);
  }
  gl.uniform1i(locations.previewObject,0);
  if(!diagnostic&&inspectStyle==='wire'){
   gl.depthMask(false);gl.depthFunc(gl.LEQUAL);gl.uniform1i(locations.wirePass,1);
   try{for(const [m,q] of visible){const wire=wireFor(q);gl.bindVertexArray(m.vao);gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER,wire.buffer);gl.drawElements(gl.LINES,wire.count,gl.UNSIGNED_INT,0);if(wire.transient)gl.deleteBuffer(wire.buffer)}}
   finally{gl.uniform1i(locations.wirePass,0);gl.depthMask(true);gl.depthFunc(gl.LESS)}
  }
  // The continuous preview never overwrites any terrain, even terrain
  // geometrically behind an inferred sea hit. Do not fabricate diagnostic depth.
  if(seaMode==='continuous'&&!diagnostic&&inspectStyle!=='water'&&seaMasks){
   gl.depthFunc(gl.EQUAL);gl.depthMask(false);
   try{drawSea(eye,a,c,s,f,w,h,style,false,true,brightness,false,camera)}finally{gl.depthMask(true);gl.depthFunc(gl.LESS)}
  }
  if(!diagnostic)canvas.dataset.culledTriangles=String(culled);return triangles;
 }
 function draw(view,diagnostic=false){
  if(view.projection!=='panorama')return drawPerspective(view,diagnostic);
  const w=canvas.width,h=canvas.height,limit=Math.min(4096,gl.getParameter(gl.MAX_TEXTURE_SIZE),gl.getParameter(gl.MAX_RENDERBUFFER_SIZE));
  const source=panoramaSource(view,w,h,limit,view.panoramaSamples??1.5),src=depthTarget(source.w,source.h,'panorama');
  const faces=drawPerspective({...view,pitch:source.pitch,fov:source.fov},diagnostic,src);
  const dest=diagnostic?depthTarget(w,h):null;
  gl.bindFramebuffer(gl.FRAMEBUFFER,dest?.fb??null);gl.viewport(0,0,w,h);gl.disable(gl.DEPTH_TEST);gl.depthMask(false);gl.disable(gl.DITHER);
  try{
   gl.useProgram(panoramaProgram);gl.bindVertexArray(seaVAO);
   gl.activeTexture(gl.TEXTURE4);gl.bindTexture(gl.TEXTURE_2D,src.tex);
   gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,diagnostic||(view.inspectStyle&&view.inspectStyle!=='normal')?gl.NEAREST:gl.LINEAR);
   gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,diagnostic||(view.inspectStyle&&view.inspectStyle!=='normal')?gl.NEAREST:gl.LINEAR);
   gl.uniform1i(panoramaL.source,4);gl.uniform1i(panoramaL.diagnostic,diagnostic?1:0);gl.uniform1i(panoramaL.transparentSky,transparentSky?1:0);
   gl.uniform3f(panoramaL.angles,source.half,source.center,source.halfY);
   gl.uniform1f(panoramaL.sourcePitch,source.pitch*DEG);
   const f=1/Math.tan(source.fov*DEG/2);gl.uniform2f(panoramaL.sourceScale,f,f*source.w/source.h);
   gl.drawArrays(gl.TRIANGLES,0,3);
  }finally{gl.bindTexture(gl.TEXTURE_2D,null);gl.activeTexture(gl.TEXTURE0);gl.depthMask(true);gl.enable(gl.DEPTH_TEST);gl.enable(gl.DITHER)}
  canvas.dataset.projectionSource=source.w+' × '+source.h;
  return faces;
 }
 function readDepth(view){
  const w=canvas.width,h=canvas.height,rgba=new Uint8Array(w*h*4);
  try{draw(view,true);gl.readPixels(0,0,w,h,gl.RGBA,gl.UNSIGNED_BYTE,rgba);if(gl.getError()!==gl.NO_ERROR)throw Error('稜線診断の読み出し失敗');return {rgba,w,h}}
  finally{gl.bindFramebuffer(gl.FRAMEBUFFER,null);gl.enable(gl.DITHER)}
 }
 function inspect(view,x,y){
  const o=view.camera?.position??[0,0,view.eye],localRay=viewRay(view,x,y,canvas.width/canvas.height),ray=view.camera?rotateCameraVector(view.camera.frame,localRay):localRay;
  const candidates=[...meshes.entries()].map(([key,m])=>({key,m,q:selectMesh(m,{...view,meshStep:m.layer==='near'?(view.nearMeshStep??view.meshStep):view.meshStep}),entry:rayBox(o,ray,m.bounds)})).filter(v=>v.q?.count&&Number.isFinite(v.entry)).sort((a,b)=>a.entry-b.entry);
  let hit=null;
  for(const {key,m,q,entry} of candidates){
   if(hit&&entry>hit.distance)break;
   const p=readBuffer(m.vertex,new Float32Array(m.vertexCount*3)),idx=readBuffer(q.index,new Uint32Array(q.count)),codes=readBuffer(m.provenance,new Uint8Array(m.vertexCount));
   const waterLookup=view.waterTexture&&materialMask?point=>materialWaterAt(materialMask,point,observer):null;
   const v=intersectMesh(p,idx,codes,o,ray,hit?.distance??120000,view.seaMode==='off',.25,waterLookup);
   if(v){const loc=geographic(o.map((z,i)=>z+ray[i]*v.distance),observer);hit={...v,...loc,sampleInfo:v.ids.map(j=>m.sampleInfo?.[j]??0),waterTexture:waterLookup?waterLookup(o.map((z,i)=>z+ray[i]*v.distance)):0,coverClass:view.showCover&&cover?materialWaterAt(cover,o.map((z,i)=>z+ray[i]*v.distance),observer):0,key,layer:m.layer,z:m.region?.z,vertices:v.vertices.map(p=>geographic(p,observer))}}
  }
  return hit;
 }
 return {upload,setTopology,draw,readDepth,setSeaMasks,setMaterialWaterMask,setCoverMask,subjectLight,inspect,gl};
}
