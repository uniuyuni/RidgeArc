import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {resolve,extname,sep} from 'node:path';
import assert from 'node:assert/strict';
import {chromium} from 'playwright';
import {PNG} from 'pngjs';
const TS=Math.max(1,+(process.env.VALIDATION_TIMEOUT_SCALE||1));
// On a Mac, while working (owner 2026-12-26): VALIDATION_GL=metal draws with the Mac's GPU
// instead of SwiftShader (CPU), and VALIDATION_ONLY=mesh,lab,search,place,names,standin,moon,moonsearch,sunlight,visibility,main,gpu runs only those
// parts. Defaults (and Actions) run everything on SwiftShader; what is checked is the same.
const only=process.env.VALIDATION_ONLY?.split(',').map(s=>s.trim()),want=k=>!only||only.includes(k);
const live=process.argv.includes('--live');
const root=resolve('public');
const server=createServer(async(req,res)=>{
 try{
  let p=resolve(root,'.'+new URL(req.url,'http://localhost').pathname);
  if(p!==root&&!p.startsWith(root+sep)){res.writeHead(403).end();return;}
  if(p.endsWith(sep)||!extname(p))p=resolve(p,'index.html');
  const b=await readFile(p);
  res.setHeader('Content-Type',extname(p)==='.mjs'?'text/javascript':extname(p)==='.html'?'text/html; charset=utf-8':extname(p)==='.css'?'text/css':'application/octet-stream');res.end(b);
 }catch{res.writeHead(404).end()}
});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
let browser;
try{
 browser=await chromium.launch({channel:'chrome',headless:true,args:process.env.VALIDATION_GL==='metal'?['--no-sandbox','--use-angle=metal','--enable-gpu','--ignore-gpu-blocklist']:['--no-sandbox','--enable-unsafe-swiftshader','--use-angle=swiftshader']});
 const context=await browser.newContext({viewport:{width:1280,height:900}});
 // VALIDATION_TIMEOUT_SCALE (default 1) stretches every wait on a loaded machine; what is
 // checked does not change. VALIDATION_DRAW=2d runs it with the previous drawing setting.
 context.setDefaultTimeout(30000*TS);
 if(process.env.VALIDATION_DRAW)await context.addInitScript(v=>{try{localStorage.setItem('ridgearc.uiLab.terrainDraw',v)}catch{}},process.env.VALIDATION_DRAW);
 const pixels=new PNG({width:256,height:256});
 for(let i=0;i<pixels.data.length;i+=4){pixels.data[i+2]=100;pixels.data[i+3]=255;}
 const tile=PNG.sync.write(pixels);
 await context.route('https://unpkg.com/leaflet@1.9.4/dist/**',async route=>{
  const name=new URL(route.request().url()).pathname.split('/dist/')[1];
  try{await route.fulfill({path:resolve('node_modules/leaflet/dist',name)});}catch{await route.abort()}
 });
 await context.route('https://cyberjapandata.gsi.go.jp/xyz/**',async route=>{
  if(live&&!route.request().url().includes('/std/'))return route.continue();
  await route.fulfill({status:200,contentType:'image/png',headers:{'access-control-allow-origin':'*'},body:tile});
 });
 await context.route('https://mreversegeocoder.gsi.go.jp/reverse-geocoder/**',route=>route.fulfill({status:200,contentType:'application/json',headers:{'access-control-allow-origin':'*'},body:JSON.stringify({results:{lv01Nm:'検証用地名'}})}));
 if(!live&&want('mesh')){
  const meshPage=await context.newPage(),meshErrors=[];meshPage.on('pageerror',e=>meshErrors.push(e.message));
  await meshPage.addInitScript(()=>{
   localStorage.setItem('ridgearc.uiLab.showMeshDebug','true');
   const Original=window.Worker;
   window.Worker=class extends Original{
    constructor(url,...args){super(url,...args);this.meshFixture=String(url).includes('terrain-lab-worker.mjs')}
    postMessage(data,...args){if(this.meshFixture)window.__fieldMeshRequest=data;return super.postMessage(this.meshFixture?{...data,fixture:true}:data,...args)}
   };
  });
  await meshPage.goto('http://127.0.0.1:'+server.address().port+'/field/?scene=amaharashi&renderer=mesh');
  await meshPage.waitForFunction(()=>document.querySelector('#ridge').dataset.activeRenderer==='mesh',null,{timeout:90000*TS});
  assert.match(await meshPage.locator('#sceneStatus').textContent(),/3D表示・探索/);
  assert.deepEqual(await meshPage.evaluate(()=>window.__fieldMeshRequest.subject),{lat:36.81457,lon:137.04533});
  assert.equal(await meshPage.evaluate(()=>window.__fieldMeshRequest.bearing),null);assert.equal(await meshPage.evaluate(()=>window.__fieldMeshRequest.allAround),false);
  assert.equal(await meshPage.locator('#ridge').getAttribute('data-mesh-near-step'),'1');
  assert.equal(await meshPage.locator('#ridge').getAttribute('data-mesh-style'),'landscape');
  assert.equal(await meshPage.locator('#ridge').getAttribute('data-mesh-lighting'),'solar');
  const compare=new URL(await meshPage.locator('#meshCompare').evaluate(a=>a.href));assert.equal(compare.searchParams.get('subjectLat'),'36.81457');assert.equal(compare.searchParams.get('minute'),'423');assert.equal(compare.searchParams.get('meshStep'),'1');assert.equal(compare.searchParams.get('legacyCoast'),'1');
  assert.equal(await meshPage.locator('#ridge').getAttribute('data-mesh-sea-mode'),'continuous');
  await meshPage.locator('#meshControls select').nth(0).selectOption('analytic');
  assert.equal(await meshPage.locator('#ridge').getAttribute('data-mesh-sea-mode'),'analytic');
  await meshPage.locator('#meshControls select').nth(1).selectOption('water');
  assert.equal(await meshPage.locator('#ridge').getAttribute('data-mesh-inspect-style'),'water');
  await meshPage.locator('[data-sheet=search]').click();
  assert.equal(await meshPage.locator('[data-sheet=search]').getAttribute('aria-pressed'),'true');
  assert.deepEqual(meshErrors,[]);await meshPage.close();
 }
 if(!live&&want('lab')){const trial=await context.newPage(),trialErrors=[];trial.on('pageerror',e=>trialErrors.push(e.message));await trial.goto('http://127.0.0.1:'+server.address().port+'/field/?scene=amaharashi&searchLab=1');await trial.waitForSelector('#searchLabPanel:not([hidden])');assert.match(await trial.locator('.demo').textContent(),/^FIELD/);await trial.locator('#searchLabKind').selectOption('location');await trial.waitForSelector('#searchLabLocation:not([hidden])');await trial.waitForSelector('.searchLabRingHit');assert.equal(await trial.locator('.searchLabHandle').count(),0);await trial.locator('[data-search-time=morning]').click();assert.equal(await trial.locator('#searchLabTime').inputValue(),'04:00');assert.equal(await trial.locator('#searchLabEndTime').inputValue(),'10:00');const ring=await trial.locator('.searchLabRingHit').boundingBox();assert.ok(ring&&ring.width>0);await trial.locator('#searchLabReference').selectOption('horizon');assert.equal(await trial.locator('#searchLabReferenceControls').isHidden(),true);await trial.locator('[data-sheet=search]').click();assert.equal(await trial.locator('#searchLabPanel').isHidden(),true);assert.match(await trial.locator('.demo').textContent(),/^FIELD/);assert.deepEqual(trialErrors,[]);await trial.close()}
 // Search on the usual page (owner 2026-12-25): no ?searchLab; the search button opens the
 // panel, a shooting-place search gives candidates, one is chosen (shown on the page),
 // and closing the search brings the usual timebar back.
 if(!live&&want('search')){const page2=await context.newPage(),errs=[];page2.on('pageerror',e=>errs.push(e.message));await page2.goto('http://127.0.0.1:'+server.address().port+'/field/?scene=amaharashi');await page2.waitForFunction(()=>window.__fieldTiming?.drawnAt,null,{timeout:120000*TS});
  assert.equal(await page2.locator('#searchLabPanel').isHidden(),true);await page2.locator('[data-sheet=search]').click();await page2.waitForSelector('#searchLabPanel:not([hidden])');assert.match(await page2.locator('.demo').textContent(),/^FIELD/);
  await page2.locator('#searchLabKind').selectOption('location');await page2.waitForSelector('#searchLabLocation:not([hidden])');
  await page2.locator('#labRunSearch').click();await page2.waitForFunction(()=>document.getElementById('searchLabStatus').textContent.startsWith('探索完了')&&document.querySelectorAll('#searchLabResults button').length>0,null,{timeout:240000*TS});
  const found=await page2.locator('#searchLabResults button').count();await page2.evaluate(()=>document.querySelector('#searchLabResults button').click());await page2.waitForFunction(()=>document.getElementById('searchLabStatus').textContent.startsWith('候補表示中'),null,{timeout:30000*TS});
  await page2.locator('[data-sheet=search]').click();assert.equal(await page2.locator('#searchLabPanel').isHidden(),true);assert.equal(await page2.locator('#labSearchbar').isHidden(),true);assert.equal(await page2.locator('#labNormalTimebar').isHidden(),false);
  assert.deepEqual(errs,[]);console.log('Search on the usual page: candidates',found);await page2.close()}
 // Place search on the map (owner 2026-12-26): searching moves nothing, a chosen candidate
 // moves the shooting point at once. The address search is mocked here.
 if(!live&&want('place')){const pg=await context.newPage(),errs=[],asked=[];pg.on('pageerror',e=>errs.push(e.message));let reply='ok';
  await context.route('https://msearch.gsi.go.jp/**',route=>{const q=new URL(route.request().url()).searchParams.get('q');asked.push(q);if(reply==='fail')return route.abort();
   const f=(title,lon,lat,addressCode)=>({type:'Feature',geometry:{type:'Point',coordinates:[lon,lat]},properties:{title,addressCode}});
   return route.fulfill({status:200,contentType:'application/json',headers:{'access-control-allow-origin':'*'},body:JSON.stringify(q==='なし'?[]:[f('<img src=x onerror=alert(1)>',139.3,35.6,'13201'),f('津久井湖',139.2575,35.591,'14151'),...Array.from({length:12},(_,i)=>f('津久井湖'+i,139.2+i/100,35.5,'14151'))])})});
  await pg.goto('http://127.0.0.1:'+server.address().port+'/field/?scene=amaharashi');await pg.waitForFunction(()=>window.__fieldTiming?.drawnAt,null,{timeout:120000*TS});
  const get=()=>pg.evaluate(()=>{const {lat,lon,time,az,pitch,fov,subject}=window.__fieldLandCheck().state;return {lat,lon,rest:{time,az,pitch,fov,date:document.getElementById('date').value,subject:[subject.lat,subject.lon,subject.locked]}}});
  const input=pg.locator('#placeQuery'),rows=pg.locator('#placeResults button'),panel=pg.locator('#placePanel'),before=await get();
  await input.fill('津久井湖');
  // Enter that ends a Japanese conversion does not search.
  for(const init of [{isComposing:true},{keyCode:229}])assert.equal(await input.evaluate((el,o)=>el.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true,cancelable:true,...o})),init),false);
  assert.deepEqual(asked,[]);
  await input.press('Enter');await rows.first().waitFor();assert.deepEqual(asked,['津久井湖']);
  assert.match(await rows.first().innerText(),/^津久井湖\s+神奈川県$/);assert.equal(await panel.locator('img').count(),0);assert.deepEqual(await get(),before);
  // Esc closes the candidates only, not the search mode; a press outside closes them too.
  await pg.locator('[data-sheet=search]').click();await pg.waitForSelector('#searchLabPanel:not([hidden])');
  await input.press('Enter');await rows.first().waitFor();await input.press('Escape');assert.equal(await panel.isHidden(),true);assert.equal(await pg.locator('#searchLabPanel').isHidden(),false);
  await pg.locator('[data-sheet=search]').click();await input.press('Enter');await rows.first().waitFor();await pg.locator('header strong').click();assert.equal(await panel.isHidden(),true);
  reply='fail';await input.fill('高尾山');await pg.locator('#placeGo').click();await rows.first().waitFor();assert.match(await rows.first().innerText(),/標高 599 m/);assert.match(await pg.locator('#placeMessage').innerText(),/山名だけ/);
  reply='ok';await input.fill('なし');await input.press('Enter');await pg.waitForFunction(()=>/見つかりません/.test(document.getElementById('placeMessage').textContent));assert.deepEqual(await get(),before);
  // Clear of the observer tag, the zoom buttons, the subject's direction, the acquisition
  // status and the page arrows at the narrowest and widest map and on a phone; the
  // candidates stay inside the map.
  const clear=async name=>{await pg.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));const bad=await pg.evaluate(()=>{const box=s=>[...document.querySelectorAll(s)].filter(e=>e.getClientRects().length&&getComputedStyle(e).visibility!=='hidden').map(e=>e.getBoundingClientRect()),b=box('#placeSearch')[0],pane=box('.mapPane')[0],meet=(a,c)=>a.left<c.right&&a.right>c.left&&a.top<c.bottom&&a.bottom>c.top,out=[];
    for(const s of ['.observerTag','.leaflet-control-zoom','#subjectEdge','#acquisitionOverlay','.page-arrow','#searchLabPanel','#horizonNote'])if(box(s).some(c=>meet(b,c)))out.push(s);
    for(const r of [b,...box('#placePanel')])if(r.left<pane.left||r.right>pane.right||r.bottom>pane.bottom)out.push('pane');
    // The candidates are on top of everything they cover.
    for(const r of box('#placePanel'))for(let x=r.left+6;x<=r.right-6;x+=12)for(let y=r.top+6;y<=r.bottom-6;y+=12){const e=document.elementFromPoint(x,y);if(!e?.closest('#placePanel')){out.push('covered by '+(e?.id||e?.className||e?.tagName)+' at '+[x-r.left,y-r.top,r.width,r.height].map(Math.round));x=y=1e9}}return out});assert.deepEqual(bad,[],name)};
  const split=async v=>{for(let i=0;i<32&&+await pg.locator('#paneDivider').getAttribute('aria-valuenow')!==v;i++)await pg.locator('#paneDivider').press(+await pg.locator('#paneDivider').getAttribute('aria-valuenow')<v?'ArrowRight':'ArrowLeft')};
  await input.fill('津久井湖');
  for(const v of [20,80,40]){await split(v);await clear('split '+v);await input.press('Enter');await rows.first().waitFor();await clear('candidates '+v);await input.press('Escape')}
  // Chosen with the keyboard: the shooting point and the map move, nothing else changes.
  await input.press('Enter');await rows.first().waitFor();await input.press('ArrowDown');await pg.keyboard.press('ArrowDown');await pg.keyboard.press('ArrowUp');await pg.keyboard.press('Enter');
  const after=await get();assert.deepEqual([after.lat,after.lon],[35.591,139.2575]);assert.deepEqual(after.rest,before.rest);assert.equal(await panel.isHidden(),true);
  assert.equal(await pg.evaluate(()=>{const m=document.querySelector('.ridge-marker').getBoundingClientRect(),p=document.getElementById('map').getBoundingClientRect();return Math.hypot(m.x+m.width/2-p.x-p.width/2,m.y+m.height/2-p.y-p.height/2)<12}),true);
  await pg.waitForFunction(()=>{const {profile,state}=window.__fieldLandCheck();return profile&&profile.stage!=='coarse'&&state.lat===35.591},null,{timeout:120000*TS});await clear('subject far away');
  await pg.setViewportSize({width:390,height:844});
  for(const page of ['both','map']){if(page==='map')await pg.locator('#nextPage').click();await pg.waitForFunction(p=>document.getElementById('stage').dataset.page===p&&!document.querySelector('.stage.switching'),page);await clear('phone '+page);await pg.locator('#placeGo').click();await rows.first().waitFor();await clear('phone candidates '+page);await pg.locator('header strong').click()}
  // A low phone: the chosen point is not left under the search box.
  await pg.setViewportSize({width:375,height:667});await pg.locator('#prevPage').click();await pg.waitForFunction(()=>document.getElementById('stage').dataset.page==='both'&&!document.querySelector('.stage.switching'));await clear('low phone');
  await pg.locator('#placeGo').click();await rows.first().waitFor();await clear('low phone candidates');await rows.first().click();
  assert.equal(await pg.evaluate(()=>{const m=document.querySelector('.ridge-marker').getBoundingClientRect(),s=document.getElementById('placeSearch').getBoundingClientRect(),p=document.querySelector('.mapPane').getBoundingClientRect();return m.top>=s.bottom&&m.bottom<=p.bottom}),true);
  await context.unroute('https://msearch.gsi.go.jp/**');assert.deepEqual(errs,[]);console.log('Place search: requests',asked.length);await pg.close()}
 // A mountain's name in the landscape (owner 2026-12-26): double-clicked, the shooting point
 // goes to its summit. On the flat fixture the mountains are points of the ground 2 km off.
 if(!live&&want('names')){const pg=await context.newPage(),errs=[];pg.on('pageerror',e=>errs.push(e.message));
  const at={lat:36.81668,lon:137.03949},peaks=Array.from({length:7},(_,i)=>{const a=(113.4+i)*Math.PI/180;return ['検証峰'+i,1,at.lat+2000*Math.cos(a)/111195,at.lon+2000*Math.sin(a)/111195/Math.cos(at.lat*Math.PI/180)]});
  await pg.route('**/data/gsi-mountains.json',r=>r.fulfill({status:200,contentType:'application/json',body:JSON.stringify({peaks})}));
  await pg.goto('http://127.0.0.1:'+server.address().port+'/field/?scene=amaharashi');await pg.waitForFunction(()=>window.__fieldTiming?.drawnAt,null,{timeout:120000*TS});
  const reset=async()=>{await pg.evaluate(p=>{const {state}=window.__fieldLandCheck();Object.assign(state,p,{time:423/60,az:116.6,pitch:2.5,fov:9});state.layers.add('山名・標高');window.dispatchEvent(new Event('resize'))},at);await pg.waitForFunction(()=>{const {profile,peaks}=window.__fieldLandCheck();return profile&&profile.stage!=='coarse'&&peaks.length>1},null,{timeout:120000*TS})};
  const get=()=>pg.evaluate(()=>{const {lat,lon,time,az,pitch,fov}=window.__fieldLandCheck().state;return {point:[lat,lon],rest:[time,az,pitch,fov,document.getElementById('date').value]}});
  // Points of the page: the middle of each drawn name, one where a name and the sun's path
  // meet, one on the path clear of the names, and the sun.
  const spots=()=>pg.evaluate(async()=>{const {solarAt,project}=await import('/field-engine.mjs'),{peakLabelAt}=await import('/geographic-labels.mjs'),{state,peaks}=window.__fieldLandCheck(),r=document.getElementById('ridge').getBoundingClientRect(),abs=([x,y])=>[r.x+x,r.y+y];
   const xy=t=>{const s=solarAt(document.getElementById('date').value,t,state.lat,state.lon);return project(s.az,s.alt,state,r.width,r.height)},sun=xy(state.time);let cross=null,free=null;
   for(let t=6.5;t<9;t+=1/60){const q=xy(t);if(q[0]<10||q[0]>r.width-10||q[1]<10||q[1]>r.height-40||Math.hypot(q[0]-sun[0],q[1]-sun[1])<60)continue;if(peakLabelAt(peaks,...q))cross??=abs(q);else if(!peakLabelAt(peaks,...q,20))free??=abs(q)}
   return {names:peaks.map(p=>({name:p.name,lat:p.lat,lon:p.lon,at:abs([p.tx+p.length/2*Math.cos(p.angle)+14*Math.sin(p.angle),p.ty+p.length/2*Math.sin(p.angle)-14*Math.cos(p.angle)])})),cross,free,sun:abs(sun)}});
  await reset();const before=await get(),q=await spots();assert.ok(q.cross&&q.free,'a name on the sun path: '+JSON.stringify(q));
  // One click, two clicks on different names, slow clicks: nothing moves, nor the time where
  // the name lies on the sun's path.
  await pg.mouse.click(...q.cross);await pg.waitForTimeout(500);await pg.mouse.click(...q.names[0].at);await pg.mouse.click(...q.names[1].at);await pg.waitForTimeout(500);await pg.mouse.click(...q.names[1].at);await pg.waitForTimeout(500);assert.deepEqual(await get(),before);
  await pg.mouse.move(...q.names[0].at);assert.equal(await pg.locator('#ridge').evaluate(e=>e.style.cursor),'pointer');
  // Drags from a name look around as before.
  for(let i=0;i<2;i++){const p=(await spots()).names.find(n=>n.name===q.names[0].name)?.at??q.names[0].at;await pg.mouse.move(...p);await pg.mouse.down();await pg.mouse.move(p[0]+20,p[1],{steps:3});await pg.mouse.up()}
  let now=await get();assert.deepEqual(now.point,before.point);assert.notEqual(now.rest[1],before.rest[1]);
  // The sun's path and the sun's double click as before.
  await reset();await pg.mouse.click(...q.free);now=await get();assert.notEqual(now.rest[0],before.rest[0]);assert.deepEqual(now.point,before.point);
  await reset();for(let i=0;i<3&&await pg.locator('#solarLoupe').isHidden();i++){await pg.waitForTimeout(500);await pg.mouse.dblclick(...q.sun)}/* (again: the second click may come late on a loaded machine) */assert.equal(await pg.locator('#solarLoupe').isHidden(),false);assert.deepEqual((await get()).point,before.point);await pg.locator('#closeLoupe').click();
  // Double click: there, with the map; date, time, direction and field of view stay.
  const goes=async target=>{await pg.mouse.dblclick(...target.at);const after=await get();assert.deepEqual(after.point,[target.lat,target.lon]);assert.deepEqual(after.rest,before.rest)};
  const centred=()=>pg.evaluate(()=>{const m=document.querySelector('.ridge-marker').getBoundingClientRect(),p=document.getElementById('map').getBoundingClientRect();return Math.hypot(m.x+m.width/2-p.x-p.width/2,m.y+m.height/2-p.y-p.height/2)<12});
  await reset();const names=(await spots()).names;await goes(names[0]);assert.equal(await centred(),true);
  await reset();await goes({...names.at(-1)});
  // The sun's time over a name (owner 2026-12-26): the name goes up, both stay, and the raised
  // name is what is double-clicked; the sun itself under it keeps its own double click.
  await reset();const raised=await pg.evaluate(async()=>{const {solarAt}=await import('/field-engine.mjs'),{state}=window.__fieldLandCheck();
   for(let t=6.7;t<8;t+=1/60){const s=solarAt(document.getElementById('date').value,t,state.lat,state.lon);if(s.alt<-.5||s.alt>8)continue;state.time=t;dispatchEvent(new Event('resize'));await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));const p=window.__fieldLandCheck().peaks.find(p=>p.ty<p.y-5);if(p)return {name:p.name,up:p.y-p.ty,length:p.length}}return null});
  assert.ok(raised&&raised.up<=raised.length,JSON.stringify(raised));before.rest=(await get()).rest;await goes((await spots()).names.find(n=>n.name===raised.name));
  // On a phone showing only the landscape: the map is at the mountain when it is opened.
  await pg.setViewportSize({width:390,height:844});await pg.locator('#prevPage').click();const page=p=>pg.waitForFunction(p=>document.getElementById('stage').dataset.page===p&&!document.querySelector('.stage.switching'),p);await page('ridge');await reset();
  before.rest=(await get()).rest;await goes((await spots()).names[0]);await pg.locator('#nextPage').click();await page('both');assert.equal(await centred(),true);
  assert.deepEqual(errs,[]);console.log('Mountain names: drawn',names.length);await pg.close()}
 // While the GPU picture loads, a 2D one stands in. With the same key it must not stay, or
 // come back at the same time later (16:12 at Mt Takao: Mt Fuji's shading changed at once).
 // The GPU module is a stub filled with one colour, let in only after the 2D picture is up.
 if(!live&&want('standin')){
  const page=await context.newPage();let release;const held=new Promise(r=>release=r);
  await page.route('**/gl-terrain.mjs',async route=>{await held;await route.fulfill({contentType:'text/javascript',body:`export const softwareGL=()=>'';
export function createGLTerrain(){const canvas=document.createElement('canvas');return new Proxy({canvas,lost:()=>false,unitsLevels:()=>null,draw(p){canvas.width=p.w;canvas.height=p.h;const g=canvas.getContext('2d');g.fillStyle='#00ff00';g.fillRect(0,p.h*.6,p.w,p.h*.4);return canvas}},{get:(o,k)=>o[k]??(()=>false)})}`})});
  await page.goto('http://127.0.0.1:'+server.address().port+'/field/?scene=takao');
  await page.waitForFunction(()=>window.__fieldLandCheck?.().profile?.stage==='final'&&!/^(moved|pending)$/.test(document.querySelector('#ridge').dataset.terrainKey??'pending'),null,{timeout:120000*TS});
  const green=()=>page.evaluate(()=>{const c=document.querySelector('#ridge'),d=c.getContext('2d').getImageData(c.width*.2,c.height*.8,1,1).data;return d[1]>200&&d[0]<60&&d[2]<60});
  const key=await page.locator('#ridge').getAttribute('data-terrain-key');assert.equal(await green(),false,'the 2D picture stands in first');
  release();await page.evaluate(()=>{window.__fieldLandCheck().state.time=971/60;window.dispatchEvent(new Event('resize'))});await page.waitForFunction(()=>window.__glStats.base.length>0,null,{timeout:60000*TS});await page.waitForTimeout(600);
  const seen=[];for(const m of [971,972,971,972]){await page.evaluate(m=>{window.__fieldLandCheck().state.time=m/60;window.dispatchEvent(new Event('resize'));return new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))},m);seen.push(await green())}
  assert.equal(await page.locator('#ridge').getAttribute('data-terrain-key'),key,'back at the time of the 2D picture');
  console.log('GPU picture after the 2D one stood in (16:11, 16:12, 16:11, 16:12):',seen.join(' '));
  assert.deepEqual(seen,[true,true,true,true],'the GPU picture is drawn at every time');
  await page.close();
 }
 // The Moon in FIELD: where it is drawn, what settings do, dragging, timeline, dome.
 if(!live&&want('moon')){
  const page=await context.newPage(),errs=[];page.on('pageerror',e=>errs.push(e.message));
  await page.goto('http://127.0.0.1:'+server.address().port+'/field/?scene=takao');
  await page.waitForFunction(()=>window.__fieldLandCheck?.().profile?.stage==='final',null,{timeout:120000*TS});
  await page.locator('#date').fill('2027-05-20');await page.locator('#date').dispatchEvent('change');
  // Aim at the Moon, then read its centre pixel and how far its light disk reaches to the left.
  const look=(fov,time)=>page.evaluate(async([fov,time])=>{
   const {moonPosition}=await import('/moon.mjs'),{state}=window.__fieldLandCheck(),m=moonPosition('2027-05-20',time*60,state.lat,state.lon);
   Object.assign(state,{time,fov,az:m.az,pitch:m.alt});window.dispatchEvent(new Event('resize'));await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
   const c=document.querySelector('#ridge'),k=c.width/c.clientWidth,g=c.getContext('2d'),row=g.getImageData(0,Math.round(c.height/2),c.width,1).data,light=x=>row[x*4]>225&&row[x*4+1]>220;
   let x=Math.round(c.width/2)+Math.round(k),n=0;const at=light(x);while(x-n>0&&light(x-n))n++;
   return {at,left:n/k,radius:m.radius*c.clientWidth/fov/Math.cos(m.alt*Math.PI/180)};
  },[fov,time]);
  const near=await look(5,2.5);assert.ok(near.at,'the full Moon is light at its computed place');
  assert.ok(Math.abs(near.left-near.radius)<3,'true size when zoomed in: '+JSON.stringify(near));
  const wide=await look(180,2.5);assert.ok(wide.at&&wide.radius<2.6&&wide.left>=2.5,'at least 6 px across in a wide view: '+JSON.stringify(wide));
  await page.locator('[data-sheet=settings]').first().click();
  if(!await page.locator('#moonMinimum').count())await page.locator('#sheet [data-settings-tab=general]').click();
  await page.locator('#moonMinimum').uncheck();
  assert.ok((await look(180,2.5)).left<wide.left,'the setting turns the minimum size off');
  await page.locator('#moonMinimum').check();await page.locator('#close').click();
  await look(20,2.5);
  // Dragging the Moon down its path moves the time forward; the sun stays out of it.
  const box=await page.locator('#ridge').boundingBox(),cx=box.x+box.width/2,cy=box.y+box.height/2;
  await page.mouse.move(cx,cy);await page.mouse.down();await page.mouse.move(cx+30,cy+30,{steps:4});await page.mouse.move(cx+60,cy+50,{steps:4});await page.mouse.up();
  const time=await page.evaluate(()=>window.__fieldLandCheck().state.time);assert.ok(time>2.52&&time<4,'dragged to '+time);
  assert.equal(await page.locator('.moon-track').count()>0&&await page.locator('.moon-current').count(),1);
  assert.equal(await page.locator('.moon-bearing-ray').count(),0,'the azimuth line is off at first');
  await page.waitForFunction(()=>[...document.querySelectorAll('#eventList button')].some(b=>b.textContent.startsWith('月 ')),null,{timeout:30000*TS});
  assert.match(await page.locator('#detailGrid').textContent(),/月齢13\.\d/);
  await page.evaluate(()=>{const {state}=window.__fieldLandCheck();for(const k of ['月','月の軌跡'])state.layers.delete(k);window.dispatchEvent(new Event('resize'))});
  assert.equal((await look(5,2.5)).at,false,'nothing is drawn with the layer off');
  assert.deepEqual(errs,[]);await page.close();
 }
 // Dates when the Moon comes to a place in the picture.
 if(!live&&want('moonsearch')){
  const page=await context.newPage(),errs=[];page.on('pageerror',e=>errs.push(e.message));
  await page.goto('http://127.0.0.1:'+server.address().port+'/field/?scene=takao');
  await page.waitForFunction(()=>window.__fieldLandCheck?.().profile?.stage==='final',null,{timeout:120000*TS});
  await page.locator('#date').fill('2027-05-19');await page.locator('#date').dispatchEvent('change');
  const at=(time)=>page.evaluate(time=>{window.__fieldLandCheck().state.time=time;window.dispatchEvent(new Event('resize'))},time);
  const hint=page.locator('#labTargetHint'),run=page.locator('#labRunSearch');
  await at(12);await page.locator('[data-sheet=search]').click();
  await page.locator('#labBodyMoon').click();
  assert.equal(await page.locator('#labBodyMoon').getAttribute('aria-pressed'),'true');
  assert.match(await hint.textContent(),/長押しして月を配置/,'no target while the Moon is down');assert.ok(await run.isDisabled());
  // The Moon over Mt. Fuji on 2027-05-20 03:28, placed by a long press.
  const spot=await page.evaluate(async()=>{
   const {moonPosition}=await import('/moon.mjs'),{project}=await import('/field-engine.mjs'),{state}=window.__fieldLandCheck(),m=moonPosition('2027-05-20',208,state.lat,state.lon),c=document.querySelector('#ridge');
   Object.assign(state,{fov:9,az:m.az,pitch:m.alt+1});window.dispatchEvent(new Event('resize'));return project(m.az,m.alt,state,c.clientWidth,c.clientHeight)});
  const box=await page.locator('#ridge').boundingBox();
  await page.mouse.move(box.x+spot[0],box.y+spot[1]);await page.mouse.down();await page.waitForTimeout(700);await page.mouse.up();
  assert.match(await hint.textContent(),/^月：/);
  await page.locator('#labSearchPeriod').selectOption('f31');await run.click();
  await page.waitForFunction(()=>document.querySelector('#labRunSearch').title==='探索済み',null,{timeout:60000*TS});
  await page.locator('#labCandidates').click();
  const rows=await page.locator('#sheetBody .eventRow button').allTextContents(),row=rows.find(t=>t.startsWith('2027-05-20 03:2'));
  assert.match(row??rows.join('/'),/月齢 13\.\d · 輝面 9\d%/);assert.match(await page.locator('#sheetBody').textContent(),/月の中心が指定角/);
  await page.locator('#sheetBody .eventRow button',{hasText:'2027-05-20 03:2'}).click();
  assert.equal(await page.locator('#date').inputValue(),'2027-05-20');
  // Opened again: the Moon's candidates are still there, the sun has its own.
  await page.locator('[data-sheet=search]').click();
  assert.equal(await run.getAttribute('title'),'探索済み');
  await page.locator('#labBodySun').click();assert.equal(await run.getAttribute('title'),'構図を探索');
  // The shooting place is searched for the sun only.
  await page.locator('#labBodyMoon').click();await page.locator('#searchLabKind').selectOption('location');
  assert.ok(await page.locator('#labBodyMoon').isDisabled());assert.equal(await page.locator('#labBodySun').getAttribute('aria-pressed'),'true');
  assert.deepEqual(errs,[]);await page.close();
 }
 // Sunlight and shadow on the map: the button, the picture on the GPU against the same sums in JS.
 if(!live&&want('sunlight')){
  const page=await context.newPage(),errs=[];page.on('pageerror',e=>errs.push(e.message));
  await page.goto('http://127.0.0.1:'+server.address().port+'/field/?scene=takao');
  await page.waitForFunction(()=>window.__fieldLandCheck);
  const layer=page.locator('.map-sunlight'),button=page.locator('#mapSunlight'),status=page.locator('#mapSunlightStatus');
  assert.equal(await button.getAttribute('aria-pressed'),'false','off at first');assert.equal(await layer.count(),0);
  const at=time=>page.evaluate(time=>{window.__fieldLandCheck().state.time=time;window.dispatchEvent(new Event('resize'))},time);
  await page.locator('#date').fill('2026-12-22');await page.locator('#date').dispatchEvent('change');await at(15);
  await button.click();assert.equal(await button.getAttribute('aria-pressed'),'true');
  await page.waitForFunction(()=>document.querySelector('.map-sunlight')&&document.querySelector('#mapSunlightStatus').hidden,null,{timeout:60000*TS});
  assert.ok(await layer.isVisible());
  await at(20);await page.waitForFunction(()=>document.querySelector('#mapSunlightStatus').textContent==='日の入り後');assert.ok(await layer.isVisible(),'as dark as shadow at night');
  await at(3);await page.waitForFunction(()=>document.querySelector('#mapSunlightStatus').textContent==='日の出前');
  await at(15);await button.click();await page.waitForFunction(()=>document.querySelector('#mapSunlightStatus').hidden&&document.querySelector('.map-sunlight').style.display==='none');
  // A made-up range of mountains: GPU and JS give the same picture.
  const parity=await page.evaluate(async()=>{
   const C=await import('/map-sunlight-core.mjs'),{createSunlightGL}=await import('/map-sunlight.mjs'),R=createSunlightGL(),{gl}=R,out=[];
   for(const [date,minute,zoom] of [['2026-12-22',955,12],['2027-06-21',310,11.5],['2027-03-21',720,13]]){
    const view={lat:35.6,lon:139.2,zoom,w:480,h:400},sun=C.sunOver(view,date,minute),levels=C.planLevels(view,sun),tiles=new Map();let top=0;
    for(const l of levels)for(const key of C.levelTiles(l)){if(tiles.has(key))continue;const [z,x,y]=key.split('/').map(Number),t=new Uint16Array(65536),k=2**(14-z);
     for(let j=0;j<256;j++)for(let i=0;i<256;i++){const a=((x*256+i+.5)*k)/130,b=((y*256+j+.5)*k)/170,h=900+500*Math.sin(a)*Math.cos(b)+200*Math.sin(a*3.1+b*2.3);t[j*256+i]=Math.round((h+600)*10)+2;if(h>top)top=h}
     tiles.set(key,t)}
    const scene={view,sun,levels,tiles,top},ms=[],px=new Uint8Array(1);
    R.draw(scene,240,200);const g=new Uint8Array(240*200*4);gl.readPixels(0,0,240,200,gl.RGBA,gl.UNSIGNED_BYTE,g);
    const c=C.shadeCPU(scene,2).data;let sum=0,far=0,dark=0;
    for(let y=0;y<200;y++)for(let x=0;x<240;x++){const d=Math.abs(g[((199-y)*240+x)*4+3]-c[(y*240+x)*4+3]);sum+=d;if(d>12)far++;if(c[(y*240+x)*4+3]>150)dark++}
    // Time of a picture the size of a wide map, finished on the GPU.
    const big={...scene,view:{...view,w:1200,h:800}};big.levels=C.planLevels(big.view,sun);
    for(let n=0;n<4;n++){const t=performance.now();R.draw(big,1200,800);gl.readPixels(0,0,1,1,gl.RGBA,gl.UNSIGNED_BYTE,new Uint8Array(4));ms.push(Math.round(performance.now()-t))}
    out.push({date,minute,mean:sum/48000,far:far/48000,dark:dark/48000,error:gl.getError(),ms});
   }
   return out});
  console.log('Map sunlight, GPU against JS:',JSON.stringify(parity));
  assert.ok(parity.every(p=>p.error===0&&p.mean<1&&p.far<.01),'GPU and JS agree');assert.ok(parity[0].dark>.2&&parity[2].dark<parity[0].dark);
  assert.deepEqual(errs,[]);await page.close();
 }
 // Where the subject can be seen from: the button, the key, and a picture on level ground.
 if(!live&&want('visibility')){
  const page=await context.newPage(),errs=[];page.on('pageerror',e=>errs.push(e.message));
  await page.goto('http://127.0.0.1:'+server.address().port+'/field/?scene=amaharashi');
  await page.waitForFunction(()=>window.__fieldLandCheck);
  const layer=page.locator('.map-visibility'),button=page.locator('#mapVisibility'),key=page.locator('#mapVisibilityKey');
  assert.equal(await button.getAttribute('aria-pressed'),'false','off at first');assert.equal(await layer.count(),0);assert.ok(await key.isHidden());
  await button.click();assert.equal(await button.getAttribute('aria-pressed'),'true');assert.ok(await key.isVisible());
  const ready=()=>page.waitForFunction(()=>document.querySelector('.map-visibility')?.style.display===''&&document.querySelector('#mapVisibilityStatus').hidden,null,{timeout:60000*TS});await ready();
  // Level ground: everything near sees the subject, and it is a single point.
  const share=()=>layer.evaluate(c=>{const d=c.getContext('2d').getImageData(0,0,c.width,c.height).data;let n=0;for(let i=3;i<d.length;i+=4)if(d[i])n++;return n/(d.length/4)});
  assert.ok(await share()>.99);assert.ok(await key.evaluate(e=>e.classList.contains('point')));
  // The time does not matter; another subject does.
  await page.evaluate(()=>{window.__fieldLandCheck().state.time=15;window.dispatchEvent(new Event('resize'))});assert.ok(await page.locator('#mapVisibilityStatus').isHidden());
  await page.evaluate(()=>{const s=window.__fieldLandCheck().state;s.subject={...s.subject,lat:s.subject.lat+.004,locked:true};window.dispatchEvent(new Event('resize'))});await ready();
  await button.click();await page.waitForFunction(()=>document.querySelector('.map-visibility').style.display==='none');assert.ok(await key.isHidden());
  assert.deepEqual(errs,[]);await page.close();
 }
 if(want('main')){ const page=await context.newPage(),errors=[];
 page.on('pageerror',e=>errors.push(e.message));
 const start=Date.now();
 if(live)await page.addInitScript(()=>{
  const RealWorker=window.Worker;
  window.Worker=class extends RealWorker{
   constructor(...args){super(...args);this.addEventListener('message',e=>{if(e.data.type==='profile')window.__terrainProfile=e.data})}
  };
 });
 await page.goto('http://127.0.0.1:'+server.address().port+'/field/?scene=amaharashi');
 await page.waitForFunction(()=>/^DEM /.test(document.querySelector('#fieldAcquisition')?.dataset.detail),null,{timeout:live?180000:90000});
 console.log('observer:',await page.locator('#fieldAcquisition').getAttribute('data-detail'),Date.now()-start+'ms');
 // Verify the shipped initial coastal observer and small-island subject, not just a synthetic inland fixture.
 assert.match(await page.locator('.observerLabLabel').innerText(),/雨晴海岸/);
 assert.match(await page.locator('.subjectLabLabel').innerText(),/女岩/);
 assert.equal((await page.locator('#clock').innerText()).trim(),'07:03');
 assert.equal(await page.locator('#date').inputValue(),'2026-11-30');
 // Clearing the date (picker clear/reset button) must keep the last valid date instead of breaking the timeline with NaN.
 await page.locator('#date').fill('');await page.locator('#date').dispatchEvent('change');
 assert.equal(await page.locator('#date').inputValue(),'2026-11-30');
 assert.doesNotMatch(await page.locator('#ridgeStats').innerText(),/NaN/);
 {
  const before=errors.length,box=await page.locator('#timeCanvas').boundingBox();
  await page.mouse.move(box.x+box.width/2,box.y+80);await page.mouse.down();await page.mouse.move(box.x+box.width/2-40,box.y+80,{steps:3});await page.mouse.move(box.x+box.width/2,box.y+80,{steps:3});await page.mouse.up();
  assert.equal(errors.length,before,'timeline drag after clearing date: '+errors.slice(before).join(' | '));
  assert.equal(await page.locator('#date').inputValue(),'2026-11-30');
 }
 // Out of range: clamped to 1900-01-01 .. 2099-12-31.
 await page.locator('#date').evaluate(e=>{e.value='2150-06-01';e.dispatchEvent(new Event('change'))});
 assert.equal(await page.locator('#date').inputValue(),'2099-12-31');
 await page.locator('#date').fill('2026-11-30');await page.locator('#date').dispatchEvent('change');
 if(!live){
  const dome=page.locator('#map .sky-dome-overlay'),track=dome.locator('.sky-track');
  assert.equal(await dome.locator('.sky-current').count(),1);
  assert.equal((await dome.locator('.map-solar-time.current').textContent()).trim(),'07:03');
  assert.equal(await dome.evaluate(e=>getComputedStyle(e).pointerEvents),'none');
  const size=await dome.evaluate(e=>({r:+e.dataset.radius,w:e.clientWidth,h:e.clientHeight}));
  assert.ok(Math.abs(size.r-(Math.min(size.w,size.h)/2-18))<1);
  const path=await track.first().getAttribute('points');
  await page.locator('#date').fill('2026-06-21');await page.locator('#date').dispatchEvent('change');
  assert.notEqual(await track.first().getAttribute('points'),path);
  await page.locator('#date').fill('2026-11-30');await page.locator('#date').dispatchEvent('change');
  await page.locator('[data-sheet=settings]').click();
  const layer=name=>page.locator('[data-layer="'+name+'"]');
  if(!await layer('天球ドーム').isVisible())await page.locator('[data-settings-tab=layers]').click();
  if(!await layer('天球ドーム').isVisible())await page.locator('[data-layer-group="天体"] summary').click();
  await layer('天球の季節軌跡').check();assert.ok(await dome.locator('.sky-season').count()>=3);
  await layer('天球の季節軌跡').uncheck();
  await layer('天球の高度ガイド').uncheck();assert.equal(await dome.locator('.sky-horizon').count(),0);
  await layer('天球の高度ガイド').check();
  await layer('天球の時刻ラベル').uncheck();assert.equal(await dome.locator('.map-solar-time').count(),0);
  await layer('天球の時刻ラベル').check();
  await layer('天球ドーム').uncheck();assert.equal(await dome.locator('g').count(),0);
  await layer('太陽方位線').check();assert.ok(await dome.locator('.sky-bearing-track').count()>0);
  await layer('太陽方位線').uncheck();
  await layer('天球ドーム').check();
  await layer('太陽の軌跡').uncheck();assert.equal(await track.count(),0);
  await layer('太陽の軌跡').check();await page.locator('#close').click();
  await page.setViewportSize({width:1600,height:900});
  await page.waitForFunction(previous=>+document.querySelector('#map .sky-dome-overlay').dataset.radius>previous,size.r);
  await page.setViewportSize({width:1280,height:900});
  await page.waitForFunction(previous=>Math.abs(+document.querySelector('#map .sky-dome-overlay').dataset.radius-previous)<1,size.r);
 }

 assert.match(await page.locator('#ridgeStats').innerText(),/119\.5°/);
 assert.equal(await page.locator('.subjectLockButton').getAttribute('aria-pressed'),'true');
 const initialGround=await page.locator('#fieldAcquisition').getAttribute('data-detail');
 if(!initialGround.includes('通信失敗'))assert.equal(await page.locator('#fieldAcquisition').getAttribute('data-phase'),'done','expected DEM no-data must not require retry');
 await page.waitForFunction(()=>/^(裸地DEM |日照計算失敗)/.test(document.querySelector('[data-status]')?.textContent),null,{timeout:live?180000:90000});
 const initialSubject=await page.locator('[data-status]').textContent();
 console.log('initial Onna-iwa:',initialSubject);
 if(live){
  const debug=await page.evaluate(async()=>{
   const {surfaceAt}=await import('/coast-surface.mjs');
   const p=window.__terrainProfile;
   if(!p)return null;
   const rows=[];
   for(let az=108;az<=120;az+=.25){
    const i=Math.round(az/.25),surface=p.surfaces[i];
    const hits=surface.segments.filter(s=>s.d>450&&s.d<650);
    if(hits.length||az%1===0)rows.push({az,peak:surface.peak,hits,probe:[-.3,0,.3,.6,1,1.5,2].map(a=>({a,hit:surfaceAt(surface,Math.tan(a*Math.PI/180),p.ground+p.height)}))});
   }
   const {makeTerrainTexture,project}=await import('/field-engine.mjs');
   const {surfaceColor}=await import('/coast-surface.mjs');
   const candidate=rows.find(r=>r.az>=113&&r.az<=117&&r.probe.some(p=>p.a===.6&&p.hit?.kind==='land'&&p.hit.distance>500&&p.hit.distance<600));
   if(!candidate)return {ground:p.ground,height:p.height,refinement:p.refinement,rows,render:null};
   const view={az:candidate.az,pitch:.3,fov:20},w=400,h=200;
   const canvas=makeTerrainTexture(p,view,w,h,true);
   const [x,y]=project(candidate.az,.5,view,w,h);
   const actual=[...canvas.getContext('2d').getImageData(Math.floor(x),Math.floor(y),1,1).data];
   const expected=surfaceColor({kind:'land',distance:550},true);
   const error=actual.slice(0,3).reduce((sum,v,i)=>sum+Math.abs(v-expected[i]),0);
   return {ground:p.ground,height:p.height,refinement:p.refinement,rows,render:{actual,expected,error}};
  });
  console.log('ISLAND FIELD',JSON.stringify(debug));
  const named=await page.evaluate(async()=>{
   const {visiblePeaks}=await import('/geographic-labels.mjs');
   const {peaks}=await fetch('/data/gsi-mountains.json').then(r=>r.json()),p=window.__terrainProfile;
   return visiblePeaks(peaks,p,{lat:36.81668,lon:137.03949,height:p.ground+p.height}).map(x=>({name:x.name,az:x.az,alt:x.alt,distance:x.distance}));
  });
  console.log('Official named peaks in actual coastal DEM:',JSON.stringify(named));
  assert.ok(named.length>0,'actual DEM must match some official summit positions');

  assert.ok(debug?.refinement?.validSamples>0,'native ridge refinement must produce measured samples');
  assert.ok(debug.refinement.selectedTiles<=192,'bounded native tile workload');
  assert.ok(debug?.rows.some(r=>r.az>=113&&r.az<=117&&r.probe.some(p=>p.a===.6&&p.hit?.kind==='land'&&p.hit.distance>500&&p.hit.distance<600)),'real Onna-iwa must retain elevated foreground surface');
  assert.ok(debug.render?.actual[3]>200&&debug.render.error<20,'rendered island must use foreground terrain material rather than distant mountains');
 }

 assert.match(initialSubject,/^裸地DEM /,'initial island ground must resolve');
 if(!initialSubject.includes('通信失敗'))assert.equal(await page.locator('[data-retry]').isHidden(),true,'expected DEM gaps must not trigger retry');

 await page.locator('[data-sheet=info]').click();
 await page.locator('[data-preset]').click();
 await page.waitForFunction(()=>/^裸地DEM /.test(document.querySelector('[data-status]')?.textContent),null,{timeout:live?180000:90000});
 assert.equal(await page.locator('[data-result]').isVisible(),true);
 const values=await page.locator('[data-values]').innerText();
 assert.ok(values.includes('相対直射光量')&&values.includes('最後の日照'));
 assert.equal(await page.locator('[data-bar]').count(),0);
 if(live){
  const h=Number(values.match(/対象標高\s*([\d.]+) m/)?.[1]);
  assert.ok(h>2500&&h<3300,'unexpected Oyama ground: '+h);
 }else{assert.ok(values.includes('1.0 m'))}
 console.log('subject:',await page.locator('[data-status]').innerText(),'\n'+values);
 await page.locator('#detailReturn').click();
 await page.locator('#detailPage').waitFor({state:'hidden'});
 await page.locator('#tracks').click();assert.equal(await page.locator('[data-track="被写体の日照"]').isChecked(),true);await page.locator('#close').click();
 await page.locator('#date').fill('2026-12-01');
 await page.locator('#date').dispatchEvent('change');
 await page.locator('[data-sheet=info]').click();
 await page.waitForFunction(()=>/^裸地DEM /.test(document.querySelector('[data-status]')?.textContent),null,{timeout:30000*TS});
 assert.equal(await page.locator('[data-result]').isVisible(),true);
 // Exercise coastal viewpoint at rain/sea boundary with actual FIELD UI.
 await page.locator('#detailReturn').click();
 await page.locator('#detailPage').waitFor({state:'hidden'});
 await page.locator('[data-sheet=settings]').click();
 if(!await page.locator('#locSettings').isVisible())await page.locator('[data-settings-tab=general]').click();
 await page.locator('#locSettings').click();
 await page.locator('#locLat').fill('36.816525');
 await page.locator('#locLon').fill('137.0373667');
 await page.locator('#locGo').click();
 await page.waitForFunction(()=>/^DEM /.test(document.querySelector('#fieldAcquisition')?.dataset.detail),null,{timeout:live?180000:90000});
 assert.ok(await page.locator('#ridgeDepth').isVisible());
 {
  // The flat synthetic DEM is below a narrow upward-looking morning frame.
  // Widen for the existing scene-light receiver regression, then restore the frame.
  const zoomRect=await page.locator('#ridge').boundingBox();
  const centerWheel={clientX:zoomRect.x+zoomRect.width/2,clientY:zoomRect.y+zoomRect.height/2};
  // An actual off-centre wheel event moves the centre bearing; reversing restores it.
  const compass=page.locator('#compass');
  const beforeZoom=await compass.getAttribute('aria-label');
  const offCenter={clientX:zoomRect.x+zoomRect.width*.8,clientY:zoomRect.y+zoomRect.height*.3};
  await page.locator('#ridge').dispatchEvent('wheel',{...offCenter,deltaY:Math.log(18/9)/.002});
  assert.notEqual(await compass.getAttribute('aria-label'),beforeZoom);
  await page.locator('#ridge').dispatchEvent('wheel',{...offCenter,deltaY:Math.log(9/18)/.002});
  assert.equal(await compass.getAttribute('aria-label'),beforeZoom);
  await page.locator('#ridge').dispatchEvent('wheel',{...centerWheel,deltaY:Math.log(95/9)/.002});
  await page.locator('[data-sheet=settings]').click();
  // The scene-light receivers belong to the standard look; the painted look (default
  // since 2026-12-19) shades with its own faces and cast shadows. Check them in the
  // standard look, then go back.
  const paintPick=async v=>{if(!await page.locator('#paintStyle').isVisible())await page.locator('[data-settings-tab=general]').click();await page.locator('#paintStyle').selectOption(v)};
  const paintBefore=await (async()=>{if(!await page.locator('#paintStyle').isVisible())await page.locator('[data-settings-tab=general]').click();return page.locator('#paintStyle').inputValue()})();
  await paintPick('standard');
  const layer=page.locator('[data-layer="日照・陰影"]');
  if(!await layer.isVisible())await page.locator('[data-settings-tab=layers]').click();
  if(!await layer.isVisible())await page.locator('details').filter({has:layer}).locator('summary').click();
  await layer.check();await page.locator('#close').click();
  await page.waitForFunction(()=>/^日照概算 \d+\//.test(document.querySelector('#sceneStatus')?.textContent),null,{timeout:90000*TS});
  console.log('scene:',await page.locator('#sceneStatus').innerText());
  if(!live)assert.match(await page.locator('#sceneStatus').innerText(),/日照概算 [1-9]\d*\//);
  await page.locator('[data-sheet=settings]').click();if(!await layer.isVisible())await page.locator('[data-settings-tab=layers]').click();if(!await layer.isVisible())await page.locator('details').filter({has:layer}).locator('summary').click();await layer.uncheck();await paintPick(paintBefore);await page.locator('#close').click();
  await page.locator('#ridge').dispatchEvent('wheel',{...centerWheel,deltaY:Math.log(9/95)/.002});
 }
 console.log('coastal:',await page.locator('#fieldAcquisition').getAttribute('data-detail'),await page.locator('#ridgeDepth').innerText());
 // Check independent option controls and actual rendered halo pixels.
 await page.locator('[data-sheet=settings]').click();
 if(!await page.locator('[data-sun-option="glow"]').isVisible())await page.locator('[data-settings-tab=general]').click();
 assert.equal(await page.locator('[data-sun-option="minimum"]').isChecked(),true);
 assert.equal(await page.locator('[data-sun-option="glow"]').isChecked(),true);
 assert.equal(await page.locator('[data-sun-option="marker"]').isChecked(),false);
 // Verify the actual red wordmark, not merely the outlined class.
 await page.locator('[data-settings-tab=layers]').click();
 const outline=page.locator('[data-layer="稜線輪郭"]'),word=page.locator('#ridgeWord');
 if(!await outline.isVisible())await page.locator('details').filter({has:outline}).locator('summary').click();
 await outline.uncheck();
 const countRed=async()=>{const png=PNG.sync.read(await word.screenshot());let n=0;for(let i=0;i<png.data.length;i+=4){const [r,g,b]=png.data.subarray(i,i+3);if(r>150&&r-g>45&&r-b>35)n++}return n};
 const off=await countRed();
 await outline.check();
 assert.equal(await word.evaluate(e=>getComputedStyle(e).webkitTextStrokeWidth),'2px');
 assert.equal(await word.evaluate(e=>getComputedStyle(e).webkitTextStrokeColor),'rgb(255, 0, 0)');
 const on=await countRed();
 console.log('Ridge outline pixels:',{off,on});
 assert.ok(on>30&&on>off+30,'red outline must be visibly rendered');
 await outline.uncheck();
 assert.equal(await countRed(),off);
 const peakLayer=page.locator('[data-layer="山名・標高"]');
 if(!await peakLayer.isVisible())await page.locator('details').filter({has:peakLayer}).locator('summary').click();
 assert.equal(await peakLayer.isEnabled(),true);const peaksLoaded=page.waitForResponse(r=>r.url().endsWith('/data/gsi-mountains.json'),{timeout:10000*TS});await peakLayer.check();
 assert.equal((await peaksLoaded).ok(),true);
 await peakLayer.uncheck();
 // The 薄明・空色 layer switches the sky in the standard look; the painted look always
 // paints its sky. Checked in the standard look, then back.
 const pickPaint=async v=>{await page.locator('[data-settings-tab=general]').click();const before=await page.locator('#paintStyle').inputValue();await page.locator('#paintStyle').selectOption(v);await page.locator('[data-settings-tab=layers]').click();return before};
 const paintWas=await pickPaint('standard');
 const skyLayer=page.locator('[data-layer="薄明・空色"]');
 if(!await skyLayer.isVisible())await page.locator('details').filter({has:skyLayer}).locator('summary').click();
 assert.equal(await skyLayer.isEnabled(),true);
 const beforeSky=await page.locator('#ridge').evaluate(c=>Array.from(c.getContext('2d').getImageData(20,20,1,1).data));
 await skyLayer.check();
 const afterSky=await page.locator('#ridge').evaluate(c=>Array.from(c.getContext('2d').getImageData(20,20,1,1).data));
 assert.notDeepEqual(afterSky,beforeSky,'clear sky layer changes actual rendered sky');
 await skyLayer.uncheck();
 await pickPaint(paintWas);
 const groups=await page.locator('[data-layer-group][open]').evaluateAll(es=>es.map(e=>e.dataset.layerGroup));
 assert.ok(groups.includes('地形')&&groups.includes('光・大気'));
 await page.locator('[data-settings-tab=general]').click();await page.locator('[data-settings-tab=layers]').click();
 assert.deepEqual(await page.locator('[data-layer-group][open]').evaluateAll(es=>es.map(e=>e.dataset.layerGroup)),groups);
 await page.locator('#close').click();await page.locator('[data-sheet=settings]').click();
 assert.deepEqual(await page.locator('[data-layer-group][open]').evaluateAll(es=>es.map(e=>e.dataset.layerGroup)),groups);
 assert.deepEqual(await page.evaluate(()=>JSON.parse(localStorage.getItem('ridgearc.field.openLayerGroups')).sort()),[...groups].sort());
 await page.locator('[data-settings-tab=general]').click();

 await page.locator('[data-sun-option="marker"]').check();
 assert.equal(await page.locator('[data-sun-option="minimum"]').isChecked(),true);
 assert.equal(await page.locator('[data-sun-option="glow"]').isChecked(),true);
 await page.locator('[data-sun-option="marker"]').uncheck();
 await page.locator('#close').click();
 const glow=await page.evaluate(async()=>{
  const {drawSolarGlow}=await import('/solar-display.mjs');
  const canvas=document.createElement('canvas');canvas.width=canvas.height=80;
  const ctx=canvas.getContext('2d'),values=[];
  for(const color of ['#627e94','#b4c5cc','#293d55']){
   ctx.fillStyle=color;ctx.fillRect(0,0,80,80);
   const before=[...ctx.getImageData(50,40,1,1).data];
   drawSolarGlow(ctx,40,40,3);
   const after=[...ctx.getImageData(50,40,1,1).data];
   values.push(after.slice(0,3).reduce((n,v,i)=>n+Math.abs(v-before[i]),0));
  }
  return values;
 });
 assert.ok(glow.every(v=>v>25),'visible halo outside locator radius on all sky backgrounds');
 const fades=await page.evaluate(async()=>{
  const {drawSolarGlow}=await import('/solar-display.mjs');
  const cv=document.createElement('canvas');cv.width=cv.height=80;const c=cv.getContext('2d');
  return [0,.25,.5,.75,1].map(opacity=>{c.fillStyle='#293d55';c.fillRect(0,0,80,80);drawSolarGlow(c,40,40,3,opacity);return c.getImageData(50,40,1,1).data[0]});
 });
 assert.ok(fades.every((v,i)=>i===0||v>fades[i-1]),'actual halo pixel changes continuously with visibility');
 const vector=await page.evaluate(async()=>{
  const {makeTerrainTexture}=await import('/field-engine.mjs');
  const far={hi:.08,m:.2,b:-960,d:8000,near:4800};
  const rock={hi:.02,m:.12,b:-55,d:550,near:500};
  const profile={ground:0,height:1.6,total:Array(1440).fill(Math.atan(.08)*180/Math.PI),surfaces:Array.from({length:1440},(_,i)=>({segments:i===1?[rock,far]:[far],water:[]}))};
  const view={az:.25,pitch:.85,fov:.75},w=300,h=160;
  const c=makeTerrainTexture(profile,view,w,h).getContext('2d');
  const center=[...c.getImageData(150,80,1,1).data],left=[...c.getImageData(45,80,1,1).data],right=[...c.getImageData(255,80,1,1).data];
  const pixels=c.getImageData(0,80,w,1).data,distinct=new Set(Array.from({length:w},(_,i)=>Array.from(pixels.slice(i*4,i*4+3)).join(',')));
  return {center,left,right,colors:distinct.size};
 });
 console.log('Vector terrain:',JSON.stringify(vector));
 assert.ok(vector.center[0]<vector.left[0]-15&&vector.center[0]<vector.right[0]-15,'foreground polygon survives in front of distant terrain');
 assert.ok(vector.colors<15,'polygons must not smear colors across angular samples');
 // Exercise the experimental raster with real canvas pixels at several eye heights.
 const rayCheck=await page.evaluate(async()=>{
  const {makeTerrainTexture}=await import('/field-engine.mjs');
  const output=[];
  for(const height of [1.6,5.4,10]){
   const p={ground:0,height,total:Array(1440).fill(0),surfaces:Array.from({length:1440},(_,i)=>({segments:[],water:[[10,i%2?5000:3000]]}))};
   const view={renderer:'ray',az:0,pitch:Math.atan(-.02)*180/Math.PI,fov:5},w=400,h=240;
   const canvas=makeTerrainTexture(p,view,w,h),c=canvas.getContext('2d'),row=c.getImageData(0,120,w,1).data;
   const colors=new Set(Array.from({length:w},(_,i)=>Array.from(row.slice(i*4,i*4+4)).join(',')));
   output.push({colors:colors.size,alpha:row[3],blue:row[2],ms:Number(canvas.dataset.renderMs)});
  }
  return output;
 });
 console.log('Reference ray renderer:',JSON.stringify(rayCheck));
 assert.ok(rayCheck.every(r=>r.colors===1&&r.alpha===255&&r.blue>110&&Number.isFinite(r.ms)),'reference sea has no cracks at changing eye heights');
 // A planar sea shared by adjacent rays must not have holes when the
 // verified range ends differ. Exercise the actual canvas, not just keys.
 const seaContinuity=await page.evaluate(async()=>{
  const {makeTerrainTexture,project}=await import('/field-engine.mjs');
  const p={ground:0,height:1.6,total:Array(1440).fill(1),surfaces:Array.from({length:1440},(_,i)=>({segments:[],water:[[10,i%2?5000:3000]]}))};
  const view={az:116.6,pitch:-.3,fov:5},w=400,h=240,c=makeTerrainTexture(p,view,w,h).getContext('2d');
  const y=Math.floor(project(view.az,Math.atan(-.005)*180/Math.PI,view,w,h)[1]),pixels=c.getImageData(0,y,w,1).data;
  const expected=[...pixels.slice(4,7)];let holes=0,distinct=new Set();
  for(let x=2;x<w-2;x++){const rgb=[...pixels.slice(x*4,x*4+3)];distinct.add(rgb.join(','));if(rgb.some((v,k)=>Math.abs(v-expected[k])>3))holes++}
  return {expected,holes,colors:distinct.size};
 });
 console.log('Shared sea continuity:',JSON.stringify(seaContinuity));
 assert.ok(seaContinuity.expected[2]>110&&seaContinuity.holes===0,'same measured sea must not be broken into triangles');
 const flat=await page.evaluate(async()=>{
  const {makeTerrainTexture}=await import('/field-engine.mjs');
  const far={hi:.08,m:.2,b:-960,d:8000,near:4800};
  const profile={ground:0,height:1.6,total:Array(1440).fill(Math.atan(.08)*180/Math.PI),surfaces:Array.from({length:1440},()=>({segments:[far],water:[]}))};
  const view={az:.25,pitch:.85,fov:.75},w=300,h=160;
  const shade={rows:1,cols:2,depth:[6600,6600],index:[0,1],ambient:[.08,.08,.08],values:[{kind:'shadow',value:0,illumination:{direct:[0,0,0],diffuse:[.05,.05,.05]}},{kind:'lit',value:.5,illumination:{direct:[.5,.5,.5],diffuse:[.05,.05,.05]}}]};
  const c=makeTerrainTexture(profile,view,w,h,true,shade).getContext('2d');
  const row=Array.from({length:241},(_,i)=>c.getImageData(i+30,80,1,1).data[0]);
  return {first:row[0],last:row.at(-1),colors:new Set(row).size,maxJump:Math.max(...row.slice(1).map((v,i)=>Math.abs(v-row[i])))};
 });
 console.log('Flat face shading:',JSON.stringify(flat));
 assert.ok(flat.last>flat.first+15&&flat.colors<=12,'terrain faces have bounded, non-blurred illumination');
 // Actual loupe opens with the same real solar position used for target selection.
 const currentRidge=page.locator('#ridge'),currentRect=await currentRidge.boundingBox();
 // Directly selecting a known trajectory point avoids changing the camera.
 const morning=await page.evaluate(async({w,h})=>{const {solarAt,project}=await import('/field-engine.mjs');const sun=solarAt('2026-12-01',7+3/60,36.816525,137.0373667);return project(sun.az,sun.alt,{az:116.6,pitch:4.5,fov:9},w,h)},{w:currentRect.width,h:currentRect.height});
 await currentRidge.click({position:{x:morning[0],y:morning[1]}});
 await currentRidge.dblclick({position:{x:morning[0],y:morning[1]}});
 await page.locator('#solarLoupe').waitFor({state:'visible',timeout:5000*TS});
 assert.match(await page.locator('#loupeTitle').innerText(),/2°/);
 assert.ok((await page.locator('#solarLoupe').boundingBox()).width>=120,'larger desktop loupe');
 await page.locator('#closeLoupe').click();
 const dragTargets=await page.evaluate(async({w,h})=>{const {solarAt,project}=await import('/field-engine.mjs');return [4,5,6,7,8].map(m=>{const sun=solarAt('2026-12-01',7+m/60,36.816525,137.0373667);return project(sun.az,sun.alt,{az:116.6,pitch:4.5,fov:9},w,h)})},{w:currentRect.width,h:currentRect.height});
 await page.mouse.move(currentRect.x+morning[0],currentRect.y+morning[1]);
 await page.mouse.down();const dragged=[];
 for(const [x,y] of dragTargets){await page.mouse.move(currentRect.x+x,currentRect.y+y);dragged.push((await page.locator('#clock').innerText()).trim())}
 await page.mouse.up();
 assert.ok(dragged.some(t=>/^07:(04|05|07|08)$/.test(t)),'solar drag must select a non-three-minute timestamp: '+dragged.join(','));
 
 // Verify the approved timeline workflow using a real solar direction.
 const lock=page.locator('.subjectLockButton');
 // Receiver preset has already selected and locked Oyama.
 assert.equal(await lock.getAttribute('aria-pressed'),'true');
 if(await page.locator('#subjectEdge').isVisible()){await page.locator('#subjectEdge').click();await page.waitForTimeout(500)}
 const beforeObserver=await page.locator('.ridge-marker').getAttribute('style');
 await lock.click();assert.equal(await lock.getAttribute('aria-pressed'),'false');
 assert.equal(await page.locator('.ridge-marker').getAttribute('style'),beforeObserver);
 // The unlocked marker can now be offscreen; subsequent search is independent.
 const before=await page.locator('#stage').boundingBox();
 await page.locator('[data-sheet=search]').click();
 await page.waitForFunction(()=>!document.querySelector('.labTimelineGhost'));
 assert.equal(await page.locator('#labSearchbar').isVisible(),true);
 assert.deepEqual(await page.locator('#stage').boundingBox(),before);
 assert.ok(await page.locator('#labBodyMoon').isEnabled());
 // Opening the search with the sun places an automatic target at the sun (861e89b),
 // so the run button is ready before the user picks one.
 assert.ok(await page.locator('#labRunSearch').isEnabled());
 const ridge=page.locator('#ridge'),rect=await ridge.boundingBox();
 const target=await page.evaluate(async({w,h})=>{const {solarAt,project}=await import('/field-engine.mjs');const sun=solarAt('2026-12-01',7+3/60,36.816525,137.0373667);return project(sun.az,sun.alt,{az:116.6,pitch:4.5,fov:9},w,h)},{w:rect.width,h:rect.height});
 assert.ok(target[0]>0&&target[0]<rect.width&&target[1]>0&&target[1]<rect.height);
 await page.mouse.move(rect.x+target[0],rect.y+target[1]);await page.mouse.down();await page.waitForTimeout(680);await page.mouse.up();
 await page.locator('#labSearchPeriod').selectOption('f31');
 await page.locator('#labSearchDate').fill('2026-12-01');await page.locator('#labSearchDate').dispatchEvent('change');
 await page.locator('#labRunSearch').click();
 await page.waitForFunction(()=>document.querySelector('#labRunSearch').getAttribute('aria-label')==='探索済み',null,{timeout:60000*TS});
 assert.match(await page.locator('#labCandidates').getAttribute('aria-label'),/候補 [1-9]\d*件/);
 await page.locator('#labCandidates').click();
 const candidates=page.locator('#sheetBody .eventRow button');
 const labels=await candidates.allInnerTexts();
 const initial=await page.locator('#date').inputValue();
 const index=labels.findIndex(l=>l.slice(0,10)!==initial);
 assert.ok(index>=0,'fixture must contain a different date');
 const result=candidates.nth(index);
 assert.ok(await result.isVisible());const label=await result.innerText();await result.click();
 assert.equal(await page.locator('#sheet').isHidden(),true);
 assert.equal(await page.locator('#date').inputValue(),label.slice(0,10));
 assert.equal((await page.locator('#clock').innerText()).trim(),label.slice(11,16));
 await page.waitForFunction(()=>!document.querySelector('.labTimelineGhost'));
 await page.locator('[data-sheet=search]').click();
 await page.waitForFunction(()=>!document.querySelector('.labTimelineGhost'));
 assert.equal(await page.locator('#labRunSearch').getAttribute('aria-label'),'探索済み');
 // The one shared overlay is inside the stage and never participates in layout.
 assert.equal(await page.locator('#acquisitionOverlay').evaluate(el=>el.parentElement.id),'stage');
 assert.equal(await page.locator('#acquisitionOverlay').evaluate(el=>getComputedStyle(el).position),'absolute');
 assert.equal(await page.locator('#stage #acquisitionOverlay .acquisitionTask').count(),3);
 assert.match(await page.locator('header .demo').innerText(),/0\.14/);
 await page.waitForFunction(()=>document.querySelector('#fieldAcquisition').hidden||['partial','failed'].includes(document.querySelector('#fieldAcquisition').dataset.phase),null,{timeout:5000*TS});
 // Exercise a different actual result through the canvas (not just the list).
 const otherLabel=labels.find(l=>l.slice(0,10)!==label.slice(0,10));
 assert.ok(otherLabel,'fixture must contain two distinct dates');
 await page.setViewportSize({width:412,height:844});
 await page.waitForTimeout(250);
 const cv=page.locator('#timeCanvas'),box=await cv.boundingBox();
 const base=Date.parse('2026-12-01T00:00:00Z')/86400000;
 const endDay=Date.parse('2027-01-02T00:00:00Z')/86400000;
 const days=endDay-base,center=(base+endDay)/2;
 const day=Date.parse(otherLabel.slice(0,10)+'T00:00:00Z')/86400000;
 const [hours,minutes]=otherLabel.slice(11,16).split(':').map(Number);
 const value=day+(hours*60+minutes)/1440;
 // Drag the desired candidate into the centre, then zoom to a single day.
 const dx=(center-value)*box.width/days;
 const startX=box.x+box.width/2-dx/2;
 const y=box.y+40;
 await page.mouse.move(startX,y);await page.mouse.down();
 await page.mouse.move(startX+dx,y,{steps:10});await page.mouse.up();
 await page.mouse.move(box.x+box.width/2,y);
 await page.evaluate(()=>{const c=document.querySelector('#timeCanvas').getContext('2d'),fill=c.fillText,move=c.moveTo,clear=c.fillRect;window.rulerTrace={labels:[],lines:[]};c.fillRect=function(...a){if(a[0]===0&&a[1]===0&&a[3]>23)window.rulerTrace={labels:[],lines:[]};return clear.apply(this,a)};c.fillText=function(t,x,y,...rest){if(y===12&&/^\d{2,4}\/\d{2}(\/\d{2})?$/.test(t))window.rulerTrace.labels.push(x);return fill.call(this,t,x,y,...rest)};c.moveTo=function(x,y){if(y===16)window.rulerTrace.lines.push(x);return move.call(this,x,y)}});
 await page.mouse.wheel(0,Math.log(1/days)/.002);
 await page.waitForTimeout(150);
 const trace=await page.evaluate(()=>window.rulerTrace);
 assert.ok(trace.labels.length>0,'visible date labels');
 assert.ok(trace.labels.every(x=>trace.lines.some(y=>Math.abs(x-y)<1e-6)),'each date label shares its vertical tick coordinate');
 await cv.click({position:{x:box.width/2,y:40}});
 await page.waitForFunction(()=>!document.querySelector('.labTimelineGhost'));
 assert.equal(await page.locator('#labNormalTimebar').isVisible(),true);
 assert.equal(await page.locator('#date').inputValue(),otherLabel.slice(0,10));
 assert.equal((await page.locator('#clock').innerText()).trim(),otherLabel.slice(11,16));
 // Range must include the chosen day even when it started outside the initial interval.
 await page.locator('#tracks').click();
 const lo=await page.locator('#rangeStart').inputValue(),hi=await page.locator('#rangeEnd').inputValue();
 assert.ok(lo<=otherLabel.slice(0,10)&&otherLabel.slice(0,10)<=hi);
 await page.locator('#close').click();
 if(!live){
  await page.locator('[data-sheet=share]').click();
  await page.locator('#snapshotName').fill('女岩の朝');
  await page.locator('#snapshotSave').click();
  assert.equal(await page.locator('#snapshotList .snapshotEntry').count(),1);
  assert.match(await page.locator('#snapshotStatus').innerText(),/保存しました/);
  const saved=await page.evaluate(()=>JSON.parse(localStorage.getItem('ridgearc.field.snapshots.v1'))[0]);
  assert.ok(saved.thumbnail?.startsWith('data:image/jpeg;base64,'));
  await page.locator('#snapshotShare').click();
  const link=await page.locator('#snapshotLink').inputValue();
  assert.ok(link.includes('#snapshot='));
  await page.locator('#close').click();
  await page.locator('#clock').press('ArrowRight');
  assert.notEqual((await page.locator('#clock').innerText()).trim(),String(Math.floor(saved.state.minute/60)).padStart(2,'0')+':'+String(saved.state.minute%60).padStart(2,'0'));
  await page.locator('[data-sheet=share]').click();
  await page.locator('[data-snapshot-action=restore]').click();
  await page.locator('#sheet').waitFor({state:'hidden'});
  await page.locator('[data-sheet=share]').click();
  await page.locator('#snapshotShare').click();
  const restored=await page.evaluate(async()=>{const {decodeSnapshot}=await import('/field-snapshot.mjs');return decodeSnapshot(new URL(document.querySelector('#snapshotLink').value).hash.slice(10))});
  assert.deepEqual(restored,saved.state,'all composition settings must round trip');
  await page.locator('#close').click();
  const shared=await context.newPage();await shared.goto(link);
  await shared.locator('[data-sheet=share]').click();await shared.locator('#snapshotShare').click();
  const reopened=await shared.evaluate(async()=>{const {decodeSnapshot}=await import('/field-snapshot.mjs');return decodeSnapshot(new URL(document.querySelector('#snapshotLink').value).hash.slice(10))});
  assert.deepEqual(reopened,saved.state,'share URL restores composition on new page');
  await shared.close();
  const mapLab=await context.newPage();
  const mapErrors=[];mapLab.on('pageerror',e=>mapErrors.push(e.message));
  await mapLab.goto('http://127.0.0.1:'+server.address().port+'/ui-lab/map-sun.html');
  await mapLab.locator('.map-solar-time.current').waitFor();
  assert.equal((await mapLab.locator('.map-solar-time.current').textContent()).trim(),'07:03');
  assert.ok(await mapLab.locator('.map-solar-time:not(.current)').count()>0);
  const dome=await mapLab.locator('.sky-dome-overlay').evaluate(e=>({radius:+e.dataset.radius,w:e.clientWidth,h:e.clientHeight,cx:+e.dataset.centerX,cy:+e.dataset.centerY}));
  assert.ok(dome.radius*2/Math.min(dome.w,dome.h)>.85,'dome uses nearly the full map dimension');
  assert.ok(Math.abs(dome.cx-dome.w/2)<2&&Math.abs(dome.cy-dome.h/2)<2);
  assert.ok(await mapLab.locator('.sky-track').count()>0);
  await mapLab.locator('#seasons').check();assert.ok(await mapLab.locator('.sky-season').count()>=3);
  await mapLab.locator('#seasons').uncheck();
  await mapLab.locator('#guides').uncheck();assert.equal(await mapLab.locator('.sky-horizon').count(),0);
  await mapLab.locator('#guides').check();assert.equal(await mapLab.locator('.sky-horizon').count(),1);
  await mapLab.locator('#labels').uncheck();assert.equal(await mapLab.locator('.map-solar-time').count(),0);
  await mapLab.locator('#labels').check();
  const before=await mapLab.locator('#readout').textContent();
  await mapLab.locator('#minute').fill('540');await mapLab.locator('#minute').dispatchEvent('input');
  assert.equal((await mapLab.locator('.map-solar-time.current').textContent()).trim(),'09:00');
  assert.notEqual(await mapLab.locator('#readout').textContent(),before);
  await mapLab.locator('#trajectory').uncheck();
  assert.equal(await mapLab.locator('.map-solar-time:not(.current)').count(),0);
  await mapLab.locator('#sun').uncheck();assert.equal(await mapLab.locator('.map-solar-time').count(),0);
  assert.deepEqual(mapErrors,[]);await mapLab.close();
  const lab=await context.newPage();
  await lab.goto('http://127.0.0.1:'+server.address().port+'/ui-lab/location-search.html');
  await lab.locator('#goalG4').click();await lab.locator('#centerFields details').last().locator('summary').click();
  await lab.locator('#radius').fill('100');await lab.locator('#gridStep').fill('100');
  await lab.locator('#run').click();
  await lab.waitForFunction(()=>document.querySelector('#status').textContent.startsWith('探索完了'),null,{timeout:90000*TS});
  assert.equal(await lab.locator('#results article').count(),5);
  assert.equal(await lab.locator('#run').isEnabled(),true);
  await lab.locator('#goalG5').click();await lab.locator('#subjectFields details summary').click();
  const targetHeight=await lab.evaluate(async()=>{const {sunPosition,R,DEG}=await import('/core.mjs');const s=sunPosition('2026-11-30',423,36.81457,137.04533),d=500;return Math.max(0,1.6+Math.tan(s.alt*DEG)*d+d*d/(2*R))});
  await lab.locator('#subjectHeight').fill(String(targetHeight));await lab.locator('#minM').fill('500');await lab.locator('#maxM').fill('500');
  await lab.locator('#run').click();await lab.waitForFunction(()=>document.querySelector('#status').textContent.startsWith('探索完了'),null,{timeout:90000*TS});
  assert.ok(await lab.locator('#results article').count()>0,'synthetic G5 must return geometry-matched candidates');
  const popupPromise=context.waitForEvent('page');await lab.locator('#results article').first().getByText('FIELDで確認').click();const fromLab=await popupPromise;
  await fromLab.locator('#date').waitFor();assert.equal(await fromLab.locator('#date').inputValue(),'2026-11-30');
  assert.ok(fromLab.url().includes('#snapshot='));
  await fromLab.close();await lab.close();
  const failure=await context.newPage();
  await failure.addInitScript(()=>{
   const NativeWorker=window.Worker;
   window.Worker=class extends NativeWorker{
    constructor(url,options){
     if(String(url).includes('field-terrain-worker.mjs')){
      super(URL.createObjectURL(new Blob([`self.onmessage=e=>{if(!e.data.cancel)self.postMessage({type:'error',id:e.data.id,message:'dem_png/14/14400/6380：HTTP 503'})}`],{type:'text/javascript'})));
     }else super(url,options);
    }
   };
  });
  await failure.goto('http://127.0.0.1:'+server.address().port+'/field/?scene=amaharashi');
  await failure.locator('#fieldAcqDetail').waitFor({state:'visible'});
  await failure.locator('#subjectAcqDetail').waitFor({state:'visible'});
  assert.match(await failure.locator('#fieldAcqDetail').innerText(),/dem_png.*HTTP 503/);
  assert.match(await failure.locator('#subjectAcqDetail').innerText(),/HTTP 503/);
  assert.equal(await failure.locator('#fieldRetry').isVisible(),true);
  await failure.waitForTimeout(2700);
  assert.equal(await failure.locator('#fieldAcqDetail').isVisible(),true,'failure must persist beyond success auto-hide');
  await failure.locator('#fieldRetry').click();
  await failure.locator('#fieldAcqDetail').waitFor({state:'visible'});
  assert.match(await failure.locator('#fieldAcqDetail').innerText(),/HTTP 503/);
  await failure.close();
 }
 if(live){
  const lab=await context.newPage();
  await lab.goto('http://127.0.0.1:'+server.address().port+'/ui-lab/location-search.html');
  await lab.locator('#minM').fill('500');await lab.locator('#maxM').fill('500');await lab.locator('#g5 details').last().locator('summary').click();await lab.locator('#tolerance').fill('2');await lab.locator('#subjectFields details summary').click();
  await lab.locator('#run').click();await lab.waitForFunction(()=>document.querySelector('#status').textContent.startsWith('探索完了'),null,{timeout:180000*TS});
  const subjectStatus=await lab.locator('#status').innerText();console.log('LIVE G5:',subjectStatus,await lab.locator('#results').innerText());
  assert.match(subjectStatus,/候補 5点/);
  // Inland fixture: a deliberately elevated target, not a real named structure.
  await lab.locator('#subjectLat').fill('35.68');await lab.locator('#subjectLon').fill('139.75');
  await lab.locator('#subjectHeight').fill('35');
  await lab.locator('#run').click();await lab.waitForFunction(()=>document.querySelector('#status').textContent.startsWith('探索完了'),null,{timeout:180000*TS});
  console.log('LIVE inland G5:',await lab.locator('#status').innerText(),await lab.locator('#results').innerText());
  assert.ok(await lab.locator('#results article').count()>0,'real inland candidate elevations must reach the verification path');
  await lab.locator('#goalG4').click();await lab.locator('#centerFields details').last().locator('summary').click();await lab.locator('#radius').fill('100');await lab.locator('#gridStep').fill('250');
  await lab.locator('#run').click();await lab.waitForFunction(()=>document.querySelector('#status').textContent.startsWith('探索完了'),null,{timeout:180000*TS});
  console.log('LIVE G4:',await lab.locator('#status').innerText(),await lab.locator('#results').innerText());
  assert.equal(await lab.locator('#results article').count(),1);
  await lab.close();
 }
 assert.deepEqual(errors,[]);}
 if(!live&&want('gpu')){
  // After a drag stops, the terrain is painted again for the latest view and time (a
  // moved picture stands in only while things change; 185e8f7 kept it for good).
  const p2=await context.newPage();
  await p2.goto('http://127.0.0.1:'+server.address().port+'/field/?scene=amaharashi');
  const ready=()=>p2.waitForFunction(()=>{const k=document.querySelector('#ridge')?.dataset.terrainKey;return k&&k!=='moved'},null,{timeout:120000*TS});
  await ready();await p2.waitForTimeout(1000);
  const keyOf=()=>p2.locator('#ridge').evaluate(c=>c.dataset.terrainKey);
  const r2=await p2.locator('#ridge').boundingBox(),before=await keyOf();
  // While the view is dragged no pixel is left without a picture (window.__uncovered, per
  // frame), and the sky is the same as when still.
  await p2.waitForTimeout(3000);
  await p2.evaluate(()=>{window.__trackCover=true;window.__cov=[];window.__covOn=true;const loop=()=>{if(window.__uncovered!=null)window.__cov.push(window.__uncovered);window.__uncovered=null;if(window.__covOn)requestAnimationFrame(loop)};requestAnimationFrame(loop)});
  const skyRows=()=>p2.locator('#ridge').evaluate(c=>{const g=c.getContext('2d'),d=g.getImageData(0,0,c.width,Math.round(c.height*.12)).data;let h=0;for(let i=0;i<d.length;i++)h=(h*31+d[i])>>>0;return h});
  const y2=r2.y+r2.height*.86;
  await p2.mouse.move(r2.x+r2.width/2,y2);await p2.mouse.down();
  for(let i=1;i<=30;i++){await p2.mouse.move(r2.x+r2.width/2-i*20,y2);await p2.waitForTimeout(16)}
  // Held still for longer than the settle delay: still the moved picture or a finished one, never a stall.
  // (The sun's path is drawn coarser until 220 ms after the last move.)
  await p2.waitForTimeout(1500);const skyHeld=await skyRows();await p2.mouse.up();
  const cov=await p2.evaluate(()=>{window.__covOn=false;return window.__cov});
  assert.ok(cov.length>10&&cov.every(v=>v===0),'no pixel without a picture while dragging: '+JSON.stringify(cov.filter(v=>v>0).slice(0,5)));
  await ready();const afterPan=await keyOf();assert.notEqual(afterPan,before,'a new view gets its own picture after the drag');
  await p2.waitForTimeout(500);assert.equal(await skyRows(),skyHeld,'the sky while dragging is the sky when still');
  // Tilt limits (the owner, 2026-12-22): down until the horizon is at the top edge, up
  // until the day's highest sun is at the centre; at each, a turn of the view leaves no
  // land pixel without a picture.
  {const tilt=()=>p2.locator('#ridge').evaluate(c=>({p:+c.dataset.pitch,lim:c.dataset.pitchLimits.split(',').map(Number)}));
   const dragBy=async(y,dx,dy)=>{await p2.mouse.move(r2.x+r2.width*.2,y);await p2.mouse.down();for(let i=1;i<=10;i++){await p2.mouse.move(r2.x+r2.width*.2+dx*i/10,y+dy*i/10);await p2.waitForTimeout(16)}await p2.mouse.up()};
   for(const [name,y,dy] of [['down',r2.y+r2.height*.9,-r2.height*.7],['up',r2.y+r2.height*.1,r2.height*.8]]){
    for(let k=0;k<12;k++)await dragBy(y,0,dy);
    const t=await tilt();assert.ok(Math.abs(t.p-(name==='down'?t.lim[0]:t.lim[1]))<1e-6,name+' limit: '+JSON.stringify(t));
    await p2.waitForTimeout(2000);
    await p2.evaluate(()=>{window.__cov=[];window.__covOn=true;const loop=()=>{if(window.__uncovered!=null)window.__cov.push(window.__uncovered);window.__uncovered=null;if(window.__covOn)requestAnimationFrame(loop)};requestAnimationFrame(loop)});
    for(let k=0;k<6;k++)await dragBy(r2.y+r2.height*.5,-500,0);
    const cov=await p2.evaluate(()=>{window.__covOn=false;return window.__cov});
    assert.ok(cov.length>10&&cov.every(v=>v===0),name+': no land pixel without a picture while turning: '+JSON.stringify(cov.filter(v=>v>0).slice(0,5)));
   }
   for(let k=0;k<12;k++)await dragBy(r2.y+r2.height*.9,0,-r2.height*.7);await ready();
  }
  const tc=await p2.locator('#timeCanvas').boundingBox();
  await p2.mouse.move(tc.x+tc.width/2,tc.y+tc.height/2);await p2.mouse.down();
  for(let i=1;i<=15;i++){await p2.mouse.move(tc.x+tc.width/2+i*8,tc.y+tc.height/2);await p2.waitForTimeout(16)}
  await p2.mouse.up();
  await ready();const afterTime=await keyOf();assert.notEqual(afterTime,afterPan,'a new time gets its own picture after the drag');
  // No frame shows the sky where the land is (the owner, 2026-12-22: the sky flickered
  // before the next picture): every frame, points on a 64x58 grid at least 4 px below
  // the measured skyline must not have the clear sky's colour; through a view drag, a
  // zoom out and in, a timeline drag, a window resize and a layer switch.
  await p2.evaluate(async()=>{const cs=await import('/clear-sky.mjs'),fe=await import('/field-engine.mjs');
   const c=document.getElementById('ridge'),W=64,H=58,small=document.createElement('canvas');small.width=W;small.height=H;const g=small.getContext('2d',{willReadFrequently:true});
   const sky=document.createElement('canvas');sky.width=W;sky.height=H;const sg=sky.getContext('2d',{willReadFrequently:true});window.__skyPix=[];window.__skyOn=true;
   const loop=()=>{const d=window.__fieldLandCheck(),p=d.profile;if(p?.total&&c.dataset.drawn){const [az,pitch,fov,cw,ch]=c.dataset.drawn.split(',').map(Number),v={...d.state,az,pitch,fov};g.drawImage(c,0,0,W,H);const a=g.getImageData(0,0,W,H).data;cs.drawClearSky(sg,W,H,v,d.sun,(d.state.ground??0)+d.state.height);const b=sg.getImageData(0,0,W,H).data;let n=0;
    for(let x=0;x<W;x++){const az2=az+((x+.5)/W-.5)*fov,hor=fe.horizon(p,az2);if(hor==null)continue;const yh=fe.project(az2,hor,v,cw,ch)[1]*H/ch;for(let y=Math.max(0,Math.ceil(yh+4*H/ch));y<H;y++){const i=(y*W+x)*4;if(Math.abs(a[i]-b[i])<10&&Math.abs(a[i+1]-b[i+1])<10&&Math.abs(a[i+2]-b[i+2])<10)n++}}window.__skyPix.push(n)}if(window.__skyOn)requestAnimationFrame(loop)};requestAnimationFrame(loop)});
  {const y3=r2.y+r2.height*.86;await p2.mouse.move(r2.x+r2.width/2,y3);await p2.mouse.down();for(let i=1;i<=20;i++){await p2.mouse.move(r2.x+r2.width/2+i*15,y3);await p2.waitForTimeout(16)}await p2.mouse.up();await p2.waitForTimeout(1500);
   for(let i=0;i<8;i++){await p2.mouse.wheel(0,i<4?120:-120);await p2.waitForTimeout(60)}await p2.waitForTimeout(1500);
   await p2.mouse.move(tc.x+tc.width/2,tc.y+tc.height/2);await p2.mouse.down();for(let i=1;i<=15;i++){await p2.mouse.move(tc.x+tc.width/2-i*8,tc.y+tc.height/2);await p2.waitForTimeout(16)}await p2.mouse.up();await p2.waitForTimeout(1500);
   const vs=p2.viewportSize();await p2.setViewportSize({width:vs.width-180,height:vs.height-80});await p2.waitForTimeout(1500);await p2.setViewportSize(vs);await p2.waitForTimeout(1500);}
  const skyFrames=await p2.evaluate(()=>window.__skyPix.filter(v=>v>3).length);
  await ready();await p2.waitForTimeout(500);const beforeSwitch=await keyOf();
  // A settings switch ends with a picture for the new setting, never the old one kept.
  const setLayer=async(name,on)=>{await p2.locator('[data-sheet=settings]').click();if(!await p2.locator('[data-layer="'+name+'"]').isVisible())await p2.locator('[data-settings-tab=layers]').click();const box=p2.locator('[data-layer="'+name+'"]');if(!await box.isVisible())await p2.locator('details').filter({has:box}).locator('summary').click();if(on)await box.check();else await box.uncheck();await p2.locator('#close').click()};
  // Shading is on by default.
  await setLayer('日照・陰影',false);await ready();const flat=await keyOf();assert.notEqual(flat,beforeSwitch,'turning shading off gets its own picture');
  await setLayer('日照・陰影',true);await ready();assert.equal(await keyOf(),beforeSwitch,'turning it on again shows the shaded picture');
  await p2.locator('[data-sheet=settings]').click();await p2.locator('[data-settings-tab=general]').click();await p2.locator('#paintStyle').selectOption('standard');await p2.locator('#close').click();
  await p2.waitForFunction(()=>{const k=document.querySelector('#ridge').dataset.terrainKey;return k&&!/pending|moved|layers/.test(k)},null,{timeout:120000*TS}).catch(()=>{});const standard=await keyOf();assert.ok(!standard.includes('layers'),'the standard look gets its own picture');
  await p2.locator('[data-sheet=settings]').click();await p2.locator('[data-settings-tab=general]').click();await p2.locator('#paintStyle').selectOption('layers');await p2.locator('#close').click();
  await p2.waitForFunction(k=>document.querySelector('#ridge').dataset.terrainKey===k,beforeSwitch,{timeout:120000*TS}).catch(()=>{});assert.equal(await keyOf(),beforeSwitch,'back to the painted look');
  const skyAll=await p2.evaluate(()=>{window.__skyOn=false;return {frames:window.__skyPix.length,sky:window.__skyPix.filter(v=>v>3).length}});
  assert.ok(skyAll.frames>50&&skyAll.sky===0&&skyFrames===0,'no frame shows the sky where the land is: '+JSON.stringify(skyAll));
  await p2.close();
  // The GPU picture with fine rays whose far heights are missing (?glfailtest: as failed
  // or timed-out tiles): the land stays (the 0.25 deg rays' heights), never a band of sea
  // and sky where the measured skyline has land.
  {const p3=await context.newPage();await p3.goto('http://127.0.0.1:'+server.address().port+'/field/?scene=amaharashi&gl=1&glfailtest');
   await p3.waitForFunction(()=>(window.__glStats?.fine||[]).length>0&&document.querySelector('#ridge')?.dataset.drawn,null,{timeout:180000*TS});await p3.waitForTimeout(1500);
   const holes=await p3.evaluate(async()=>{const cs=await import('/clear-sky.mjs'),fe=await import('/field-engine.mjs');const c=document.getElementById('ridge'),W=64,H=58,small=document.createElement('canvas');small.width=W;small.height=H;const g=small.getContext('2d',{willReadFrequently:true}),sky=document.createElement('canvas');sky.width=W;sky.height=H;const sg=sky.getContext('2d',{willReadFrequently:true});
    const out=[];for(let f=0;f<10;f++){await new Promise(r=>requestAnimationFrame(r));const d=window.__fieldLandCheck(),p=d.profile,[az,pitch,fov,cw,ch]=c.dataset.drawn.split(',').map(Number),v={...d.state,az,pitch,fov};g.drawImage(c,0,0,W,H);const a=g.getImageData(0,0,W,H).data;cs.drawClearSky(sg,W,H,v,d.sun,(d.state.ground??0)+d.state.height);const b=sg.getImageData(0,0,W,H).data;let n=0;
     for(let x=0;x<W;x++){const az2=az+((x+.5)/W-.5)*fov,hor=fe.horizon(p,az2);if(hor==null)continue;const yh=fe.project(az2,hor,v,cw,ch)[1]*H/ch;for(let y=Math.max(0,Math.ceil(yh+4*H/ch));y<H;y++){const i=(y*W+x)*4;if(Math.abs(a[i]-b[i])<10&&Math.abs(a[i+1]-b[i+1])<10&&Math.abs(a[i+2]-b[i+2])<10)n++}}out.push(n)}
    return {gl:!window.__glStats.fallback,frames:out}});
   console.log('GPU picture with missing fine heights:',JSON.stringify(holes));
   assert.ok(holes.gl&&holes.frames.every(v=>v<=3),'no band of sky where the land is when fine heights are missing: '+JSON.stringify(holes));
   // The view turned back and forth beyond what the fine rays kept cover (more than 1500
   // rays, 75 deg), a stop at each place: no fine ray is ever sent without heights (it
   // was drawn as sea), and no sky below the measured skyline at any stop.
   const stops=[];for(const az of [120,215,310,40,120,310,215,40,120]){await p3.evaluate(az=>{const s=window.__fieldLandCheck().state;s.az=az;s.fov=33;window.dispatchEvent(new Event("resize"))},az);await p3.waitForTimeout(3000*TS);
    stops.push(await p3.evaluate(async()=>{const cs=await import('/clear-sky.mjs'),fe=await import('/field-engine.mjs');const c=document.getElementById('ridge'),W=64,H=58,small=document.createElement('canvas');small.width=W;small.height=H;const g=small.getContext('2d',{willReadFrequently:true}),sky=document.createElement('canvas');sky.width=W;sky.height=H;const sg=sky.getContext('2d',{willReadFrequently:true});
     await new Promise(r=>requestAnimationFrame(r));const d=window.__fieldLandCheck(),p=d.profile,[az,pitch,fov,cw,ch]=c.dataset.drawn.split(',').map(Number),v={...d.state,az,pitch,fov};g.drawImage(c,0,0,W,H);const a=g.getImageData(0,0,W,H).data;cs.drawClearSky(sg,W,H,v,d.sun,(d.state.ground??0)+d.state.height);const b=sg.getImageData(0,0,W,H).data;let n=0;
     for(let x=0;x<W;x++){const az2=az+((x+.5)/W-.5)*fov,hor=fe.horizon(p,az2);if(hor==null)continue;const yh=fe.project(az2,hor,v,cw,ch)[1]*H/ch;for(let y=Math.max(0,Math.ceil(yh+4*H/ch));y<H;y++){const i=(y*W+x)*4;if(Math.abs(a[i]-b[i])<10&&Math.abs(a[i+1]-b[i+1])<10&&Math.abs(a[i+2]-b[i+2])<10)n++}}return n}))}
   const empty=await p3.evaluate(()=>window.__glStats.emptyRows||0),fineN=await p3.evaluate(()=>window.__glStats.fine.length);
   console.log('GPU picture turned back and forth:',JSON.stringify({stops,empty,fine:fineN}));
   assert.ok(fineN>3&&empty===0&&stops.every(v=>v<=3),'no fine ray without heights and no sky below the skyline while turning: '+JSON.stringify({stops,empty,fine:fineN}));
   await p3.close();}
  // The ray tables fit GPUs that take textures of 8,192 (SwiftShader here) and 4,096 only
  // (?glmax): no WebGL error (a table too long was refused, and every mountain drawn flat),
  // and the same picture whichever way they are cut.
  {const shots=[];for(const max of [8192,4096]){const p4=await context.newPage(),warned=[];p4.on('console',m=>{if(/INVALID_VALUE|GL_INVALID/.test(m.text()))warned.push(m.text())});
    await p4.goto('http://127.0.0.1:'+server.address().port+'/field/?scene=amaharashi&gl=1&glnear&glmax='+max);
    await p4.waitForFunction(()=>{const g=window.__glStats;return g?.fine?.length>0&&g.units?.length>=3&&g.heightmap&&!g.fallback},null,{timeout:180000*TS});
    // still: no more fine rays on the way
    for(let n=-1;;){const k=await p4.evaluate(()=>window.__glStats.fine.length);if(k===n)break;n=k;await p4.waitForTimeout(3000*TS)}
    const g=await p4.evaluate(()=>window.__fieldLandCheck().gl);assert.ok(g.per<=max&&g.per*g.layers>=8640&&g.error===0&&!warned.length,'ray tables within '+max+': '+JSON.stringify([g,warned.slice(0,3)]));
    shots.push(await p4.locator('#ridge').evaluate(c=>Array.from(c.getContext('2d').getImageData(0,0,c.width,c.height).data)));await p4.close()}
   const off=shots[0].filter((v,i)=>Math.abs(v-shots[1][i])>2).length;console.log('GPU picture with smaller textures, differing values:',off);assert.ok(shots[0].length===shots[1].length&&off<50,'the same picture with smaller textures: '+off);}
 }

 console.log(only?'Parts '+only.join(',')+' passed':live?'LIVE GSI smoke passed; not an accuracy reference':'Chromium synthetic DEM integration passed');
}finally{await browser?.close();await new Promise(r=>server.close(r))}
