import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {moonPosition,moonAge} from '../public/moon.mjs';
import {litOutline,moonDisplayRadius} from '../public/moon-display.mjs';
import {angularSeparation} from '../public/alignment-search.mjs';
import {dayAnalysis} from '../public/field-engine.mjs';
import {nightWeight,withNight} from '../public/clear-sky.mjs';
import {paintContext} from '../public/painterly.mjs';
import {skyDomePath} from '../public/map-solar-geometry.mjs';

// JST date and minute of a UTC instant.
const jst=iso=>{const d=new Date(Date.parse(iso)+9*36e5);return [d.toISOString().slice(0,10),(d.getTime()%864e5+864e5)%864e5/6e4]};

// [UTC, lat, lon, azimuth, airless altitude, lit %, angular diameter arcsec], topocentric,
// 1901-2098. Source: NASA/JPL Horizons API, target 301, fetched 2026-12-27.
test('the Moon agrees with JPL Horizons',async()=>{
 const rows=JSON.parse(await readFile(new URL('./fixtures-moon-horizons.json',import.meta.url)));
 assert.ok(rows.length>40);
 for(const [iso,lat,lon,az,alt,lit,diameter] of rows){
  const m=moonPosition(...jst(iso),lat,lon);
  assert.ok(angularSeparation({az:m.az,alt:m.geo},{az,alt})<.01,iso);
  assert.ok(Math.abs(m.radius-diameter/7200)<.001,iso);
  assert.ok(Math.abs(m.lit*100-lit)<.1,iso);
 }
});
test('age counts from the new moon: 2027-01-08 05:24 JST, 2027-02-07 00:56 JST',()=>{
 assert.ok(moonAge('2027-01-08',5*60+34)<.02);
 assert.ok(moonAge('2027-01-08',5*60+14)>29);
 assert.ok(moonAge('2027-02-07',66)<.02);
 // Asking out of order does not reuse the wrong lunation.
 assert.ok(Math.abs(moonAge('2027-01-20',720)-12.275)<.02);
});
test('the lit side: upper disk for a limb straight up, area equal to the lit fraction',()=>{
 for(const lit of [0,.1,.5,.8,1])for(const limb of [0,90,200]){
  const p=litOutline(lit,limb,400);let area=0;
  p.forEach(([x,y],i)=>{const [a,b]=p[(i+1)%p.length];area+=(x*b-a*y)/2});
  assert.ok(Math.abs(Math.abs(area)/Math.PI-lit)<.001,lit+' '+limb);
 }
 assert.ok(litOutline(.1,0).every(([,y])=>y>-1e-9));
 assert.ok(litOutline(.1,90).every(([x])=>x>-1e-9));
});
test('minimum size applies to the drawing only',()=>{
 const m=moonPosition('2027-05-20',208,35.62533,139.24371),view={az:m.az,pitch:3.6,fov:120};
 assert.equal(moonDisplayRadius(m,view,400,true),3);
 assert.ok(moonDisplayRadius(m,view,400,false)<1.1);
});
test('a day in Japan can pass without a moonrise; the runs still cover it',()=>{
 const profile={total:Array(1440).fill(0),complete:Array(1440).fill(true),ground:0,height:0};
 const rises=[];for(const date of ['2027-01-28','2027-01-29','2027-01-30']){const a=dayAnalysis(profile,date,35.6,139.2,moonPosition);
  assert.equal(a.runs[0].start,0);assert.equal(a.runs.at(-1).end,24);rises.push(a.contacts.filter(c=>c.name.startsWith('出現開始')).length)}
 assert.deepEqual(rises,[1,0,1]);
});
test('the dome path of the Moon ends on the horizon with a 4 minute step',()=>{
 const p=skyDomePath('2027-01-20',{lat:35.6,lon:139.2},0,moonPosition,4);
 assert.ok(p.segments.length>=1&&p.hours.length>=8);
 for(const s of p.segments)for(const e of [s[0],s.at(-1)])if(e.minute>0&&e.minute<1440)assert.ok(Math.abs(Math.hypot(e.x,e.y)-1)<1e-6);
});
test('indigo night: nothing changes down to a sun 6 deg below the horizon',()=>{
 assert.equal(nightWeight(-6),0);assert.equal(nightWeight(-12),1);
 assert.deepEqual(withNight([1,2,3],10,0),[1,2,3]);
 const at=alt=>paintContext('layers',{az:200},{az:60,alt},100,'2027-05-20');
 assert.equal(at(-5).dusk,.06+.94*.3);
 // Ridges separate at night: far land lighter than near land, the sky lighter than both.
 const n=at(-30),sum=c=>c[0]+c[1]+c[2],sky=sum(withNight([0,0,0],1,1));
 assert.ok(sum(n.tone(0).top)<sum(n.tone(1).top)-30&&sum(n.tone(1).top)<sky-10);
});
