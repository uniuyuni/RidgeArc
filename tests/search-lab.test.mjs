import test from 'node:test';import assert from 'node:assert/strict';import {compositionOffsets} from '../public/search-lab.mjs';import {withinSearchArea} from '../public/location-search-engine.mjs';import {reverseCandidates,evaluateAlignment} from '../public/location-geometry.mjs';import {sunPosition} from '../public/core.mjs';
test('relative composition wraps azimuth and retains vertical offset',()=>{assert.deepEqual(compositionOffsets({az:1,alt:5},{az:359,alt:2}),{horizontalOffset:2,verticalOffset:3})});
test('relative horizontal offset changes reverse candidate bearing and matching',()=>{const subject={lat:36.81,lon:137.04,height:10},date='2026-11-30',minute=423;const a=reverseCandidates(subject,date,minute,{minM:1000,maxM:1000,horizontalOffset:5});const observer={...a[2],height:0};const q=evaluateAlignment(observer,subject,date,minute,{horizontalOffset:5,verticalOffset:sunPosition(date,minute,observer.lat,observer.lon).alt-evaluateAlignment(observer,subject,date,minute).target.alt});assert.ok(q.separation<.1)});
test('regional filter retains candidates inside center radius',()=>{const center={lat:36.8,lon:137};assert.equal(withinSearchArea(center,center,100),true);assert.equal(withinSearchArea({lat:36.9,lon:137},center,100),false)});

import {searchSubjectLocations} from '../public/location-search-engine.mjs';
test('large candidate sets are processed in bounded batches rather than rejected',async()=>{const sizes=[];const subject={lat:36.81457,lon:137.04533};const r=await searchSubjectLocations({subject,center:subject,date:'2026-11-30',minute:420,minuteEnd:480,days:3,minM:50,maxM:2000,radialStep:100,eyeHeight:1.6,subjectHeight:0,tolerance:0},{sample:async points=>{sizes.push(points.length);return Float64Array.from(points,()=>NaN).map((_,i)=>points.length===1?0:NaN)}});assert.equal(r.sampled,3900);assert.equal(r.missing,3900);assert.ok(sizes.every(n=>n<=2400));assert.equal(r.results.length,0)});

import {cameraFrame,rotateCameraVector} from '../public/terrain-lab-camera.mjs';
test('moving camera ENU rotation is orthonormal and identity at original location',()=>{const o={lat:36.8,lon:137},identity=cameraFrame(o,o);assert.ok(rotateCameraVector(identity,[1,2,3]).every((v,i)=>Math.abs(v-[1,2,3][i])<1e-12));const a=cameraFrame(o,{lat:36.81,lon:137.02});for(const v of a)assert.ok(Math.abs(Math.hypot(...v)-1)<1e-12);assert.ok(Math.abs(a[0].reduce((s,v,i)=>s+v*a[1][i],0))<1e-12)});
test('strict composition tolerance does not add solar radius',()=>{const observer={lat:36.8,lon:137,height:1.6},subject={lat:36.81,lon:137,height:10},date='2026-11-30',minute=423;const a=evaluateAlignment(observer,subject,date,minute);const q={verticalOffset:a.sun.alt-a.target.alt+.3,horizontalOffset:a.sun.az-a.target.az,tolerance:.12};assert.equal(evaluateAlignment(observer,subject,date,minute,{...q,centerOnly:true}).matched,false);assert.equal(evaluateAlignment(observer,subject,date,minute,q).matched,true)});

import {sampledTriangles,resultClass} from '../public/location-search-regions.mjs';
test('area interpolation requires nearby visible samples and shared G5 time',()=>{const p={lat:36.8,lon:137,date:'2026-11-30',minute:420,distance:100,offset:0,los:{status:'sample-clear'},sunVisibility:{estimate:1,uncertain:false}};const q={...p,lat:p.lat+.0003,distance:150},r={...p,lon:p.lon+.0002,offset:.1};assert.equal(sampledTriangles([p,q,r],'G5').length,1);assert.equal(sampledTriangles([p,q,{...r,minute:425}],'G5').length,0);assert.equal(sampledTriangles([p,q,{...r,status:'geometry-pending'}],'G5').length,0);assert.equal(resultClass({...p,status:'geometry-pending'},'G5'),'pending')});
test('progressive G5 emits geometry before verified results',async()=>{const subject={lat:36.81457,lon:137.04533},phases=[];const result=await searchSubjectLocations({subject,center:subject,date:'2026-11-30',minute:423,minM:500,maxM:500,radialStep:50,eyeHeight:1.6,subjectHeight:40,tolerance:2,progressive:true},{sample:async points=>Float64Array.from(points,()=>0),onPartial:p=>phases.push(p.stage)});assert.ok(result.matched>0);assert.equal(phases[0],'geometry');assert.ok(phases.includes('verified'));assert.equal(result.checked,result.matched)});

import {regionalEvidence} from '../public/location-search-regions.mjs';
test('regional evidence combines distinct locations at different times, not repeats or blocked cells',()=>{const center={lat:36.8,lon:137},p={...center,lat:center.lat+.0001,lon:center.lon+.0001,date:'2026-11-30',minute:420,los:{status:'sample-clear'},sunVisibility:{estimate:1,uncertain:false}},q={...p,lat:p.lat+.0001,minute:425},opts={center,radialStep:50,areaRadiusM:1000};assert.equal(regionalEvidence([p,q],'G5',opts)[0].cls,'visible');assert.equal(regionalEvidence([p,{...p,minute:425}],'G5',opts).length,0);assert.equal(regionalEvidence([p,q,{...q,status:'blocked'}],'G5',opts).length,0);assert.equal(regionalEvidence([p,{...q,sunVisibility:null}],'G5',opts)[0].cls,'unknown')});

import {evidenceColor,evidenceCellKey} from '../public/location-search-regions.mjs';
test('date gradient fixed to selected period and same cell key',()=>{assert.equal(evidenceColor('visible','2026-11-30','2026-11-30',11),'#115c45');assert.equal(evidenceColor('visible','2026-12-10','2026-11-30',11),'#a7d5bc');assert.equal(evidenceCellKey({lat:36.8,lon:137},{center:{lat:36.8,lon:137}}),'0,0')});
test('composition area search returns cells within the radius-linked tolerance',async()=>{
 const {searchSubjectArea,pointTolerance,areaGrid}=await import('../public/location-search-engine.mjs');
 assert.equal(pointTolerance(100,1000,{maxAngle:1}),1);
 assert.ok(Math.abs(pointTolerance(20000,1000,{maxAngle:1})-Math.atan2(200,20000)*180/Math.PI)<1e-9);
 const center={lat:36.81668,lon:137.03949};assert.ok(areaGrid(center,1000,100).length>300);
 const subject={lat:36.81457,lon:137.04533},stages=[];
 const r=await searchSubjectArea({subject,center,date:'2026-11-30',minute:240,minuteEnd:600,days:30,areaRadiusM:1000,eyeHeight:1.6,subjectHeight:20,maxAngle:1},{sample:async p=>Float64Array.from(p,()=>0),onPartial:p=>stages.push(p.stage)});
 assert.ok(r.matched>0);assert.equal(stages[0],'geometry');
 for(const p of r.results){assert.ok(p.align.separation<=p.tolerance+1e-9);assert.ok(p.tolerance<=1);assert.ok(p.cell&&Number.isInteger(p.cell.i))}
 assert.ok(r.grid.points.length>0);
 const tight=await searchSubjectArea({subject,center,date:'2026-11-30',minute:240,minuteEnd:600,days:30,areaRadiusM:1000,eyeHeight:1.6,subjectHeight:20,maxAngle:.1},{sample:async p=>Float64Array.from(p,()=>0)});
 assert.ok(tight.matched<r.matched);
});
test('Q8: area cells whose observer ground was filled as sea carry the mark',async()=>{
 const {searchSubjectArea}=await import('../public/location-search-engine.mjs');
 const subject={lat:36.81457,lon:137.04533},center={lat:36.81668,lon:137.03949};
 const sample=async p=>{const v=Float64Array.from(p,()=>0);v.sea=new Set(p.map((_,i)=>i).filter(i=>i>0&&i%2===0));return v};
 const r=await searchSubjectArea({subject,center,date:'2026-11-30',minute:240,minuteEnd:600,days:30,areaRadiusM:1000,eyeHeight:1.6,subjectHeight:20,maxAngle:1},{sample});
 assert.ok(r.results.some(p=>p.sea));assert.ok(r.results.some(p=>!p.sea));
});
test('Q1: point inspection never offers a sun below the horizon limit',async()=>{
 const {inspectLocation,SUN_MIN_ALT}=await import('../public/location-search-engine.mjs');
 const subject={lat:36.81457,lon:137.04533},location={lat:36.8172,lon:137.0380};
 // A composition that would match only with the sun far below the horizon.
 const r=await inspectLocation({subject,center:location,location,date:'2026-11-30',minute:0,minuteEnd:1439,days:3,eyeHeight:1.6,subjectHeight:0,horizontalOffset:0,verticalOffset:-8,tolerance:.12},{sample:async p=>Float64Array.from(p,()=>0)});
 for(const p of [...r.results,...(r.best?[r.best]:[])])assert.ok(p.align.sun.alt>=SUN_MIN_ALT);
});
test('timeline: each area cell lists every matching date, best first, each with its own sun check',async()=>{
 const {searchSubjectArea}=await import('../public/location-search-engine.mjs');
 const subject={lat:36.81457,lon:137.04533},center={lat:36.81668,lon:137.03949},stages=[];
 const r=await searchSubjectArea({subject,center,date:'2026-11-30',minute:240,minuteEnd:600,days:30,areaRadiusM:1000,eyeHeight:1.6,subjectHeight:20,maxAngle:1},{sample:async p=>Float64Array.from(p,()=>0),onPartial:p=>stages.push(p.stage)});
 assert.ok(r.results.some(p=>p.days.length>1));assert.equal(stages.at(-1),'days');
 for(const p of r.results){assert.equal(p.days[0].date,p.date);assert.equal(p.days[0].minute,p.minute);
  assert.equal(new Set(p.days.map(d=>d.date)).size,p.days.length);
  for(const d of p.days){assert.ok(d.separation<=p.tolerance+1e-9);assert.ok(p.los.status==='blocked'||d.sunVisibility)}}
});
