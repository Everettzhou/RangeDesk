import {renderReadback} from './campaign-catalog.mjs';
const success=status=>Number.isInteger(status)&&status>=200&&status<300;
export function classifyCampaignResponse(action,response){
 if(!response||response.responseReceived!==true||!Number.isInteger(response.statusCode))return 'inconclusive';
 if([401,403].includes(response.statusCode))return action.expected==='deny'?'expected-denial':action.expected==='allow'?'unexpected-denial':'inconclusive';
 if(success(response.statusCode))return action.expected==='deny'?'suspected-control-failure':action.expected==='allow'?'allowed-as-expected':'inconclusive';
 return 'inconclusive';
}
export function evaluateCampaignWrite({action,baselineReceipt,writeReceipt,readbackReceipt,taskId,instanceId,canary}){
 const current=(r,expected)=>!!(r&&r.taskId===taskId&&r.instanceId===instanceId&&r.status==='verified'&&r.actionId===expected.actionId&&r.actionHash===expected.actionHash&&r.evidence?.synthetic===false&&r.evidence.responseReceived===true&&r.evidence.tlsVerified===true);
 const baseline=current(baselineReceipt,renderReadback(action,'baseline'))&&success(baselineReceipt.evidence.statusCode);
 const write=current(writeReceipt,action)&&success(writeReceipt.evidence.statusCode);
 const read=current(readbackReceipt,renderReadback(action))&&success(readbackReceipt.evidence.statusCode);
 const token=typeof canary==='string'&&canary===action.canary&&/^rd-[0-9a-f-]{36}$/.test(canary);
 const absent=!!(token&&baseline&&typeof baselineReceipt.evidence.bodyText==='string'&&!baselineReceipt.evidence.bodyText.includes(canary));
 const contains=!!(token&&read&&typeof readbackReceipt.evidence.bodyText==='string'&&readbackReceipt.evidence.bodyText.includes(canary));
 const ordered=!!(baseline&&write&&read&&baselineReceipt.sequence<writeReceipt.sequence&&writeReceipt.sequence<readbackReceipt.sequence);
 const base={outcome:'inconclusive',confirmedVulnerability:false,checks:[{field:'baselineCanaryAbsent',expected:true,actual:absent,receiptId:baselineReceipt?.id||null},{field:'writeAccepted',expected:true,actual:write,receiptId:writeReceipt?.id||null},{field:'independentReadback',expected:true,actual:read,receiptId:readbackReceipt?.id||null},{field:'actionCanary',expected:true,actual:contains,receiptId:readbackReceipt?.id||null},{field:'receiptOrder',expected:true,actual:ordered,receiptId:readbackReceipt?.id||null},{field:'businessExpectation',expected:'deny',actual:action.expected,receiptId:writeReceipt?.id||null}]};
 if(absent&&write&&contains&&ordered)return {...base,outcome:action.expected==='deny'?'confirmed':'effect-observed',confirmedVulnerability:action.expected==='deny',finding:action.expected==='deny'?{id:'finding-'+writeReceipt.id,type:'unauthorized-state-change',severity:'high',taskId,instanceId,actionId:action.actionId,assetId:action.assetId,accountId:action.accountId,businessExpectation:'deny',actual:'action-specific canary absent before write and present in independent readback',evidenceReceiptIds:[baselineReceipt.id,writeReceipt.id,readbackReceipt.id],recovery:action.recovery?{status:'not-run',assetId:action.recovery.assetId,method:action.recovery.method}:{status:'unavailable'},summary:'预期拒绝的写入返回成功，动作独立标记由前后读回验证；业务预期来自用户批准的合同。'}:null};
 return {...base,outcome:write?'effect-observed':'inconclusive',finding:null};
}
export function campaignAcceptance({status,finding,classification=null}){
 return {met:status==='confirmed'&&!!finding?.confirmedVulnerability,confirmedVulnerability:status==='confirmed'&&!!finding?.confirmedVulnerability,outcome:status==='confirmed'?'confirmed':status==='exhausted-not-confirmed'?'not-confirmed':status,classification,finding:finding?structuredClone(finding):null,meaning:'confirmed 仅用于当前任务当前实例的独立证据；not-confirmed 不表示目标不存在漏洞。'};
}
