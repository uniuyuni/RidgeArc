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
 async function capture(name,prefix){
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
   await page.goto('http://127.0.0.1:'+server.address().port+prefix+'/terrain-lab/');
   await page.evaluate(()=>{for(const [id,value] of Object.entries({az:116.6,pitch:4.5,fov:9,height:1.6,date:'2026-11-30',minute:422,style:'landscape',lighting:'solar',meshStep:'1',seaMode:'continuous'})){const e=document.getElementById(id);e.value=String(value);e.dispatchEvent(new Event('input'));e.dispatchEvent(new Event('change'))}});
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
}finally{await browser?.close();server.close()}
