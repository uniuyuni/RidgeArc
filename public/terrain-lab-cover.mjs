// ESA WorldCover 2021 v200, WMS visualization only.
// https://esa-worldcover.org/en/data-access ; DOI 10.5281/zenodo.7254221
import {DEG} from './core.mjs';
export const COVER_SIZE=1024,COVER_HALF=6000;
export const COVER_CLASSES=[
 [10,0,100,0,'樹木被覆'],[20,255,187,34,'低木'],[30,255,255,76,'草地'],
 [40,240,150,255,'農地'],[50,250,0,0,'市街地'],[60,180,180,180,'裸地'],
 [70,240,240,240,'雪氷'],[80,0,100,200,'恒常水域'],[90,0,150,160,'湿地'],
 [95,0,207,117,'マングローブ'],[100,250,230,160,'苔・地衣類']
];
// WMS is a rendered image, not native category values. Accept only very
// small channel deviations observed in the actual delivery (e.g. f096fe).
// Mixed boundary colors and transparent pixels stay unknown.
const colors=new Map(COVER_CLASSES.map(([id,r,g,b])=>[(r<<16)|(g<<8)|b,id]));
export const PALETTE_TOLERANCE=3;
export function coverDisplayCode(r,g,b,a){
 if(a<254)return 0;
 const exact=colors.get((r<<16)|(g<<8)|b);if(exact)return exact;
 const match=COVER_CLASSES.find(([,x,y,z])=>Math.max(Math.abs(r-x),Math.abs(g-y),Math.abs(b-z))<=PALETTE_TOLERANCE);
 return match?.[0]??0;
}
export function classifyCoverImage(rgba){
 const data=new Uint8Array(rgba.length/4),counts={};
 for(let i=0;i<data.length;i++){const j=i*4,id=coverDisplayCode(rgba[j],rgba[j+1],rgba[j+2],rgba[j+3]);data[i]=id;counts[id]=(counts[id]??0)+1}
 return {data,counts};
}
export function coverRequest(o,n=COVER_SIZE,half=COVER_HALF){
 const a=6378137,lat=o.lat*DEG,lon=o.lon*DEG,x=a*lon,y=a*Math.asinh(Math.tan(lat)),span=half/Math.cos(lat);
 const p=new URLSearchParams({SERVICE:'WMS',VERSION:'1.1.1',REQUEST:'GetMap',LAYERS:'esa-worldcover-map-10m-2021-v2_map',STYLES:'',SRS:'EPSG:3857',BBOX:[x-span,y-span,x+span,y+span].join(','),WIDTH:String(n),HEIGHT:String(n),FORMAT:'image/png',TRANSPARENT:'TRUE'});
 return {url:'https://mapproxy.terrascope.be/mapproxy/service?'+p,n,rect:[n/2,n/2,n,n],factor:n*a/(2*span)};
}
export async function loadCover(observer,fetcher=fetch){
 const q=coverRequest(observer),c=new AbortController(),timer=setTimeout(()=>c.abort(),25000);
 try{
  const response=await fetcher(q.url,{signal:c.signal});if(!response.ok)throw Error('HTTP '+response.status);
  if(!response.headers.get('content-type')?.startsWith('image/png'))throw Error('土地被覆PNG応答なし');
  const bmp=await createImageBitmap(await response.blob(),{colorSpaceConversion:'none'});
  const canvas=new OffscreenCanvas(q.n,q.n),ctx=canvas.getContext('2d',{willReadFrequently:true});
  try{if(!ctx||bmp.width!==q.n||bmp.height!==q.n)throw Error('土地被覆画像サイズ不正');ctx.drawImage(bmp,0,0)}finally{bmp.close()}
  const m=classifyCoverImage(ctx.getImageData(0,0,q.n,q.n).data);
  if(!Object.keys(m.counts).some(k=>+k>0))throw Error('既知の土地被覆色がない（配信形式を要確認）');
  return {...q,...m};
 }finally{clearTimeout(timer)}
}
