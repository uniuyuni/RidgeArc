// Load-time measurement for the FIELD landscape (design: docs/painterly-silhouette-design-2026-12-19.md, 4.6).
// Same setup as the browser validation: npm install --no-save playwright@1.56.1
// Run from the repository root:
//   node scripts/perf/field-load.mjs [--runs 5] [--cold 1] [--renderer vector] [--places takao,amaharashi,kawaguchiko]
// Warm = map tiles already in the Cache API (a first, discarded load fills it) and the
// stored rays (IndexedDB ridgearc-rays-v1) from that load. Tiles only = the stored rays
// are deleted before each run.
// Cold = a fresh browser profile per run (downloads ~1,600 GSI tiles each; keep it small).
// Prints the median of each measure and the machine load average.
import {createServer} from 'node:http';
import {readFile,mkdtemp,rm} from 'node:fs/promises';
import {resolve,extname,sep,join} from 'node:path';
import {tmpdir,loadavg} from 'node:os';
import {chromium} from 'playwright';

const arg=(name,fallback)=>{const i=process.argv.indexOf('--'+name);return i>0?process.argv[i+1]:fallback};
const runs=+arg('runs',5),coldRuns=+arg('cold',0),renderer=arg('renderer','vector'),timeoutMs=240000;
const PLACES={
 takao:{query:''},
 amaharashi:{query:'scene=amaharashi&'}
 // Kawaguchiko (35.5228, 138.7462) and cell selection need an observer-move hook; added in stage 2.
};
const places=arg('places','takao,amaharashi').split(',');

const root=resolve('public');
const server=createServer(async(req,res)=>{try{let p=resolve(root,'.'+new URL(req.url,'http://localhost').pathname);if(p!==root&&!p.startsWith(root+sep)){res.writeHead(403).end();return}if(p.endsWith(sep)||!extname(p))p=resolve(p,'index.html');const b=await readFile(p);res.setHeader('Cache-Control','no-store');res.setHeader('Content-Type',{'.mjs':'text/javascript','.js':'text/javascript','.html':'text/html; charset=utf-8','.css':'text/css','.json':'application/json','.png':'image/png'}[extname(p)]??'application/octet-stream');res.end(b)}catch{res.writeHead(404).end()}});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
const base='http://127.0.0.1:'+server.address().port;

const median=a=>{const s=[...a].filter(Number.isFinite).sort((x,y)=>x-y);return s.length?s[Math.floor((s.length-1)/2)]:null};
async function measure(page,place,clearRays=false){
 const p=PLACES[place];
 if(clearRays)await page.evaluate(()=>new Promise(r=>{const q=indexedDB.deleteDatabase('ridgearc-rays-v1');q.onsuccess=q.onerror=q.onblocked=()=>r()}));
 await page.goto(base+'/field/?'+p.query+'renderer='+renderer,{waitUntil:'domcontentloaded'});
 await page.waitForFunction(()=>!!window.__fieldTiming,null,{timeout:timeoutMs});
 const t=await page.evaluate(()=>({...window.__fieldTiming,coarseAt:window.__fieldCoarse?.drawnAt??null}));
 // The worker stores the finished profile just after sending it; stay long enough to keep it.
 await new Promise(r=>setTimeout(r,1500));
 return t;
}
function row(t){const w=t.worker??{},s=w.sources??{};const sum=k=>Object.entries(s).filter(([n])=>n.endsWith(k)).reduce((a,[,v])=>a+v,0);
 return {coarseS:t.coarseAt==null?NaN:t.coarseAt/1000,stored:t.stored?1:0,drawnS:t.drawnAt/1000,profileS:t.profileAt/1000,workerS:(w.totalMs??NaN)/1000,samplesMs:w.samples,tilesMs:sum(' tiles'),sampleMs:sum(' sample'),waterMs:w.water,refineMs:w.refine,projectMs:w.project,coarseMs:w.coarse,coarseProjectMs:w.coarseProject,receiveMs:t.receiveMs,drawMs:t.drawMs,decodeMs:w.tiles?.decodeMs,decoded:w.tiles?.decoded,cacheMs:w.tiles?.cacheMs,network:w.tiles?.network}}

const results={};
for(const place of places){
 const dir=await mkdtemp(join(tmpdir(),'ridgearc-perf-'));
 try{
  const ctx=await chromium.launchPersistentContext(dir,{headless:true,viewport:{width:1280,height:900}});const page=ctx.pages()[0]??await ctx.newPage();
  await measure(page,place); // fill the tile cache
  const warm=[],tiles=[];for(let i=0;i<runs;i++)warm.push(row(await measure(page,place)));
  for(let i=0;i<runs;i++)tiles.push(row(await measure(page,place,true)));
  await ctx.close();
  const cold=[];
  for(let i=0;i<coldRuns;i++){const d=await mkdtemp(join(tmpdir(),'ridgearc-perf-cold-'));try{const c=await chromium.launchPersistentContext(d,{headless:true,viewport:{width:1280,height:900}});cold.push(row(await measure(c.pages()[0]??await c.newPage(),place)));await c.close()}finally{await rm(d,{recursive:true,force:true})}}
  const med=list=>list.length?Object.fromEntries(Object.keys(list[0]).map(k=>[k,median(list.map(r=>r[k]))])):null;
  results[place]={warm:med(warm),tilesOnly:med(tiles),cold:med(cold),runs:warm.length,coldRuns:cold.length};
  console.log(place,JSON.stringify(results[place]));
 }finally{await rm(dir,{recursive:true,force:true})}
}
console.log(JSON.stringify({renderer,loadavg:loadavg().map(v=>+v.toFixed(2)),results}));
server.close();
