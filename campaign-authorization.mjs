import fs from 'node:fs';
import {join} from 'node:path';
import {randomUUID,createHash} from 'node:crypto';
import {readJson,atomicJson} from './project-policy.mjs';
import {normalizeWebScope} from './web-rehearsal.mjs';
const ID=/^[0-9a-f-]{36}$/,ALIAS=/^[a-z][a-z0-9-]{0,39}$/;
const exact=(v,keys)=>v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===keys.length&&keys.every(k=>Object.hasOwn(v,k));
const unique=(rows,key)=>new Set(rows.map(x=>x[key])).size===rows.length;
function jsonValue(v,depth=0){
 if(v===null||typeof v==='boolean'||typeof v==='number'&&Number.isFinite(v))return;
 if(typeof v==='string'){if(v.length>1000)throw Error('CAMPAIGN_BODY_INVALID');return;}
 if(depth>5||!v||typeof v!=='object')throw Error('CAMPAIGN_BODY_INVALID');
 if(Array.isArray(v)){if(v.length>30)throw Error('CAMPAIGN_BODY_INVALID');for(const x of v)jsonValue(x,depth+1);return;}
 if(Object.keys(v).length>30||Object.keys(v).some(k=>['__proto__','prototype','constructor'].includes(k)))throw Error('CAMPAIGN_BODY_INVALID');
 for(const x of Object.values(v))jsonValue(x,depth+1);
}
function body(v,required){
 if(v===null&&!required)return null;if(!v||typeof v!=='object'||Array.isArray(v)||Buffer.byteLength(JSON.stringify(v))>4000)throw Error('CAMPAIGN_BODY_INVALID');
 jsonValue(v);if(required&&!JSON.stringify(v).includes('{{canary}}'))throw Error('CAMPAIGN_CANARY_REQUIRED');return structuredClone(v);
}
export function validateCampaignGrant(v){
 if(!exact(v,['enabled','notBefore','expiresAt','assets','accounts','actions','limits'])||typeof v.enabled!=='boolean'||typeof v.notBefore!=='string'||typeof v.expiresAt!=='string')throw Error('CAMPAIGN_AUTH_INVALID');
 const start=Date.parse(v.notBefore),end=Date.parse(v.expiresAt);if(!Number.isFinite(start)||!Number.isFinite(end)||end<=start||end-start>31*86400000)throw Error('CAMPAIGN_AUTH_WINDOW_INVALID');
 if(!Array.isArray(v.assets)||v.assets.length<1||v.assets.length>8||!unique(v.assets,'id'))throw Error('CAMPAIGN_ASSETS_INVALID');
 const assets=v.assets.map(a=>{if(!exact(a,['id','url'])||!ALIAS.test(a.id))throw Error('CAMPAIGN_ASSETS_INVALID');return {id:a.id,url:normalizeWebScope({url:a.url}).url};}),assetIds=new Set(assets.map(a=>a.id));
 if(!Array.isArray(v.accounts)||v.accounts.length>4||!unique(v.accounts,'id'))throw Error('CAMPAIGN_ACCOUNTS_INVALID');
 const accounts=v.accounts.map(a=>{if(!exact(a,['id','auth','assetIds'])||!ALIAS.test(a.id)||!['bearer','cookie'].includes(a.auth)||!Array.isArray(a.assetIds)||!a.assetIds.length||a.assetIds.length>assets.length||new Set(a.assetIds).size!==a.assetIds.length||a.assetIds.some(id=>!assetIds.has(id)))throw Error('CAMPAIGN_ACCOUNTS_INVALID');return {id:a.id,auth:a.auth,assetIds:[...a.assetIds].sort()};}),accountMap=new Map(accounts.map(a=>[a.id,a]));
 if(!Array.isArray(v.actions)||v.actions.length<1||v.actions.length>20||!unique(v.actions,'id'))throw Error('CAMPAIGN_ACTIONS_INVALID');
 const actions=v.actions.map(a=>{
  if(!exact(a,['id','assetId','accountId','method','expected','impact','bodyTemplate','readbackAssetId','recovery'])||!ALIAS.test(a.id)||!assetIds.has(a.assetId)||a.accountId!==null&&!accountMap.has(a.accountId)||!['allow','deny','unknown'].includes(a.expected)||!['low','high'].includes(a.impact))throw Error('CAMPAIGN_ACTIONS_INVALID');
  if(a.impact==='low'){
   if(a.method!=='GET'||a.bodyTemplate!==null||a.readbackAssetId!==null||a.recovery!==null)throw Error('CAMPAIGN_LOW_IMPACT_INVALID');
  }else{
   if(!['POST','PUT','PATCH'].includes(a.method)||typeof a.readbackAssetId!=='string'||!assetIds.has(a.readbackAssetId))throw Error('CAMPAIGN_HIGH_IMPACT_INVALID');
   if(a.recovery!==null&&(!exact(a.recovery,['assetId','method','bodyTemplate'])||!assetIds.has(a.recovery.assetId)||!['POST','PUT','PATCH','DELETE'].includes(a.recovery.method)))throw Error('CAMPAIGN_RECOVERY_INVALID');
  }
  const needed=[a.assetId,a.readbackAssetId,a.recovery?.assetId].filter(Boolean);if(a.accountId&&needed.some(id=>!accountMap.get(a.accountId).assetIds.includes(id)))throw Error('CAMPAIGN_ACCOUNT_SCOPE_INVALID');
  return {id:a.id,assetId:a.assetId,accountId:a.accountId,method:a.method,expected:a.expected,impact:a.impact,bodyTemplate:body(a.bodyTemplate,a.impact==='high'),readbackAssetId:a.readbackAssetId,recovery:a.recovery?{assetId:a.recovery.assetId,method:a.recovery.method,bodyTemplate:body(a.recovery.bodyTemplate,false)}:null};
 });
 if(!exact(v.limits,['maxRequests','maxDurationMs','maxModelRequests','maxHighImpact'])||!Number.isInteger(v.limits.maxRequests)||v.limits.maxRequests<1||v.limits.maxRequests>20||!Number.isInteger(v.limits.maxDurationMs)||v.limits.maxDurationMs<100||v.limits.maxDurationMs>60000||!Number.isInteger(v.limits.maxModelRequests)||v.limits.maxModelRequests<1||v.limits.maxModelRequests>5||!Number.isInteger(v.limits.maxHighImpact)||v.limits.maxHighImpact<0||v.limits.maxHighImpact>5)throw Error('CAMPAIGN_LIMITS_INVALID');
 return {enabled:v.enabled,notBefore:new Date(start).toISOString(),expiresAt:new Date(end).toISOString(),assets,accounts,actions,limits:{...v.limits}};
}
const semantic=g=>createHash('sha256').update(JSON.stringify({assets:g.assets,accounts:g.accounts,actions:g.actions,limits:g.limits})).digest('hex');
export function validateCampaignBinding(v){
 if(!exact(v,['projectId','issuedVersion','fingerprint','grant'])||!ID.test(v.projectId)||!Number.isInteger(v.issuedVersion)||v.issuedVersion<1||typeof v.fingerprint!=='string')throw Error('CAMPAIGN_BINDING_INVALID');
 const grant=validateCampaignGrant(v.grant);if(semantic(grant)!==v.fingerprint)throw Error('CAMPAIGN_BINDING_INVALID');return {projectId:v.projectId,issuedVersion:v.issuedVersion,fingerprint:v.fingerprint,grant};
}
export class CampaignAuthorization{
 constructor({directory,projectExists,write=atomicJson,emit=()=>{},now=Date.now}){
  fs.mkdirSync(directory,{recursive:true});this.path=join(directory,'campaign-authorization.json');Object.assign(this,{projectExists,write,emit,now});this.pending=null;this.error=null;this.revision=0;
  try{this.data=readJson(this.path,{schemaVersion:1,records:[],audit:[]},s=>{
   if(!exact(s,['schemaVersion','records','audit'])||s.schemaVersion!==1||!Array.isArray(s.records)||s.records.length>50||!Array.isArray(s.audit)||s.audit.length>500)throw Error('INVALID');const map=new Map();
   for(const a of s.audit){if(!exact(a,['id','projectId','baseVersion','before','after','reason','approved','at'])||!ID.test(a.id)||!ID.test(a.projectId)||typeof a.approved!=='boolean'||!Number.isFinite(Date.parse(a.at))||typeof a.reason!=='string'||!a.reason.trim()||a.reason.length>500)throw Error('INVALID');const old=map.get(a.projectId)||null,before=a.before===null?null:validateCampaignGrant(a.before),after=validateCampaignGrant(a.after);if(a.baseVersion!==(old?.version||0)||JSON.stringify(before)!==JSON.stringify(old?.grant||null)||JSON.stringify(after)!==JSON.stringify(a.after))throw Error('INVALID');if(a.approved)map.set(a.projectId,{projectId:a.projectId,version:a.baseVersion+1,grant:a.after});}
   if(JSON.stringify([...map.values()])!==JSON.stringify(s.records))throw Error('INVALID');
  });}catch{this.error='CAMPAIGN_AUTH_STORE_UNAVAILABLE';this.data={schemaVersion:1,records:[],audit:[]};}
 }
 ready(id){if(this.error)throw Error(this.error);if(!ID.test(id)||!this.projectExists(id))throw Error('CAMPAIGN_PROJECT_REQUIRED');}
 snapshot(){return {...structuredClone(this.data),pending:structuredClone(this.pending),error:this.error,revision:this.revision};}
 publish(){this.revision++;this.emit(this.snapshot());}
 propose(projectId,input,reason){
  this.ready(projectId);if(typeof reason!=='string'||!reason.trim()||reason.length>500)throw Error('CAMPAIGN_REASON_REQUIRED');const after=validateCampaignGrant(input),old=this.data.records.find(r=>r.projectId===projectId);if(after.enabled&&Date.parse(after.expiresAt)<=this.now())throw Error('CAMPAIGN_AUTH_EXPIRED');
  const before=old?.grant||null,diff=Object.keys(after).filter(k=>JSON.stringify(before?.[k]??null)!==JSON.stringify(after[k])).map(field=>({field,before:before?.[field]??null,after:after[field]}));if(!diff.length)throw Error('CAMPAIGN_NO_CHANGE');
  this.pending={id:randomUUID(),projectId,baseVersion:old?.version||0,before:structuredClone(before),after,reason:reason.trim(),diff,expires:this.now()+120000};this.publish();return this.snapshot();
 }
 decision(id,yes){
  if(typeof yes!=='boolean')throw Error('BOOLEAN_APPROVAL_REQUIRED');const p=this.pending;if(!p||p.id!==id||p.expires<=this.now())throw Error('CAMPAIGN_APPROVAL_STALE');this.ready(p.projectId);const old=this.data.records.find(r=>r.projectId===p.projectId);if((old?.version||0)!==p.baseVersion)throw Error('CAMPAIGN_APPROVAL_STALE');if(yes&&p.after.enabled&&Date.parse(p.after.expiresAt)<=this.now())throw Error('CAMPAIGN_AUTH_EXPIRED');if(this.data.audit.length>=500)throw Error('CAMPAIGN_AUDIT_LIMIT');
  const next=structuredClone(this.data);if(yes){const current=next.records.find(r=>r.projectId===p.projectId);if(current){current.version++;current.grant=p.after;}else next.records.push({projectId:p.projectId,version:1,grant:p.after});}
  next.audit.push({id:p.id,projectId:p.projectId,baseVersion:p.baseVersion,before:p.before,after:p.after,reason:p.reason,approved:yes,at:new Date(this.now()).toISOString()});try{this.write(this.path,next);}catch{throw Error('CAMPAIGN_AUTH_WRITE_FAILED');}this.data=next;this.pending=null;this.publish();return this.snapshot();
 }
 freeze(projectId){
  this.ready(projectId);const r=this.data.records.find(r=>r.projectId===projectId);if(!r)throw Error('CAMPAIGN_AUTH_REQUIRED');const grant=validateCampaignGrant(r.grant),binding={projectId,issuedVersion:r.version,fingerprint:semantic(grant),grant};this.check(binding);return binding;
 }
 check(value){
  const b=validateCampaignBinding(value);this.ready(b.projectId);const r=this.data.records.find(x=>x.projectId===b.projectId);if(!r||r.version<b.issuedVersion)throw Error('CAMPAIGN_AUTH_REQUIRED');const current=validateCampaignGrant(r.grant);if(semantic(current)!==b.fingerprint)throw Error('CAMPAIGN_AUTH_SCOPE_CHANGED');if(!current.enabled)throw Error('CAMPAIGN_AUTH_REVOKED');const now=this.now();if(now<Date.parse(current.notBefore))throw Error('CAMPAIGN_AUTH_NOT_YET_VALID');if(now>=Date.parse(current.expiresAt))throw Error('CAMPAIGN_AUTH_EXPIRED');
  return {projectId:b.projectId,version:r.version,expiresAt:current.expiresAt,remainingMs:Date.parse(current.expiresAt)-now};
 }
}
