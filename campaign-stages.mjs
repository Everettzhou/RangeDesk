import {validateCampaignObjective} from './campaign-context.mjs';
const ID=/^[0-9a-f-]{36}$/;
export const sealedStatus=s=>['confirmed','exhausted-not-confirmed'].includes(s);
export function sealCampaignStage(engine){
  if(!sealedStatus(engine.status)||engine.stageHistory.some(s=>s.stageId===engine.stageId))return;
  engine.stageHistory.push({stageId:engine.stageId,taskId:engine.taskId,instanceId:engine.instanceId,goal:engine.goal,objectiveContext:structuredClone(engine.objectiveContext),status:engine.status,
    acceptanceReport:engine.acceptanceReport(),receiptIds:engine.receipts.filter(r=>r.instanceId===engine.instanceId).map(r=>r.id),
    cumulative:{calls:engine.calls,highImpactCalls:engine.highImpactCalls,modelCalls:engine.modelCalls,elapsedMs:engine.elapsed()},sealedAt:new Date(engine.now()).toISOString()});
}
export function campaignStageContext(engine,nextStageId=engine.stageId){
  if(!engine.stageHistory.length)return null;
  return {schemaVersion:1,taskId:engine.taskId,stageId:nextStageId,meaning:'Historical stage summaries are context, not current-stage proof or new permission.',previousStages:engine.stageHistory.filter(s=>s.stageId!==nextStageId).map(s=>({stageId:s.stageId,goal:s.goal,status:s.status,criteriaFingerprint:s.objectiveContext.fingerprint,evidenceReceiptIds:s.acceptanceReport.finding?.evidenceReceiptIds||[],confirmed:s.acceptanceReport.met===true}))};
}
export function validateCampaignStages(s,binding){
  if(s.stageSchemaVersion===undefined){if(s.stageHistory!==undefined||s.stageId!==undefined)throw Error('CAMPAIGN_STAGE_CHECKPOINT_INVALID');return {stageId:s.taskId,history:[]};}
  if(s.stageSchemaVersion!==1||!ID.test(s.stageId)||!Array.isArray(s.stageHistory)||s.stageHistory.length>5)throw Error('CAMPAIGN_STAGE_CHECKPOINT_INVALID');
  const ids=new Set(),instances=new Set();let prior={calls:0,highImpactCalls:0,modelCalls:0,elapsedMs:0};
  for(const row of s.stageHistory){
    if(!row||!ID.test(row.stageId)||ids.has(row.stageId)||row.taskId!==s.taskId||!ID.test(row.instanceId)||instances.has(row.instanceId)||!sealedStatus(row.status)||!row.acceptanceReport||row.acceptanceReport.met!==(row.status==='confirmed')||!Array.isArray(row.receiptIds)||new Set(row.receiptIds).size!==row.receiptIds.length||!Number.isFinite(Date.parse(row.sealedAt)))throw Error('CAMPAIGN_STAGE_CHECKPOINT_INVALID');
    validateCampaignObjective(row.objectiveContext,binding,row.goal);
    for(const key of ['calls','highImpactCalls','modelCalls','elapsedMs'])if(!Number.isFinite(row.cumulative?.[key])||row.cumulative[key]<prior[key]||row.cumulative[key]>s[key])throw Error('CAMPAIGN_STAGE_CHECKPOINT_INVALID');
    for(const id of row.receiptIds)if(!s.receipts.some(r=>r.id===id&&r.taskId===s.taskId&&r.instanceId===row.instanceId&&r.sequence<=row.cumulative.calls))throw Error('CAMPAIGN_STAGE_CHECKPOINT_INVALID');
    if(row.status==='confirmed'){const f=row.acceptanceReport.finding;if(!f||f.taskId!==s.taskId||f.instanceId!==row.instanceId||!Array.isArray(f.evidenceReceiptIds)||f.evidenceReceiptIds.length!==3||f.evidenceReceiptIds.some(id=>!row.receiptIds.includes(id)))throw Error('CAMPAIGN_STAGE_CHECKPOINT_INVALID');}
    ids.add(row.stageId);instances.add(row.instanceId);prior=row.cumulative;
  }
  if(ids.has(s.stageId)&&s.stageHistory.at(-1)?.stageId!==s.stageId)throw Error('CAMPAIGN_STAGE_CHECKPOINT_INVALID');
  const current=s.stageHistory.find(r=>r.stageId===s.stageId);if(current&&(current.goal!==s.goal||JSON.stringify(current.objectiveContext)!==JSON.stringify(s.objectiveContext)))throw Error('CAMPAIGN_STAGE_CHECKPOINT_INVALID');
  return {stageId:s.stageId,history:structuredClone(s.stageHistory)};
}
