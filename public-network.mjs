import {createProxyAgent} from './public-proxy.mjs';
import net from 'node:net';
import dns from 'node:dns';
import https from 'node:https';
import {randomUUID} from 'node:crypto';
import fs from 'node:fs';
import {join} from 'node:path';
export const PUBLIC_NETWORK_VERSION=1;
const LIMIT=10,TIMEOUT=15000;
const v4Blocked=['0.0.0.0/8','10.0.0.0/8','100.64.0.0/10','127.0.0.0/8','169.254.0.0/16','172.16.0.0/12','192.0.0.0/24','192.0.2.0/24','192.31.196.0/24','192.52.193.0/24','192.88.99.0/24','192.168.0.0/16','192.175.48.0/24','198.18.0.0/15','198.51.100.0/24','203.0.113.0/24','224.0.0.0/4','240.0.0.0/4'];
const v6Blocked=['2001::/23','2001:db8::/32','2002::/16','2620:4f:8000::/48','3fff::/20'];
function numberIP(ip,family){if(family===4)return ip.split('.').reduce((n,x)=>(n<<8n)+BigInt(x),0n);const parts=ip.split('::'),left=parts[0]?parts[0].split(':'):[],right=parts[1]?parts[1].split(':'):[];const all=parts.length===1?left:[...left,...Array(8-left.length-right.length).fill('0'),...right];return all.reduce((n,x)=>(n<<16n)+BigInt('0x'+x),0n);}
function inCidr(ip,cidr,family){const [base,prefix]=cidr.split('/'),shift=BigInt((family===4?32:128)-Number(prefix));return (numberIP(ip,family)>>shift)===(numberIP(base,family)>>shift);}
export function isPublicAddress(ip){const family=net.isIP(ip);if(family===4)return !v4Blocked.some(c=>inCidr(ip,c,4));if(family!==6||ip.includes('.')||ip.includes('%'))return false;return inCidr(ip,'2000::/3',6)&&!v6Blocked.some(c=>inCidr(ip,c,6));}
export function normalizePublicTarget(input){
  if(!input||Array.isArray(input)||Object.keys(input).some(k=>!['target','resolver','proxyPort'].includes(k))||typeof input.target!=='string'||!['system','doh','alidns'].includes(input.resolver ?? 'alidns'))throw Error('PUBLIC_TARGET_INVALID');
  const proxyPort=input.proxyPort ?? null;if(proxyPort!==null&&(!Number.isInteger(proxyPort)||proxyPort<1||proxyPort>65535))throw Error('PUBLIC_PROXY_INVALID');
  const raw=input.target.trim();if(!raw||raw.length>253||/[\s\\%?#@]/.test(raw))throw Error('PUBLIC_TARGET_INVALID');
  let u;try{u=new URL(raw.includes('://')?raw:'https://'+raw);}catch{throw Error('PUBLIC_TARGET_INVALID');}
  const host=u.hostname.toLowerCase();
  if(u.protocol!=='https:'||u.port||u.pathname!=='/'||u.username||u.password||u.search||u.hash||host.endsWith('.')||net.isIP(host)||host.startsWith('[')||host.length>253||!host.includes('.')||host.split('.').some(label=>!(/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label)))||/(^|\.)(localhost|local|internal|home|lan|test|invalid|onion)$/.test(host))throw Error('PUBLIC_TARGET_INVALID');
  return {hostname:host,url:'https://'+host+'/',resolver:input.resolver ?? 'alidns',proxyPort};
}
export function dohQuery(hostname,type,signal,request=(...args)=>https.request(...args),proxyPort=null,provider='doh'){
  return new Promise((resolve,reject)=>{
    const url=new URL(provider==='alidns'?'https://dns.alidns.com/resolve':'https://cloudflare-dns.com/dns-query');url.searchParams.set('name',hostname);url.searchParams.set('type',type);
    const agent=proxyPort?createProxyAgent(proxyPort,url.hostname+':443',url.hostname,signal):false;
    const req=request(url,{method:'GET',agent,rejectUnauthorized:true,maxHeaderSize:16384,signal,headers:{accept:'application/dns-json','user-agent':'RangeDesk/0.2.6 DNS-check'}},res=>{
      if(res.statusCode!==200){res.destroy();reject(Error('PUBLIC_DOH_FAILED'));return;}
      const chunks=[];let size=0;res.on('data',chunk=>{size+=chunk.length;if(size>65536){res.destroy();reject(Error('PUBLIC_DOH_RESPONSE_INVALID'));}else chunks.push(chunk);});
      res.on('error',reject);res.on('aborted',()=>reject(Error('PUBLIC_DOH_FAILED')));res.on('end',()=>{try{signal.throwIfAborted();const body=JSON.parse(Buffer.concat(chunks).toString('utf8'));if(body.Status!==0||body.TC===true||body.Answer&&!Array.isArray(body.Answer))throw Error();const wanted=type==='A'?1:28;resolve((body.Answer || []).filter(a=>a.type===wanted).map(a=>({address:a.data,family:type==='A'?4:6})));}catch{reject(Error('PUBLIC_DOH_RESPONSE_INVALID'));}});
    });req.on('error',reject);req.end();
  });
}
export async function resolvePublic(hostname,signal,mode='alidns',proxyPort=null){
  signal.throwIfAborted();if(['doh','alidns'].includes(mode))return (await Promise.all([dohQuery(hostname,'A',signal,undefined,proxyPort,mode),dohQuery(hostname,'AAAA',signal,undefined,proxyPort,mode)])).flat();

  signal.throwIfAborted();const resolver=new dns.promises.Resolver({timeout:3000,tries:1});
  const abort=()=>resolver.cancel();signal.addEventListener('abort',abort,{once:true});
  try{const read=async(family)=>{try{const addresses=await resolver[family===4?'resolve4':'resolve6'](hostname);return addresses.map(address=>({address,family}));}catch(e){if(signal.aborted)throw signal.reason;if(['ENODATA','ENOTFOUND'].includes(e.code))return [];throw Error('PUBLIC_DNS_FAILED');}};const groups=await Promise.all([read(4),read(6)]);signal.throwIfAborted();return groups.flat();}
  finally{signal.removeEventListener('abort',abort);resolver.cancel();}
}
export function validateAddresses(rows){if(!Array.isArray(rows)||!rows.length||rows.length>64||rows.some(r=>!r||net.isIP(r.address)!==r.family||!isPublicAddress(r.address)))throw Error('PUBLIC_DNS_ADDRESS_REJECTED');return [...new Map(rows.map(r=>[r.address,{address:r.address,family:r.family}])).values()].sort((a,b)=>a.family-b.family);}
const headerNames=['content-type','content-length','server','strict-transport-security','x-content-type-options','content-security-policy','referrer-policy','permissions-policy','x-frame-options','cache-control'];
const clip=value=>typeof value==='string'?value.slice(0,1024):null;
export function projectPublicResponse(response,url){
  const selected={};for(const key of headerNames){const v=clip(response.headers?.[key]);if(v!==null)selected[key]=v;}
  let redirectOrigin=null;try{if(response.headers?.location)redirectOrigin=new URL(response.headers.location,url).origin;}catch{}
  const c=response.certificate || {};
  return {statusCode:response.statusCode,httpOk:response.statusCode>=200&&response.statusCode<300,redirect:response.statusCode>=300&&response.statusCode<400,redirectOrigin,redirectFollowed:false,headers:selected,tls:{authorized:response.authorized===true,protocol:clip(response.protocol),subjectCN:clip(c.subject?.CN),issuerCN:clip(c.issuer?.CN),validFrom:clip(c.valid_from),validTo:clip(c.valid_to),fingerprint256:clip(c.fingerprint256)},remoteAddress:response.remoteAddress,bodyRead:false};
}
export function pinnedHead(target,pin,signal,request=(...args)=>https.request(...args)){
  signal.throwIfAborted();if(!isPublicAddress(pin.address)||net.isIP(pin.address)!==pin.family)throw Error('PUBLIC_DNS_ADDRESS_REJECTED');
  return new Promise((resolve,reject)=>{
    const authority=(pin.family===6?'['+pin.address+']':pin.address)+':443';
    const agent=target.proxyPort?createProxyAgent(target.proxyPort,authority,target.hostname,signal):false;
    const req=request(target.url,{method:'HEAD',port:443,agent,servername:target.hostname,rejectUnauthorized:true,maxHeaderSize:16384,signal,family:pin.family,autoSelectFamily:false,headers:{'user-agent':'RangeDesk/0.2.6 connectivity-check','accept':'*/*','connection':'close'},lookup:(hostname,options,callback)=>{if(hostname!==target.hostname)return callback(Error('PUBLIC_DNS_BINDING_MISMATCH'));callback(null,...(options?.all?[[pin]]:[pin.address,pin.family]));}},res=>{
      try{signal.throwIfAborted();const socket=res.socket,remote=socket.remoteAddress?.replace(/^::ffff:/,'');if(!socket.authorized)throw Error('PUBLIC_TLS_UNVERIFIED');if(!target.proxyPort&&remote!==pin.address&&!(pin.family===6&&net.isIP(remote)===6&&numberIP(remote,6)===numberIP(pin.address,6)))throw Error('PUBLIC_PEER_MISMATCH');if(!Number.isInteger(res.statusCode)||res.statusCode<100||res.statusCode>599)throw Error('PUBLIC_HTTP_INVALID');
        const result=projectPublicResponse({statusCode:res.statusCode,headers:res.headers,authorized:socket.authorized,protocol:socket.getProtocol(),certificate:socket.getPeerCertificate(),remoteAddress:remote},target.url);result.connectionRoute=target.proxyPort?{mode:'local-http-proxy',proxy:'127.0.0.1:'+target.proxyPort,connectTarget:authority}:{mode:'direct',connectTarget:authority};res.destroy();resolve(result);
      }catch(e){res.destroy();reject(e);}
    });req.maxHeadersCount=64;req.on('error',reject);req.end();
  });
}
function errorCode(e,signal){if(signal?.aborted)return signal.reason?.message==='PUBLIC_TIMEOUT'?'PUBLIC_TIMEOUT':'PUBLIC_CANCELLED';const known=['GLOBAL_ENVIRONMENT_BLOCKED','GLOBAL_POLICY_UNAVAILABLE','GLOBAL_TIME_BUDGET','GLOBAL_CALL_BUDGET','GLOBAL_CONCURRENCY','PUBLIC_PROXY_INVALID','PUBLIC_PROXY_CONNECT_FAILED','PUBLIC_DOH_FAILED','PUBLIC_DOH_RESPONSE_INVALID','PUBLIC_DNS_FAILED','PUBLIC_DNS_ADDRESS_REJECTED','PUBLIC_DNS_BINDING_MISMATCH','PUBLIC_TLS_UNVERIFIED','PUBLIC_PEER_MISMATCH','PUBLIC_HTTP_INVALID'];if(known.includes(e.message))return e.message;if(/CERT|TLS|SSL|SELF_SIGNED|UNABLE_TO_VERIFY/.test(e.code || ''))return 'PUBLIC_TLS_FAILED';if(e.code==='HPE_HEADER_OVERFLOW')return 'PUBLIC_HEADERS_TOO_LARGE';return 'PUBLIC_CONNECTION_FAILED';}
export class PublicHistory {
  constructor(directory){this.directory=directory;this.file=join(directory,'public-network-history.json');}
  read(){try{if(fs.statSync(this.file).size>2000000)throw Error();const rows=JSON.parse(fs.readFileSync(this.file,'utf8'));if(!Array.isArray(rows)||rows.length>50||rows.some(r=>!r||r.schemaVersion!==1||r.synthetic!==false||typeof r.id!=='string'))throw Error();return rows;}catch(e){if(e.code==='ENOENT')return [];throw Error('PUBLIC_HISTORY_INVALID');}}
  append(record){const rows=this.read();rows.push(structuredClone(record));fs.mkdirSync(this.directory,{recursive:true});fs.writeFileSync(this.file+'.tmp',JSON.stringify(rows.slice(-50),null,2),{mode:0o600});fs.renameSync(this.file+'.tmp',this.file);}
}
export class PublicNetworkSession {
  constructor({globalPolicy=null,resolve=resolvePublic,head=pinnedHead,persist=()=>{},emit=()=>{},timeoutMs=TIMEOUT}={}){this.globalPolicy=globalPolicy;this.globalTimer=null;this.resolve=resolve;this.head=head;this.persist=persist;this.emit=emit;this.timeoutMs=timeoutMs;this.used=0;this.current=null;this.controller=null;this.revision=0;this.saveError=null;}
  snapshot(){return {revision:this.revision,busy:!!this.controller,limit:LIMIT,used:this.used,remaining:LIMIT-this.used,current:structuredClone(this.current),saveError:this.saveError};}
  publish(){this.revision++;this.emit(this.snapshot());}
  cancel(){this.controller?.abort(Error('PUBLIC_CANCELLED'));}
  checkGlobal(){return this.globalPolicy?.check({environment:'public-diagnostics',elapsedMs:this.current?.startedAt?Date.now()-Date.parse(this.current.startedAt):0}) || {version:null,remainingMs:this.timeoutMs};}
  refreshGlobalPolicy(){if(!this.controller)return;try{const g=this.checkGlobal();clearTimeout(this.globalTimer);if(this.current.startedAt)this.globalTimer=setTimeout(()=>this.cancel(),g.remainingMs);}catch{this.cancel();}}
  async run(input,approve){
    if(this.controller)throw Error('PUBLIC_BUSY');if(this.used>=LIMIT)throw Error('PUBLIC_SESSION_BUDGET');const target=normalizePublicTarget(input);
    const controller=new AbortController();this.controller=controller;const signal=controller.signal;let timer,started;
    this.saveError=null;this.current={schemaVersion:1,id:randomUUID(),synthetic:false,target,status:'awaiting-confirmation',startedAt:null,finishedAt:null,durationMs:null,dns:null,observation:null,errorCode:null,budget:{dnsOperations:0,httpsRequests:0,maxDnsOperations:2,maxHttpsRequests:1,timeoutMs:this.timeoutMs}};this.publish();
    const cancellable=promise=>new Promise((resolve,reject)=>{const abort=()=>reject(signal.reason);signal.addEventListener('abort',abort,{once:true});if(signal.aborted)abort();Promise.resolve(promise).then(resolve,reject).finally(()=>signal.removeEventListener('abort',abort));});
    try{
      const approved=await cancellable(Promise.resolve().then(()=>approve({...target})));
      if(approved!==true){this.current.status='declined';}else{signal.throwIfAborted();this.used++;started=Date.now();this.current.startedAt=new Date(started).toISOString();timer=setTimeout(()=>controller.abort(Error('PUBLIC_TIMEOUT')),this.timeoutMs);
      const gate=this.checkGlobal();this.current.globalPolicyVersion=gate.version;this.refreshGlobalPolicy();this.current.status='resolving';this.current.budget.dnsOperations=2;this.publish();
      const addresses=validateAddresses(await cancellable(Promise.resolve().then(()=>{signal.throwIfAborted();this.checkGlobal();return this.resolve(target.hostname,signal,target.resolver,target.proxyPort);})));signal.throwIfAborted();const pin=addresses[0];this.current.dns={addresses,selected:pin};this.current.status='connecting';this.current.budget.httpsRequests=1;this.publish();
      const observation=await cancellable(Promise.resolve().then(()=>{signal.throwIfAborted();const g=this.checkGlobal();this.current.globalPolicyVersion=g.version;return this.head(target,pin,signal);}));signal.throwIfAborted();this.current.observation=observation;this.current.status='completed';}
    }catch(e){this.current.errorCode=errorCode(e,signal);this.current.status=signal.aborted?'cancelled':'failed';}
    finally{clearTimeout(timer);clearTimeout(this.globalTimer);controller.abort(Error('PUBLIC_FINISHED'));this.current.finishedAt=new Date().toISOString();this.current.durationMs=started?Date.now()-started:0;this.controller=null;try{this.persist(this.current);}catch{this.saveError='PUBLIC_HISTORY_WRITE_FAILED';}this.publish();}
    return this.snapshot();
  }
}
