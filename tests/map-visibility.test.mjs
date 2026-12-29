import test from 'node:test';
import assert from 'node:assert/strict';
import {planRays,planGrids,measure,sweep,paint,towards,ahead,classOf,COLORS,HIDDEN,TOP,MIDDLE,LOW} from '../public/map-visibility-core.mjs';

// A made-up world: the height a function of (east, north) metres from the subject.
const DEG=Math.PI/180,R=6371000,subject={lat:35.5,lon:139};
const heightFrom=f=>(x,y)=>{const lon=x/DEG-180,lat=Math.atan(Math.sinh(Math.PI-y))/DEG,p=towards(subject,lat,lon);return f(p.d*Math.sin(p.az),p.d*Math.cos(p.az))};
// The class at (east, north), read from the painted picture of a view centred there.
function seenAt(f,e,n,zoom=13,who=subject){
 const c=ahead(subject,Math.atan2(e,n),Math.hypot(e,n)),view={lat:c.lat,lon:c.lon,zoom,w:41,h:41},height=heightFrom(f),plan=planRays(view,who);
 const data=paint(view,who,plan,sweep(who,measure(who,height),plan,height)),o=(20*41+20)*4;
 return data[o+3]?COLORS.findIndex(q=>q[0]===data[o])+1:HIDDEN;
}
const cone=(e,n)=>Math.max(0,2000-Math.hypot(e,n)*.4); // 2000 m high, 5 km wide

test('open ground sees the whole mountain, from any side',()=>{
 for(const [e,n] of [[12000,0],[0,-12000],[-9000,9000]])assert.equal(seenAt(cone,e,n),LOW);
});
test('a ridge between hides as much of the mountain as it is high',()=>{
 // Ridge 10 km out, observer at 20 km on the flat: its top cuts the cone at height c where
 // the line from the observer passes; the mountain's lowest seen point follows from it.
 const ridge=top=>(e,n)=>Math.abs(n+10000)<150?top:cone(e,n);
 assert.equal(seenAt(ridge(300),0,-20000),LOW);
 assert.equal(seenAt(ridge(600),0,-20000),MIDDLE); // sees from about 1,150 m up: 43% of the height
 assert.equal(seenAt(ridge(850),0,-20000),TOP);    // from about 1,650 m up
 assert.equal(seenAt(ridge(1100),0,-20000),HIDDEN);
 assert.equal(seenAt(ridge(1100),0,20000),LOW,'the other side is open');
 assert.equal(seenAt(ridge(1100),0,-8000),LOW,'in front of the ridge');
});
test('the summit hidden by the rim of its own crater: the mountain is still seen',()=>{
 const crater=(e,n)=>{const d=Math.hypot(e,n+300);return d<290?1700:cone(e,n+300)}; // the subject stands on the far rim
 assert.equal(seenAt(crater,0,-15000),LOW);
});
test('the curve of the Earth hides a low mountain across the sea',()=>{
 const hill=(e,n)=>Math.max(0,200-Math.hypot(e,n)*.4);
 assert.notEqual(seenAt(hill,0,-30000,11),HIDDEN);assert.equal(seenAt(hill,0,-80000,11),HIDDEN); // 200 m is gone at about 59 km
});
test('a point on level ground is one point: seen or not',()=>{
 assert.equal(seenAt(()=>5,3000,0),LOW);
 assert.equal(seenAt((e,n)=>Math.abs(e-1500)<60?80:5,3000,0),HIDDEN);
});
test('ground that is not loaded: nothing is claimed beyond it',()=>{
 assert.equal(seenAt((e,n)=>Math.abs(n+15000)<300?NaN:cone(e,n),0,-20000),HIDDEN);
 assert.equal(measure(subject,()=>NaN),null);
});
test('rays: all round when the subject is in the view, else only toward it',()=>{
 const inside=planRays({lat:35.5,lon:139,zoom:12,w:400,h:400},subject);assert.equal(inside.span,2*Math.PI);assert.equal(inside.near,0);
 const away=planRays({lat:35.9,lon:139,zoom:12,w:400,h:400},subject);assert.ok(away.span<.5&&away.near>30000&&away.rays<900);
 assert.equal(planRays({lat:43,lon:141,zoom:12,w:400,h:400},subject).reachable,false,'too far to be seen');
});
test('grids: every ray has ground from the subject to the view',()=>{
 const view={lat:35.9,lon:139.4,zoom:12,w:700,h:500},plan=planRays(view,subject),grids=planGrids(view,subject,plan),have=new Set(grids.flatMap(g=>g.keys));
 assert.ok(have.size<320);assert.equal(grids[0].z,14);assert.equal(grids.at(-1).z,12);
 for(let a=0;a<=30;a++)for(let d=0;d<plan.far;d+=700){const p=ahead(subject,plan.az0+plan.span*a/30,d);
  assert.ok(grids.some(({z})=>{const n=2**z,x=Math.floor((p.lon+180)/360*n),y=Math.floor((Math.PI-Math.asinh(Math.tan(p.lat*DEG)))/(2*Math.PI)*n);return have.has(z+'/'+x+'/'+y)})||d>plan.near,'ray '+a+' at '+d)}
});
test('colours: part of the height seen from the top down',()=>{
 assert.deepEqual([-1,.1,.4,.9].map(classOf),[HIDDEN,TOP,MIDDLE,LOW]);
});
