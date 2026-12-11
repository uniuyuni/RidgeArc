import test from 'node:test';import assert from 'node:assert/strict';

// A Cache API stand-in: every match() returns a fresh Response, like the real one.
const store=new Map();
globalThis.caches={open:async()=>({
 match:async url=>{const e=store.get(url);return e?new Response(e.body,{status:e.status,headers:e.headers}):undefined},
 put:async(url,r)=>{store.set(url,{status:r.status,headers:[...r.headers],body:r.status===404?null:await r.arrayBuffer()})},
 delete:async url=>store.delete(url)
})};
const {fetchTileCached,tileStats,DATA_TTL,MISSING_TTL}=await import('../public/terrain-store.mjs?tile-cache-test');

const png=(body='png',status=200,type='image/png')=>new Response(status===404?null:body,{status,headers:{'content-type':type}});
// consume() stands in for the PNG decode: a body other than 'png' is rejected.
const consume=async r=>{if(r.status===404)return null;const t=await r.text();if(t!=='png'){const e=Error('not a tile');e.permanent=true;throw e}return t};
function server(make){const calls=[];return {calls,fetcher:async url=>{calls.push(url);return make(calls.length)}}}
async function at(ms,f){const now=Date.now;Date.now=()=>now()+ms;try{return await f()}finally{Date.now=now}}

test('tile cache: a miss goes to the network once, then hits',async()=>{
 store.clear();const s=server(()=>png()),url='u/hit',before={...tileStats};
 assert.equal(await fetchTileCached(url,{fetcher:s.fetcher,consume}),'png');
 assert.equal(await fetchTileCached(url,{fetcher:s.fetcher,consume}),'png');
 assert.equal(s.calls.length,1);assert.equal(tileStats.network-before.network,1);assert.equal(tileStats.cacheHits-before.cacheHits,1);
 // Data tiles expire after DATA_TTL.
 await at(DATA_TTL+60000,()=>fetchTileCached(url,{fetcher:s.fetcher,consume}));assert.equal(s.calls.length,2);
});

test('tile cache: a missing tile is kept only as long as the 5-minute retry',async()=>{
 store.clear();const s=server(()=>png(null,404)),url='u/404',before={...tileStats};
 assert.equal(MISSING_TTL,300000);
 assert.equal(await fetchTileCached(url,{fetcher:s.fetcher,consume}),null);
 assert.equal(await fetchTileCached(url,{fetcher:s.fetcher,consume}),null);
 assert.equal(s.calls.length,1);assert.equal(tileStats.missingHits-before.missingHits,1);
 await at(MISSING_TTL+1000,()=>fetchTileCached(url,{fetcher:s.fetcher,consume}));assert.equal(s.calls.length,2);
});

test('tile cache: a body that is not a tile is neither cached nor retried',async()=>{
 store.clear();const s=server(()=>png('<html>login</html>',200,'text/html')),url='u/portal';
 await assert.rejects(fetchTileCached(url,{fetcher:s.fetcher,consume}),/not a tile/);
 assert.equal(s.calls.length,1);assert.equal(store.has(url),false);
 // A redirected or non-PNG response is used but not stored.
 const r=png();Object.defineProperty(r,'redirected',{value:true});
 assert.equal(await fetchTileCached('u/redirect',{fetcher:async()=>r,consume}),'png');assert.equal(store.has('u/redirect'),false);
 assert.equal(await fetchTileCached('u/type',{fetcher:async()=>png('png',200,'application/octet-stream'),consume}),'png');assert.equal(store.has('u/type'),false);
});

test('tile cache: a stored entry that no longer decodes is deleted and fetched again',async()=>{
 store.clear();const url='u/broken',before={...tileStats};
 store.set(url,{status:200,headers:[['content-type','image/png'],['x-ridgearc-cached',new Date().toUTCString()]],body:new TextEncoder().encode('garbage')});
 const s=server(()=>png());
 assert.equal(await fetchTileCached(url,{fetcher:s.fetcher,consume}),'png');
 assert.equal(s.calls.length,1);assert.equal(tileStats.cacheRejected-before.cacheRejected,1);
 assert.equal(new TextDecoder().decode(store.get(url).body),'png');
});
test('B16: tiles outside Japan are not requested',async()=>{
 const {tileOutsideCoverage,getTile}=await import('../public/terrain-store.mjs');
 assert.equal(tileOutsideCoverage('dem_png/14/14428/6387'),false); // Amaharashi
 assert.equal(tileOutsideCoverage('dem_png/10/1023/511'),true);   // 0°N 180°E
 assert.equal(tileOutsideCoverage('dem_png/12/3500/1738'),false); // Okinawa (26.2N 127.7E)
 assert.equal(tileOutsideCoverage('dem_png/12/2048/1550'),true);  // 40N 0E
 const fetchBefore=globalThis.fetch;let called=0;globalThis.fetch=async()=>{called++;throw Error('no')};
 try{assert.equal(await getTile('dem_png/12/2048/1550'),null);assert.equal(called,0)}finally{globalThis.fetch=fetchBefore}
});
