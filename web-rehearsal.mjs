import https from 'node:https';
import net from 'node:net';
import {randomUUID} from 'node:crypto';
import {normalizePublicTarget,resolvePublic,validateAddresses} from './public-network.mjs';
import {createProxyAgent} from './public-proxy.mjs';

// Environment adapters are created in the main process, never accepted over IPC.
export function normalizeWebScope(input) {
  const allowed=['url','resolver','proxyPort'];
  if(!input||Array.isArray(input)||Object.keys(input).some(k=>!allowed.includes(k))||typeof input.url!=='string'||input.url.length>2048||/[\s\\]/.test(input.url))throw Error('WEB_SCOPE_INVALID');
  let url;try{url=new URL(input.url);}catch{throw Error('WEB_SCOPE_INVALID');}
  if(url.protocol!=='https:'||url.username||url.password||url.search||url.hash||url.port||/%(?:2f|5c|00|0a|0d)/i.test(url.pathname))throw Error('WEB_SCOPE_INVALID');
  const base=normalizePublicTarget({target:url.origin,resolver:input.resolver,proxyPort:input.proxyPort});
  return {...base,url:url.href};
}

export function webGet(scope,pin,origin,signal,request=(...args)=>https.request(...args)) {
  signal.throwIfAborted();validateAddresses([pin]);
  return new Promise((resolve,reject)=>{
    const authority=(pin.family===6?'['+pin.address+']':pin.address)+':443';
    const headers={'user-agent':'RangeDesk/0.2.7 Web-rehearsal','accept':'*/*','connection':'close'};
    if(origin)headers.origin=origin;
    const req=request(scope.url,{method:'GET',port:443,servername:scope.hostname,rejectUnauthorized:true,signal,maxHeaderSize:16384,
      agent:scope.proxyPort?createProxyAgent(scope.proxyPort,authority,scope.hostname,signal):false,
      headers,family:pin.family,autoSelectFamily:false,lookup:(host,options,callback)=>{
        if(host!==scope.hostname)return callback(Error('WEB_DNS_BINDING_MISMATCH'));
        callback(null,...(options?.all?[[pin]]:[pin.address,pin.family]));
      }},res=>{
        try {
          signal.throwIfAborted();const socket=res.socket,remote=socket.remoteAddress?.replace(/^::ffff:/,'');
          if(!socket.authorized)throw Error('WEB_TLS_UNVERIFIED');
          const canonical=ip=>net.isIP(ip)===6?new URL('https://['+ip+']/').hostname:ip;
          if(!scope.proxyPort&&canonical(remote)!==canonical(pin.address))throw Error('WEB_PEER_MISMATCH');
          if(!Number.isInteger(res.statusCode)||res.statusCode<100||res.statusCode>599)throw Error('WEB_HTTP_INVALID');
          const selected={};
          for(const key of ['access-control-allow-origin','access-control-allow-credentials','vary','content-type'])
            if(typeof res.headers[key]==='string')selected[key]=res.headers[key].slice(0,1024);
          resolve({statusCode:res.statusCode,headers:selected,tlsVerified:true,bodyRead:false,redirectFollowed:false,
            connectTarget:authority,route:scope.proxyPort?'local-http-proxy':'direct'});
        }catch(e){reject(e);}finally{res.destroy();}
      });
    req.maxHeadersCount=64;req.on('error',reject);req.end();
  });
}

const requirements={health:['health'],metadata:['health','metadata'],proof:['health','metadata','proof']};
export class WebDriver {
  constructor(input,{resolve=resolvePublic,get=webGet}={}) {
    this.scope=normalizeWebScope(input);this.resolve=resolve;this.get=get;
    this.environment='public-web';this.label='公网 Web 回归：基线 → 跨域请求 → 证据比较（不是漏洞利用成功证明）';this.reset();
  }
  reset(){this.pin=null;this.origin='https://rd-'+randomUUID()+'.invalid';this.responses={};}
  describe(name){return name==='proof'?{operation:'compare-evidence',networkRequest:false}:{method:'GET',url:this.scope.url,...(name==='metadata'?{origin:this.origin}:{})};}
  validateInput(input){if(input.target!==this.scope.url)throw Error('WEB_SCOPE_MISMATCH');if(!['auto','health-first',undefined].includes(input.scheduleMode)&&!(input.plan&&input.scheduleMode==='plan'))throw Error('WEB_SERIAL_REQUIRED');}
  project(name,body){const out={synthetic:false};for(const key of ['responseReceived','statusCode','tlsVerified','bodyRead','redirectFollowed','connectTarget','route','origin','headers','compared','verdict','confirmedVulnerability'])if(Object.hasOwn(body,key))out[key]=structuredClone(body[key]);return out;}
  async execute(name,signal){
    signal.throwIfAborted();this.authorize?.();
    if(!Object.hasOwn(requirements,name))throw Error('UNREGISTERED_TOOL');
    if(name==='proof') {
      const base=this.responses.health,probe=this.responses.metadata;
      if(!base||!probe)throw Error('WEB_EVIDENCE_REQUIRED');
      const comparable=base.statusCode>=200&&base.statusCode<300&&probe.statusCode===base.statusCode;
      const reflected=probe.headers['access-control-allow-origin']===this.origin;
      const credentials=probe.headers['access-control-allow-credentials']==='true';
      return {synthetic:false,compared:true,verdict:!comparable?'inconclusive':reflected&&credentials?'credentialed-origin-reflection-observed':reflected?'origin-reflection-observed':'not-observed',confirmedVulnerability:false};
    }
    if(name==='metadata'&&!this.responses.health)throw Error('WEB_BASELINE_REQUIRED');
    if(!this.pin){const rows=await this.resolve(this.scope.hostname,signal,this.scope.resolver,this.scope.proxyPort);signal.throwIfAborted();this.pin=validateAddresses(rows)[0];}
    this.authorize?.();
    const result=await this.get(this.scope,this.pin,name==='metadata'?this.origin:null,signal);
    signal.throwIfAborted();if(result.tlsVerified!==true||!Number.isInteger(result.statusCode))throw Error('WEB_RESPONSE_INVALID');
    this.responses[name]=structuredClone(result);
    return this.project(name,{...result,synthetic:false,responseReceived:true,...(name==='metadata'?{origin:this.origin}:{})});
  }
  acceptance(objective,receipts,{instanceId,taskId}) {
    const checks=(requirements[objective]||[]).map(tool=>{
      const receipt=[...receipts].reverse().find(r=>r.tool===tool&&r.instanceId===instanceId&&r.taskId===taskId&&r.status==='verified');
      const field=tool==='proof'?'compared':'responseReceived',actual=receipt?.evidence?.[field]??null;
      return {tool,field,expected:true,actual,passed:actual===true&&receipt.evidence.synthetic===false,receiptId:receipt?.id||null};
    });
    const proof=[...receipts].reverse().find(r=>r.tool==='proof'&&r.instanceId===instanceId&&r.taskId===taskId&&r.status==='verified');
    return {catalogVersion:2,objective,met:checks.length>0&&checks.every(c=>c.passed),checks,verdict:proof?.evidence?.verdict||'not-evaluated',confirmedVulnerability:false,meaning:'met 表示所选测试步骤完成，不表示业务系统已被攻破。'};
  }
}
