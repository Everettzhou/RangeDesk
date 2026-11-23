import fs from 'node:fs';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {atomicJson,readJson} from './project-policy.mjs';
import {validateCampaignGrant,validateCampaignBinding} from './campaign-authorization.mjs';
import {normalizeWebScope} from './web-rehearsal.mjs';
const ID=/^[0-9a-f-]{36}$/;
const exact=(v,keys)=>v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===keys.length&&keys.every(k=>Object.hasOwn(v,k));
export function validateExtension(input,binding){
 const b=validateCampaignBinding(binding);
 if(!input||typeof input.reason!=='string'||!input.reason.trim()||input.reason.length>500)throw Error('EXTENSION_INVALID');
 if(input.kind==='asset'&&exact(input,['kind','reason','url'])){const url=normalizeWebScope({url:input.url}).url;if(b.grant.assets.some(a=>a.url===url))throw Error('EXTENSION_ASSET_ALREADY_AUTHORIZED');return {kind:'asset',reason:input.reason.trim(),url};}
 if(input.kind==='budget'&&exact(input,['kind','reason','limits'])){const limits=validateCampaignGrant({...b.grant,limits:input.limits}).limits;return {kind:'budget',reason:input.reason.trim(),limits};}
 throw Error('EXTENSION_INVALID');
}
// Requests never dispatch network traffic or replace a running task's contract.
export class CampaignRequests{
 constructor({directory,authorization,write=atomicJson,now=Date.now,emit=()=>{}}){Object.assign(this,{authorization,write,now,emit});fs.mkdirSync(directory,{recursive:true});this.path=join(directory,'campaign-extension-requests.json');this.error=null;
  try{this.data=readJson(this.path,{schemaVersion:1,items:[]},s=>{if(!exact(s,['schemaVersion','items'])||s.schemaVersion!==1||!Array.isArray(s.items)||s.items.length>200)throw Error();const ids=new Set();for(const r of s.items){if(!exact(r,['id','taskId','binding','input','source','status','createdAt','expiresAt','decidedAt','proposalId'])||!ID.test(r.id)||ids.has(r.id)||!ID.test(r.taskId)||!['user','model','budget-gate'].includes(r.source)||!['pending','approved','rejected','staged'].includes(r.status)||!Number.isFinite(r.createdAt)||r.expiresAt!==r.createdAt+600000||r.decidedAt!==null&&!Number.isFinite(r.decidedAt)||r.proposalId!==null&&!ID.test(r.proposalId))throw Error();validateExtension(r.input,r.binding);if(r.status==='approved'&&r.input.kind!=='budget'||r.status==='staged'&&(r.input.kind!=='asset'||!r.proposalId)||r.status==='pending'&&r.decidedAt!==null)throw Error();ids.add(r.id);}});}catch{this.error='EXTENSION_STORE_UNAVAILABLE';this.data={schemaVersion:1,items:[]};}
 }
 ready(){if(this.error)throw Error(this.error);}
 snapshot(){return {error:this.error,items:structuredClone(this.data.items)};}
 commit(next){try{this.write(this.path,next);}catch{throw Error('EXTENSION_WRITE_FAILED');}this.data=next;this.emit(this.snapshot());}
 limits(binding,taskId){this.ready();let result={...binding.grant.limits};for(const r of this.data.items)if(r.taskId===taskId&&r.binding.projectId===binding.projectId&&r.binding.fingerprint===binding.fingerprint&&r.status==='approved')for(const k of Object.keys(result))result[k]=Math.max(result[k],r.input.limits[k]);return result;}
 request(engine,input,source='user'){
  this.ready();if(!engine||!ID.test(engine.taskId)||!['user','model','budget-gate'].includes(source))throw Error('EXTENSION_TASK_REQUIRED');const binding=validateCampaignBinding(engine.binding);this.authorization.check(binding);input=validateExtension(input,binding);
  if(input.kind==='budget'){const limits=this.limits(binding,engine.taskId);if(Object.keys(limits).some(k=>input.limits[k]<limits[k])||!Object.keys(limits).some(k=>input.limits[k]>limits[k]))throw Error('EXTENSION_NOT_INCREASE');}
  const same=this.data.items.find(r=>r.taskId===engine.taskId&&r.binding.fingerprint===binding.fingerprint&&r.status==='pending'&&r.expiresAt>this.now()&&JSON.stringify(r.input)===JSON.stringify(input));if(same)return structuredClone(same);
  if(this.data.items.length>=200)throw Error('EXTENSION_LIMIT');const next=structuredClone(this.data),createdAt=this.now(),row={id:randomUUID(),taskId:engine.taskId,binding,input,source,status:'pending',createdAt,expiresAt:createdAt+600000,decidedAt:null,proposalId:null};next.items.push(row);this.commit(next);return structuredClone(row);
 }
 pending(id){this.ready();const r=this.data.items.find(r=>r.id===id);if(!r||r.status!=='pending'||r.expiresAt<=this.now())throw Error('EXTENSION_STALE');this.authorization.check(r.binding);return structuredClone(r);}
 decide(id,yes){if(typeof yes!=='boolean')throw Error('BOOLEAN_APPROVAL_REQUIRED');const r=this.pending(id);if(yes&&r.input.kind!=='budget')throw Error('EXTENSION_ASSET_REQUIRES_CONTRACT');const next=structuredClone(this.data),row=next.items.find(x=>x.id===id);row.status=yes?'approved':'rejected';row.decidedAt=this.now();this.commit(next);return structuredClone(row);}
 stageAsset(id){const r=this.pending(id);if(r.input.kind!=='asset')throw Error('EXTENSION_NOT_ASSET');if(this.authorization.pending)throw Error('CAMPAIGN_APPROVAL_PENDING');const current=this.authorization.freeze(r.binding.projectId),grant=structuredClone(current.grant),alias='requested-'+r.id.slice(0,8);grant.assets.push({id:alias,url:r.input.url});grant.actions.push({id:alias,assetId:alias,accountId:null,method:'GET',expected:'unknown',impact:'low',bodyTemplate:null,readbackAssetId:null,recovery:null});validateCampaignGrant(grant);
  const p=this.authorization.propose(r.binding.projectId,grant,'新资产申请 '+r.id+'：'+r.input.reason),next=structuredClone(this.data),row=next.items.find(x=>x.id===id);row.status='staged';row.decidedAt=this.now();row.proposalId=p.pending.id;this.commit(next);return p;
 }
 onLimit(engine){const l=this.limits(engine.binding,engine.taskId),next={...l,maxRequests:Math.min(20,l.maxRequests+2),maxModelRequests:Math.min(5,l.maxModelRequests+1),maxDurationMs:Math.min(60000,l.maxDurationMs+10000)};if(JSON.stringify(l)===JSON.stringify(next))return null;return this.request(engine,{kind:'budget',reason:'累计预算不足；申请只增加上限，不清零用量，不自动恢复。',limits:next},'budget-gate');}
}
