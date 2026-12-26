import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {R,DEG,destination,sunPosition,projectTerrainRay} from '../public/core.mjs';
import {targetDirection,chordHeight,finiteLOS,angularSeparation,horizonCorridor} from '../public/location-geometry.mjs';
import {searchSubjectLocations,searchHorizonLocations} from '../public/location-search-engine.mjs';
import {skyRadiance,skyRGB,surfaceIrradiance,lightDirection,twilight} from '../public/clear-sky.mjs';
import {visiblePeaks,layoutPeakLabels,peakLabelAt,localityResolver} from '../public/geographic-labels.mjs';
const origin={lat:36.81668,lon:137.03949,height:1.6},[lat,lon]=destination(origin.lat,origin.lon,120,5000),target={lat,lon,height:100};
test('spherical target direction and chord are reciprocal and curvature is physical',()=>{
 const q=targetDirection(origin,target);assert.ok(Math.abs(q.distance-5000)<1e-6);assert.ok(Math.abs(q.az-120)<1e-6);
 const x=chordHeight(origin.height,target.height,5000,2500),y=chordHeight(target.height,origin.height,5000,2500);
 assert.ok(Math.abs(x-y)<1e-6);assert.ok(x<50.8&&x>50.2);
 assert.equal(finiteLOS(origin,target,[{distance:2500,height:0}]).status,'sample-clear');
 assert.equal(finiteLOS(origin,target,[{distance:2500,height:200}]).status,'blocked');
 assert.equal(finiteLOS(origin,target,[{distance:2500,height:NaN}]).status,'unknown');
 assert.equal(finiteLOS(origin,target,[]).status,'unknown');
 // a gap between known samples well under the line does not count; one near the line does,
 // and one with no known sample on a side
 const high={...target,height:1000},line=d=>chordHeight(origin.height,high.height,5000,d);
 assert.equal(finiteLOS(origin,high,[{distance:2000,height:0},{distance:2500,height:NaN},{distance:3000,height:0}]).status,'sample-clear');
 assert.equal(finiteLOS(origin,high,[{distance:2000,height:line(2000)-20},{distance:2500,height:NaN},{distance:3000,height:line(3000)-20}]).status,'unknown');
 assert.equal(finiteLOS(origin,high,[{distance:2500,height:NaN},{distance:3000,height:0}]).status,'unknown');
 assert.ok(angularSeparation({az:359.9,alt:0},{az:.1,alt:0})<.21);
});
test('horizon corridor never calls missing samples clear',()=>{
 const a=Array(1440).fill(-.1),c=Array(1440).fill(true);
 assert.equal(horizonCorridor({angles:a,complete:c,eye:1.6,az:359.9}).status,'sample-clear');
 c[0]=false;assert.equal(horizonCorridor({angles:a,complete:c,eye:1.6,az:359.9}).status,'unknown');
 a[0]=1;assert.equal(horizonCorridor({angles:a,complete:c,eye:1.6,az:359.9}).status,'blocked');
});
test('national catalogue contains actual official peaks and excludes false nearer summit',()=>{
 const c=JSON.parse(readFileSync(new URL('../public/data/gsi-mountains.json',import.meta.url)));
 assert.equal(c.peaks.length,1059);assert.ok(c.peaks.some(p=>p[0].includes('富士山')&&p[1]===3776));
 const q=targetDirection(origin,target),i=Math.floor(q.az/.25),j=(i+1)%1440;
 const p={surfaces:Array.from({length:1440},()=>({segments:[]})),total:Array(1440).fill(null)};
 for(const k of [i,j]){p.surfaces[k].peak={distance:q.distance,elevation:target.height};p.total[k]=q.alt}
 const rows=[['確認用山頂',target.height,lat,lon]];
 assert.equal(visiblePeaks(rows,p,origin).length,1);
 for(const k of [i,j])p.surfaces[k]=projectTerrainRay([100,500],[200,200],0,1.6,true);
 assert.equal(visiblePeaks(rows,p,origin).length,0);
 const labels=layoutPeakLabels([{name:'山',height:123,alt:2,az:5,distance:1000}],()=>[100,150],400,300,s=>s.length*6);
 assert.equal(labels.length,1);assert.ok(labels[0].leaderY<labels[0].y&&labels[0].leaderX>labels[0].x);assert.equal(labels[0].angle,-Math.PI/3);
});
test('GSI locality resolver uses safe text and memoizes repeated point',async()=>{
 let calls=0;const resolve=localityResolver({fetcher:async()=>{calls++;return {ok:true,json:async()=>({results:{lv01Nm:'雨晴'}})}}});
 assert.equal(await resolve(36.8,137),'雨晴');assert.equal(await resolve(36.8,137),'雨晴');assert.equal(calls,1);
});
test('single-scattering standard sky: daytime and twilight change without auto exposure',()=>{
 const args={az:0,alt:45,sunAz:180,height:0};
 const day=skyRadiance({...args,sunAlt:45}),night=skyRadiance({...args,sunAlt:-25});
 assert.ok(day[2]>day[0]&&day[2]>night[2]*100);
 assert.ok(skyRGB({...args,sunAlt:45}).every(v=>Number.isFinite(v)&&v>=0&&v<=255));
 const shadow=surfaceIrradiance({sunAz:180,sunAlt:45,normal:[0,0,1],direct:0});
 assert.ok(shadow.direct.every(v=>v===0)&&shadow.diffuse.every(v=>v>0));
 const lit=surfaceIrradiance({sunAz:180,sunAlt:45,normal:[0,0,1],direct:.7});
 assert.ok(lit.direct.every(v=>v>0));assert.deepEqual(lit.diffuse,shadow.diffuse);
 assert.equal(twilight(-8),'航海薄明');
 assert.equal(lightDirection({lat:36.8,lon:137},{lat:36.7,lon:137},{az:0}).kind,'順光');
});
const base={subject:{lat:36.81457,lon:137.04533},center:{lat:36.81668,lon:137.03949},date:'2026-11-30',minute:423,eyeHeight:1.6,subjectHeight:0};
const sampleFlat=async points=>new Float64Array(points.length);
test('G5 actual candidate generation + finite sightline + independent sun disk estimate on synthetic DEM',async()=>{
 const s=sunPosition(base.date,base.minute,base.subject.lat,base.subject.lon),d=500;
 const height=Math.max(0,1.6+Math.tan(s.alt*DEG)*d+d*d/(2*R));
 const result=await searchSubjectLocations({...base,subjectHeight:height,minM:d,maxM:d,radialStep:100,tolerance:.27},{sample:sampleFlat});
 assert.equal(result.sampled,5);assert.ok(result.matched>0);assert.ok(result.results.some(p=>p.los.status==='sample-clear'&&p.sunVisibility?.estimate!==null));
 assert.ok(result.results.every(p=>p.align.matched));
 const unknown=await searchSubjectLocations({...base,minM:d,maxM:d,radialStep:100},{sample:async p=>Float64Array.from(p,()=>NaN)});
 assert.equal(unknown.status,'unknown');
});
test('G4 evaluates sampled sunset paths and rejects known ridges; missing DEM is not a clear result',async()=>{
 const req={...base,radiusM:100,gridStep:100};
 const flat=await searchHorizonLocations(req,{sample:sampleFlat});
 assert.equal(flat.sampled,5);assert.ok(flat.results.every(p=>p.status==='sample-clear'&&Number.isFinite(p.minute)));
 let calls=0;const hill=await searchHorizonLocations(req,{sample:async p=>{calls++;return Float64Array.from(p,()=>calls===1?0:1000)}});
 assert.ok(hill.results.every(p=>p.status==='blocked'));
 calls=0;const missing=await searchHorizonLocations(req,{sample:async p=>{calls++;return Float64Array.from(p,()=>calls===1?0:NaN)}});
 assert.ok(missing.results.every(p=>p.status==='unknown'));
});
test('B0: ground at a 0 m target is not an obstruction; relief in front of it still is',()=>{
 const o={...origin},t={...target,height:0},d=targetDirection(o,t).distance,low={distance:2500,height:-20};
 // 3 m before the target the terrain is 0.5 m above the grazing line: the target's own cell.
 assert.equal(finiteLOS(o,t,[low,{distance:d-3,height:chordHeight(o.height,0,d,d-3)+.5}]).status,'sample-clear');
 // 15 m before the target the same rise is a brow in front of it.
 assert.equal(finiteLOS(o,t,[low,{distance:d-15,height:chordHeight(o.height,0,d,d-15)+.5}]).status,'blocked');
});

test('a mountain label is found on its slanted text and summit dot, not beside them',()=>{
 const labels=layoutPeakLabels([{name:'山',height:123,alt:2,az:5,distance:1000}],()=>[100,150],400,300,s=>s.length*6),[p]=labels;
 const at=(a,b)=>peakLabelAt(labels,p.tx+a*Math.cos(p.angle)-b*Math.sin(p.angle),p.ty+a*Math.sin(p.angle)+b*Math.cos(p.angle));
 assert.equal(at(p.length/2,-14)?.name,'山');assert.equal(at(p.length-1,0)?.name,'山');assert.equal(at(0,0)?.name,'山');
 // A finger may be a little beside it; a label the point is on comes before a near one.
 assert.equal(at(p.length+5,-14),null);const beside=(a,b)=>[p.tx+a*Math.cos(p.angle)-b*Math.sin(p.angle),p.ty+a*Math.sin(p.angle)+b*Math.cos(p.angle)];assert.equal(peakLabelAt(labels,...beside(p.length+5,-14),8)?.name,'山');
 const next={...p,name:'隣',x:p.x+45,tx:p.tx+45},[nx,ny]=beside(20,-14);assert.equal(peakLabelAt([p,next],nx+45,ny,8).name,'隣');assert.equal(peakLabelAt([next,p],nx,ny,8).name,'山');
 // Inside the label's bounding box but off the text.
 assert.equal(peakLabelAt(labels,p.box.x+p.box.w-2,p.box.y+p.box.h-2),null);assert.equal(at(p.length+15,-14),null);assert.equal(peakLabelAt([],100,150),null);
});

test('Fuji is named when another part of its crater rim is the skyline, not when hidden',()=>{
 const fuji=['富士山＜剣ヶ峯＞',3776,35.360738,138.727373],takao={lat:35.62533,lon:139.24371,height:600.3},summit=targetDirection(takao,{lat:fuji[2],lon:fuji[3],height:fuji[1]});
 const scene=(rows,...at)=>{const p={surfaces:Array.from({length:1440},()=>({segments:[]})),total:Array(1440).fill(null)};for(const [i,distance,alt] of rows){p.surfaces[i].peak={distance};p.total[i]=alt}return visiblePeaks([fuji,...at],p,takao)};
 // The rays measured from Takao (2026-12-26): the rim's near side, 500-700 m before the summit.
 const [p]=scene([[951,54640,3.0252],[952,54535,3.0349],[953,54565,3.0291],[954,54670,3.016]]);
 assert.equal(p?.name,fuji[0]);assert.deepEqual([p.height,p.lat,p.lon,p.distance],[...fuji.slice(1),summit.distance]);
 assert.ok(Math.abs(p.az-238.43)<.1&&Math.abs(p.alt-3.05)<.02,p.az+'/'+p.alt);
 // The far side itself on the skyline: at the summit, as before.
 const [q]=scene([[951,55233,3.04],[952,55233,3.04]]);assert.equal(q.az,summit.az);assert.equal(q.alt,summit.alt);
 // A mountain 5 km before it as high in the sky: not Fuji. Nor another mountain by its near top.
 assert.equal(scene([[951,50000,3.03],[952,50000,3.03],[953,50000,3.03],[954,50000,3.03]]).length,0);
 assert.deepEqual(scene([[951,54640,3.0252],[952,54535,3.0349],[953,54565,3.0291],[954,54670,3.016]],['別の山',...fuji.slice(1)]).map(x=>x.name),[fuji[0]]);
});

test('a mountain name goes up just past a time label, and only then',()=>{
 const peak={name:'富士山',height:3776,alt:2,az:5,distance:55000},lay=(times,at=[200,250],peaks=[peak])=>layoutPeakLabels(peaks,(az)=>az===5?at:[at[0]+4,at[1]+2],400,300,s=>s.length*10,times);
 const [free]=lay([]),time=(x,y)=>({x,y,w:37,h:18});
 assert.deepEqual([free.tx,free.ty],[200,250]);
 // In the empty corner of the name's bounding box: the name stays where it is.
 const corner=time(free.box.x+free.box.w-37,free.box.y+free.box.h-18);assert.deepEqual(lay([corner]),[free]);
 // On the text: up by the least that clears it, everything but the summit with it.
 const on=time(180,210),[p]=lay([on]),shift=free.ty-p.ty;assert.ok(shift>0&&shift<=p.length,shift);
 assert.deepEqual([p.x,p.y,p.tx],[200,250,200]);assert.ok(Math.abs(free.leaderY-p.leaderY-shift)<1e-9&&Math.abs(free.box.y-p.box.y-shift)<1e-9);
 const inside=(q,up)=>{for(let x=on.x+.05;x<on.x+on.w;x+=.45)for(let y=on.y+.05;y<on.y+on.h;y+=.45){const dx=x-q.tx,dy=y-(free.ty-up),c=Math.cos(q.angle),s=Math.sin(q.angle),a=dx*c+dy*s,b=dy*c-dx*s;if(a>0&&a<q.length&&b>-28&&b<3)return true}return false};
 assert.equal(inside(p,shift),false);assert.equal(inside(p,shift-2),true);
 // The place to click goes along: the text and the summit's dot, not the line between.
 const mid=[p.tx+p.length/2*Math.cos(p.angle)+14*Math.sin(p.angle),p.ty+p.length/2*Math.sin(p.angle)-14*Math.cos(p.angle)];
 assert.equal(peakLabelAt([p],...mid)?.name,'富士山');assert.equal(peakLabelAt([p],200,250)?.name,'富士山');assert.equal(peakLabelAt([p],203,250-shift/2),null);
 // Two labels one above the other are both cleared; too far up or off the top: left out.
 const [two]=lay([on,time(180,p.ty-40)]);assert.ok(!two||two.ty<p.ty);
 assert.equal(lay(Array.from({length:12},(_,i)=>time(180,230-i*18))).length,0);
 assert.equal(lay([time(180,110)],[200,150]).length,0);
 // Two names on each other: the higher one only, as before.
 assert.deepEqual(lay([],undefined,[{...peak,name:'低い山',alt:1,az:6},peak]).map(q=>q.name),['富士山']);
});
