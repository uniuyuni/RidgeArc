import test from 'node:test';import assert from 'node:assert/strict';import {readFile} from 'node:fs/promises';
import {mergePlaces,createPlaceSearch,inRange} from '../public/place-search.mjs';

const place=(title,lon,lat,addressCode='')=>({geometry:{coordinates:[lon,lat],type:'Point'},type:'Feature',properties:{addressCode,title}});
const peaks=[['高尾山',599,35.625166,139.243611],['富士山＜剣ヶ峯＞',3776,35.360738,138.727373],['剣山',1955,33.853,134.094],['剣山',1205,42.84,142.86]];
const json=v=>new Response(JSON.stringify(v));
// Answers the address search with api(query) and the mountain list with `list`.
const server=(api,list=()=>json({peaks}))=>{const urls=[];return {urls,fetcher:async(url,o)=>{urls.push(url);return url.includes('msearch')?api(decodeURIComponent(url.split('?q=')[1]),o):list()}}};
const make=(s,timeout=1000)=>createPlaceSearch({fetcher:s.fetcher,peaksURL:'peaks.json',timeout});

test('place search: the named place comes before loose matches; a mountain in both sources is one row',()=>{
 const {items}=mergePlaces('高尾山',[place('秋田県由利本荘市高尾',140.18,39.49),place('高尾山駅',139.2553,35.6302,'13201'),place('高尾山',139.2437,35.6251,'13201'),place('高尾山',141.2,39.1,'3215')],peaks);
 assert.deepEqual(items.map(p=>[p.title,p.detail]),[['高尾山','標高 599 m · 東京都'],['高尾山','岩手県'],['高尾山駅','東京都'],['秋田県由利本荘市高尾','']]);
 assert.deepEqual([items[0].lat,items[0].lon],[35.625166,139.243611]);
});
test('place search: names inside brackets and spelling variants match',()=>{
 for(const q of ['富士山','剣ケ峯','剣が峯',' 富士山 '])assert.equal(mergePlaces(q,[],peaks).items[0].title,'富士山＜剣ヶ峯＞',q);
 assert.equal(mergePlaces('　',[],peaks).items.length,0);
});
test('place search: same names are told apart by coordinates when the prefecture does not',()=>{
 assert.deepEqual(mergePlaces('剣山',[],peaks).items.map(p=>p.detail),['標高 1955 m · 33.853, 134.094','標高 1205 m · 42.840, 142.860']);
 assert.deepEqual(mergePlaces('上高地',[place('上高地',137.63,36.25,'20202'),place('上高地',137.70,36.20,'20202'),place('上高地',137.6301,36.2501,'20202')],[]).items.map(p=>p.detail),['長野県 · 36.250, 137.630','長野県 · 36.200, 137.700']);
});
test('place search: outside the area and malformed rows are dropped, at most 20 remain',()=>{
 assert.ok(inRange(20,122)&&inRange(46,154)&&!inRange(19.99,140)&&!inRange(35,154.01));
 const r=mergePlaces('東',[place('東',160,35),{},null,place('東','x',35),place('',139,35)],[]);
 assert.equal(r.items.length,0);assert.equal(r.outside,1);
 assert.equal(mergePlaces('東',Array.from({length:40},(_,i)=>place('東'+i,139,30+i/10)),[]).items.length,20);
});
test('place search: messages for nothing found, out of range and loose matches',async()=>{
 const s=server(q=>json(q==='沖'?[place('沖',160,35)]:q==='道の駅'?[place('山梨県身延町道',138.5,35.5)]:[])),e=make(s);
 assert.match((await e.search('ない地名')).message,/見つかりませんでした/);
 assert.match((await e.search('沖')).message,/範囲の外/);
 const loose=await e.search('道の駅');assert.equal(loose.items.length,1);assert.match(loose.message,/近い候補/);
 assert.equal(s.urls.filter(u=>u==='peaks.json').length,1);
});
test('place search: one source failing keeps the candidates of the other',async()=>{
 const api=await make(server(()=>new Response('',{status:503}))).search('高尾山');
 assert.equal(api.items[0].elevation,599);assert.match(api.message,/山名だけ.*HTTP 503/);
 let fail=true;const s=server(()=>json([place('高尾山',139.2437,35.6251,'13201')]),()=>{if(fail)throw TypeError('offline');return json({peaks})}),e=make(s);
 const local=await e.search('高尾山');assert.equal(local.items[0].detail,'東京都');assert.match(local.message,/山名データ.*通信失敗/);
 // The mountain list is asked for again after a failure.
 fail=false;assert.equal((await e.search('高尾山')).items[0].elevation,599);
 assert.match((await make(server(()=>{throw TypeError('offline')})).search('津久井湖')).message,/失敗しました（通信失敗）/);
});
test('place search: no answer in time is a failure, not an endless wait',async()=>{
 const r=await make(server(()=>new Promise(()=>{})),20).search('高尾山');
 assert.equal(r.items.length,1);assert.match(r.message,/時間切れ/);
});
test('place search: a late answer to an older or cancelled search is dropped',async()=>{
 const wait={};const s=server((q,{signal})=>new Promise(done=>{wait[q]={done,signal}})),e=make(s);
 const old=e.search('古い'),now=e.search('新しい');assert.ok(wait['古い'].signal.aborted);
 wait['新しい'].done(json([place('新しい',139,35)]));wait['古い'].done(json([place('古い',139,35)]));
 assert.equal(await old,null);assert.equal((await now).items[0].title,'新しい');
 const closed=e.search('閉じる');e.cancel();wait['閉じる'].done(json([]));assert.equal(await closed,null);
});
test('place search: the shipped mountain list has the expected shape',async()=>{
 const {peaks}=JSON.parse(await readFile(new URL('../public/data/gsi-mountains.json',import.meta.url)));
 for(const [q,m] of [['高尾山',599],['富士山',3776],['槍が岳',3180]])assert.equal(mergePlaces(q,[],peaks).items[0]?.elevation,m,q);
});
