import {createHash} from 'node:crypto';
import {validateCampaignBinding} from './campaign-authorization.mjs';
const freeze=value=>{if(value&&typeof value==='object'){for(const child of Object.values(value))freeze(child);Object.freeze(value);}return value;};
// A description of the existing verifier, not a model-editable success predicate.
// Project-specific expectations and eligible actions come only from the approved contract.
export function freezeCampaignObjective(binding,goal){
  const b=validateCampaignBinding(binding);
  if(typeof goal!=='string'||!goal.trim()||goal.length>500)throw Error('CAMPAIGN_GOAL_REQUIRED');
  const value={schemaVersion:1,projectId:b.projectId,contractVersion:b.issuedVersion,contractFingerprint:b.fingerprint,goal:goal.trim(),successCriteria:{
    verifier:'action-canary-readback-v1',mode:'at-least-one-confirmed-finding',
    requiredChecks:['baselineCanaryAbsent','writeAccepted','independentReadback','actionCanary','receiptOrder','businessExpectation'],
    requiredBusinessExpectation:'deny',receiptBinding:'current-task-instance-action-hash',
    eligibleActionIds:b.grant.actions.filter(a=>a.impact==='high'&&a.expected==='deny'&&a.readbackAssetId).map(a=>a.id),
    meaning:'必须由现有程序验证动作独立标记的前后读回及绑定回执；状态码、模型判断或目标文字不能单独满足验收。空候选列表表示当前合同无法通过此验证器确认漏洞。'
  }};
  return freeze({...value,fingerprint:createHash('sha256').update(JSON.stringify(value)).digest('hex')});
}
export function validateCampaignObjective(value,binding,goal){
  const expected=freezeCampaignObjective(binding,goal);
  if(!value||JSON.stringify(value)!==JSON.stringify(expected))throw Error('CAMPAIGN_OBJECTIVE_MISMATCH');
  return expected;
}
