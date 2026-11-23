import fs from 'node:fs';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {atomicJson} from './project-policy.mjs';
const ID=/^[0-9a-f-]{36}$/;
const statuses=['queued','dispatching','finished','interrupted','cancelled'];
const fields=['id','taskId','projectId','sessionId','originStageId','text','objectiveContext','status','stageId','createdAt','updatedAt','result','errorCode'];
export class CampaignQueue {
 constructor(directory,{write=atomicJson}={}){
  this.file=join(directory,'campaign-instructions.json');this.write=write;this.error=null;this.data={schemaVersion:1,items:[]};
  try{if(fs.existsSync(this.file)){if(fs.statSync(this.file).size>1000000)throw Error();this.data=this.validate(JSON.parse(fs.readFileSync(this.file,'utf8')));}
   // A crash is not permission to retry a possibly dispatched instruction.
   if(this.data.items.some(r=>r.status==='dispatching'))this.commit(d=>{for(const r of d.items)if(r.status==='dispatching'){r.status='interrupted';r.errorCode='CAMPAIGN_QUEUE_RESTART_REVIEW_REQUIRED';r.updatedAt=new Date().toISOString();}});
  }catch{this.error='CAMPAIGN_QUEUE_STORE_UNAVAILABLE';}
 }
 validate(d){
  if(!d||d.schemaVersion!==1||Object.keys(d).length!==2||!Array.isArray(d.items)||d.items.length>200||new Set(d.items.map(r=>r?.id)).size!==d.items.length)throw Error('CAMPAIGN_QUEUE_INVALID');
  for(const r of d.items){
   if(!r||Object.keys(r).length!==fields.length||fields.some(k=>!Object.hasOwn(r,k))||['id','taskId','projectId','sessionId','originStageId'].some(k=>!ID.test(r[k]))||!statuses.includes(r.status)||typeof r.text!=='string'||!r.text.trim()||r.text.length>500||r.stageId!==null&&!ID.test(r.stageId)||!Number.isFinite(Date.parse(r.createdAt))||!Number.isFinite(Date.parse(r.updatedAt))||r.errorCode!==null&&!(typeof r.errorCode==='string'&&/^[A-Z][A-Z_0-9]+$/.test(r.errorCode)))throw Error('CAMPAIGN_QUEUE_INVALID');
   if(!r.objectiveContext||r.objectiveContext.goal!==r.text||r.objectiveContext.projectId!==r.projectId||!/^[a-f0-9]{64}$/.test(r.objectiveContext.fingerprint))throw Error('CAMPAIGN_QUEUE_INVALID');
   if(['dispatching','finished','interrupted'].includes(r.status)&&!ID.test(r.stageId))throw Error('CAMPAIGN_QUEUE_INVALID');
   if(r.result!==null&&(!r.result||Object.keys(r.result).length!==3||typeof r.result.status!=='string'||r.result.taskId!==r.taskId||r.result.stageId!==r.stageId))throw Error('CAMPAIGN_QUEUE_INVALID');
  }return d;
 }
 commit(fn){if(this.error)throw Error(this.error);const next=structuredClone(this.data);fn(next);this.validate(next);if(Buffer.byteLength(JSON.stringify(next))>1000000)throw Error('CAMPAIGN_QUEUE_LIMIT');try{fs.mkdirSync(join(this.file,'..'),{recursive:true});this.write(this.file,next);}catch{throw Error('CAMPAIGN_QUEUE_WRITE_FAILED');}this.data=next;}
 list(taskId){return structuredClone(this.data.items.filter(r=>r.taskId===taskId));}
 get(id){const r=this.data.items.find(r=>r.id===id);if(!r)throw Error('CAMPAIGN_QUEUE_NOT_FOUND');return structuredClone(r);}
 head(taskId){return this.data.items.find(r=>r.taskId===taskId&&['queued','dispatching','interrupted'].includes(r.status))||null;}
 enqueue(input){
  const id=input.id||randomUUID(),existing=this.data.items.find(r=>r.id===id);
  if(existing){if(['taskId','projectId','sessionId','originStageId','text'].some(k=>existing[k]!==input[k]))throw Error('CAMPAIGN_QUEUE_ID_CONFLICT');return structuredClone(existing);}
  const now=new Date().toISOString(),row={id,taskId:input.taskId,projectId:input.projectId,sessionId:input.sessionId,originStageId:input.originStageId,text:input.text,objectiveContext:structuredClone(input.objectiveContext),status:'queued',stageId:null,createdAt:now,updatedAt:now,result:null,errorCode:null};
  this.commit(d=>{if(d.items.filter(r=>r.taskId===row.taskId&&['queued','dispatching','interrupted'].includes(r.status)).length>=10)throw Error('CAMPAIGN_QUEUE_LIMIT');d.items.push(row);});return structuredClone(row);
 }
 change(id,patch){this.commit(d=>{const r=d.items.find(r=>r.id===id);if(!r)throw Error('CAMPAIGN_QUEUE_NOT_FOUND');Object.assign(r,patch,{updatedAt:new Date().toISOString()});});return this.get(id);}
 claim(id){const row=this.get(id);if(row.status!=='queued'||this.head(row.taskId)?.id!==id)throw Error('CAMPAIGN_QUEUE_ORDER');return this.change(id,{status:'dispatching',stageId:randomUUID(),result:null,errorCode:null});}
 cancel(id){const row=this.get(id);if(!['queued','interrupted'].includes(row.status))throw Error('CAMPAIGN_QUEUE_LOCKED');return this.change(id,{status:'cancelled'});}
}
