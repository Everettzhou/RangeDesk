import http from 'node:http';
export const TOOLS=Object.freeze({health:'/health',metadata:'/metadata',proof:'/proof'});
export function projectEvidence(tool,body){
  const result={synthetic:true};
  for(const key of tool==='health'?['service']:tool==='metadata'?['sampleVersion','finding']:['marker','effect'])if(typeof body[key]==='string')result[key]=body[key].slice(0,300);
  return result;
}
function abortError(signal){return signal?.reason||Error('TOOL_CANCELLED');}
// Local lab calls use node:http so abort does not settle until the socket closes.
// fetch/undici can reject the client promise while the request is still being delivered.
function readLabResponse(url,token,signal){
  return new Promise((resolve,reject)=>{
    if(signal?.aborted){reject(abortError(signal));return;}
    const u=new URL(url);let settled=false,closed=false,outcome=null,req;
    const finish=()=>{if(settled||!closed||!outcome)return;settled=true;signal?.removeEventListener('abort',onAbort);if(outcome.error)reject(outcome.error);else resolve(outcome.value);};
    const succeed=value=>{if(outcome)return;outcome={value};finish();};
    const fail=error=>{if(outcome)return;outcome={error};try{req?.destroy();}catch{}finish();};
    const onAbort=()=>fail(abortError(signal));
    req=http.request({hostname:u.hostname,port:u.port,path:u.pathname,method:'GET',headers:{'x-range-token':token}},res=>{
      const chunks=[];let size=0;
      res.on('data',chunk=>{size+=chunk.length;if(size>65536)fail(Error('TOOL_RESPONSE_TOO_LARGE'));else chunks.push(chunk);});
      res.on('error',fail);
      res.on('aborted',()=>fail(signal?.aborted?abortError(signal):Error('TOOL_REQUEST_FAILED')));
      res.on('end',()=>succeed({status:res.statusCode,body:Buffer.concat(chunks)}));
    });
    req.on('error',err=>fail(signal?.aborted?abortError(signal):err));
    req.on('close',()=>{closed=true;if(!outcome)fail(signal?.aborted?abortError(signal):Error('TOOL_REQUEST_FAILED'));else finish();});
    signal?.addEventListener('abort',onAbort,{once:true});
    req.end();
  });
}
async function readWithFetcher(url,token,signal,fetcher){
  const r=await fetcher(url,{headers:{'x-range-token':token},redirect:'error',signal});
  if(!r.ok){await r.body?.cancel?.().catch(()=>{});throw Error(`HTTP_${r.status}`);}
  const reader=r.body.getReader();const chunks=[];let size=0;
  try{while(true){const {value,done}=await reader.read();if(done)break;size+=value.byteLength;if(size>65536)throw Error('TOOL_RESPONSE_TOO_LARGE');chunks.push(value);}}
  finally{await reader.cancel().catch(()=>{});}
  return {status:r.status,body:Buffer.concat(chunks)};
}
export async function executeRegisteredTool({origin,token,name,signal},fetcher=null){
  const u=new URL(origin);
  if(u.hostname!=='127.0.0.1'||u.protocol!=='http:'||u.pathname!=='/'||u.username||u.password||u.search||u.hash)throw Error('LAB_ORIGIN_REQUIRED');
  if(!Object.hasOwn(TOOLS,name))throw Error('UNREGISTERED_TOOL');
  signal?.throwIfAborted();
  const url=u.origin+TOOLS[name];
  const r=fetcher?await readWithFetcher(url,token,signal,fetcher):await readLabResponse(url,token,signal);
  if(r.status>=300&&r.status<400)throw Error('TOOL_REDIRECT_REJECTED');
  if(r.status<200||r.status>=300)throw Error(`HTTP_${r.status}`);
  let body;try{body=JSON.parse(r.body.toString('utf8'));}catch{throw Error('TOOL_INVALID_JSON');}
  if(!body||body.synthetic!==true)throw Error('FIXTURE_IDENTITY_MISMATCH');
  if(name==='health'&&body.service!=='RangeDesk isolated fixture')throw Error('HEALTH_MISMATCH');
  if(name==='metadata'&&body.sampleVersion!=='demo-1')throw Error('METADATA_MISMATCH');
  if(name==='proof'&&body.marker!=='RANGE_PROOF_OK')throw Error('PROOF_MISMATCH');
  return body;
}
