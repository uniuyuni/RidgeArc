// Painterly colouring of the silhouette landscape (design 4.4). Display only:
// colours and overlays; the measured geometry and every analysis stay as they are.
import {skyRGB,nightWeight,withNight} from './clear-sky.mjs';
// A 2D canvas on the page, or an OffscreenCanvas in a worker (the painted terrain is
// drawn in terrain-paint-worker.mjs).
const newCanvas=()=>typeof document!=='undefined'?document.createElement('canvas'):new OffscreenCanvas(1,1);

const DEG=Math.PI/180,clamp=(x,a,b)=>Math.max(a,Math.min(b,x)),mix=(a,b,t)=>a.map((v,i)=>v+(b[i]-v)*t);
// Colour at t (0..1) on a list of [t, rgb] stops, smooth between stops.
const ramp=(stops,t)=>{let k=1;while(k<stops.length-1&&t>stops[k][0])k++;const [t0,a]=stops[k-1],[t1,b]=stops[k],u=clamp((t-t0)/(t1-t0),0,1);return mix(a,b,u*u*(3-2*u))};
// How far the land and sky have their daytime look: 0 up to a sun 5 deg high (the evening
// picture exactly as the owner chose it), 1 from 13 deg.
export const dayWeight=alt=>{const u=clamp((alt-5)/8,0,1);return u*u*(3-2*u)};
// The owner chose the layered evening style (2026-12-19), and green land by day
// (2026-12-26: violet-black land at noon read as night).
export const PAINT_STYLES={
 // Layered evening (owner's sample image): one colour ramp per depth layer, split into
 // sunlit and shaded sides by the ridges running down, a snow cap above the snow line.
 layers:{label:'夕景の層',evening:[[0,[20,24,58]],[.62,[30,34,84]],[.9,[106,84,134]],[1,[168,120,130]]],day:[[0,[28,34,60]],[.62,[52,58,96]],[.9,[96,102,140]],[1,[146,156,184]]],
  // Full daylight: green nearby to blue-gray far off; rock: small rocks in the sea.
  noon:[[0,[86,112,72]],[.45,[98,128,104]],[.75,[122,150,154]],[1,[164,188,208]]],rock:[134,126,114],night:[[0,[8,12,25]],[.6,[12,19,36]],[1,[19,28,49]]],veil:[150,118,176],veilMix:.45,snow:[236,230,246],warm:[255,170,120],cool:[70,80,150]}
};

// Sunlight colour from the sun's altitude: white high, orange to red near the horizon.
function sunlight(alt){
 const a=clamp(alt,-1,30)/30;
 return [255,Math.round(150+100*a),Math.round(80+160*a)].map(v=>v*clamp((alt+1)/3,0,1));
}
// shading: the 日照・陰影 layer; off, the faces' sunlit/shaded sides and cast shadows are
// left out and only the layer colours remain.
// shadow: a terrain-shadow answer {i0,count,rays,distances,margins}, or null.
export function paintContext(name,view,sun,eye,date=null,shading=true,shadow=null){
 const style=PAINT_STYLES[name];if(!style)return null;
 const hazes=new Map(),light=sunlight(sun.alt);
 // Low sun: the evening veil is strongest; by day distance fades toward the plain sky.
 const low=clamp(1-(sun.alt-2)/18,0,1),day=dayWeight(sun.alt);
 // Sky light fades through twilight: with no light at all the land is nearly black.
 const night=nightWeight(sun.alt),dusk=(.06+.94*clamp((sun.alt+8)/10,0,1))*(1-night)+.7*night;
 // Sky colour just above the horizon toward an azimuth (interpolated between whole
 // degrees, so it never steps), veiled toward a cool tint: what distance fades into.
 const skyAt=k=>{let c=hazes.get(k);if(!c){c=mix(withNight(skyRGB({az:k,alt:1,sunAz:sun.az,sunAlt:sun.alt,height:Math.max(0,eye)}),1,night),style.veil,(1-night)*style.veilMix*(.35+.65*low));hazes.set(k,c)}return c};
 const haze=az=>{const k=Math.floor(az),f=az-k;return mix(skyAt(k),skyAt(k+1),f)};
 // Snow line by month (display only): winter months from about 2,300 m.
 const month=+(String(date??'').slice(5,7))||0,snowLine=[0,2300,2300,2400,2800,3300,Infinity,Infinity,Infinity,Infinity,3300,2700,2400][month]??Infinity;
 // Colours by depth, as in a painting: near ranges dark, far ranges lighter and closer to
 // the sky; within the view, high ground lighter (top) and low ground darker (bottom).
 const up=clamp((sun.alt+1)/3,0,1);
 // Depth as a painting reads it: from the nearest to the farthest ranges seen from this
 // point (setDepthRange, from all directions, so it does not change as the view turns),
 // on a log scale; nearest range 0, farthest 1.
 let dLo=500,dHi=60000;
 const depthT=distance=>clamp(Math.log(Math.max(distance,1)/dLo)/Math.log(dHi/dLo),0,1);
 const setDepthRange=(lo,hi)=>{if(hi>lo*1.5){dLo=lo;dHi=hi}};
 function tone(t){
  // Far ranges clearly lighter than near ones, so neighbouring ridges separate. The sky
  // colour is laid over per direction afterwards (veilAt, haze), as aerial perspective.
  // Layer colours by depth as in the owner's sample: near deep blue-violet, middle mauve,
  // far a light rose close to the sky; green to blue-gray in daylight, the low ground less dark.
  const body=mix(mix(ramp(style.day,t),ramp(style.evening,t),low),ramp(style.noon,t),day);
  const top=mix(body,light.map(v=>Math.max(v,1)),.12*up*(.4+.6*low)*(.35+.65*t)).map(v=>Math.min(255,v*1.08*dusk)),bottom=body.map(v=>v*(.66+.16*day)*dusk);
  // Snow is bright when the sun is behind the observer, in shade when it is backlit.
  const front=(1-Math.cos((sun.az-view.az)*DEG))/2,snow=mix(mix(style.snow,light.map(v=>Math.max(v,1)),.28*up*low),body,.05+.15*t).map(v=>v*(.62+.38*Math.max(front,.5)*up)*Math.max(dusk,.08));
  if(night){const land=ramp(style.night,t),n=(c,k)=>mix(c,land.map(v=>v*k),night);return {top:n(top,1.12),bottom:n(bottom,.72),snow:n(snow,1.5)}}
  return {top,bottom,snow};
 }
 // Strength of the sunlit and shaded sides: stronger when the sun is to the side. Near
 // ranges (under ~2.5 km) stay one tone: their slopes vary faster than the picture can
 // show. The split fades in out to ~7.5 km.
 const sideAt=distance=>up*Math.min(1,dusk*1.5)*clamp((distance-2500)/5000,0,1);
 function water(distance,az){
  // Water mirrors the sky above it, a little darker and bluer nearby.
  const sky=haze(az),deep=[38,58,78];
  return mix(deep,sky,clamp(.55+.4*(1-Math.exp(-distance/3000)),0,1)).map(v=>Math.round(v*dusk));
 }
 // Degrees the terrain toward the sun rises above it at (ray, distance); NaN when unknown.
 const shadowMargin=shadow&&shading?(ray,d)=>{
  const c=((ray-shadow.i0)%shadow.rays+shadow.rays)%shadow.rays;if(c>=shadow.count)return NaN;
  const ds=shadow.distances,n=ds.length;if(!(d>=ds[0]&&d<=ds[n-1]))return NaN;
  let lo=0,hi=n-1;while(hi-lo>1){const m=(lo+hi)>>1;if(ds[m]<=d)lo=m;else hi=m}
  const a=shadow.margins[c*n+lo],b=shadow.margins[c*n+hi],f=(d-ds[lo])/(ds[hi]-ds[lo]);
  return Number.isFinite(a)&&Number.isFinite(b)?a+(b-a)*f:Number.isFinite(a)?a:b;
 }:null;
 // Aerial perspective (owner's sample): each layer fades into the sky just above the
 // horizon in its own direction, far ranges almost into the sky, so they glow warm toward
 // the sun and stay cool away from it.
 const veilAt=t=>clamp(.12*t*t*t,0,.12)*Math.max(.25,dusk);
 // Glow of a low sun: the air and ranges around it brighten in the sunlight colour.
 const glowStrength=up*low*.1,glowColor=light.map(v=>Math.max(v,1));
 // What a layer fades into: the sky above the horizon in its direction, a step darker,
 // and darker still toward a low sun, so backlit far ranges stay readable against the
 // bright sky as in the sample (silhouettes in haze).
 const veilColor=az=>{const back=Math.max(0,Math.cos((sun.az-az)*DEG)),k=.8-.28*back*low*up;return haze(az).map(v=>v*k)};
 return {style,day,night,dusk,veilColor,depthT,setDepthRange,tone,veilAt,glowStrength,glowColor,sideAt:distance=>shading?sideAt(distance):0,snowLine,water,light,sun,shadowMargin,shadowKey:shadow?.key??''};
}
// Reflection on water (design: the sky and the sun mirrored, faint): the clear sky at
// the mirrored altitude on a coarse grid, a soft mirrored sun, limited to visible water.
export function drawReflection(c,waterMask,w,h,az0,degree,horizonY,sun,sunX,sunY,light){
 if(!(horizonY<h))return;
 const gw=48,gh=24,top=Math.max(0,horizonY),small=new OffscreenCanvas(gw,gh),sg=small.getContext('2d'),img=sg.createImageData(gw,gh);
 for(let j=0;j<gh;j++)for(let i=0;i<gw;i++){
  const y=top+(j+.5)/gh*(h-top),x=(i+.5)/gw*w,alt=Math.max(.2,(y-horizonY)/degree),rgb=withNight(skyRGB({az:az0+x/degree,alt,sunAz:sun.az,sunAlt:sun.alt,height:0}),alt,nightWeight(sun.alt)),k=(j*gw+i)*4;
  img.data[k]=rgb[0];img.data[k+1]=rgb[1];img.data[k+2]=rgb[2];img.data[k+3]=255;
 }
 sg.putImageData(img,0,0);
 const layer=newCanvas();layer.width=c.canvas.width;layer.height=c.canvas.height;const g=layer.getContext('2d');
 g.setTransform(c.getTransform());g.imageSmoothingEnabled=true;g.drawImage(small,0,top,w,h-top);
 if(sun.alt>-1&&light.some(v=>v>20)){
  const my=2*horizonY-sunY,r=1.6*degree,grad=g.createRadialGradient(sunX,my,0,sunX,my,r),rgb=light.map(Math.round).join(',');
  grad.addColorStop(0,`rgba(${rgb},.9)`);grad.addColorStop(1,`rgba(${rgb},0)`);g.fillStyle=grad;g.fillRect(sunX-r,my-r,2*r,2*r);
 }
 g.setTransform(1,0,0,1,0,0);g.globalCompositeOperation='destination-in';g.drawImage(waterMask,0,0);
 c.save();c.setTransform(1,0,0,1,0,0);c.globalAlpha=.35;c.drawImage(layer,0,0);c.restore();
}
// Sun glitter on water: a vertical streak below the sun, limited to visible water.
export function drawGlitter(c,waterMask,w,h,sunX,horizonY,degree,light){
 if(!(sunX>-w*.2&&sunX<w*1.2)||!light.some(v=>v>20))return;
 const layer=newCanvas();layer.width=c.canvas.width;layer.height=c.canvas.height;const g=layer.getContext('2d');
 g.setTransform(c.getTransform());
 const grad=g.createLinearGradient(sunX-2.2*degree,0,sunX+2.2*degree,0),rgb=light.map(Math.round).join(',');
 grad.addColorStop(0,`rgba(${rgb},0)`);grad.addColorStop(.5,`rgba(${rgb},.75)`);grad.addColorStop(1,`rgba(${rgb},0)`);
 g.fillStyle=grad;g.fillRect(sunX-2.2*degree,horizonY,4.4*degree,h);
 g.setTransform(1,0,0,1,0,0);g.globalCompositeOperation='destination-in';g.drawImage(waterMask,0,0);
 c.save();c.setTransform(1,0,0,1,0,0);c.globalCompositeOperation='screen';c.drawImage(layer,0,0);c.restore();
}
// Painterly sky grade over the physical clear sky: deeper blue-violet above, warm
// orange and pink toward the horizon when the sun is low. Strength fades by day.
// viewAz: the view's centre azimuth, for the sun's glow (sample: bright yellow to orange
// around a low sun, easing into blue-green above). The glow fades as the sun climbs and
// is gone soon after sunset; a high sun leaves the sky as it is.
let skyOverlay=null;
export function paintSky(c,w,h,horizonY,degree,sun,viewAz=null){
 const low=clamp(1-(sun.alt-2)/18,0,1)*clamp((sun.alt+8)/6,0,1)*(1-dayWeight(sun.alt));if(!(low>0))return;
 const glow=viewAz==null?0:clamp(1-(sun.alt-4)/14,0,1)*clamp((sun.alt+2)/3,0,1);
 // The whole overlay (the grade and the glow) is drawn small, kept while the view and the
 // sun stay within a few hundredths of a degree, and scaled up in one draw.
 const k=8,sw=Math.ceil(w/k),sh=Math.ceil(h/k),r2=v=>Math.round(v*50)/50,key=[sw,sh,r2(horizonY),r2(degree),r2(sun.az),r2(sun.alt),viewAz==null?'':r2(viewAz)].join('/');
 if(skyOverlay?.key!==key){
  const small=new OffscreenCanvas(sw,sh),g=small.getContext('2d');
  const lg=g.createLinearGradient(0,(horizonY-30*degree)/k,0,horizonY/k);
  lg.addColorStop(0,`rgba(70,108,138,${.55*low})`);lg.addColorStop(.6,`rgba(222,140,140,${.35*low})`);lg.addColorStop(1,`rgba(255,160,84,${.4*low})`);
  g.fillStyle=lg;g.fillRect(0,0,sw,sh);
  if(glow>0){
   const x=(w/2+(((sun.az-viewAz)%360+540)%360-180)*degree)/k,y=(horizonY-sun.alt*degree)/k,r=28*degree/k,rg=g.createRadialGradient(x,y,0,x,y,r);
   rg.addColorStop(0,`rgba(255,226,120,${.75*glow})`);rg.addColorStop(.25,`rgba(255,200,100,${.5*glow})`);rg.addColorStop(.6,`rgba(250,160,90,${.18*glow})`);rg.addColorStop(1,'rgba(250,150,90,0)');
   g.fillStyle=rg;g.fillRect(0,0,sw,sh);
  }
  skyOverlay={key,small};
 }
 c.save();c.imageSmoothingEnabled=true;c.drawImage(skyOverlay.small,0,0,sw*k,sh*k);c.restore();
}
