// Place and mountain search for the FIELD map: the GSI address search (addresses, place
// names, facilities) and the local list of 1003 mountains. Nothing is sent while typing.
const API='https://msearch.gsi.go.jp/address-search/AddressSearch?q=',LIMIT=20;
const PREFECTURES='北海道,青森県,岩手県,宮城県,秋田県,山形県,福島県,茨城県,栃木県,群馬県,埼玉県,千葉県,東京都,神奈川県,新潟県,富山県,石川県,福井県,山梨県,長野県,岐阜県,静岡県,愛知県,三重県,滋賀県,京都府,大阪府,兵庫県,奈良県,和歌山県,鳥取県,島根県,岡山県,広島県,山口県,徳島県,香川県,愛媛県,高知県,福岡県,佐賀県,長崎県,熊本県,大分県,宮崎県,鹿児島県,沖縄県'.split(',');
// The area with terrain data; the same bounds as the coordinate entry in the settings.
export const inRange=(lat,lon)=>lat>=20&&lat<=46&&lon>=122&&lon<=154;
// One spelling for comparing names: width, spaces, brackets and ヶ/ケ/が/ガ are ignored.
const plain=s=>s.normalize('NFKC').toLowerCase().replace(/[\s「」『』]/g,'').replace(/[ヶヵケがガ]/g,'ケ');
// 富士山＜剣ヶ峯＞ and 羊蹄山（蝦夷富士） answer to each of their names.
const names=title=>[title,...title.split(/[（）()＜＞<>]/)].map(plain).filter(Boolean);
// 0 the same name, 1 starts with it, 2 contains it, 3 the service's own loose match.
function rank(title,q){const all=names(title);return all.includes(q)?0:all.some(n=>n.startsWith(q))?1:all.some(n=>n.includes(q))?2:3}
const metres=(a,b)=>Math.hypot((a.lat-b.lat)*111320,(a.lon-b.lon)*111320*Math.cos(a.lat*Math.PI/180));

// Candidates of both sources, best match first. peaks: [name, elevation, lat, lon].
export function mergePlaces(query,features,peaks){
 const q=plain(query),items=[];let outside=0;
 if(!q)return {items,outside};
 for(const [title,elevation,lat,lon] of peaks){const r=rank(title,q);if(r<3)items.push({title,lat,lon,elevation,rank:r,area:''})}
 for(const f of features){
  const title=f?.properties?.title,[lon,lat]=Array.isArray(f?.geometry?.coordinates)?f.geometry.coordinates:[];
  if(typeof title!=='string'||!title.trim()||!Number.isFinite(lat)||!Number.isFinite(lon))continue;
  if(!inRange(lat,lon)){outside++;continue}
  // The municipality code comes without its leading zero (1211 = 01211).
  const code=String(f.properties.addressCode??''),area=/^\d{4,5}$/.test(code)?PREFECTURES[+code.padStart(5,'0').slice(0,2)-1]??'':'';
  const item={title:title.trim().slice(0,100),lat,lon,elevation:null,rank:rank(title,q),area},own=names(item.title);
  // The same place twice: the mountain keeps its elevation and gains the prefecture.
  const same=items.find(p=>p.elevation!=null?metres(p,item)<1000&&names(p.title).some(n=>own.includes(n)):p.title===item.title&&metres(p,item)<300);
  if(same)same.area||=area;else items.push(item);
 }
 items.sort((a,b)=>a.rank-b.rank||(b.elevation!=null)-(a.elevation!=null));items.splice(LIMIT);
 const text=p=>[p.elevation!=null&&'標高 '+p.elevation+' m',p.area].filter(Boolean).join(' · '),count=new Map();
 for(const p of items){p.detail=text(p);const k=p.title+'/'+p.area;count.set(k,(count.get(k)??0)+1)}
 // Coordinates where the name and prefecture do not tell two places apart.
 for(const p of items)if(count.get(p.title+'/'+p.area)>1||(p.elevation!=null&&!p.area))p.detail+=(p.detail?' · ':'')+p.lat.toFixed(3)+', '+p.lon.toFixed(3);
 return {items,outside};
}

// search() gives {items,message}, or null when a newer search or cancel() came first.
export function createPlaceSearch({fetcher=(...a)=>fetch(...a),peaksURL,timeout=10000}){
 let current=null,peaks=null;
 async function json(url,controller){
  let late=false,timer;
  // The race also ends a request that ignores the abort.
  const limit=new Promise((_,reject)=>{timer=setTimeout(()=>{late=true;reject(Error('時間切れ'));controller.abort()},timeout)});
  const load=async()=>{const r=await fetcher(url,{signal:controller.signal});if(!r.ok)throw Error('HTTP '+r.status);return r.json()};
  try{return await Promise.race([load(),limit])}catch(e){throw Error(late?'時間切れ':/^HTTP/.test(e.message)?e.message:'通信失敗')}finally{clearTimeout(timer)}
 }
 const cancel=()=>{const c=current;current=null;c?.abort()};
 async function search(query){
  cancel();const mine=current=new AbortController();
  const [api,local]=await Promise.allSettled([
   json(API+encodeURIComponent(query),mine).then(v=>{if(!Array.isArray(v))throw Error('データ形式');return v}),
   peaks??json(peaksURL,new AbortController()).then(v=>{if(!Array.isArray(v?.peaks))throw Error('データ形式');return peaks=v.peaks})
  ]);
  if(current!==mine)return null;current=null;
  const {items,outside}=mergePlaces(query,api.value??[],local.value??[]);
  let message='';
  if(api.reason)message=(items.length?'地名・施設の検索に失敗、山名だけの候補です':'地名・施設の検索に失敗しました')+'（'+api.reason.message+'）';
  else if(local.reason)message='山名データを読めませんでした（'+local.reason.message+'）';
  else if(!items.length)message=outside?'日本の対応範囲の外です':'「'+query+'」は見つかりませんでした';
  else if(items[0].rank===3)message='同じ名前はなく、近い候補です';
  return {items,message};
 }
 return {search,cancel};
}

// The search box under `host`; onSelect({lat,lon}) runs only when a candidate is chosen.
export function mountPlaceSearch(host,{onSelect,onToggle=()=>{},...options}){
 const engine=createPlaceSearch(options),el=(tag,props)=>Object.assign(document.createElement(tag),props);
 const box=el('form',{id:'placeSearch',autocomplete:'off'}),input=el('input',{id:'placeQuery',type:'search',placeholder:'地名・山名',maxLength:100,enterKeyHint:'search'}),go=el('button',{id:'placeGo',type:'submit',textContent:'検索'});
 const panel=el('div',{id:'placePanel',hidden:true}),message=el('p',{id:'placeMessage'}),list=el('div',{id:'placeResults'});
 box.setAttribute('role','search');input.setAttribute('aria-label','地名・山名を検索');message.setAttribute('role','status');list.setAttribute('aria-label','検索の候補');list.setAttribute('role','group');
 panel.append(message,list);box.append(input,go,panel);host.append(box);
 const show=open=>{panel.hidden=!open;onToggle(open)};
 const close=()=>{engine.cancel();if(!panel.hidden)show(false)};
 const say=text=>{message.textContent=text;message.hidden=!text};
 box.addEventListener('submit',async e=>{
  e.preventDefault();const query=input.value.trim();if(!query){close();return}
  // The on-screen keyboard would cover the candidates.
  if(matchMedia('(pointer:coarse)').matches)input.blur();
  list.replaceChildren();say('検索中…');show(true);
  const found=await engine.search(query);if(!found)return;
  say(found.message);
  for(const p of found.items){
   const b=el('button',{type:'button'});b.append(el('span',{textContent:p.title}),el('small',{textContent:p.detail}));
   b.addEventListener('click',()=>{close();input.blur();onSelect({lat:p.lat,lon:p.lon})});list.append(b);
  }
 });
 box.addEventListener('keydown',e=>{
  // Enter and Esc that end a Japanese conversion (keyCode 229: Safari) are not commands.
  if(e.isComposing||e.keyCode===229){if(e.key==='Enter')e.preventDefault();e.stopPropagation();return}
  if(e.key==='Escape'){if(!panel.hidden){e.preventDefault();e.stopPropagation();close();input.focus()}return}
  if(panel.hidden||!['ArrowDown','ArrowUp'].includes(e.key))return;
  const items=[...list.children];if(!items.length)return;
  e.preventDefault();const i=items.indexOf(document.activeElement)+(e.key==='ArrowDown'?1:-1);
  (i<0?input:items[Math.min(i,items.length-1)]).focus();
 });
 document.addEventListener('pointerdown',e=>{if(!box.contains(e.target))close()},true);
}
