import https from 'node:https';
import {redactCampaignData} from './campaign-redact.mjs';
import net from 'node:net';
import {normalizeWebScope} from './web-rehearsal.mjs';
import {resolvePublic,validateAddresses} from './public-network.mjs';
import {createProxyAgent} from './public-proxy.mjs';
import {validateCampaignBinding} from './campaign-authorization.mjs';
const MAX_BODY=65536;
const selectedHeaders=['content-type','cache-control','www-authenticate','access-control-allow-origin','access-control-allow-credentials','vary'];
export function campaignRequest(scope,pin,action,secret,auth,signal,secrets=[],request=(...args)=>https.request(...args)){
 signal.throwIfAborted();validateAddresses([pin]);
 return new Promise((resolve,reject)=>{
  let settled=false;const fail=e=>{if(!settled){settled=true;reject(e);}};
  const authority=(pin.family===6?'['+pin.address+']':pin.address)+':443',headers={'user-agent':'RangeDesk/0.3.0 adaptive-campaign','accept':'application/json, text/plain','connection':'close'};
  if(action.body!==null){headers['content-type']='application/json';headers['content-length']=Buffer.byteLength(action.body);}
  if(secret){if(auth==='bearer')headers.authorization='Bearer '+secret;else headers.cookie='session='+secret;}
  let req;try{req=request(scope.url,{method:action.method,port:443,servername:scope.hostname,rejectUnauthorized:true,signal,maxHeaderSize:16384,agent:scope.proxyPort?createProxyAgent(scope.proxyPort,authority,scope.hostname,signal):false,headers,family:pin.family,autoSelectFamily:false,lookup:(host,options,callback)=>{if(host!==scope.hostname)return callback(Error('CAMPAIGN_DNS_BINDING_MISMATCH'));callback(null,...(options?.all?[[pin]]:[pin.address,pin.family]));}},res=>{
   const chunks=[];let size=0;
   try{
    signal.throwIfAborted();const socket=res.socket,remote=socket.remoteAddress?.replace(/^::ffff:/,'');if(!socket.authorized)throw Error('CAMPAIGN_TLS_UNVERIFIED');
    const canonical=ip=>net.isIP(ip)===6?new URL('https://['+ip+']/').hostname:ip;if(!scope.proxyPort&&canonical(remote)!==canonical(pin.address))throw Error('CAMPAIGN_PEER_MISMATCH');
    if(!Number.isInteger(res.statusCode)||res.statusCode<100||res.statusCode>599)throw Error('CAMPAIGN_HTTP_INVALID');const type=res.headers['content-type']||'';if(type&&!/^(?:application\/(?:[a-z0-9.+-]*\+)?json|text\/(?:plain|html|xml))\b/i.test(type))throw Error('CAMPAIGN_CONTENT_TYPE_BLOCKED');
    res.on('data',chunk=>{if(settled)return;size+=chunk.length;if(size>MAX_BODY){res.destroy();fail(Error('CAMPAIGN_RESPONSE_TOO_LARGE'));}else chunks.push(chunk);});
    res.on('error',fail);res.on('aborted',()=>fail(Error('CAMPAIGN_RESPONSE_ABORTED')));res.on('end',()=>{if(settled)return;try{signal.throwIfAborted();const bodyText=redactCampaignData(Buffer.concat(chunks).toString('utf8'),secrets);const headers={};for(const key of selectedHeaders)if(typeof res.headers[key]==='string')headers[key]=redactCampaignData(res.headers[key],secrets).slice(0,1024);settled=true;resolve(redactCampaignData({synthetic:false,responseReceived:true,statusCode:res.statusCode,headers,bodyText:bodyText.slice(0,16384),bodyBytes:size,tlsVerified:true,redirectFollowed:false,connectTarget:authority,route:scope.proxyPort?'local-http-proxy':'direct'},secrets));}catch(e){fail(e);}});
   }catch(e){res.destroy();fail(e);}
  });}catch(e){fail(e);return;}
  req.maxHeadersCount=64;req.on('error',fail);req.end(action.body===null?undefined:action.body);
 });
}
export class CampaignTransport{
 constructor({binding,connection={resolver:'alidns',proxyPort:null},credentials=new Map(),resolve=resolvePublic,request=(...args)=>https.request(...args)}){
  this.binding=validateCampaignBinding(binding);if(!connection||!['system','doh','alidns'].includes(connection.resolver??'alidns')||(connection.proxyPort??null)!==null&&(!Number.isInteger(connection.proxyPort)||connection.proxyPort<1||connection.proxyPort>65535))throw Error('CAMPAIGN_CONNECTION_INVALID');this.connection={resolver:connection.resolver??'alidns',proxyPort:connection.proxyPort??null};this.credentials=credentials;this.resolve=resolve;this.request=request;this.pins=new Map();this.authorize=null;
 }
 redact(value){return redactCampaignData(value,[...this.credentials.values(),...(this.sensitiveValues||[])]);}
 secret(accountId){if(accountId===null)return null;const value=this.credentials.get(accountId);if(typeof value!=='string'||!value||value.length>8192||/[\r\n]/.test(value))throw Error('CAMPAIGN_CREDENTIAL_REQUIRED');return value;}
 async execute(action,signal){
  signal.throwIfAborted();this.authorize?.();const scope=normalizeWebScope({url:action.url,...this.connection});let pin=this.pins.get(scope.hostname);
  if(!pin){const rows=await this.resolve(scope.hostname,signal,scope.resolver,scope.proxyPort);signal.throwIfAborted();this.authorize?.();pin=validateAddresses(rows)[0];this.pins.set(scope.hostname,pin);}
  const account=action.accountId===null?null:this.binding.grant.accounts.find(a=>a.id===action.accountId);if(action.accountId!==null&&!account)throw Error('CAMPAIGN_ACCOUNT_SCOPE_INVALID');const secret=this.secret(action.accountId),secrets=[...this.credentials.values(),...(this.sensitiveValues||[])];this.authorize?.();
  const result=await campaignRequest(scope,pin,action,secret,account?.auth,signal,secrets,this.request);signal.throwIfAborted();this.authorize?.();return result;
 }
}
