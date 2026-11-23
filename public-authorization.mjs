import fs from 'node:fs';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {readJson,atomicJson} from './project-policy.mjs';
import {normalizeWebScope} from './web-rehearsal.mjs';
const exact=(v,keys)=>v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===keys.length&&keys.every(k=>Object.hasOwn(v,k));
const ID=/^[0-9a-f-]{36}$/;
export function validateGrant(v){
 if(!exact(v,['url','notBefore','expiresAt','enabled'])||typeof v.enabled!=='boolean'||typeof v.notBefore!=='string'||typeof v.expiresAt!=='string')throw Error('WEB_AUTH_INVALID');
 const start=Date.parse(v.notBefore),end=Date.parse(v.expiresAt);if(!Number.isFinite(start)||!Number.isFinite(end)||end<=start||end-start>31*86400000)throw Error('WEB_AUTH_WINDOW_INVALID');
 const url=normalizeWebScope({url:v.url}).url;return {url,notBefore:new Date(start).toISOString(),expiresAt:new Date(end).toISOString(),enabled:v.enabled};
}
export function validateAuthorizationBinding(b,url){
 if(!exact(b,['projectId','url','issuedVersion'])||!ID.test(b.projectId)||!Number.isInteger(b.issuedVersion)||b.issuedVersion<1||b.url!==normalizeWebScope({url}).url)throw Error('WEB_AUTH_BINDING_INVALID');return structuredClone(b);
}
export class PublicAuthorization {
 constructor({directory,projectExists,write=atomicJson,emit=()=>{},now=Date.now}){
  fs.mkdirSync(directory,{recursive:true});this.path=join(directory,'public-authorization.json');Object.assign(this,{projectExists,write,emit,now});this.pending=null;this.error=null;this.revision=0;
  try{this.data=readJson(this.path,{schemaVersion:1,records:[],audit:[]},s=>{
   if(!exact(s,['schemaVersion','records','audit'])||s.schemaVersion!==1||!Array.isArray(s.records)||s.records.length>50||!Array.isArray(s.audit)||s.audit.length>500)throw Error('INVALID');
   const map=new Map();for(const a of s.audit){if(!a||!ID.test(a.id)||!ID.test(a.projectId)||typeof a.approved!=='boolean'||!Number.isFinite(Date.parse(a.at))||typeof a.reason!=='string'||!a.reason.trim()||a.reason.length>500)throw Error('INVALID');const old=map.get(a.projectId)||null;if(a.baseVersion!==(old?.version||0)||JSON.stringify(a.before)!==JSON.stringify(old?.grant||null)||JSON.stringify(validateGrant(a.after))!==JSON.stringify(a.after))throw Error('INVALID');if(a.approved)map.set(a.projectId,{projectId:a.projectId,version:a.baseVersion+1,grant:a.after});}
   if(JSON.stringify([...map.values()])!==JSON.stringify(s.records))throw Error('INVALID');
  });}catch{this.error='WEB_AUTH_STORE_UNAVAILABLE';this.data={schemaVersion:1,records:[],audit:[]};}
 }
 ready(projectId){if(this.error)throw Error(this.error);if(!ID.test(projectId)||!this.projectExists(projectId))throw Error('WEB_AUTH_PROJECT_REQUIRED');}
 snapshot(){return {...structuredClone(this.data),pending:structuredClone(this.pending),error:this.error,revision:this.revision};}
 publish(){this.revision++;this.emit(this.snapshot());}
 propose(projectId,input,reason){
  this.ready(projectId);if(typeof reason!=='string'||!reason.trim()||reason.length>500)throw Error('WEB_AUTH_REASON_REQUIRED');const after=validateGrant(input),old=this.data.records.find(r=>r.projectId===projectId);if(after.enabled&&Date.parse(after.expiresAt)<=this.now())throw Error('WEB_AUTH_EXPIRED');
  const before=old?.grant||null,diff=Object.keys(after).filter(k=>before?.[k]!==after[k]).map(field=>({field,before:before?.[field]??null,after:after[field]}));if(!diff.length)throw Error('WEB_AUTH_NO_CHANGE');
  this.pending={id:randomUUID(),projectId,baseVersion:old?.version||0,before:structuredClone(before),after,reason:reason.trim(),diff,expires:this.now()+120000};this.publish();return this.snapshot();
 }
 decision(id,yes){
  if(typeof yes!=='boolean')throw Error('BOOLEAN_APPROVAL_REQUIRED');const p=this.pending;if(!p||p.id!==id||p.expires<=this.now())throw Error('WEB_AUTH_APPROVAL_STALE');this.ready(p.projectId);
  const old=this.data.records.find(r=>r.projectId===p.projectId);if((old?.version||0)!==p.baseVersion)throw Error('WEB_AUTH_APPROVAL_STALE');if(yes&&p.after.enabled&&Date.parse(p.after.expiresAt)<=this.now())throw Error('WEB_AUTH_EXPIRED');if(this.data.audit.length>=500)throw Error('WEB_AUTH_AUDIT_LIMIT');
  const next=structuredClone(this.data);if(yes){const current=next.records.find(r=>r.projectId===p.projectId);if(current){current.version++;current.grant=p.after;}else next.records.push({projectId:p.projectId,version:1,grant:p.after});}
  next.audit.push({id:p.id,projectId:p.projectId,baseVersion:p.baseVersion,before:p.before,after:p.after,reason:p.reason,approved:yes,at:new Date(this.now()).toISOString()});
  try{this.write(this.path,next);}catch{throw Error('WEB_AUTH_WRITE_FAILED');}this.data=next;this.pending=null;this.publish();return this.snapshot();
 }
 bind(projectId,url){this.ready(projectId);const record=this.data.records.find(r=>r.projectId===projectId);if(!record)throw Error('WEB_AUTH_REQUIRED');const b={projectId,url:normalizeWebScope({url}).url,issuedVersion:record.version};this.check(b,url);return b;}
 check(binding,url){
  const b=validateAuthorizationBinding(binding,url);this.ready(b.projectId);const r=this.data.records.find(r=>r.projectId===b.projectId);if(!r||r.version<b.issuedVersion)throw Error('WEB_AUTH_REQUIRED');if(r.grant.url!==b.url)throw Error('WEB_AUTH_SCOPE_MISMATCH');if(!r.grant.enabled)throw Error('WEB_AUTH_REVOKED');const now=this.now();if(now<Date.parse(r.grant.notBefore))throw Error('WEB_AUTH_NOT_YET_VALID');if(now>=Date.parse(r.grant.expiresAt))throw Error('WEB_AUTH_EXPIRED');
  return {projectId:b.projectId,url:b.url,version:r.version,expiresAt:r.grant.expiresAt,remainingMs:Date.parse(r.grant.expiresAt)-now};
 }
}
