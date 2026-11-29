// Narrow, bounded MVT reader: only polygon geometry in the named layer.
// Protobuf wire types 0/1/2/5; unknown fields skipped, malformed input rejected.
function fields(bytes,visit){
 let i=0;
 function uint(){let v=0,k=1;for(let j=0;j<10;j++){if(i>=bytes.length)throw Error('MVT truncated varint');const b=bytes[i++];v+=(b&127)*k;if(!(b&128)){if(!Number.isSafeInteger(v))throw Error('MVT integer overflow');return v}k*=128}throw Error('MVT invalid varint')}
 while(i<bytes.length){const tag=uint(),f=Math.floor(tag/8),w=tag%8;if(!f)throw Error('MVT invalid tag');if(w===0)visit(f,w,uint());else if(w===2){const n=uint();if(n>bytes.length-i)throw Error('MVT truncated field');visit(f,w,bytes.subarray(i,i+n));i+=n}else if(w===1||w===5){const n=w===1?8:4;if(i+n>bytes.length)throw Error('MVT truncated fixed field');i+=n}else throw Error('MVT unsupported wire type')}
}
function packed(b){const a=[];let v=0,k=1;for(const c of b){v+=(c&127)*k;if(c&128){k*=128;if(k>2**49)throw Error('MVT packed overflow')}else{a.push(v);v=0;k=1}}if(k!==1)throw Error('MVT truncated packed field');return a}
const decoder=new TextDecoder(),signed=n=>n%2?-(n+1)/2:n/2;
export function polygonRings(commands){
 let x=0,y=0,i=0,ring=null;const rings=[];
 while(i<commands.length){const cmd=commands[i++],id=cmd%8,n=Math.floor(cmd/8);if(!n||n>100000)throw Error('MVT invalid geometry count');
  if(id===1||id===2){if(id===1&&n!==1||id===2&&!ring||i+2*n>commands.length)throw Error('MVT invalid polygon command');if(id===1){if(ring)throw Error('MVT unclosed ring');ring=[]}for(let j=0;j<n;j++){x+=signed(commands[i++]);y+=signed(commands[i++]);ring.push([x,y])}}
  else if(id===7&&n===1&&ring){if(ring.length>=3)rings.push(ring);ring=null}else throw Error('MVT invalid polygon closure');
 }
 if(ring)throw Error('MVT unclosed ring');return rings;
}
export function readPolygonLayer(buffer,name='BldA'){
 const bytes=new Uint8Array(buffer);if(bytes.length>4*1024*1024)throw Error('MVT tile too large');const result=[];
 fields(bytes,(f,w,layer)=>{if(f!==3||w!==2)return;let label='',extent=4096;const features=[];
  fields(layer,(k,t,val)=>{if(k===1&&t===2)label=decoder.decode(val);else if(k===2&&t===2)features.push(val);else if(k===5&&t===0)extent=val});
  if(label!==name)return;if(extent<256||extent>65536)throw Error('MVT invalid extent');
  for(const feature of features){let type=0,geometry=[];fields(feature,(k,t,val)=>{if(k===3&&t===0)type=val;else if(k===4&&t===2)geometry.push(...packed(val))});if(type===3&&geometry.length)result.push({extent,rings:polygonRings(geometry)})}
 });return result;
}
