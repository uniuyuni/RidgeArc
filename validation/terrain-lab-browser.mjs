import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {resolve,extname,sep} from 'node:path';
import assert from 'node:assert/strict';
import {chromium} from 'playwright';
const root=resolve('public'),server=createServer(async(req,res)=>{
 try{let p=resolve(root,'.'+new URL(req.url,'http://localhost').pathname);if(!p.startsWith(root+sep)){res.writeHead(403).end();return}
 if(!extname(p))p=resolve(p,'index.html');
 res.setHeader('Content-Type',extname(p)==='.mjs'?'text/javascript':'text/html; charset=utf-8');res.end(await readFile(p));
 }catch{res.writeHead(404).end()}
});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
let browser;
try{
 browser=await chromium.launch({channel:'chrome',headless:true,args:['--no-sandbox','--enable-unsafe-swiftshader','--use-angle=swiftshader']});
 const page=await browser.newPage({viewport:{width:1100,height:760}}),errors=[];page.on('pageerror',e=>errors.push(e.message));
 await page.goto('http://127.0.0.1:'+server.address().port+'/terrain-lab/?fixture');
 try{await page.waitForSelector('#terrain[data-ready=true]',{timeout:20000})}
 catch(e){console.error('Terrain Lab status:',await page.locator('#status').textContent(),errors);throw e}
 console.log('Terrain Lab status:',await page.locator('#status').textContent());
 assert.equal(await page.locator('#terrain').getAttribute('data-triangles'),String(256*256*2));
 const result=await page.evaluate(async()=>{
  const {createMeshRenderer}=await import('/terrain-lab-gl.mjs');
  const canvas=document.createElement('canvas');canvas.width=canvas.height=100;const r=createMeshRenderer(canvas);
  const positions=new Float32Array([-3000,60000,-3000,3000,60000,-3000,0,60000,3000,-.5,10,-.5,.5,10,-.5,0,10,.5]);
  const material=new Uint8Array(6);
  const view={az:0,pitch:0,fov:30,eye:0},read=()=>{const p=new Uint8Array(4);r.gl.readPixels(50,50,1,1,r.gl.RGBA,r.gl.UNSIGNED_BYTE,p);return [...p]};
  r.draw(view);const initialError=r.gl.getError();
  r.upload({positions,materials:material,indices:new Uint32Array([0,1,2])});r.draw(view);const far=read();
  r.upload({positions,materials:material,indices:new Uint32Array([3,4,5])});r.draw(view);const near=read();
  r.upload({positions,materials:material,indices:new Uint32Array([3,4,5])});r.upload({positions,materials:material,indices:new Uint32Array([0,1,2]),refinedIndices:new Uint32Array(0)},'far','base');r.draw({...view,mode:'base'});const both=read();r.draw({...view,mode:'near'});const nearOnly=read();
  const {extractRidges,depthAt}=await import('/terrain-lab-ridge.mjs');
  // Far upper rectangle and nearer lower rectangle overlap: visible second ridge.
  const p=new Float32Array([-5000,60000,-5000,5000,60000,-5000,-5000,60000,5000,5000,60000,5000,-2000,30000,-3000,2000,30000,-3000,-2000,30000,0,2000,30000,0]);
  r.upload({positions:p,materials:new Uint8Array(8),indices:new Uint32Array([0,1,2,1,3,2,4,5,6,5,7,6])});
  r.draw({...view,mode:'near',style:'distance'});const originalColor=read();r.draw({...view,mode:'near',style:'landscape'});const landscapeColor=read();r.draw({...view,mode:'near',style:'natural'});const naturalColor=read();r.draw({...view,mode:'near',style:'soft'});const softColor=read();
  const d=r.readDepth({...view,mode:'near'}),lines=extractRidges(d.rgba,d.w,d.h);
  const seaCanvas=document.createElement('canvas');seaCanvas.width=seaCanvas.height=100;const sr=createMeshRenderer(seaCanvas),wet={data:new Uint8Array([255]),n:1,rect:[.5,.5,1,1],factor:1},dry={...wet,data:new Uint8Array([1])},sv={az:0,pitch:-5,fov:30,eye:2,style:'landscape'};
  const seaRead=()=>{const p=new Uint8Array(4);sr.gl.readPixels(50,50,1,1,sr.gl.RGBA,sr.gl.UNSIGNED_BYTE,p);return [...p]};
  sr.setSeaMasks(wet,wet);sr.draw(sv);const seaColor=seaRead();sr.draw({...sv,seaMode:'mesh'});const seaOff=seaRead();const seaDepth=sr.readDepth(sv),seaD=depthAt(seaDepth.rgba,100,100,50,50);
  sr.setSeaMasks(dry,wet);sr.draw(sv);const seaVeto=seaRead();sr.draw({...sv,seaMode:'continuous'});const seaFilled=seaRead();const unknownDepth=sr.readDepth({...sv,seaMode:'continuous'}),unknownD=depthAt(unknownDepth.rgba,100,100,50,50);sr.draw({...sv,pitch:20,seaMode:'continuous'});const skyUnfilled=seaRead();sr.setSeaMasks(wet,wet);sr.upload({positions:new Float32Array([-2,10,-2,2,10,-2,0,10,3]),materials:new Uint8Array(3),indices:new Uint32Array([0,1,2])});sr.draw(sv);const landColor=seaRead();sr.setSeaMasks(dry,wet);sr.draw({...sv,seaMode:'analytic'});const dryLand=seaRead();sr.draw({...sv,seaMode:'continuous'});const filledLand=seaRead();
  const {solarFrame,direction}=await import('/terrain-lab-light.mjs');const lr=createMeshRenderer(Object.assign(document.createElement('canvas'),{width:100,height:100}));
  const frame={sun:direction(0,45),right:[1,0,0],up:[0,-Math.SQRT1_2,Math.SQRT1_2],apparent:direction(0,45),geo:45,radius:.266};
  const blocker={positions:new Float32Array([-50,50,50,50,50,50,-50,100,50,50,100,50]),materials:new Uint8Array(4),indices:new Uint32Array([0,1,2,1,3,2])};
  lr.upload(blocker);lr.draw({...view,eye:2,solarFrame:frame,castShadows:true});const blocked=lr.subjectLight([0,10,0],frame),clear=lr.subjectLight([300,10,0],frame);lr.draw({...view,eye:2,solarFrame:frame,castShadows:true,filterShadow:false});const solarError=lr.gl.getError();
  const rr=createMeshRenderer(Object.assign(document.createElement('canvas'),{width:100,height:100}));rr.upload({positions:new Float32Array([-30,5,0,30,5,0,-30,55,0,30,55,0]),materials:new Uint8Array(4),indices:new Uint32Array([0,2,1,1,2,3])});const night={...frame,sun:direction(0,-10),apparent:direction(0,-10),geo:-10};const rv={az:0,pitch:-45,fov:30,eye:20,solarFrame:night};const rrRead=()=>{const p=new Uint8Array(4);rr.gl.readPixels(50,50,1,1,rr.gl.RGBA,rr.gl.UNSIGNED_BYTE,p);return [...p]};rr.draw({...rv,reliefLighting:true});const reliefNight=rrRead();rr.draw({...rv,reliefLighting:false});const legacyNight=rrRead();
  const cr=createMeshRenderer(Object.assign(document.createElement('canvas'),{width:100,height:100}));cr.upload({positions:new Float32Array([-1,10,-1,1,10,-1,0,10,1]),materials:new Uint8Array(3),indices:new Uint32Array([0,1,2])});cr.upload({positions:new Float32Array([100,10,-1,102,10,-1,101,10,1]),materials:new Uint8Array(3),indices:new Uint32Array([0,1,2])},'outside','base');const cullCount=cr.draw(view),allCount=cr.draw({...view,cull:false});
  return {blocked,clear,solarError,reliefNight,legacyNight,cullCount,allCount,seaColor,seaOff,seaD,seaVeto,seaFilled,unknownD,skyUnfilled,dryLand,filledLand,landColor,far,near,both,nearOnly,initialError,originalColor,landscapeColor,naturalColor,softColor,skyline:lines.skyline[50],edges:lines.edges.filter(e=>e.x===50),upper:depthAt(d.rgba,100,100,50,40),lower:depthAt(d.rgba,100,100,50,55)};
 });
 assert.equal(result.cullCount,1);assert.equal(result.allCount,2);assert.ok(result.reliefNight[0]>result.legacyNight[0]);assert.equal(result.blocked,'shadow');assert.equal(result.clear,'provisional-lit');assert.equal(result.solarError,0);assert.ok(result.seaColor.slice(0,3).every((v,i)=>Math.abs(v-[91,126,151][i])<=1));assert.notDeepEqual(result.seaColor,result.seaOff);assert.deepEqual(result.seaVeto,result.seaOff);assert.deepEqual(result.seaFilled,result.seaColor);assert.equal(result.unknownD,null);assert.deepEqual(result.skyUnfilled,result.seaOff);assert.deepEqual(result.dryLand,result.filledLand);assert.ok(result.seaD>15&&result.seaD<40);assert.notDeepEqual(result.landColor,result.seaColor);assert.notDeepEqual(result.originalColor,result.landscapeColor);assert.notDeepEqual(result.naturalColor,result.landscapeColor);assert.notDeepEqual(result.softColor,result.naturalColor);assert.equal(result.initialError,0,'empty initial frame must not set GL error');assert.notDeepEqual(result.far,result.near);assert.deepEqual(result.both,result.near);assert.deepEqual(result.nearOnly,result.near);assert.ok(result.skyline>0&&result.skyline<50);assert.ok(result.edges.some(e=>e.far>59000&&e.near<31000));assert.ok(Math.abs(result.upper-60000)<1&&Math.abs(result.lower-30000)<1);
 await page.locator('#height').fill('10');await page.locator('#height').dispatchEvent('input');
 await page.waitForFunction(()=>document.querySelector('#heightOut').value==='10.0m');
 await page.locator('#lighting').selectOption('fixed');await page.locator('#minute').fill('1000');await page.waitForFunction(()=>document.querySelector('#timeOut').value==='16:40');
 assert.equal(await page.locator('#style').inputValue(),'landscape');const bb=await page.locator('#terrain').boundingBox(),az0=Number(await page.locator('#az').inputValue());await page.mouse.move(bb.x+bb.width/2,bb.y+bb.height/2);await page.mouse.down();await page.mouse.move(bb.x+bb.width/2+1,bb.y+bb.height/2);await page.mouse.up();const az1=Number(await page.locator('#az').inputValue());assert.ok(Math.abs(az1-az0)>0&&Math.abs(az1-az0)<.1,'one pixel pan must not quantize to 0.1 degree');await page.locator('#reset').click();const nativeFaces=256*256*2;await page.waitForFunction(n=>+document.querySelector('#terrain').dataset.drawnTriangles===n,nativeFaces);await page.locator('#meshStep').selectOption('4');await page.waitForFunction(n=>+document.querySelector('#terrain').dataset.drawnTriangles<n,nativeFaces);const medium=Number(await page.locator('#terrain').getAttribute('data-drawn-triangles'));await page.locator('#meshStep').selectOption('16');await page.waitForFunction(n=>+document.querySelector('#terrain').dataset.drawnTriangles<n,medium);console.log('Mesh levels',nativeFaces,medium,await page.locator('#terrain').getAttribute('data-drawn-triangles'));await page.locator('#meshStep').selectOption('1');await page.waitForFunction(n=>+document.querySelector('#terrain').dataset.drawnTriangles===n,nativeFaces);const full=await page.locator('#terrain').evaluate(c=>[c.width,c.height]);await page.locator('#quality').selectOption('low');await page.waitForFunction(([w,h])=>{const c=document.querySelector('#terrain');return Math.abs(c.width-w*.5)<=1&&Math.abs(c.height-h*.5)<=1},full);assert.equal(await page.locator('#terrain').getAttribute('data-triangles'),String(256*256*2));await page.locator('#quality').selectOption('high');await page.waitForFunction(([w,h])=>{const c=document.querySelector('#terrain');return c.width===w&&c.height===h},full);assert.equal(await page.locator('#ridgeMode').inputValue(),'off');await page.locator('#ridgeMode').selectOption('sensitive');await page.waitForSelector('#ridgeOverlay[data-ready=true]',{state:'attached',timeout:20000});await page.locator('#ridgeMode').selectOption('distance');await page.waitForFunction(()=>document.querySelector('#ridgeStats').textContent.includes('5kmごとの人工色'));await page.locator('#ridgeMode').selectOption('off');await page.waitForFunction(()=>!document.querySelector('#ridgeOverlay').dataset.ready);assert.deepEqual(errors,[]);console.log('Terrain Lab native mesh browser and depth test',result);
}finally{await browser?.close();await new Promise(r=>server.close(r))}
