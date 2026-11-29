import {OBSERVER,SUBJECT} from './terrain-lab-mesh.mjs';
export function labLocation(params){
 const custom=['lat','lon','bearing'].some(k=>params.has(k));
 if(!custom)return {observer:OBSERVER,subject:SUBJECT,bearing:113.4,custom:false};
 const number=(k,d)=>{const v=params.get(k);return v===null?d:v.trim()===''?NaN:Number(v)};
 const lat=number('lat',OBSERVER.lat),lon=number('lon',OBSERVER.lon),bearing=number('bearing',113.4);
 // Japanese DEM experiment, not global support; actual coverage is checked separately.
 if(!Number.isFinite(lat)||lat<20||lat>46||!Number.isFinite(lon)||lon<122||lon>154||!Number.isFinite(bearing)||bearing<0||bearing>360)throw Error('緯度20〜46°、経度122〜154°、方位0〜360°の数値を指定してください');
 const slat=number('subjectLat',NaN),slon=number('subjectLon',NaN),subject=Number.isFinite(slat)&&Number.isFinite(slon)&&Math.abs(slat)<=90&&Math.abs(slon)<=180?{lat:slat,lon:slon}:null;
 return {observer:{lat,lon},subject,bearing:bearing%360,custom:true};
}
