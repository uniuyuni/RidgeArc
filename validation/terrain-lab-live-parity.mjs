// Compare original Lab before FIELD integration with current Lab itself.
// No FIELD adapter, no synthetic DEM. Capture the same camera and clock.
import {createServer} from 'node:http';
import {readFile,mkdir,writeFile} from 'node:fs/promises';
import {resolve,extname,sep} from 'node:path';
import assert from 'node:assert/strict';
import {chromium} from 'playwright';
import {PNG} from 'pngjs';
const server=createServer(async(req,res)=>{
 try{
  const url=new URL(req.url,'http://localhost'),old=url.pathname.startsWith('/baseline/');
  const root=resolve(old?'lab-baseline/public':'public'),pathname=old?url.pathname.slice('/baseline'.length):url.pathname;
  let file=resolve(root,'.'+pathname);if(!file.startsWith(root+sep)){res.writeHead(403).end();return}
  if(!extname(file))file=resolve(file,'index.html');
  res.setHeader('Content-Type',extname(file)==='.mjs'?'text/javascript':extname(file)==='.png'?'image/png':'text/html; charset=utf-8');res.end(await readFile(file));
 }catch{res.writeHead(404).end()}
});
await mkdir('validation-output',{recursive:true});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
let browser;
try{
 browser=await chromium.launch({channel:'chrome',headless:true,args:['--no-sandbox','--enable-unsafe-swiftshader','--use-angle=swiftshader']});
 const context=await browser.newContext({viewport:{width:1100,height:900},deviceScaleFactor:1});
 async function capture(name,prefix,comparison=null){
  const page=await context.newPage(),errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  await page.addInitScript(()=>{
   const Real=window.Worker;
   window.Worker=class extends Real{
    constructor(url,...args){super(url,...args);if(String(url).includes('terrain-lab-worker.mjs'))this.addEventListener('message',e=>{const m=e.data;if(m.type==='done')window.__labDone=m;if(m.type==='mesh'&&m.layer==='near')window.__labNear={ground:m.ground,subjectHeight:m.subjectHeight,region:m.region,counts:m.counts};if(m.type==='error')window.__labError=m.message})}
    postMessage(data,...args){if(data.observer)window.__labRequest=data;return super.postMessage(data,...args)}
   };
  });
  try{
   await page.goto('http://127.0.0.1:'+server.address().port+prefix+'/terrain-lab/'+(comparison?.search??''));
   if(comparison){await page.evaluate(({width,height})=>{const c=document.querySelector('#terrain');c.style.width=width+'px';c.style.height=height+'px'},comparison)}else await page.evaluate(()=>{for(const [id,value] of Object.entries({az:116.6,pitch:4.5,fov:9,height:1.6,date:'2026-11-30',minute:422,style:'landscape',lighting:'solar',meshStep:'1',seaMode:'continuous'})){const e=document.getElementById(id);e.value=String(value);e.dispatchEvent(new Event('input'));e.dispatchEvent(new Event('change'))}});
   await page.waitForFunction(()=>document.querySelector('#terrain').dataset.farReady==='true'||window.__labError,null,{timeout:420000});
   assert.equal(await page.evaluate(()=>window.__labError),undefined);
   await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
   const result=await page.evaluate(()=>{const c=document.querySelector('#terrain');return {image:c.toDataURL('image/png'),width:c.width,height:c.height,status:document.querySelector('#status').textContent,light:document.querySelector('#lightStats').textContent,faces:c.dataset.drawnTriangles,near:window.__labNear,done:window.__labDone,request:window.__labRequest,view:Object.fromEntries(['az','pitch','fov','height','date','minute','style','lighting','meshStep','seaMode'].map(id=>[id,document.getElementById(id).value]))}});
   assert.equal(await page.locator('#terrain').getAttribute('data-ready'),'true');
   const {image,...metadata}=result,bytes=Buffer.from(image.split(',')[1],'base64');
   await writeFile('validation-output/'+name+'.png',bytes);await writeFile('validation-output/'+name+'.json',JSON.stringify({...metadata,errors},null,2));
   console.log('LAB LIVE',name,JSON.stringify({status:metadata.status,near:metadata.near,faces:metadata.faces,view:metadata.view,errors,done:metadata.done,request:metadata.request}));
   assert.deepEqual(errors,[]);
   return {metadata,pixels:PNG.sync.read(bytes)};
  }finally{await page.close()}
 }
 await context.route('https://unpkg.com/leaflet@1.9.4/dist/**',async route=>{const name=new URL(route.request().url()).pathname.split('/dist/')[1];await route.fulfill({path:resolve('node_modules/leaflet/dist',name)})});
 const old=await capture('before-field','/baseline'),current=await capture('current-lab','');
 assert.deepEqual(old.metadata.view,current.metadata.view);
 assert.equal(old.pixels.width,current.pixels.width);assert.equal(old.pixels.height,current.pixels.height);
 let changed=0,maxDelta=0,sum=0;const diff=new PNG({width:old.pixels.width,height:old.pixels.height});
 for(let i=0;i<old.pixels.data.length;i+=4){let delta=0;for(let k=0;k<3;k++)delta=Math.max(delta,Math.abs(old.pixels.data[i+k]-current.pixels.data[i+k]));changed+=delta>0;maxDelta=Math.max(maxDelta,delta);sum+=delta;diff.data[i]=Math.min(255,delta*8);diff.data[i+1]=0;diff.data[i+2]=0;diff.data[i+3]=255}
 const total=old.pixels.width*old.pixels.height,report={changed,total,changedFraction:changed/total,maxDelta,meanMaxChannelDelta:sum/total,sameFaces:old.metadata.faces===current.metadata.faces,sameNear:JSON.stringify(old.metadata.near)===JSON.stringify(current.metadata.near),tileFailures:[old.metadata.done?.tileFailures,current.metadata.done?.tileFailures]};
 await writeFile('validation-output/difference.png',PNG.sync.write(diff));await writeFile('validation-output/comparison.json',JSON.stringify(report,null,2));console.log('LAB LIVE PARITY',JSON.stringify(report));
 // Missing data may vary across runs; treat differences as evidence, not
 // proof of a regression until acquisition completeness has been checked.
 assert.equal(report.changed,0,'Lab image differs; inspect artifacts and DEM acquisition status');
 // Test the real FIELD call path, before its 2D UI overlays are applied.
 // No renderer or worker changes for this test.
 const page=await context.newPage(),errors=[];
 page.on('pageerror',e=>errors.push(e.message));
 await page.addInitScript(()=>{
  const Original=window.Worker;
  window.Worker=class extends Original{
   constructor(url,...args){super(url,...args);this.isMesh=String(url).includes('terrain-lab-worker.mjs');if(this.isMesh)this.addEventListener('message',e=>{if(e.data.type==='done')window.__meshDone=e.data;if(e.data.type==='error')window.__meshError=e.data.message})}
   postMessage(data,...args){if(this.isMesh){window.__meshRequest=data;window.__meshDone=null}return super.postMessage(data,...args)}
  };
  const original=CanvasRenderingContext2D.prototype.drawImage;
  CanvasRenderingContext2D.prototype.drawImage=function(source,...args){
   if(this.canvas.id==='ridge'&&source instanceof HTMLCanvasElement&&source.dataset.nearRegion)window.__meshSurface=source;
   return original.call(this,source,...args);
  };
 });
 await page.goto('http://127.0.0.1:'+server.address().port+'/field/?scene=amaharashi&renderer=mesh');
 await page.waitForFunction(()=>window.__meshError||window.__meshDone&&window.__meshSurface&&document.querySelector('#ridge').dataset.activeRenderer==='mesh',null,{timeout:420000});
 assert.equal(await page.evaluate(()=>window.__meshError),undefined);
 await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
 const field=await page.evaluate(()=>{const c=window.__meshSurface;return {image:c.toDataURL('image/png'),width:c.width,height:c.height,url:document.querySelector('#meshCompare').href,request:window.__meshRequest,done:window.__meshDone,diagnostics:{...document.querySelector('#ridge').dataset}}});
 const {image,...fieldMeta}=field,fieldBytes=Buffer.from(image.split(',')[1],'base64');
 await writeFile('validation-output/field-terrain.png',fieldBytes);await writeFile('validation-output/field-terrain.json',JSON.stringify({...fieldMeta,errors},null,2));assert.deepEqual(errors,[]);
 await page.close();
 const link=new URL(field.url),matched=await capture('field-matched-lab','',{search:link.search,width:field.width,height:field.height}),fp=PNG.sync.read(fieldBytes);
 assert.equal(fp.width,matched.pixels.width);assert.equal(fp.height,matched.pixels.height);
 const keys=['observer','subject','bearing','allAround','preserveRelief'];for(const k of keys)assert.deepEqual(field.request[k],matched.metadata.request[k],k);
 let opaque=0,nonopaque=0,different=0,max=0;const fieldDiff=new PNG({width:fp.width,height:fp.height});
 for(let i=0;i<fp.data.length;i+=4){
  // The Lab has an opaque sky; compare the actual opaque ground only.
  if(fp.data[i+3]!==255){nonopaque++;fieldDiff.data[i+3]=255;continue}
  opaque++;let delta=0;for(let k=0;k<3;k++)delta=Math.max(delta,Math.abs(fp.data[i+k]-matched.pixels.data[i+k]));
  if(delta>0)different++;max=Math.max(max,delta);fieldDiff.data[i]=Math.min(255,delta*8);fieldDiff.data[i+3]=255;
 }
 const fieldReport={opaque,nonopaque,different,max,request:field.request,labRequest:matched.metadata.request,fieldDone:field.done,labDone:matched.metadata.done};
 await writeFile('validation-output/field-difference.png',PNG.sync.write(fieldDiff));await writeFile('validation-output/field-comparison.json',JSON.stringify(fieldReport,null,2));console.log('FIELD LIVE PARITY',JSON.stringify(fieldReport));
 assert.ok(opaque>1000&&nonopaque>1000,'expected ground and sky');
 assert.equal(different,0,'actual FIELD opaque terrain differs from matched Lab');
}finally{await browser?.close();server.close()}
