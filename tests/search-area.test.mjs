import test from 'node:test';import assert from 'node:assert/strict';
import {searchSubjectArea,areaGrid,areaCell} from '../public/location-search-engine.mjs';
import {areaClass,SUN_SHOWN_MIN} from '../public/location-search-regions.mjs';
import {defaultEndDate,initialSunTarget} from '../public/search-lab.mjs';
import {targetDirection} from '../public/location-geometry.mjs';
import {sunPosition,destination,angleDelta} from '../public/core.mjs';

const center={lat:36.81668,lon:137.03949},flat=async p=>Float64Array.from(p,()=>0);
// One observer at the centre, subject 2 km away straight below the sun, and the
// composition offsets that make the sun sit exactly on it at date/minute.
function onePoint(date,minute,extra={}){
 const sun=sunPosition(date,minute,center.lat,center.lon),[lat,lon]=destination(center.lat,center.lon,sun.az,2000),subject={lat,lon};
 const dir=targetDirection({...center,height:1.6},{...subject,height:20});
 return {subject,center,date,minute:minute-30,minuteEnd:minute+30,days:1,areaRadiusM:100,spacingM:1000,eyeHeight:1.6,subjectHeight:20,maxAngle:1,horizontalOffset:angleDelta(sun.az,dir.az),verticalOffset:sun.alt-dir.alt,...extra};
}

test('sun disc behind a ridge 16.1-16.4 km away is hidden (250 m sampling beyond 14 km)',async()=>{
 const req=onePoint('2026-11-30',960);
 const clear=await searchSubjectArea(req,{sample:flat});
 assert.equal(clear.results.length,1);assert.equal(areaClass(clear.results[0]),'visible');
 const ridge=async p=>Float64Array.from(p,q=>{if(q.detail!=='far')return 0;const d=targetDirection({...center,height:0},{...q,height:0}).distance;return d>16100&&d<16400?3000:0});
 const hidden=await searchSubjectArea(req,{sample:ridge});
 assert.equal(hidden.results.length,1);assert.equal(hidden.results[0].sunVisibility.upper,0);assert.equal(areaClass(hidden.results[0]),'blocked');
});

test('area result classes: unknown sampling is never a match; half the disc must show',()=>{
 const clear={status:'subject-sample-clear',los:{status:'sample-clear'}};
 assert.equal(SUN_SHOWN_MIN,.5);
 assert.equal(areaClass({status:'geometry-pending'}),'pending');
 assert.equal(areaClass({...clear,status:'blocked',los:{status:'blocked'}}),'blocked');
 assert.equal(areaClass({...clear,sunVisibility:{estimate:.5,lower:.5,upper:.5,uncertain:false}}),'visible');
 assert.equal(areaClass({...clear,sunVisibility:{estimate:.49,lower:.49,upper:.49,uncertain:false}}),'blocked');
 assert.equal(areaClass({...clear,sunVisibility:{estimate:0,lower:0,upper:0,uncertain:false}}),'blocked');
 // Missing ridge samples: estimate is null; not a match, hidden only if it cannot reach half.
 assert.equal(areaClass({...clear,sunVisibility:{estimate:null,lower:.3,upper:.9,uncertain:true,missingHorizon:true}}),'unknown');
 assert.equal(areaClass({...clear,sunVisibility:{estimate:null,lower:0,upper:.4,uncertain:true,missingHorizon:true}}),'blocked');
 assert.equal(areaClass({...clear,sunVisibility:{estimate:.9,lower:.6,upper:.9,uncertain:true}}),'unknown');
 // Subject sight line with missing elevation samples.
 assert.equal(areaClass({status:'unknown',los:{status:'unknown'},sunVisibility:{estimate:1,lower:1,upper:1,uncertain:false}}),'unknown');
 assert.equal(areaClass({...clear,sunVisibility:null}),'unknown');
});

test('a sight line with missing elevations is reported unknown, not as a match',async()=>{
 const req=onePoint('2026-11-30',960);
 const holes=async p=>Float64Array.from(p,(q,i)=>q.detail==='near'&&i%7===3?NaN:0);
 const r=await searchSubjectArea(req,{sample:holes});
 assert.equal(r.results.length,1);assert.equal(r.results[0].los.status,'unknown');assert.equal(areaClass(r.results[0]),'unknown');
});

test('a match between two 5-minute samples is found at 0.3 deg over a date range',async()=>{
 // Exact composition at 16:02:30 on 12-05; neighbouring dates land on samples.
 const base=onePoint('2026-12-05',962.5);
 const req={...base,date:'2026-11-25',days:21,minute:900,minuteEnd:1020,maxAngle:.3};
 const r=await searchSubjectArea(req,{sample:flat});
 assert.equal(r.results.length,1);const p=r.results[0];
 assert.equal(p.date,'2026-12-05');assert.ok(p.align.separation<.02,'separation '+p.align.separation);assert.ok(Math.abs(p.minute-962.5)<.2);
});

test('refined times stay inside the requested window',async()=>{
 const base=onePoint('2026-11-30',962.5),req={...base,minute:940,minuteEnd:960,areaTolerance:1};
 const r=await searchSubjectArea(req,{sample:flat});
 assert.equal(r.results.length,1);
 for(const p of r.results){assert.ok(p.minute>=940&&p.minute<=960,'minute '+p.minute)}
});

test('missing ground and near exclusions are counted separately; night window gives a reason',async()=>{
 const subject={lat:36.81457,lon:137.04533},common={subject,center,date:'2026-11-30',minute:240,minuteEnd:600,days:2,areaRadiusM:1000,eyeHeight:1.6,subjectHeight:20,maxAngle:1};
 const grid=areaGrid(center,1000,40);let nan=0;
 const half=async p=>{if(p.length!==grid.length+1)return Float64Array.from(p,()=>0);return Float64Array.from(p,(q,i)=>{if(i>0&&i%2===0){nan++;return NaN}return 0})};
 const r=await searchSubjectArea(common,{sample:half});
 assert.equal(r.missingGround,nan);
 const near=grid.filter((g,k)=>(k+1)%2===1&&targetDirection({...g,height:1.6},{...subject,height:20}).distance<50).length;
 assert.equal(r.excludedNear,near);assert.ok(near>0);
 assert.ok(r.results.every(p=>Number.isFinite(p.observer.height)));
 const night=await searchSubjectArea({...common,minute:0,minuteEnd:60},{sample:flat});
 assert.equal(night.results.length,0);assert.equal(night.reason,'指定した時間帯は太陽が地平線下です');
});

test('every area grid point maps back to its own cell',()=>{
 for(const c of [center,{lat:24.3,lon:123.8},{lat:45.4,lon:141.7}])for(const [radius,spacing] of [[5000,200],[1000,40]]){
  for(const p of areaGrid(c,radius,spacing)){const q=areaCell(c,spacing,p);assert.deepEqual([q.i,q.j],[p.i,p.j])}
 }
});

test('default search end is two months later, clamped to the month end',()=>{
 assert.equal(defaultEndDate('2026-01-15'),'2026-03-15');
 assert.equal(defaultEndDate('2026-10-31'),'2026-12-31');
 assert.equal(defaultEndDate('2026-12-31'),'2027-02-28');
 assert.equal(defaultEndDate('2027-12-31'),'2028-02-29');
 assert.equal(defaultEndDate('2026-12-30'),'2027-02-28');
 assert.equal(defaultEndDate(''),'');assert.equal(defaultEndDate('2026-02-30'),'');assert.equal(defaultEndDate(undefined),'');
});

// Initial composition sun: the sun now, or at night the horizon sun at the nearest sunrise/sunset.
{const date='2026-11-30',lat=36.8,lon=137,alt=m=>sunPosition(date,m,lat,lon).alt;
 let rise,set;for(let m=0;m<1440;m++)if(alt(m)<0&&alt(m+1)>=0)rise=m+1;else if(alt(m)>=0&&alt(m+1)<0)set=m;
 const near=(m,az)=>Math.abs(angleDelta(sunPosition(date,m,lat,lon).az,az))<1;
 test('initialSunTarget keeps the current sun by day',()=>{assert.deepEqual(initialSunTarget(date,720,lat,lon),{az:sunPosition(date,720,lat,lon).az,alt:alt(720)})});
 test('initialSunTarget at 22:00 is the evening sunset on the horizon',()=>{const t=initialSunTarget(date,1320,lat,lon);assert.equal(t.alt,0);assert.ok(t.az>235&&t.az<250,String(t.az));assert.ok(near(set,t.az));assert.ok(!near(rise,t.az))});
 test('initialSunTarget at 03:00 is the next sunrise on the horizon',()=>{const t=initialSunTarget(date,180,lat,lon);assert.equal(t.alt,0);assert.ok(t.az>110&&t.az<125,String(t.az));assert.ok(near(rise,t.az))});
 test('initialSunTarget in twilight keeps the current sun',()=>{const m=set+15,t=initialSunTarget(date,m,lat,lon);assert.ok(alt(m)<0&&alt(m)>-6);assert.deepEqual(t,{az:sunPosition(date,m,lat,lon).az,alt:alt(m)})})}

test('a far subject (85 km, 3,776 m) over the sea with a coast gap is a match, not unknown',async()=>{
 // Owner 2026-12-26 ("遠くも探せるようにして"): Fuji from Miura. The sun sits on a summit 85 km
 // off; one harbour pixel with neither DEM nor sea 1.35 km out stays far under the line.
 const date='2027-08-12',minute=1100,sun=sunPosition(date,minute,center.lat,center.lon),[lat,lon]=destination(center.lat,center.lon,sun.az,85000),subject={lat,lon};
 const dir=targetDirection({...center,height:1.6},{...subject,height:3776});
 const req={subject,center,date,minute:minute-30,minuteEnd:minute+30,days:1,areaRadiusM:100,spacingM:1000,eyeHeight:1.6,subjectHeight:0,maxAngle:1,horizontalOffset:angleDelta(sun.az,dir.az),verticalOffset:sun.alt-dir.alt};
 const dist=q=>targetDirection({...center,height:0},{...q,height:0}).distance;
 const land=async p=>Float64Array.from(p,q=>{if(targetDirection({...subject,height:0},{...q,height:0}).distance<60)return 3776;const d=dist(q);return Math.abs(d-1350)<13?NaN:0});
 const r=await searchSubjectArea(req,{sample:land});
 assert.equal(r.results.length,1);const p=r.results[0];
 assert.equal(p.los.status,'sample-clear');assert.equal(areaClass(p),'visible');
 assert.ok(Math.abs(p.minute-minute)<.2,'minute '+p.minute);assert.ok(p.distance>84000);
});
