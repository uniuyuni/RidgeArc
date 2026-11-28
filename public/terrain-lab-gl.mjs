import {DEG} from './core.mjs';
const vs=`#version 300 es
precision highp float;
layout(location=0) in vec3 position;
layout(location=1) in float material;
uniform vec3 eye,right,up,forward;
uniform vec2 scale;
out vec3 world;out float water;
void main(){
 vec3 p=position-eye;
 float z=dot(p,forward);
 float near=.25,far=3000.;
 gl_Position=vec4(dot(p,right)*scale.x,dot(p,up)*scale.y,((far+near)*z-2.*far*near)/(far-near),z);
 world=position;water=material;
}`;
const fs=`#version 300 es
precision highp float;
in vec3 world;in float water;
uniform vec3 eye;
out vec4 color;
void main(){
 float d=length(world-eye);
 float t=clamp(log(1.+d/30.)/log(1.+70000./30.),0.,1.);
 vec3 land=vec3(25.,43.,56.)+vec3(107.,108.,112.)*t+vec3(26.,19.,-10.)*exp(-d/250.);
 color=vec4(mix(land,vec3(82.,109.,132.),step(.5,water))/255.,1.);
}`;
export function createMeshRenderer(canvas){
 const gl=canvas.getContext('webgl2',{antialias:true,depth:true,alpha:false,preserveDrawingBuffer:true});
 if(!gl)throw Error('WebGL2 が利用できません');
 const shader=(kind,src)=>{const s=gl.createShader(kind);gl.shaderSource(s,src);gl.compileShader(s);if(!gl.getShaderParameter(s,gl.COMPILE_STATUS))throw Error(gl.getShaderInfoLog(s));return s};
 const program=gl.createProgram();gl.attachShader(program,shader(gl.VERTEX_SHADER,vs));gl.attachShader(program,shader(gl.FRAGMENT_SHADER,fs));gl.linkProgram(program);
 if(!gl.getProgramParameter(program,gl.LINK_STATUS))throw Error(gl.getProgramInfoLog(program));
 const vao=gl.createVertexArray();gl.bindVertexArray(vao);
 const vertex=gl.createBuffer(),material=gl.createBuffer(),index=gl.createBuffer();
 let count=0;
 function upload(mesh){
  gl.bindVertexArray(vao);gl.bindBuffer(gl.ARRAY_BUFFER,vertex);gl.bufferData(gl.ARRAY_BUFFER,mesh.positions,gl.STATIC_DRAW);gl.enableVertexAttribArray(0);gl.vertexAttribPointer(0,3,gl.FLOAT,false,0,0);
  gl.bindBuffer(gl.ARRAY_BUFFER,material);gl.bufferData(gl.ARRAY_BUFFER,mesh.materials,gl.STATIC_DRAW);gl.enableVertexAttribArray(1);gl.vertexAttribPointer(1,1,gl.UNSIGNED_BYTE,false,0,0);
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER,index);gl.bufferData(gl.ELEMENT_ARRAY_BUFFER,mesh.indices,gl.STATIC_DRAW);count=mesh.indices.length;
  if(gl.getError()!==gl.NO_ERROR)throw Error('地形メッシュのGPU転送失敗');
 }
 const locations=Object.fromEntries(['eye','right','up','forward','scale'].map(n=>[n,gl.getUniformLocation(program,n)]));
 function draw({az,pitch,fov,eye}){
  const w=canvas.width,h=canvas.height,a=az*DEG,p=pitch*DEG,c=Math.cos(p),s=Math.sin(p),f=1/Math.tan(fov*DEG/2);
  gl.viewport(0,0,w,h);gl.clearColor(.49,.64,.74,1);gl.clearDepth(1);gl.enable(gl.DEPTH_TEST);gl.depthFunc(gl.LESS);gl.disable(gl.CULL_FACE);gl.clear(gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT);
  gl.useProgram(program);gl.bindVertexArray(vao);
  gl.uniform3f(locations.eye,0,0,eye);gl.uniform3f(locations.right,Math.cos(a),-Math.sin(a),0);
  gl.uniform3f(locations.up,-Math.sin(a)*s,-Math.cos(a)*s,c);
  gl.uniform3f(locations.forward,Math.sin(a)*c,Math.cos(a)*c,s);
  gl.uniform2f(locations.scale,f,f*w/h);if(count>0)gl.drawElements(gl.TRIANGLES,count,gl.UNSIGNED_INT,0);
 }
 return {upload,draw,gl};
}
