import {DEG,clamp,wrap,angleDelta,sunPosition} from './core.mjs';

// Moon seen from a point on the ground. Longitude, latitude and distance: Meeus,
// "Astronomical Algorithms" ch. 47 (ELP-2000/82, abridged). Checked against JPL Horizons
// 1901-2098 in tests/moon.test.mjs.
// D, M, M', F, longitude (1e-6 deg, sine), distance (1e-3 km, cosine)
const LR=[
0,0,1,0,6288774,-20905355, 2,0,-1,0,1274027,-3699111, 2,0,0,0,658314,-2955968, 0,0,2,0,213618,-569925,
0,1,0,0,-185116,48888, 0,0,0,2,-114332,-3149, 2,0,-2,0,58793,246158, 2,-1,-1,0,57066,-152138,
2,0,1,0,53322,-170733, 2,-1,0,0,45758,-204586, 0,1,-1,0,-40923,-129620, 1,0,0,0,-34720,108743,
0,1,1,0,-30383,104755, 2,0,0,-2,15327,10321, 0,0,1,2,-12528,0, 0,0,1,-2,10980,79661,
4,0,-1,0,10675,-34782, 0,0,3,0,10034,-23210, 4,0,-2,0,8548,-21636, 2,1,-1,0,-7888,24208,
2,1,0,0,-6766,30824, 1,0,-1,0,-5163,-8379, 1,1,0,0,4987,-16675, 2,-1,1,0,4036,-12831,
2,0,2,0,3994,-10445, 4,0,0,0,3861,-11650, 2,0,-3,0,3665,14403, 0,1,-2,0,-2689,-7003,
2,0,-1,2,-2602,0, 2,-1,-2,0,2390,10056, 1,0,1,0,-2348,6322, 2,-2,0,0,2236,-9884,
0,1,2,0,-2120,5751, 0,2,0,0,-2069,0, 2,-2,-1,0,2048,-4950, 2,0,1,-2,-1773,4130,
2,0,0,2,-1595,0, 4,-1,-1,0,1215,-3958, 0,0,2,2,-1110,0, 3,0,-1,0,-892,3258,
2,1,1,0,-810,2616, 4,-1,-2,0,759,-1897, 0,2,-1,0,-713,-2117, 2,2,-1,0,-700,2354,
2,1,-2,0,691,0, 2,-1,0,-2,596,0, 4,0,1,0,549,-1423, 0,0,4,0,537,-1117,
4,-1,0,0,520,-1571, 1,0,-2,0,-487,-1739, 2,1,0,-2,-399,0, 0,0,2,-2,-381,-4421,
1,1,1,0,351,0, 3,0,-2,0,-340,0, 4,0,-3,0,330,0, 2,-1,2,0,327,0,
0,2,1,0,-323,1165, 1,1,-1,0,299,0, 2,0,3,0,294,0, 2,0,-1,-2,0,8752];
// D, M, M', F, latitude (1e-6 deg, sine)
const B=[
0,0,0,1,5128122, 0,0,1,1,280602, 0,0,1,-1,277693, 2,0,0,-1,173237, 2,0,-1,1,55413, 2,0,-1,-1,46271,
2,0,0,1,32573, 0,0,2,1,17198, 2,0,1,-1,9266, 0,0,2,-1,8822, 2,-1,0,-1,8216, 2,0,-2,-1,4324,
2,0,1,1,4200, 2,1,0,-1,-3359, 2,-1,-1,1,2463, 2,-1,0,1,2211, 2,-1,-1,-1,2065, 0,1,-1,-1,-1870,
4,0,-1,-1,1828, 0,1,0,1,-1794, 0,0,0,3,-1749, 0,1,-1,1,-1565, 1,0,0,1,-1491, 0,1,1,1,-1475,
0,1,1,-1,-1410, 0,1,0,-1,-1344, 1,0,0,-1,-1335, 0,0,3,1,1107, 4,0,0,-1,1021, 4,0,-1,1,833,
0,0,1,-3,777, 4,0,-2,1,671, 2,0,0,-3,607, 2,0,2,-1,596, 2,-1,1,-1,491, 2,0,-2,1,-451,
0,0,3,-1,439, 2,0,2,1,422, 2,0,-3,-1,421, 2,1,-1,1,-366, 2,1,0,1,-351, 4,0,0,1,331,
2,-1,1,1,315, 2,-2,0,-1,302, 0,0,1,3,-283, 2,1,1,-1,-229, 1,1,0,-1,223, 1,1,0,1,223,
0,1,-2,-1,-220, 2,1,-1,-1,-220, 1,0,1,1,-185, 2,-1,-2,-1,181, 0,1,2,1,-177, 4,0,-2,-1,176,
4,-1,-1,-1,166, 1,0,1,-1,-164, 4,0,1,-1,132, 1,0,-1,-1,-119, 4,-1,0,-1,115, 2,-2,0,1,107];
const MOON_KM=1737.4,EARTH_KM=6378.137,AU_KM=149597870.7;
// Terrestrial minus universal time, seconds (observed to 2020, then held).
const DELTA_T=[[1900,-3],[1910,10],[1920,21],[1940,24],[1950,29],[1960,33],[1970,40],[1980,50.5],[1990,57],[2000,63.8],[2020,69.4]];
function deltaT(year){
 if(year<=DELTA_T[0][0])return DELTA_T[0][1];
 for(let i=1;i<DELTA_T.length;i++){const [y1,v1]=DELTA_T[i],[y0,v0]=DELTA_T[i-1];if(year<=y1)return v0+(v1-v0)*(year-y0)/(y1-y0)}
 return DELTA_T.at(-1)[1];
}
const daysOf=ms=>ms/86400000+2440587.5-2451545;
const jst=(date,minute)=>Date.parse(date+'T00:00:00+09:00')+minute*60000;
// Geocentric ecliptic position of date, degrees and km.
function geocentric(n){
 const t=(n+deltaT(2000+n/365.25)/86400)/36525;
 const L=218.3164477+481267.88123421*t-.0015786*t*t+t**3/538841;
 const D=(297.8501921+445267.1114034*t-.0018819*t*t+t**3/545868)%360*DEG,M=(357.5291092+35999.0502909*t-.0001536*t*t)%360*DEG;
 const m=(134.9633964+477198.8675055*t+.0087414*t*t+t**3/69699)%360*DEG,F=(93.272095+483202.0175233*t-.0036539*t*t)%360*DEG;
 const E=1-.002516*t-.0000074*t*t,e=k=>k===0?1:k===2||k===-2?E*E:E;
 let l=0,r=0,b=0;
 for(let i=0;i<LR.length;i+=6){const a=LR[i]*D+LR[i+1]*M+LR[i+2]*m+LR[i+3]*F,q=e(LR[i+1]);l+=LR[i+4]*q*Math.sin(a);r+=LR[i+5]*q*Math.cos(a)}
 for(let i=0;i<B.length;i+=5)b+=B[i+4]*e(B[i+1])*Math.sin(B[i]*D+B[i+1]*M+B[i+2]*m+B[i+3]*F);
 const A1=(119.75+131.849*t)*DEG,A2=(53.09+479264.29*t)%360*DEG,A3=(313.45+481266.484*t)%360*DEG,Lr=(L%360)*DEG;
 l+=3958*Math.sin(A1)+1962*Math.sin(Lr-F)+318*Math.sin(A2);
 b+=-2235*Math.sin(Lr)+382*Math.sin(A3)+175*Math.sin(A1-F)+175*Math.sin(A1+F)+127*Math.sin(Lr-m)-115*Math.sin(Lr+m);
 return {t,lon:wrap(L+l*1e-6),lat:b*1e-6,km:385000.56+r*1e-3};
}
function sunLongitude(n){const g=wrap(357.529+.98560028*n)*DEG;return wrap(280.459+.98564736*n+1.915*Math.sin(g)+.02*Math.sin(2*g))}
const elongation=ms=>{const n=daysOf(ms);return wrap(geocentric(n).lon-sunLongitude(n))};
// Same fields as sunPosition (az, alt refracted, geo airless, radius: degrees), plus
// lit: the lit fraction of the disk; limb: direction of the lit side, degrees clockwise from up.
export function moonPosition(date,minute,lat,lon){
 const n=daysOf(jst(date,minute)),{t,lon:l,lat:b,km}=geocentric(n);
 const node=(125.04452-1934.136261*t)*DEG,s2=2*(280.4665+36000.7698*t)*DEG;
 const dpsi=(-17.2*Math.sin(node)-1.32*Math.sin(s2))/3600,deps=(9.2*Math.cos(node)+.57*Math.cos(s2))/3600;
 const ob=(23.4392911-.0130042*t+deps)*DEG,lam=(l+dpsi)*DEG,be=b*DEG;
 const x=Math.cos(be)*Math.cos(lam),y=Math.cos(be)*Math.sin(lam),z=Math.sin(be);
 const eq=[x*km,(y*Math.cos(ob)-z*Math.sin(ob))*km,(y*Math.sin(ob)+z*Math.cos(ob))*km];
 const tu=n/36525,lst=wrap(280.46061837+360.98564736629*n+.000387933*tu*tu+dpsi*Math.cos(ob)+lon)*DEG,p=lat*DEG;
 // Observer on the WGS84 ellipsoid (the height above it moves the Moon under 0.001 deg).
 const e2=.00669437999,N=EARTH_KM/Math.sqrt(1-e2*Math.sin(p)**2);
 const q=[eq[0]-N*Math.cos(p)*Math.cos(lst),eq[1]-N*Math.cos(p)*Math.sin(lst),eq[2]-N*(1-e2)*Math.sin(p)];
 const a=q[0]*Math.cos(lst)+q[1]*Math.sin(lst),east=-q[0]*Math.sin(lst)+q[1]*Math.cos(lst);
 const north=-a*Math.sin(p)+q[2]*Math.cos(p),up=a*Math.cos(p)+q[2]*Math.sin(p),d=Math.hypot(east,north,up);
 const geo=Math.asin(up/d)/DEG,az=wrap(Math.atan2(east,north)/DEG);
 // Bennett refraction as for the sun; from 1 deg below the horizon it fades out by 3 deg.
 const g1=Math.max(geo,-1),refr=geo<89.9?1.02/Math.tan((g1+10.3/(g1+5.11))*DEG)/60*clamp((geo+3)/2,0,1):0;
 const sun=sunPosition(date,minute,lat,lon),da=angleDelta(sun.az,az)*DEG,sg=sun.geo*DEG,g=geo*DEG;
 const cosE=clamp(Math.sin(g)*Math.sin(sg)+Math.cos(g)*Math.cos(sg)*Math.cos(da),-1,1),sinE=Math.sqrt(1-cosE*cosE);
 const phase=Math.atan2(AU_KM*sinE,d-AU_KM*cosE);
 const limb=wrap(Math.atan2(Math.cos(sg)*Math.sin(da),Math.cos(g)*Math.sin(sg)-Math.sin(g)*Math.cos(sg)*Math.cos(da))/DEG);
 return {az,alt:geo+Math.max(0,refr),geo,radius:Math.asin(MOON_KM/d)/DEG,lit:(1+Math.cos(phase))/2,limb};
}
// Days since the last new moon (the Moon and Sun at the same ecliptic longitude).
let newMoon=null;
export function moonAge(date,minute){
 const ms=jst(date,minute),DAY=86400000;
 if(!newMoon||ms<newMoon.at||ms>=newMoon.next){
  const solve=guess=>{for(let i=0;i<8;i++)guess-=angleDelta(elongation(guess),0)/12.190749*DAY;return guess};
  let at=solve(ms-elongation(ms)/12.190749*DAY);
  // Within hours of a new moon the first guess can land on the wrong side of it.
  if(at>ms)at=solve(at-29.53*DAY);
  let next=solve(at+29.53*DAY);if(next<=ms){at=next;next=solve(at+29.53*DAY)}
  newMoon={at,next};
 }
 return (ms-newMoon.at)/DAY;
}
