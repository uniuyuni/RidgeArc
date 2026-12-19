// Painterly colouring of the silhouette landscape (design 4.4). Display only:
// colours and overlays; the measured geometry and every analysis stay as they are.
import {skyRGB} from './clear-sky.mjs';

const DEG=Math.PI/180,clamp=(x,a,b)=>Math.max(a,Math.min(b,x)),mix=(a,b,t)=>a.map((v,i)=>v+(b[i]-v)*t);
// Three trial styles for the owner to choose from.
export const PAINT_STYLES={
 // Soft watercolour: muted colours, strong aerial perspective, slightly soft far edges.
 wash:{label:'水彩',land:[60,64,80],far:[104,92,150],veil:[150,128,186],veilMix:.62,maxHaze:.62,ambient:.62,direct:.75,haze:16000,soften:.6,mist:[],grain:0},
 // Layered evening: flatter layers, mist at the foot of each range, warm lit slopes.
 layers:{label:'夕景の層',land:[38,32,62],far:[92,74,132],veil:[124,96,168],veilMix:.68,maxHaze:.5,ambient:.5,direct:.9,haze:22000,soften:0,mist:[40000,15000,5000,1500],grain:0},
 // Oil: the layered look with a light brush texture.
 oil:{label:'油彩',land:[50,48,70],far:[100,82,140],veil:[136,106,172],veilMix:.64,maxHaze:.55,ambient:.55,direct:.95,haze:18000,soften:0,mist:[30000,8000,2000],grain:.08}
};
const RADIAL=.35; // visible faces mostly face the observer; their outward tilt

// Sunlight colour from the sun's altitude: white high, orange to red near the horizon.
function sunlight(alt){
 const a=clamp(alt,-1,30)/30;
 return [255,Math.round(150+100*a),Math.round(80+160*a)].map(v=>v*clamp((alt+1)/3,0,1));
}
export function paintContext(name,view,sun,eye){
 const style=PAINT_STYLES[name];if(!style)return null;
 const hazes=new Map(),light=sunlight(sun.alt);
 // Sky colour just above the horizon toward an azimuth (interpolated between whole
 // degrees, so it never steps), veiled toward a cool tint: what distance fades into.
 const skyAt=k=>{let c=hazes.get(k);if(!c){c=mix(skyRGB({az:k,alt:1,sunAz:sun.az,sunAlt:sun.alt,height:Math.max(0,eye)}),style.veil,style.veilMix);hazes.set(k,c)}return c};
 const haze=az=>{const k=Math.floor(az),f=az-k;return mix(skyAt(k),skyAt(k+1),f)};
 function land(distance,az,gradient){
  // Face normal in (right, forward, up): lateral gradient from the face's top edge.
  const g=clamp(gradient,-3,3),n=[-g,-RADIAL,1],l=Math.hypot(...n),rel=(sun.az-az)*DEG,ca=Math.cos(sun.alt*DEG);
  const lambert=Math.max(0,(n[0]*Math.sin(rel)*ca+n[1]*Math.cos(rel)*ca+n[2]*Math.sin(sun.alt*DEG))/l);
  const base=mix(style.land,style.far,clamp(Math.log1p(distance/500)/Math.log1p(60000/500),0,1));
  const sky=haze(az),lit=base.map((v,i)=>v*style.ambient+sky[i]*.12+light[i]*lambert*style.direct*(v/255+.2));
  return mix(lit,sky,style.maxHaze*(1-Math.exp(-distance/style.haze))).map(v=>Math.round(clamp(v,0,255)));
 }
 function water(distance,az){
  // Water mirrors the sky above it, a little darker and bluer nearby.
  const sky=haze(az),deep=[38,58,78];
  return mix(deep,sky,clamp(.55+.4*(1-Math.exp(-distance/3000)),0,1)).map(v=>Math.round(v));
 }
 return {style,haze,land,water,light,sun};
}
// Mist at the foot of a range: drawn after all faces beyond `distance`.
export function drawMist(c,w,h,horizonY,degree,color,strength=.32){
 const g=c.createLinearGradient(0,horizonY-.6*degree,0,horizonY+2.5*degree);
 g.addColorStop(0,`rgba(${color.join(',')},0)`);g.addColorStop(.55,`rgba(${color.join(',')},${strength})`);g.addColorStop(1,`rgba(${color.join(',')},${strength*.6})`);
 c.save();c.globalCompositeOperation='source-atop';c.fillStyle=g;c.fillRect(0,horizonY-.6*degree,w,3.1*degree+h);c.restore();
}
// Sun glitter on water: a vertical streak below the sun, limited to visible water.
export function drawGlitter(c,waterMask,w,h,sunX,horizonY,degree,light){
 if(!(sunX>-w*.2&&sunX<w*1.2)||!light.some(v=>v>20))return;
 const layer=document.createElement('canvas');layer.width=c.canvas.width;layer.height=c.canvas.height;const g=layer.getContext('2d');
 g.setTransform(c.getTransform());
 const grad=g.createLinearGradient(sunX-2.2*degree,0,sunX+2.2*degree,0),rgb=light.map(Math.round).join(',');
 grad.addColorStop(0,`rgba(${rgb},0)`);grad.addColorStop(.5,`rgba(${rgb},.75)`);grad.addColorStop(1,`rgba(${rgb},0)`);
 g.fillStyle=grad;g.fillRect(sunX-2.2*degree,horizonY,4.4*degree,h);
 g.setTransform(1,0,0,1,0,0);g.globalCompositeOperation='destination-in';g.drawImage(waterMask,0,0);
 c.save();c.setTransform(1,0,0,1,0,0);c.globalCompositeOperation='screen';c.drawImage(layer,0,0);c.restore();
}
// Light brush texture over the terrain only (the canvas is transparent where sky).
let grainTile=null;
export function drawGrain(c,w,h,strength){
 if(!(strength>0))return;
 if(!grainTile){
  grainTile=document.createElement('canvas');grainTile.width=grainTile.height=160;const g=grainTile.getContext('2d');let seed=7;const rnd=()=>(seed=(seed*16807)%2147483647)/2147483647;
  for(let i=0;i<900;i++){const x=rnd()*160,y=rnd()*160,len=3+rnd()*7,a=-.35+rnd()*.25,light=rnd()>.5;g.strokeStyle=light?'rgba(255,245,225,.9)':'rgba(20,24,40,.9)';g.lineWidth=.6+rnd()*1.2;g.beginPath();g.moveTo(x,y);g.lineTo(x+Math.cos(a)*len,y+Math.sin(a)*len);g.stroke()}
 }
 c.save();c.globalCompositeOperation='source-atop';c.globalAlpha=strength;c.fillStyle=c.createPattern(grainTile,'repeat');c.fillRect(0,0,w,h);c.restore();
}
// Painterly sky grade over the physical clear sky: deeper blue-violet above, warm
// orange and pink toward the horizon when the sun is low. Strength fades by day.
export function paintSky(c,w,h,horizonY,degree,sun){
 const low=clamp(1-(sun.alt-2)/18,0,1)*clamp((sun.alt+8)/6,0,1);if(!(low>0))return;
 const g=c.createLinearGradient(0,horizonY-30*degree,0,horizonY);
 g.addColorStop(0,`rgba(78,86,158,${.6*low})`);g.addColorStop(.6,`rgba(222,128,148,${.4*low})`);g.addColorStop(1,`rgba(255,152,84,${.4*low})`);
 c.save();c.fillStyle=g;c.fillRect(0,0,w,h);c.restore();
}
