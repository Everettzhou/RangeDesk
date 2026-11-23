import fs from 'node:fs';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {readJson,atomicJson} from './project-policy.mjs';
const ID=/^[0-9a-f-]{36}$/;
const exact=(v,keys)=>v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===keys.length&&keys.every(k=>Object.hasOwn(v,k));
export const DEFAULT_PUBLIC_CRITERIA=Object.freeze({expectedStatus:null,expectedCors:'any'});
export function validatePublicCriteria(v){
 if(!exact(v,['expectedStatus','expectedCors'])||v.expectedStatus!==null&&(!Number.isInteger(v.expectedStatus)||v.expectedStatus<100||v.expectedStatus>599)||!['any','not-observed','origin-reflection-observed','credentialed-origin-reflection-observed'].includes(v.expectedCors))throw Error('WEB_CRITERIA_INVALID');
 return {expectedStatus:v.expectedStatus,expectedCors:v.expectedCors};
}
export function validateFrozenCriteria(v,objective){
 if(!exact(v,['schemaVersion','projectId','version','objective','settings'])||v.schemaVersion!==1||!ID.test(v.projectId)||!Number.isInteger(v.version)||v.version<0||!['health','metadata','proof'].includes(objective)||v.objective!==objective)throw Error('WEB_CRITERIA_BINDING_INVALID');
 const settings=validatePublicCriteria(v.settings);if(settings.expectedCors!=='any'&&objective!=='proof')throw Error('WEB_CRITERIA_PROOF_REQUIRED');if(v.version===0&&JSON.stringify(settings)!==JSON.stringify(DEFAULT_PUBLIC_CRITERIA))throw Error('WEB_CRITERIA_BINDING_INVALID');
 return {schemaVersion:1,projectId:v.projectId,version:v.version,objective,settings};
}
export function evaluatePublicCriteria(base,binding,receipts,{instanceId,taskId}){
 if(!binding)return base;const b=validateFrozenCriteria(binding,base.objective),checks=[];
 const latest=tool=>[...receipts].reverse().find(r=>r.taskId===taskId&&r.instanceId===instanceId&&r.tool===tool&&r.status==='verified'&&r.evidence?.synthetic===false);
 if(b.settings.expectedStatus!==null)for(const tool of (b.objective==='health'?['health']:['health','metadata'])){const r=latest(tool),actual=r?.evidence?.statusCode??null;checks.push({validator:'http-status',tool,expected:b.settings.expectedStatus,actual,passed:actual===b.settings.expectedStatus,receiptId:r?.id||null});}
 if(b.settings.expectedCors!=='any'){const r=latest('proof'),actual=r?.evidence?.verdict??null;checks.push({validator:'cors-observation',tool:'proof',expected:b.settings.expectedCors,actual,passed:actual===b.settings.expectedCors,receiptId:r?.id||null});}
 return {...base,observationsComplete:base.met,met:base.met&&checks.every(c=>c.passed),phaseCriteria:b,criteriaChecks:checks,confirmedVulnerability:false,meaning:'met 仅表示原目录及冻结的项目观察条件均满足，不代表漏洞确认或利用成功。'};
}
export class PublicCriteria {
 constructor({directory,projectExists,write=atomicJson,emit=()=>{},now=Date.now}){
  fs.mkdirSync(directory,{recursive:true});this.path=join(directory,'public-criteria.json');Object.assign(this,{projectExists,write,emit,now});this.pending=null;this.error=null;this.revision=0;
  try{this.data=readJson(this.path,{schemaVersion:1,records:[],audit:[]},s=>{
   if(!exact(s,['schemaVersion','records','audit'])||s.schemaVersion!==1||!Array.isArray(s.records)||s.records.length>50||!Array.isArray(s.audit)||s.audit.length>500)throw Error('INVALID');const map=new Map();
   for(const a of s.audit){if(!a||!ID.test(a.id)||!ID.test(a.projectId)||typeof a.approved!=='boolean'||!Number.isFinite(Date.parse(a.at))||typeof a.reason!=='string'||!a.reason.trim()||a.reason.length>500)throw Error('INVALID');const old=map.get(a.projectId);if(a.baseVersion!==(old?.version||0)||JSON.stringify(a.before)!==JSON.stringify(old?.settings||DEFAULT_PUBLIC_CRITERIA)||JSON.stringify(validatePublicCriteria(a.after))!==JSON.stringify(a.after))throw Error('INVALID');if(a.approved)map.set(a.projectId,{projectId:a.projectId,version:a.baseVersion+1,settings:a.after});}
   if(JSON.stringify([...map.values()])!==JSON.stringify(s.records))throw Error('INVALID');
  });}catch{this.error='WEB_CRITERIA_STORE_UNAVAILABLE';this.data={schemaVersion:1,records:[],audit:[]};}
 }
 ready(projectId){if(this.error)throw Error(this.error);if(!ID.test(projectId)||!this.projectExists(projectId))throw Error('WEB_CRITERIA_PROJECT_REQUIRED');}
 snapshot(){return {...structuredClone(this.data),pending:structuredClone(this.pending),error:this.error,revision:this.revision};}
 publish(){this.revision++;this.emit(this.snapshot());}
 propose(projectId,input,reason){
  this.ready(projectId);if(typeof reason!=='string'||!reason.trim()||reason.length>500)throw Error('WEB_CRITERIA_REASON_REQUIRED');const after=validatePublicCriteria(input),old=this.data.records.find(r=>r.projectId===projectId),before=old?.settings||DEFAULT_PUBLIC_CRITERIA,diff=Object.keys(after).filter(k=>before[k]!==after[k]).map(field=>({field,before:before[field],after:after[field]}));if(!diff.length)throw Error('WEB_CRITERIA_NO_CHANGE');
  this.pending={id:randomUUID(),projectId,baseVersion:old?.version||0,before:structuredClone(before),after,reason:reason.trim(),diff,expires:this.now()+120000};this.publish();return this.snapshot();
 }
 decision(id,yes){
  if(typeof yes!=='boolean')throw Error('BOOLEAN_APPROVAL_REQUIRED');const p=this.pending;if(!p||p.id!==id||p.expires<=this.now())throw Error('WEB_CRITERIA_APPROVAL_STALE');this.ready(p.projectId);const old=this.data.records.find(r=>r.projectId===p.projectId);if((old?.version||0)!==p.baseVersion)throw Error('WEB_CRITERIA_APPROVAL_STALE');if(this.data.audit.length>=500)throw Error('WEB_CRITERIA_AUDIT_LIMIT');const next=structuredClone(this.data);
  if(yes){const c=next.records.find(r=>r.projectId===p.projectId);if(c){c.version++;c.settings=p.after;}else next.records.push({projectId:p.projectId,version:1,settings:p.after});}
  next.audit.push({id:p.id,projectId:p.projectId,baseVersion:p.baseVersion,before:p.before,after:p.after,reason:p.reason,approved:yes,at:new Date(this.now()).toISOString()});try{this.write(this.path,next);}catch{throw Error('WEB_CRITERIA_WRITE_FAILED');}this.data=next;this.pending=null;this.publish();return this.snapshot();
 }
 freeze(projectId,objective){this.ready(projectId);const r=this.data.records.find(r=>r.projectId===projectId);return validateFrozenCriteria({schemaVersion:1,projectId,version:r?.version||0,objective,settings:r?.settings||DEFAULT_PUBLIC_CRITERIA},objective);}
 historical(binding,projectId,objective){
  this.ready(projectId);const b=validateFrozenCriteria(binding,objective);if(b.projectId!==projectId)throw Error('WEB_CRITERIA_PROJECT_MISMATCH');
  if(b.version>0){const row=this.data.audit.find(a=>a.projectId===projectId&&a.approved&&a.baseVersion+1===b.version);if(!row||JSON.stringify(row.after)!==JSON.stringify(b.settings))throw Error('WEB_CRITERIA_HISTORY_MISMATCH');}return b;
 }
 restore(record,projectId){
  if(record.criteriaSchemaVersion!==undefined&&record.criteriaSchemaVersion!==1)throw Error('WEB_CRITERIA_SCHEMA_UNSUPPORTED');
  if(record.criteriaBinding)return this.historical(record.criteriaBinding,projectId,record.objective);
  if(record.criteriaSchemaVersion===1||record.receipts?.some(r=>r.criteriaBinding))throw Error('WEB_CRITERIA_BINDING_MISSING');
  // Pre-0.2.15 tasks used only catalog completion. Never silently apply today's settings.
  return this.historical({schemaVersion:1,projectId,version:0,objective:record.objective,settings:DEFAULT_PUBLIC_CRITERIA},projectId,record.objective);
 }
}
