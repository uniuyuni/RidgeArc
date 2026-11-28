import {DEG} from './core.mjs';
const vs=`#version 300 es
precision highp float;
layout(location=0) in vec3 position;
layout(location=1) in float material;
uniform vec3 eye,right,up,forward;
uniform vec2 scale;
out vec3 world;out float water;out float depthZ;
void main(){
 vec3 p=position-eye;
 float z=dot(p,forward);
 float near=.25,far=120000.;
 gl_Position=vec4(dot(p,right)*scale.x,dot(p,up)*scale.y,((far+near)*z-2.*far*near)/(far-near),z);
 world=position;water=material;depthZ=z;
}`;
const fs=`#version 300 es
precision highp float;
in vec3 world;in float water;in float depthZ;
uniform vec3 eye;
uniform bool diagnostic,landscape;
uniform float shadeStrength;
out vec4 color;
void main(){
 gl_FragDepth=log2(1.+max(0.,depthZ))/log2(120001.);
 if(diagnostic){
  float q=floor(clamp(depthZ/120000.,0.,1.)*16777215.+.5);
  color=vec4(floor(q/65536.),floor(mod(q,65536.)/256.),mod(q,256.),255.)/255.;return;
 }
 float d=length(world-eye);
 float t=clamp(log(1.+d/30.)/log(1.+70000./30.),0.,1.);
 vec3 land=vec3(25.,43.,56.)+vec3(107.,108.,112.)*t+vec3(26.,19.,-10.)*exp(-d/250.);
 if(!landscape){color=vec4(mix(land,vec3(82.,109.,132.),step(.5,water))/255.,1.);return;}
 // Face normal from the rendered triangle; no vertex duplication.
 // Orient upward regardless of triangle winding.
 vec3 n=cross(dFdx(world),dFdy(world));
 float len=length(n);n=len>1e-8?n/len:vec3(0.,0.,1.);
 if(n.z<0.)n=-n;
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
 // Water uses one neutral color. Unknown regions are not painted as water.
 color=vec4(mix(land,vec3(91.,126.,151.),step(.5,water))/255.,1.);
}`;
export function createMeshRenderer(canvas){
 const gl=canvas.getContext('webgl2',{antialias:true,depth:true,alpha:false,preserveDrawingBuffer:true});
 if(!gl)throw Error('WebGL2 が利用できません');
 const shader=(kind,src)=>{const s=gl.createShader(kind);gl.shaderSource(s,src);gl.compileShader(s);if(!gl.getShaderParameter(s,gl.COMPILE_STATUS))throw Error(gl.getShaderInfoLog(s));return s};
 const program=gl.createProgram();gl.attachShader(program,shader(gl.VERTEX_SHADER,vs));gl.attachShader(program,shader(gl.FRAGMENT_SHADER,fs));gl.linkProgram(program);
 if(!gl.getProgramParameter(program,gl.LINK_STATUS))throw Error(gl.getProgramInfoLog(program));
 const meshes=new Map();
 function dispose(m){if(!m)return;gl.deleteVertexArray(m.vao);for(const b of m.buffers)gl.deleteBuffer(b)}
 function upload(mesh,key='near',layer='near'){
  dispose(meshes.get(key));
  const vao=gl.createVertexArray();gl.bindVertexArray(vao);
  const vertex=gl.createBuffer(),material=gl.createBuffer(),index=gl.createBuffer(),buffers=[vertex,material,index];
  gl.bindBuffer(gl.ARRAY_BUFFER,vertex);gl.bufferData(gl.ARRAY_BUFFER,mesh.positions,gl.STATIC_DRAW);gl.enableVertexAttribArray(0);gl.vertexAttribPointer(0,3,gl.FLOAT,false,0,0);
  gl.bindBuffer(gl.ARRAY_BUFFER,material);gl.bufferData(gl.ARRAY_BUFFER,mesh.materials,gl.STATIC_DRAW);gl.enableVertexAttribArray(1);gl.vertexAttribPointer(1,1,gl.UNSIGNED_BYTE,false,0,0);
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER,index);gl.bufferData(gl.ELEMENT_ARRAY_BUFFER,mesh.indices,gl.STATIC_DRAW);
  let refined=null;if(mesh.refinedIndices){refined=gl.createBuffer();buffers.push(refined);gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER,refined);gl.bufferData(gl.ELEMENT_ARRAY_BUFFER,mesh.refinedIndices,gl.STATIC_DRAW)}
  function loadLevels(levels){return Object.fromEntries(Object.entries(levels??{}).map(([k,a])=>{const b=gl.createBuffer();buffers.push(b);gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER,b);gl.bufferData(gl.ELEMENT_ARRAY_BUFFER,a,gl.STATIC_DRAW);return [k,{index:b,count:a.length}]}))}
  const levels=loadLevels(mesh.levels),refinedLevels=loadLevels(mesh.refinedLevels);
  if(gl.getError()!==gl.NO_ERROR)throw Error('地形メッシュのGPU転送失敗');
  meshes.set(key,{vao,buffers,index,count:mesh.indices.length,refined,refinedCount:mesh.refinedIndices?.length??0,layer,levels,refinedLevels});
 }
 const locations=Object.fromEntries(['eye','right','up','forward','scale','diagnostic','landscape','shadeStrength'].map(n=>[n,gl.getUniformLocation(program,n)]));
 let target=null;
 function depthTarget(w,h){
  if(target&&target.w===w&&target.h===h)return target;
  if(target){gl.deleteFramebuffer(target.fb);gl.deleteTexture(target.tex);gl.deleteRenderbuffer(target.depth)}
  const fb=gl.createFramebuffer(),tex=gl.createTexture(),depth=gl.createRenderbuffer();
  gl.bindTexture(gl.TEXTURE_2D,tex);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.NEAREST);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.NEAREST);gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA8,w,h,0,gl.RGBA,gl.UNSIGNED_BYTE,null);
  gl.bindRenderbuffer(gl.RENDERBUFFER,depth);gl.renderbufferStorage(gl.RENDERBUFFER,gl.DEPTH_COMPONENT24,w,h);
  gl.bindFramebuffer(gl.FRAMEBUFFER,fb);gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.COLOR_ATTACHMENT0,gl.TEXTURE_2D,tex,0);gl.framebufferRenderbuffer(gl.FRAMEBUFFER,gl.DEPTH_ATTACHMENT,gl.RENDERBUFFER,depth);
  if(gl.checkFramebufferStatus(gl.FRAMEBUFFER)!==gl.FRAMEBUFFER_COMPLETE){gl.bindFramebuffer(gl.FRAMEBUFFER,null);gl.deleteFramebuffer(fb);gl.deleteTexture(tex);gl.deleteRenderbuffer(depth);target=null;throw Error('稜線診断バッファの初期化失敗')}
  gl.bindFramebuffer(gl.FRAMEBUFFER,null);return target={fb,tex,depth,w,h};
 }
 function draw({az,pitch,fov,eye,mode='detail',style='distance',meshStep='1'},diagnostic=false){
  const w=canvas.width,h=canvas.height,a=az*DEG,p=pitch*DEG,c=Math.cos(p),s=Math.sin(p),f=1/Math.tan(fov*DEG/2);
  gl.bindFramebuffer(gl.FRAMEBUFFER,diagnostic?depthTarget(w,h).fb:null);
  if(diagnostic)gl.disable(gl.DITHER);else gl.enable(gl.DITHER);
  gl.viewport(0,0,w,h);if(diagnostic)gl.clearColor(0,0,0,0);else gl.clearColor(.49,.64,.74,1);gl.clearDepth(1);gl.enable(gl.DEPTH_TEST);gl.depthFunc(gl.LESS);gl.disable(gl.CULL_FACE);gl.clear(gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT);
  gl.useProgram(program);gl.uniform1i(locations.diagnostic,diagnostic?1:0);gl.uniform1i(locations.landscape,style==='distance'?0:1);gl.uniform1f(locations.shadeStrength,style==='natural'?.45:style==='soft'?.2:1);
  gl.uniform3f(locations.eye,0,0,eye);gl.uniform3f(locations.right,Math.cos(a),-Math.sin(a),0);
  gl.uniform3f(locations.up,-Math.sin(a)*s,-Math.cos(a)*s,c);
  gl.uniform3f(locations.forward,Math.sin(a)*c,Math.cos(a)*c,s);
  gl.uniform2f(locations.scale,f,f*w/h);
  let triangles=0;
  for(const m of meshes.values()){
   if(mode==='near'&&m.layer!=='near'||mode==='base'&&m.layer==='detail')continue;
   const refined=mode==='detail'&&m.refined,level=(refined?m.refinedLevels:m.levels)[meshStep],count=level?.count??(refined?m.refinedCount:m.count);
   if(!count)continue;gl.bindVertexArray(m.vao);gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER,level?.index??(refined?m.refined:m.index));gl.drawElements(gl.TRIANGLES,count,gl.UNSIGNED_INT,0);triangles+=count/3;
  }
  return triangles;
 }
 function readDepth(view){
  const w=canvas.width,h=canvas.height,rgba=new Uint8Array(w*h*4);
  try{draw(view,true);gl.readPixels(0,0,w,h,gl.RGBA,gl.UNSIGNED_BYTE,rgba);if(gl.getError()!==gl.NO_ERROR)throw Error('稜線診断の読み出し失敗');return {rgba,w,h}}
  finally{gl.bindFramebuffer(gl.FRAMEBUFFER,null);gl.enable(gl.DITHER)}
 }
 return {upload,draw,readDepth,gl};
}
