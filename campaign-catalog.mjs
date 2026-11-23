import {createHash,randomUUID} from 'node:crypto';
import {validateCampaignBinding} from './campaign-authorization.mjs';
export const makeCanary=()=> 'rd-'+randomUUID();
const fill=(value,canary)=>typeof value==='string'?value.replaceAll('{{canary}}',canary):Array.isArray(value)?value.map(x=>fill(x,canary)):value&&typeof value==='object'?Object.fromEntries(Object.entries(value).map(([k,v])=>[k,fill(v,canary)])):value;
const hash=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
export function renderCampaignAction(binding,actionId,canary){
 const b=validateCampaignBinding(binding),source=b.grant.actions.find(a=>a.id===actionId);if(!source||typeof canary!=='string'||!/^rd-[0-9a-f-]{36}$/.test(canary))throw Error('CAMPAIGN_ACTION_UNKNOWN');
 const asset=b.grant.assets.find(a=>a.id===source.assetId),readback=source.readbackAssetId?b.grant.assets.find(a=>a.id===source.readbackAssetId):null;
 const value={schemaVersion:1,canary,contractVersion:b.issuedVersion,actionId:source.id,assetId:source.assetId,url:asset.url,accountId:source.accountId,method:source.method,expected:source.expected,impact:source.impact,body:source.bodyTemplate===null?null:JSON.stringify(fill(source.bodyTemplate,canary)),readback:readback?{assetId:readback.id,url:readback.url}:null,recovery:source.recovery?{assetId:source.recovery.assetId,url:b.grant.assets.find(a=>a.id===source.recovery.assetId).url,method:source.recovery.method,body:source.recovery.bodyTemplate===null?null:JSON.stringify(fill(source.recovery.bodyTemplate,canary))}:null};
 return {...value,actionHash:hash(value)};
}
export function renderRecoveryAction(action){
 if(action.impact!=='high'||!action.recovery)throw Error('CAMPAIGN_RECOVERY_UNAVAILABLE');
 const value={schemaVersion:1,canary:action.canary,contractVersion:action.contractVersion,actionId:action.actionId+':recovery',parentActionId:action.actionId,assetId:action.recovery.assetId,url:action.recovery.url,accountId:action.accountId,method:action.recovery.method,expected:'allow',impact:'high',body:action.recovery.body,readback:null,recovery:null};
 return {...value,actionHash:hash(value)};
}
export function renderReadback(action,phase="readback"){
 if(!["baseline","readback"].includes(phase))throw Error("CAMPAIGN_READBACK_INVALID");
 if(action.impact!=='high'||!action.readback)throw Error('CAMPAIGN_READBACK_REQUIRED');
 const value={schemaVersion:1,canary:action.canary,contractVersion:action.contractVersion,actionId:action.actionId+':'+phase,parentActionId:action.actionId,assetId:action.readback.assetId,url:action.readback.url,accountId:action.accountId,method:'GET',expected:'allow',impact:'low',body:null,readback:null,recovery:null};
 return {...value,actionHash:hash(value)};
}
export const listCampaignActions=(binding,canary)=>validateCampaignBinding(binding).grant.actions.map(a=>renderCampaignAction(binding,a.id,canary));
export const campaignCandidateProjection=action=>({actionId:action.actionId,assetId:action.assetId,accountId:action.accountId,method:action.method,expected:action.expected,impact:action.impact});
export function campaignContractProjection(binding){
 const b=validateCampaignBinding(binding);return {projectId:b.projectId,version:b.issuedVersion,notBefore:b.grant.notBefore,expiresAt:b.grant.expiresAt,assets:b.grant.assets.map(a=>({id:a.id,url:a.url})),accounts:b.grant.accounts.map(a=>({id:a.id,auth:a.auth,assetIds:[...a.assetIds]})),limits:{...b.grant.limits},actions:b.grant.actions.map(a=>({id:a.id,assetId:a.assetId,accountId:a.accountId,method:a.method,expected:a.expected,impact:a.impact,hasReadback:!!a.readbackAssetId,hasRecovery:!!a.recovery}))};
}
