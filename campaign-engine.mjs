import {randomUUID} from 'node:crypto';
import {sealCampaignStage,campaignStageContext,validateCampaignStages} from './campaign-stages.mjs';
import {freezeCampaignObjective,validateCampaignObjective} from './campaign-context.mjs';
import {validateCampaignBinding} from './campaign-authorization.mjs';
import {makeCanary,listCampaignActions,renderCampaignAction,renderReadback,renderRecoveryAction,campaignCandidateProjection} from './campaign-catalog.mjs';
import {classifyCampaignResponse,evaluateCampaignWrite,campaignAcceptance} from './campaign-verdict.mjs';
import {campaignDecisionContext,validateCampaignDecision} from './campaign-model.mjs';
const ID=/^[0-9a-f-]{36}$/;
const fatalCodes=['CAMPAIGN_AUTH_','GLOBAL_','CAMPAIGN_REQUEST_BUDGET','CAMPAIGN_TIME_BUDGET','CAMPAIGN_MODEL_BUDGET','CAMPAIGN_AUDIT_WRITE_FAILED','CAMPAIGN_APPROVAL_STALE','CAMPAIGN_CANCELLED','CAMPAIGN_CREDENTIAL'];
const errorCode=e=>/^[A-Z][A-Z_0-9]+$/.test(e.message)?e.message:'CAMPAIGN_ACTION_FAILED';
export class CampaignEngine{
 constructor({binding,authorization,globalPolicy=null,transport,store=null,emit=()=>{},now=Date.now,restore=false,requests=null}){
  this.requests=requests;this.binding=validateCampaignBinding(binding);this.authorization=authorization;this.globalPolicy=globalPolicy;this.transport=transport;this.store=store;this.emit=emit;this.now=now;this.transport.authorize=()=>this.gate(true);
  this.instanceId=randomUUID();this.canary=makeCanary();this.taskId=null;this.runId=null;this.status='idle';this.goal='';this.objectiveContext=null;this.stageId=null;this.stageHistory=[];this.events=[];this.receipts=[];this.calls=0;this.highImpactCalls=0;this.modelCalls=0;this.elapsedMs=0;this.startedAt=0;this.settling=false;this.active=false;this.pendingImpact=null;this.finding=null;this.recoveryResult=null;this.effects=[];this.classification=null;this.currentAction=null;this.errorCode=null;this.skipped=new Set();this.ranked=[];this.controllers=new Set();this.controlTimer=null;this.epoch=0;this.saveError=null;if(!restore)this.authorization.check(this.binding);
 }
 limits(){return this.requests?.limits(this.binding,this.taskId)||this.binding.grant.limits;}
 elapsed(){return this.elapsedMs+(this.startedAt?Math.max(0,this.now()-this.startedAt):0);}
 acceptanceReport(){return campaignAcceptance({status:this.status,finding:this.finding?{...this.finding,confirmedVulnerability:this.status==='confirmed'}:null,classification:this.classification});}
 canAppendStage(){return !!this.taskId&&!this.active&&!this.settling&&['confirmed','exhausted-not-confirmed','paused-user'].includes(this.status)&&this.stageHistory.some(s=>s.stageId===this.stageId)&&this.stageHistory.length<5;}
 stageContext(id=this.stageId){return campaignStageContext(this,id);}
 snapshot(){return this.sanitize({schemaVersion:1,stageSchemaVersion:1,stageId:this.stageId,stageHistory:structuredClone(this.stageHistory),taskStatus:'open',canAppendStage:this.canAppendStage(),safetySchemaVersion:1,effects:structuredClone(this.effects),canRecover:!!this.nextRecovery()&&!this.settling,environment:'adaptive-web',synthetic:false,objective:'campaign',target:'authorized-campaign',taskId:this.taskId,runId:this.runId,instanceId:this.instanceId,status:this.status,goal:this.goal,objectiveSchemaVersion:this.objectiveContext?1:undefined,objectiveContext:structuredClone(this.objectiveContext),connection:structuredClone(this.transport.connection||{resolver:'alidns',proxyPort:null}),contract:structuredClone(this.binding),calls:this.calls,highImpactCalls:this.highImpactCalls,modelCalls:this.modelCalls,active:this.active,settling:this.settling,elapsedMs:this.elapsed(),pendingImpact:structuredClone(this.pendingImpact),finding:structuredClone(this.finding),recoveryResult:structuredClone(this.recoveryResult),classification:this.classification,currentAction:this.currentAction?campaignCandidateProjection(this.currentAction):null,errorCode:this.errorCode,skippedActionIds:[...this.skipped],events:structuredClone(this.events),receipts:structuredClone(this.receipts),acceptanceReport:this.acceptanceReport(),budget:{requests:{used:this.calls,limit:this.limits().maxRequests},highImpact:{used:this.highImpactCalls,limit:this.limits().maxHighImpact},model:{used:this.modelCalls,limit:this.limits().maxModelRequests},time:{usedMs:Math.floor(this.elapsed()),limitMs:this.limits().maxDurationMs}},globalPolicyVersion:this.globalPolicy?.data.version??null,saveError:this.saveError});}
 publish(){this.emit(this.snapshot());}
 persist(){if(!this.store||!this.taskId)return;try{this.store.save(this.snapshot());this.saveError=null;}catch{this.saveError='CAMPAIGN_AUDIT_WRITE_FAILED';throw Error(this.saveError);}}
 record(kind,message,extra={}){const event=this.sanitize({time:new Date(this.now()).toISOString(),kind,message,stageId:this.stageId,...extra});this.events.push(event);try{this.persist();}finally{this.publish();}return event;}
 gate(inFlight=false){
  const auth=this.authorization.check(this.binding),used=this.calls-(inFlight?1:0),limits=this.limits();if(used>=limits.maxRequests)throw Error('CAMPAIGN_REQUEST_BUDGET');if(this.elapsed()>=limits.maxDurationMs)throw Error('CAMPAIGN_TIME_BUDGET');
  const global=this.globalPolicy?.check({environment:'public-web',tool:'campaign',calls:used,active:0,elapsedMs:this.elapsed()})||{version:null,remainingMs:60000};return {authorization:auth,global,remainingMs:Math.min(auth.remainingMs,global.remainingMs,limits.maxDurationMs-this.elapsed())};
 }
 sanitize(value){return this.transport.redact?this.transport.redact(value):structuredClone(value);}
 nextRecovery(){return this.effects.find(e=>e.status!=='not-dispatched'&&e.action.recovery&&['not-run','declined','failed','blocked'].includes(e.recovery.status))||null;}
 reservedRecoveries(){return this.effects.filter(e=>e.status!=='not-dispatched'&&e.action.recovery&&['not-run','declined','failed','blocked'].includes(e.recovery.status)).length;}
 preflightWrite(action,steps=3){
  this.gate();const reserve=this.reservedRecoveries()+(action.recovery?1:0),limits=this.limits(),globalMax=this.globalPolicy?.data.rules.maxCalls??20;
  if(this.calls+steps+reserve>Math.min(limits.maxRequests,globalMax))throw Error('CAMPAIGN_REQUEST_BUDGET');
  if(this.highImpactCalls+1+reserve>limits.maxHighImpact)throw Error('CAMPAIGN_HIGH_IMPACT_BUDGET');
 }
 validateAction(action){
  const root=renderCampaignAction(this.binding,action.parentActionId||action.actionId,action.canary);
  const expected=!action.parentActionId?root:action.actionId===root.actionId+':recovery'?renderRecoveryAction(root):renderReadback(root,action.actionId===root.actionId+':baseline'?'baseline':'readback');
  if(JSON.stringify(action)!==JSON.stringify(expected))throw Error('CAMPAIGN_ACTION_BINDING_INVALID');return root;
 }
 validateEffects(rows){
  if(!Array.isArray(rows)||rows.length>20)throw Error('CAMPAIGN_CHECKPOINT_INVALID');const ids=new Set();
  for(const e of rows){
   if(!e||!ID.test(e.id)||ids.has(e.id)||!['possibly-applied','request-accepted','verified-effect','not-dispatched'].includes(e.status)||!e.recovery||!['not-run','declined','failed','blocked','request-accepted-unverified','unavailable','not-needed'].includes(e.recovery.status)||typeof e.writeReceiptId!=='string'||!e.action||e.action.parentActionId||e.action.impact!=='high')throw Error('CAMPAIGN_CHECKPOINT_INVALID');
   this.validateAction(e.action);ids.add(e.id);
  }
  return structuredClone(rows);
 }
 refresh(){
  if(!['running','awaiting-impact-approval'].includes(this.status))return;
  try{const gate=this.gate(this.active);clearTimeout(this.controlTimer);this.controlTimer=setTimeout(()=>{try{this.gate(this.active);this.refresh();}catch(e){this.stop('paused-limit','控制层限制：'+e.message,e.message);}},Math.max(1,Math.min(gate.remainingMs,2147483647)));this.controlTimer.unref?.();}catch(e){const budget=/BUDGET|EXPIRED/.test(e.message);this.stop(budget?'paused-limit':'failed','控制层拦截：'+e.message,e.message);}
 }
 evidenceFeedback(){return this.receipts.filter(r=>r.instanceId===this.instanceId&&r.taskId===this.taskId).map(r=>({id:r.id,actionId:r.actionId,status:r.status,classification:r.classification||null,errorCode:r.errorCode,evidence:r.evidence?{statusCode:r.evidence.statusCode,headers:r.evidence.headers,bodyText:r.evidence.bodyText}:null}));}
 remaining(){const attempted=new Set(this.receipts.filter(r=>r.instanceId===this.instanceId&&!r.parentActionId).map(r=>r.actionId));return this.candidates.filter(a=>!attempted.has(a.actionId)&&!this.skipped.has(a.actionId));}
 pauseClock(){if(this.startedAt){this.elapsedMs=this.elapsed();this.startedAt=0;}}
 resumeClock(){if(!this.startedAt)this.startedAt=this.now();}
 stop(status='paused-user',reason='人工强制暂停',code=null){
  if(!['running','awaiting-impact-approval'].includes(this.status))return;this.status=status;this.errorCode=code;this.pendingImpact=null;this.epoch++;for(const c of this.controllers)c.abort(Error('CAMPAIGN_CANCELLED'));this.controllers.clear();try{this.record('stop',reason);}catch{this.saveError='CAMPAIGN_AUDIT_WRITE_FAILED';}
 }
 async decide(epoch){
  const remaining=this.remaining();if(this.modelCalls>=this.limits().maxModelRequests)throw Error('CAMPAIGN_MODEL_BUDGET');const context=campaignDecisionContext({taskId:this.taskId,runId:this.runId,binding:this.binding,goal:this.goal,objectiveContext:this.objectiveContext,stageContext:this.stageContext(),candidates:remaining,receipts:this.evidenceFeedback()}),controller=new AbortController();this.controllers.add(controller);this.modelCalls++;
  this.record('planner','分析拒绝响应与当前证据，请求候选路径排序。',{candidateIds:remaining.map(a=>a.actionId)});
  try{const proposed=await this.decider(context,controller.signal);if(epoch!==this.epoch||this.status!=='running')throw Error('CAMPAIGN_CANCELLED');const decision=validateCampaignDecision(proposed,context);for(const request of decision.requests||[]){try{this.requests?.request(this,this.sanitize(request),'model');}catch(e){this.record('extension-rejected','申请未登记：'+errorCode(e));}}this.record('agent','决策摘要：'+decision.summary,{decision});if(decision.action==='pause'){this.stop('paused-user','决策角色请求暂停：'+decision.summary,'CAMPAIGN_MODEL_PAUSED');return [];}return decision.actionIds;}finally{this.controllers.delete(controller);}
 }
 async approve(action,approveImpact,epoch){
  this.pauseClock();this.status='awaiting-impact-approval';const pending={id:randomUUID(),taskId:this.taskId,runId:this.runId,actionHash:action.actionHash,contractFingerprint:this.binding.fingerprint,globalPolicyVersion:this.globalPolicy?.data.version??null,expires:this.now()+120000,action:structuredClone(action),recovery:structuredClone(action.recovery)};this.pendingImpact=pending;this.record('approval','高影响动作等待单次人工批准。',{pendingImpact:pending});
  const controller=new AbortController();this.controllers.add(controller);let yes=false;
  try{yes=await approveImpact(structuredClone(pending),controller.signal);if(epoch!==this.epoch||this.status!=='awaiting-impact-approval')throw Error('CAMPAIGN_CANCELLED');if(yes!==true){this.skipped.add(action.actionId);this.status='running';this.pendingImpact=null;this.record('approval','用户拒绝此高影响动作；仅跳过该动作。',{actionId:action.actionId});return false;}
   if(this.now()>=pending.expires||pending.actionHash!==action.actionHash||pending.contractFingerprint!==this.binding.fingerprint||pending.globalPolicyVersion!==(this.globalPolicy?.data.version??null))throw Error('CAMPAIGN_APPROVAL_STALE');this.gate();this.status='running';this.pendingImpact=null;this.record('approval','高影响动作已获单次批准。',{actionId:action.actionId,actionHash:action.actionHash,approvalId:pending.id});return true;
  }finally{this.controllers.delete(controller);if(this.status==='awaiting-impact-approval'){this.status='running';this.pendingImpact=null;}this.resumeClock();}
 }
 async dispatch(action,epoch){
  if(epoch!==this.epoch||this.status!=='running')throw Error('CAMPAIGN_CANCELLED');this.gate();this.validateAction(action);
   const recovery=action.actionId.endsWith(':recovery'),reserved=Math.max(0,this.reservedRecoveries()-(recovery?1:0)),limits=this.limits(),globalMax=this.globalPolicy?.data.rules.maxCalls??20;
   if(this.calls+1+reserved>Math.min(limits.maxRequests,globalMax))throw Error('CAMPAIGN_REQUEST_BUDGET');
   if(action.impact==='high'&&this.highImpactCalls>=limits.maxHighImpact)throw Error('CAMPAIGN_HIGH_IMPACT_BUDGET');
   this.calls++;if(action.impact==='high')this.highImpactCalls++;this.active=true;this.currentAction=action;const controller=new AbortController();this.controllers.add(controller);const receipt={id:randomUUID(),taskId:this.taskId,runId:this.runId,instanceId:this.instanceId,actionId:action.actionId,parentActionId:action.parentActionId||null,actionHash:action.actionHash,sequence:this.calls,impact:action.impact,status:'failed',startedAt:new Date(this.now()).toISOString(),finishedAt:null,durationMs:null,errorCode:null,classification:null,action:structuredClone(action),evidence:null};let fatal=null,attempted=false;
   const effect=action.impact==='high'&&!action.parentActionId?{id:randomUUID(),action:structuredClone(action),status:'possibly-applied',writeReceiptId:receipt.id,recovery:{status:action.recovery?'not-run':'unavailable'}}:null;if(effect)this.effects.push(effect);
  try{
   this.record('executor',`派发 ${action.method} ${action.url}（${action.impact}）`,{actionId:action.actionId,actionHash:action.actionHash});if(epoch!==this.epoch||this.status!=='running')throw Error('CAMPAIGN_CANCELLED');
   attempted=true;const result=await this.transport.execute(action,controller.signal);if(epoch!==this.epoch||this.status!=='running')throw Error('CAMPAIGN_CANCELLED');this.authorization.check(this.binding);receipt.status='verified';receipt.evidence=this.sanitize(result);if(effect&&result.statusCode>=200&&result.statusCode<300)effect.status='request-accepted';receipt.classification=classifyCampaignResponse(action,result);this.classification=receipt.classification;
  }catch(e){receipt.errorCode=errorCode(e);receipt.status=controller.signal.aborted?'cancelled':'failed';if(fatalCodes.some(p=>receipt.errorCode.startsWith(p)))fatal=e;}finally{
   if(effect&&!attempted){effect.status='not-dispatched';effect.recovery.status='not-needed';}this.controllers.delete(controller);this.active=false;receipt.finishedAt=new Date(this.now()).toISOString();receipt.durationMs=Math.max(0,Date.parse(receipt.finishedAt)-Date.parse(receipt.startedAt));this.receipts.push(receipt);this.record('receipt',`${action.actionId} 回执：${receipt.status}${receipt.classification?' / '+receipt.classification:''}`,{receipt});
  }
  if(fatal)throw fatal;return receipt;
 }
 async run({goal,objectiveContext,decider,approveImpact,resume=false,append=false,nextStageId}){
  if(this.settling||this.active||['running','awaiting-impact-approval'].includes(this.status))throw Error('CAMPAIGN_BUSY');if(typeof decider!=='function'||typeof approveImpact!=='function')throw Error('CAMPAIGN_ROLES_REQUIRED');
  if(resume&&append)throw Error('CAMPAIGN_STAGE_INVALID');
  if(append){
   if(!this.canAppendStage())throw Error('CAMPAIGN_STAGE_INVALID');this.gate();if(this.modelCalls>=this.limits().maxModelRequests)throw Error('CAMPAIGN_MODEL_BUDGET');
   const frozen=objectiveContext?validateCampaignObjective(objectiveContext,this.binding,goal):freezeCampaignObjective(this.binding,goal),id=nextStageId||randomUUID();if(!ID.test(id)||this.stageHistory.some(s=>s.stageId===id))throw Error('CAMPAIGN_STAGE_INVALID');
   this.stageId=id;this.goal=frozen.goal;this.objectiveContext=frozen;this.instanceId=randomUUID();this.canary=makeCanary();this.finding=null;this.classification=null;this.skipped.clear();
  }else if(resume){if(this.stageHistory.some(s=>s.stageId===this.stageId))throw Error('CAMPAIGN_STAGE_SEALED');if(!['paused-user','paused-limit'].includes(this.status)||!this.taskId)throw Error('CAMPAIGN_RESUME_INVALID');if(goal!==undefined&&goal!==this.goal)throw Error('CAMPAIGN_OBJECTIVE_MISMATCH');const frozen=objectiveContext?validateCampaignObjective(objectiveContext,this.binding,this.goal):this.objectiveContext||freezeCampaignObjective(this.binding,this.goal);if(this.objectiveContext&&frozen.fingerprint!==this.objectiveContext.fingerprint)throw Error('CAMPAIGN_OBJECTIVE_MISMATCH');this.objectiveContext=validateCampaignObjective(frozen,this.binding,this.goal);}else{if(this.status!=='idle')throw Error('CAMPAIGN_RESUME_INVALID');if(typeof goal!=='string'||!goal.trim()||goal.length>500)throw Error('CAMPAIGN_GOAL_REQUIRED');const frozen=objectiveContext?validateCampaignObjective(objectiveContext,this.binding,goal):freezeCampaignObjective(this.binding,goal);this.taskId=randomUUID();this.stageId=this.taskId;this.stageHistory=[];this.goal=frozen.goal;this.objectiveContext=frozen;this.calls=0;this.highImpactCalls=0;this.modelCalls=0;this.elapsedMs=0;this.events=[];this.receipts=[];this.finding=null;this.recoveryResult=null;this.effects=[];this.skipped.clear();}
  this.authorization.check(this.binding);this.decider=decider;this.runId=randomUUID();this.errorCode=null;this.pendingImpact=null;this.ranked=[];this.candidates=listCampaignActions(this.binding,this.canary);this.status='running';this.settling=true;this.startedAt=this.now();const epoch=++this.epoch;let limitSkipped=false;this.refresh();
  try{
   this.record('planner',append?'同一任务追加新阶段；历史保留，预算继续累计。':resume?'重新授权后继续活动；累计预算保留。':'开始自适应漏洞验证；拒绝响应不会直接结束任务。');
   while(this.status==='running'&&epoch===this.epoch){
    this.gate();const remaining=this.remaining();if(!remaining.length){this.status=limitSkipped||this.calls>=this.limits().maxRequests?'paused-limit':'exhausted-not-confirmed';this.record('result',this.status==='exhausted-not-confirmed'?'已尝试范围内候选，未确认漏洞；不表示目标无漏洞。':'剩余路径受预算或影响上限限制。');break;}
    if(!this.ranked.length)this.ranked=await this.decide(epoch);if(this.status!=='running')break;
    const next=this.ranked.shift();if(!this.candidates.some(a=>a.actionId===next))continue;const action=renderCampaignAction(this.binding,next,makeCanary());let baseline=null;
    if(action.impact==='high'&&this.highImpactCalls>=this.limits().maxHighImpact){this.skipped.add(action.actionId);limitSkipped=true;this.record('stop','达到高影响次数上限，跳过动作：'+action.actionId,{actionId:action.actionId});continue;}
    if(action.impact==='high'){
      this.preflightWrite(action);if(!await this.approve(action,approveImpact,epoch))continue;if(this.status!=='running')break;
      this.preflightWrite(action);baseline=await this.dispatch(renderReadback(action,'baseline'),epoch);
      if(baseline.status!=='verified'||baseline.evidence.statusCode<200||baseline.evidence.statusCode>=300||typeof baseline.evidence.bodyText!=='string'||baseline.evidence.bodyText.includes(action.canary)){this.skipped.add(action.actionId);this.record('evidence','基线不可验证，未派发写请求。',{actionId:action.actionId});this.ranked=[];continue;}
      this.preflightWrite(action,2);
     }if(this.status!=='running')break;
    const receipt=await this.dispatch(action,epoch);this.ranked=receipt.classification==='expected-denial'||receipt.classification==='unexpected-denial'?this.ranked:[];
    if(action.impact==='high'&&receipt.status==='verified'&&receipt.evidence.statusCode>=200&&receipt.evidence.statusCode<300){
     const read=await this.dispatch(renderReadback(action),epoch),verdict=evaluateCampaignWrite({action,baselineReceipt:baseline,writeReceipt:receipt,readbackReceipt:read,taskId:this.taskId,instanceId:this.instanceId,canary:action.canary});this.classification=verdict.outcome;this.record('evidence','状态变更独立验证：'+verdict.outcome,{checks:verdict.checks});if(verdict.outcome==='confirmed'||verdict.outcome==='effect-observed'&&verdict.checks.every(c=>c.field==='businessExpectation'||c.actual===true)){const effect=this.effects.find(e=>e.writeReceiptId===receipt.id);if(effect)effect.status='verified-effect';}if(verdict.finding){this.finding={...verdict.finding,confirmedVulnerability:true};this.status='confirmed';this.record('result','已通过独立读回确认漏洞。',{finding:this.finding});break;}
    }
   }
  }catch(e){if(['running','awaiting-impact-approval'].includes(this.status)){this.errorCode=errorCode(e);this.status=/BUDGET/.test(this.errorCode)?'paused-limit':this.errorCode==='CAMPAIGN_CANCELLED'?'paused-user':'failed';this.pendingImpact=null;try{this.record('stop','活动停止：'+this.errorCode);}catch{this.saveError='CAMPAIGN_AUDIT_WRITE_FAILED';}}}
  finally{clearTimeout(this.controlTimer);for(const c of this.controllers)c.abort(Error('CAMPAIGN_CANCELLED'));this.controllers.clear();this.pauseClock();this.settling=false;this.currentAction=null;sealCampaignStage(this);if(this.status==='paused-limit'&&this.requests){try{this.requests.onLimit(this);}catch(e){this.events.push({time:new Date(this.now()).toISOString(),kind:'extension-error',message:errorCode(e),stageId:this.stageId});}}try{this.persist();}catch{this.status='failed';this.errorCode='CAMPAIGN_AUDIT_WRITE_FAILED';}this.publish();}
  return this.snapshot();
 }
 async recover(approveImpact){
  if(this.active||this.settling||['running','awaiting-impact-approval'].includes(this.status))throw Error('CAMPAIGN_BUSY');
  const effect=this.nextRecovery();if(!effect||typeof approveImpact!=='function')throw Error('CAMPAIGN_RECOVERY_UNAVAILABLE');
  const previousStatus=this.status,previousError=this.errorCode,action=renderRecoveryAction(effect.action);this.status='running';this.settling=true;this.startedAt=this.now();const epoch=++this.epoch;this.refresh();
  try{
   this.gate();if(!await this.approve(action,approveImpact,epoch)){effect.recovery={status:'declined'};}
   else{const receipt=await this.dispatch(action,epoch);effect.recovery={status:receipt.status==='verified'&&receipt.evidence.statusCode>=200&&receipt.evidence.statusCode<300?'request-accepted-unverified':'failed',receiptId:receipt.id};}
  }catch(e){effect.recovery={status:'blocked',errorCode:errorCode(e)};}
  finally{
   clearTimeout(this.controlTimer);for(const c of this.controllers)c.abort(Error('CAMPAIGN_CANCELLED'));this.controllers.clear();this.pauseClock();this.settling=false;this.currentAction=null;this.pendingImpact=null;this.status=previousStatus;this.errorCode=previousError;this.recoveryResult={effectId:effect.id,actionId:effect.action.actionId,...structuredClone(effect.recovery)};
   if(this.finding?.actionId===effect.action.actionId)this.finding.recovery=structuredClone(effect.recovery);
   try{this.record('recovery','恢复请求结果已记录；请求被接受不等于业务已恢复。',{recoveryResult:this.recoveryResult});}catch{this.saveError='CAMPAIGN_AUDIT_WRITE_FAILED';this.errorCode='CAMPAIGN_AUDIT_WRITE_FAILED';}this.publish();
  }return this.snapshot();
 }
 restore(s){
  if(this.status!=='idle'||!s||s.schemaVersion!==1||s.environment!=='adaptive-web'||!ID.test(s.taskId)||typeof s.goal!=='string'||s.goal.length>500||!Array.isArray(s.events)||s.events.length>500||!Array.isArray(s.receipts)||s.receipts.length>20||!Number.isInteger(s.calls)||s.calls<0||s.calls>20||!Number.isInteger(s.highImpactCalls)||s.highImpactCalls<0||s.highImpactCalls>5||!Number.isInteger(s.modelCalls)||s.modelCalls<0||s.modelCalls>5||!Number.isFinite(s.elapsedMs)||s.elapsedMs<0||s.elapsedMs>60000)throw Error('CAMPAIGN_CHECKPOINT_INVALID');
  if(s.calls<s.receipts.length||s.highImpactCalls>s.calls||s.events.some(e=>!e||typeof e.time!=='string'||!Number.isFinite(Date.parse(e.time))||typeof e.kind!=='string'||typeof e.message!=='string'||e.message.length>16000)||s.receipts.some(r=>!r||r.taskId!==s.taskId||typeof r.id!=='string'||typeof r.instanceId!=='string'||typeof r.actionId!=='string'||typeof r.actionHash!=='string'||r.actionHash.length!==64||!Number.isInteger(r.sequence)||r.sequence<1||r.sequence>s.calls||!['verified','failed','cancelled'].includes(r.status)||!Number.isFinite(Date.parse(r.startedAt))||!Number.isFinite(Date.parse(r.finishedAt))||r.status==='verified'&&(!r.evidence||r.evidence.synthetic!==false||r.evidence.responseReceived!==true||!Number.isInteger(r.evidence.statusCode))))throw Error('CAMPAIGN_CHECKPOINT_INVALID');
  if(s.safetySchemaVersion!==undefined&&s.safetySchemaVersion!==1)throw Error('CAMPAIGN_CHECKPOINT_INVALID');const effects=s.safetySchemaVersion===1?this.validateEffects(s.effects):[];if(effects.length>s.highImpactCalls||s.highImpactCalls<s.receipts.filter(r=>r.impact==='high').length)throw Error('CAMPAIGN_CHECKPOINT_INVALID');
   const binding=validateCampaignBinding(s.contract);if(binding.fingerprint!==this.binding.fingerprint||s.elapsedMs>(this.requests?.limits(binding,s.taskId)||binding.grant.limits).maxDurationMs||s.modelCalls>(this.requests?.limits(binding,s.taskId)||binding.grant.limits).maxModelRequests)throw Error('CAMPAIGN_CHECKPOINT_INVALID');if(s.objectiveSchemaVersion!==undefined&&s.objectiveSchemaVersion!==1||s.objectiveSchemaVersion===undefined&&s.objectiveContext!=null)throw Error('CAMPAIGN_CHECKPOINT_INVALID');const frozen=s.objectiveSchemaVersion===1?validateCampaignObjective(s.objectiveContext,binding,s.goal):null;const stages=validateCampaignStages(s,binding);this.stageId=stages.stageId;this.stageHistory=stages.history;this.binding=binding;this.taskId=s.taskId;this.goal=s.goal;this.objectiveContext=frozen;this.calls=s.calls;this.highImpactCalls=s.highImpactCalls;this.modelCalls=s.modelCalls;this.elapsedMs=s.elapsedMs;this.events=structuredClone(s.events);this.receipts=structuredClone(s.receipts);this.instanceId=randomUUID();this.canary=makeCanary();this.runId=null;this.pendingImpact=null;this.finding=null;this.recoveryResult=null;this.effects=effects;this.status='paused-user';this.errorCode=null;this.candidates=listCampaignActions(this.binding,this.canary);this.skipped=new Set();this.record('restore','已载入历史；新实例使用新 canary，旧审批和旧证据不能直接完成新实例。');return this.snapshot();
 }
}
