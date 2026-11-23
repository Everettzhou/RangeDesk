export const TOOLS=Object.freeze({health:'/health',metadata:'/metadata',proof:'/proof'});
export function projectEvidence(tool,body){
  const result={synthetic:true};
  for(const key of tool==='health'?['service']:tool==='metadata'?['sampleVersion','finding']:['marker','effect'])if(typeof body[key]==='string')result[key]=body[key].slice(0,300);
  return result;
}
export async function executeRegisteredTool({origin,token,name,signal},fetcher=fetch){
  const u=new URL(origin);
  if(u.hostname!=='127.0.0.1'||u.protocol!=='http:'||u.pathname!=='/'||u.username||u.password||u.search||u.hash)throw Error('LAB_ORIGIN_REQUIRED');
  if(!Object.hasOwn(TOOLS,name))throw Error('UNREGISTERED_TOOL');
  signal?.throwIfAborted();
  const r=await fetcher(u.origin+TOOLS[name],{headers:{'x-range-token':token},redirect:'error',signal});
  if(!r.ok){await r.body?.cancel?.().catch(()=>{});throw Error(`HTTP_${r.status}`);}
  const reader=r.body.getReader();const chunks=[];let size=0;
  try{while(true){const {value,done}=await reader.read();if(done)break;size+=value.byteLength;if(size>65536)throw Error('TOOL_RESPONSE_TOO_LARGE');chunks.push(value);}}
  finally{await reader.cancel().catch(()=>{});}
  let body;try{body=JSON.parse(Buffer.concat(chunks).toString('utf8'));}catch{throw Error('TOOL_INVALID_JSON');}
  if(!body||body.synthetic!==true)throw Error('FIXTURE_IDENTITY_MISMATCH');
  if(name==='health'&&body.service!=='RangeDesk isolated fixture')throw Error('HEALTH_MISMATCH');
  if(name==='metadata'&&body.sampleVersion!=='demo-1')throw Error('METADATA_MISMATCH');
  if(name==='proof'&&body.marker!=='RANGE_PROOF_OK')throw Error('PROOF_MISMATCH');
  return body;
}
