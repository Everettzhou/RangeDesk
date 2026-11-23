import {validateFrozenCriteria,evaluatePublicCriteria} from './public-criteria.mjs';
import {resolveSchedule,scheduleGraph,readyTools,budgetView,suggestPolicy} from './scheduler.mjs';
import {buildAcceptance,validateGoalAudit} from './goal-contract.mjs';
import {TOOLS,executeRegisteredTool,projectEvidence} from './tool-executor.mjs';
import {validateDecision,validateExecutor,validateReceipts} from './execution-agent.mjs';
import {validatePlan,validatePlanAudit} from './plan-schema.mjs';
import {validatePublicPlan} from './public-model.mjs';
import { randomUUID } from 'node:crypto';
export const HARD_CONCURRENCY = 2;
export const OBJECTIVES = Object.freeze({health:['health'], metadata:['health','metadata'], proof:['health','metadata','proof']});
const DEFAULT_POLICY = {concurrency:1,maxCalls:8,timeoutMs:15000};
function validatePolicy(next) {
  if (!next || Object.keys(next).length!==3 || Object.keys(next).some(k=>!Object.hasOwn(DEFAULT_POLICY,k)) ||
    !Number.isInteger(next.concurrency) || next.concurrency<1 || next.concurrency>HARD_CONCURRENCY ||
    !Number.isInteger(next.maxCalls) || next.maxCalls<3 || next.maxCalls>20 ||
    !Number.isInteger(next.timeoutMs) || next.timeoutMs<100 || next.timeoutMs>60000) throw Error('HARD_LIMIT');
}
export class Engine {
  constructor({origin, token, driver = null, globalPolicy = null, allowPublicModel = false, authorization = null, authorize = null, criteriaBinding = null, emit = () => {}}) {
    const u = new URL(origin);
    if (!driver && (u.hostname !== '127.0.0.1' || u.protocol !== 'http:' || u.pathname !== '/' || u.username || u.password || u.search || u.hash)) throw Error('LAB_ORIGIN_REQUIRED');
    this.criteriaBinding=criteriaBinding?validateFrozenCriteria(criteriaBinding,criteriaBinding.objective):null;
    this.authorization=authorization?structuredClone(authorization):null;this.authorize=authorize;this.authorizationTimer=null;
    this.driver=driver;this.allowPublicModel=allowPublicModel===true;this.globalPolicy=globalPolicy;this.globalFlights=new Map();
    this.origin=u.origin; this.token=token; this.emit=emit;
    this.policy={...DEFAULT_POLICY}; this.status='idle'; this.events=[]; this.calls=0; this.active=0;
    this.controllers=new Set(); this.pending=null; this.version=1; this.epoch=0;
    this.instanceId=randomUUID();this.receipts=[];this.executionMode='deterministic';this.executorSource=null;this.executorWaiting=false;
    this.scheduleMode='auto';this.runningTools=new Set();
    this.completedSteps=[]; this.elapsedMs=0; this.startedAt=0; this.settling=false;
  }
  record(kind,message,extra={}) {
    const event={time:new Date().toISOString(),kind,message,...extra};
    this.events.push(event); this.emit(this.snapshot()); return event;
  }
  elapsed() {return this.elapsedMs+(this.startedAt?Date.now()-this.startedAt:0);}
  snapshot() {return {schemaVersion:2,instanceId:this.instanceId,globalPolicyVersion:this.globalPolicy?.data.version ?? null,...(this.driver?{publicScope:structuredClone(this.driver.scope),authorization:structuredClone(this.authorization),...(this.criteriaBinding?{criteriaSchemaVersion:1,criteriaBinding:structuredClone(this.criteriaBinding)}:{})}:{}),environment:this.driver?.environment || 'local-fixture',synthetic:this.driver ? false : true,taskId:this.taskId || null,status:this.status,policy:{...this.policy},version:this.version,
    scheduleMode:this.scheduleMode,scheduler:this.scheduler(),budget:this.budget(),policySuggestion:this.policySuggestion(),
    calls:this.calls,active:this.active,settling:this.settling,pending:this.pending?structuredClone(this.pending):null,
    goalAudit:this.goalAudit?structuredClone(this.goalAudit):null,acceptanceReport:this.acceptanceReport(),
    plan:this.plan?structuredClone(this.plan):null,planAudit:this.planAudit?structuredClone(this.planAudit):null,
    receipts:structuredClone(this.receipts),feedbackCount:this.evidenceFeedback().length,executionMode:this.executionMode,executorSource:this.executorSource?{...this.executorSource}:null,executorWaiting:this.executorWaiting,
    events:structuredClone(this.events),target:this.target || 'localhost',goal:this.goal || '',objective:this.objective || 'proof',
    completedSteps:[...this.completedSteps],elapsedMs:this.elapsed(),mode:this.driver?.label || '登记工具与结构化终点；本地靶场工作流'};}
  assertIdle() {if(this.status==='running'||this.active||this.settling)throw Error('TASK_BUSY');}
  requestPolicy(patch,context={source:'manual',reason:'人工申请'}) {
    if(this.status==='running'||this.active||this.settling)throw Error('PAUSE_BEFORE_POLICY_CHANGE');
    if(!patch || Array.isArray(patch) || !Object.keys(patch).length || Object.keys(patch).some(k=>!Object.hasOwn(this.policy,k)))throw Error('INVALID_POLICY');
    const next={...this.policy,...patch}; validatePolicy(next);
    this.pending={id:randomUUID(),taskId:this.taskId || null,version:this.version,expires:Date.now()+120000,before:{...this.policy},after:next,source:context.source,reason:context.reason};
    this.record('approval','策略变更待人工批准',{source:context.source,reason:context.reason,after:next}); return this.pending.id;
  }
  approve(id,yes) {
    if(typeof yes!=='boolean')throw Error('BOOLEAN_APPROVAL_REQUIRED');
    const p=this.pending;
    if(this.status==='running'||this.active||this.settling||!p||p.id!==id||p.taskId!==(this.taskId || null)||p.version!==this.version||p.expires<=Date.now())throw Error('STALE_APPROVAL');
    this.pending=null;
    if(yes){this.policy={...p.after};this.version++;this.policyFresh=true;}
    this.record('approval',yes?'人工批准策略变更':'人工拒绝策略变更',{before:p.before,after:yes?p.after:p.before,source:p.source || 'manual',reason:p.reason || '人工申请'});
  }
  validateInput(input) {
    if(!input || typeof input!=='object')throw Error('TASK_INPUT_REQUIRED');
    if(this.driver){this.driver.validateInput(input);if(this.criteriaBinding)validateFrozenCriteria(this.criteriaBinding,input.objective??'proof');}
    else if(input.target!=='localhost')throw Error('仅支持内置 localhost 靶场，未接入公网执行');
    if(typeof input.goal!=='string'||!input.goal.trim()||input.goal.length>500)throw Error('GOAL_REQUIRED');
    if(!Object.hasOwn(OBJECTIVES,input.objective ?? 'proof'))throw Error('OBJECTIVE_REQUIRED');
    resolveSchedule(input.scheduleMode,input.plan || null);
  }
  assertScheduleAllowed(input){
    if(this.pending)throw Error('RESOLVE_PENDING_APPROVAL');
    const mode=resolveSchedule(input.scheduleMode,input.plan || null),policy=this.policyFresh||!this.events.length?this.policy:DEFAULT_POLICY;
    if(mode==='parallel'&&policy.concurrency<2)throw Error('SCHEDULE_APPROVAL_REQUIRED');
  }
  checkAuthorization(){return this.authorize?this.authorize(this.authorization,this.driver?.scope.url):null;}
  globalCheck(name,inFlight=false) {
    const authorization=this.checkAuthorization();const check=this.globalPolicy?.check({environment:this.driver?.environment||'local-fixture',tool:name,calls:this.calls-(inFlight?1:0),active:this.active-(inFlight?1:0),elapsedMs:this.elapsed()}) || {version:null,remainingMs:60000};
    return {...check,authorization,remainingMs:Math.min(check.remainingMs,authorization?.remainingMs??60000)};
  }
  refreshGlobalPolicy(){
    if(this.status!=='running')return;
    try{const a=this.checkAuthorization();if(a){clearTimeout(this.authorizationTimer);this.authorizationTimer=setTimeout(()=>this.stop('项目公网授权到期'),Math.min(a.remainingMs,2147483647));}}catch(e){this.stop('项目授权拦截：'+e.message);return;}
    for(const [controller,flight] of this.globalFlights){
      try{const check=this.globalCheck(flight.name,true);clearTimeout(flight.timer);flight.timer=setTimeout(()=>this.stop('全局时间预算耗尽'),check.remainingMs);}
      catch(e){this.stop('全局规则拦截：'+e.message);break;}
    }
  }
  async tool(name,epoch) {
    if(this.status!=='running'||epoch!==this.epoch)throw Error('STOPPED');
    if(!Object.hasOwn(TOOLS,name))throw Error('UNREGISTERED_TOOL');
    if(this.calls>=this.policy.maxCalls){this.stop('预算耗尽');throw Error('BUDGET');}
    if(this.active>=this.policy.concurrency)throw Error('CONCURRENCY_LIMIT');
    this.globalCheck(name);
    const controller=new AbortController();this.controllers.add(controller);this.calls++;this.active++;this.runningTools.add(name);
    const receipt={id:randomUUID(),taskId:this.taskId || null,planId:this.planAudit?.id || null,instanceId:this.instanceId,tool:name,sequence:this.calls,startedAt:new Date().toISOString()};
    const flight={name,timer:null};this.globalFlights.set(controller,flight);
    const started=Date.now();let outcome='failed',evidence=null,errorCode=null;
    this.record('executor',`执行登记工具：${name}`,{tool:name,input:this.driver?this.driver.describe(name):{path:TOOLS[name]}});
    const timer=setTimeout(()=>controller.abort(),Math.min(this.driver?15000:3000,this.policy.timeoutMs));
    try {
      if(this.status!=='running'||epoch!==this.epoch)throw Error('STOPPED');
      const gate=this.globalCheck(name,true);receipt.globalPolicyVersion=gate.version;if(gate.authorization)receipt.authorization={...gate.authorization};if(this.criteriaBinding)receipt.criteriaBinding=structuredClone(this.criteriaBinding);clearTimeout(flight.timer);flight.timer=setTimeout(()=>this.stop('全局时间预算耗尽'),gate.remainingMs);
      controller.signal.throwIfAborted();
      const body=await (this.driver ? this.driver.execute(name,controller.signal) : executeRegisteredTool({origin:this.origin,token:this.token,name,signal:controller.signal}));
      if(this.status!=='running'||epoch!==this.epoch)throw Error('STOPPED');
      controller.signal.throwIfAborted();
      this.checkAuthorization();
      evidence=this.driver ? this.driver.project(name,body) : projectEvidence(name,body);outcome='verified';
      if(!this.completedSteps.includes(name))this.completedSteps.push(name);
      this.record('evidence',`${name} 通过结构化验收`,{tool:name,result:body});return body;
    } catch(e){errorCode=controller.signal.aborted?'TOOL_CANCELLED':(/^[A-Z_0-9]+$/.test(e.message)?e.message:'TOOL_REQUEST_FAILED');outcome=controller.signal.aborted||epoch!==this.epoch?'cancelled':'failed';throw e;}
    finally {clearTimeout(timer);clearTimeout(flight.timer);this.globalFlights.delete(controller);this.controllers.delete(controller);this.active--;this.runningTools.delete(name);
      const result={...receipt,status:outcome,evidence:outcome==='verified'?evidence:null,errorCode,finishedAt:new Date().toISOString(),durationMs:Date.now()-started};
      this.receipts.push(result);this.record('receipt',`${name} 执行回执：${outcome}`,{receipt:result});}

  }
  async run(input,executor=null) {
    this.assertIdle();this.validateInput(input);this.assertScheduleAllowed(input);this.checkAuthorization();
    if(this.driver&&(input.goalAudit||(!this.allowPublicModel&&(input.plan||executor))))throw Error('PUBLIC_MODEL_BRIDGE_PENDING');
    this.driver?.reset();
    const goalAudit=input.goalAudit?validateGoalAudit(input.goalAudit,input):null;
    const plan=input.plan?(this.driver?validatePublicPlan:validatePlan)(input.plan,{...input,objective:input.objective ?? 'proof'}):null;
    const planAudit=plan?validatePlanAudit(input.planAudit):null;
    const executorSource=executor?validateExecutor(executor):null;if(executor&&!plan)throw Error('EXECUTOR_PLAN_REQUIRED');
    const scheduleMode=resolveSchedule(input.scheduleMode,plan);
    const approvals=this.events.filter(e=>e.kind==='approval');
    const approved=this.policyFresh;
    if(!approved && this.events.length){this.policy={...DEFAULT_POLICY};this.version++;}
    this.policyFresh=false;this.pending=null;this.taskId=randomUUID();this.target=input.target;this.goal=input.goal.trim();this.objective=input.objective ?? 'proof';
    this.scheduleMode=scheduleMode;this.runningTools.clear();
    this.goalAudit=goalAudit;this.plan=plan;this.planAudit=planAudit;this.executionMode=executor?'model':'deterministic';this.executorSource=executorSource;this.receipts=[];
    this.calls=0;this.events=approved?approvals:[];this.completedSteps=[];this.elapsedMs=0;
    return this.execute(false,executor);
  }
  async resume(executor=null) {
    this.assertIdle();
    if(this.status!=='paused'||!this.taskId)throw Error('NO_PAUSED_TASK');this.checkAuthorization();
    if(this.pending)throw Error('RESOLVE_PENDING_APPROVAL');
    if(this.scheduleMode==='parallel'&&this.policy.concurrency<2)throw Error('SCHEDULE_APPROVAL_REQUIRED');
    if(this.calls>=this.policy.maxCalls)throw Error('BUDGET_APPROVAL_REQUIRED');
    if(this.elapsed()>=this.policy.timeoutMs)throw Error('TIME_APPROVAL_REQUIRED');
    if(this.executionMode==='model')this.executorSource=validateExecutor(executor);else if(executor)throw Error('EXECUTOR_MODE_MISMATCH');
    this.policyFresh=false;
    return this.execute(true,executor);
  }
  restore(s) {
    this.assertIdle();
    if(!s || s.schemaVersion!==2 || !['running','paused'].includes(s.status) || !/^[0-9a-f-]{36}$/.test(s.taskId))throw Error('INVALID_CHECKPOINT');
    const restoredCriteria=s.criteriaBinding?validateFrozenCriteria(s.criteriaBinding,s.objective):null;if(s.criteriaSchemaVersion===1&&!restoredCriteria)throw Error('WEB_CRITERIA_BINDING_MISSING');if(this.criteriaBinding&&JSON.stringify(this.criteriaBinding)!==JSON.stringify(restoredCriteria))throw Error('WEB_CRITERIA_BINDING_INVALID');
    this.validateInput(s);validatePolicy(s.policy);
    if(this.driver&&(s.environment!==this.driver.environment||JSON.stringify(s.publicScope)!==JSON.stringify(this.driver.scope)||s.synthetic!==false||s.goalAudit||(!this.allowPublicModel&&(s.plan||s.executionMode==='model'))))throw Error('CHECKPOINT_ENVIRONMENT_MISMATCH');
    if(!this.driver&&s.environment&&s.environment!=='local-fixture')throw Error('CHECKPOINT_ENVIRONMENT_MISMATCH');
    if(!Number.isInteger(s.calls)||s.calls<0||s.calls>20||!Number.isFinite(s.elapsedMs)||s.elapsedMs<0||s.elapsedMs>120000||!Array.isArray(s.events)||s.events.length>500)throw Error('INVALID_CHECKPOINT');
    if(s.events.some(e=>!e||typeof e.time!=='string'||!Number.isFinite(Date.parse(e.time))||typeof e.kind!=='string'||typeof e.message!=='string'||e.message.length>10000))throw Error('INVALID_CHECKPOINT');
    const goalAudit=s.goalAudit?validateGoalAudit(s.goalAudit,s):null;
    const plan=s.plan?(this.driver?validatePublicPlan:validatePlan)(s.plan,s):null;const planAudit=plan?validatePlanAudit(s.planAudit):null;
    const receipts=validateReceipts(s.receipts ?? []);
    const scheduleMode=resolveSchedule(s.scheduleMode,plan);
    if(scheduleMode==='parallel'&&s.policy.concurrency<2)throw Error('SCHEDULE_APPROVAL_REQUIRED');
    const mode=s.executionMode ?? 'deterministic';if(!['model','deterministic'].includes(mode)||mode==='model'&&!plan)throw Error('EXECUTOR_MODE_MISMATCH');
    const executorSource=mode==='model'?validateExecutor({decide:()=>{},source:s.executorSource}):null;
    this.scheduleMode=scheduleMode;this.runningTools.clear();
    this.instanceId=randomUUID();this.receipts=receipts;this.executionMode=mode;this.executorSource=executorSource;this.executorWaiting=false;
    this.goalAudit=goalAudit;this.plan=plan;this.planAudit=planAudit;this.criteriaBinding=restoredCriteria;
    this.taskId=s.taskId;this.target=s.target;this.goal=s.goal;this.objective=s.objective;this.policy={...s.policy};
    this.calls=s.calls;this.elapsedMs=s.elapsedMs;this.events=structuredClone(s.events);this.pending=null;this.policyFresh=false;this.version++;this.status='paused';
    // A restarted lab is a new instance: previous evidence cannot satisfy this instance's objective.
    this.completedSteps=[];
    this.record('restore','已载入检查点，等待人工继续。靶场实例已更换，全部步骤将重新核验；累计调用与执行时间不重置。');
    return this.snapshot();
  }
  scheduler(){return scheduleGraph({objective:this.objective || 'proof',scheduleMode:this.driver?(this.plan?'plan':'health-first'):this.scheduleMode,plan:this.plan,concurrency:this.policy.concurrency,completed:this.completedSteps,running:[...this.runningTools],receipts:this.receipts,instanceId:this.instanceId,taskId:this.taskId});}
  budget(){return budgetView({calls:this.calls,policy:this.policy,elapsedMs:this.elapsed(),remainingSteps:this.scheduler().nodes.filter(n=>n.state!=='passed'&&n.state!=='running').length,active:this.active});}
  policySuggestion(){return suggestPolicy({status:this.status,graph:this.scheduler(),budget:this.budget(),policy:this.policy});}
  requestSuggestedPolicy(){this.assertIdle();if(this.pending)throw Error('RESOLVE_PENDING_APPROVAL');const suggestion=this.policySuggestion();if(suggestion.blocked.length)throw Error('POLICY_HARD_LIMIT_REACHED');if(!Object.keys(suggestion.patch).length)throw Error('NO_POLICY_SUGGESTION');return this.requestPolicy(suggestion.patch,{source:'scheduler',reason:suggestion.reasons.join('；')});}
  acceptanceReport(){if(this.driver){const context={instanceId:this.instanceId,taskId:this.taskId||null};return evaluatePublicCriteria(this.driver.acceptance(this.objective||this.criteriaBinding?.objective||'proof',this.receipts,context),this.criteriaBinding,this.receipts,context);}return buildAcceptance(this.objective || 'proof',this.receipts,{instanceId:this.instanceId,taskId:this.taskId || null});}
  evidenceFeedback(){return this.receipts.filter(r=>r.instanceId===this.instanceId&&r.taskId===this.taskId&&r.status==='verified').map(r=>({id:r.id,tool:r.tool,status:r.status,evidence:this.driver ? this.driver.project(r.tool,r.evidence) : projectEvidence(r.tool,r.evidence)}));}
  async modelStep(name,epoch,executor){
    if(this.status!=='running'||epoch!==this.epoch)throw Error('STOPPED');
    const controller=new AbortController();this.controllers.add(controller);this.executorWaiting=true;
    const context={taskId:this.taskId,planId:this.planAudit.id,stepIndex:this.plan.steps.findIndex(s=>s.tool===name),expectedTool:name,plan:structuredClone(this.plan),
      receipts:this.evidenceFeedback(),...(this.driver&&this.criteriaBinding?{phaseCriteria:structuredClone(this.criteriaBinding)}:{})};
    this.record('agent',`执行模型等待决策：${name}`,{source:this.executorSource,feedbackReceiptIds:context.receipts.map(r=>r.id)});
    try{
      if(this.status!=='running'||epoch!==this.epoch)throw Error('STOPPED');
      const proposed=await executor.decide(context,controller.signal);
      if(this.status!=='running'||epoch!==this.epoch)throw Error('STOPPED');
      const decision=validateDecision(proposed,context);
      this.record('agent',`执行模型提议：${decision.action}`,{decision,source:this.executorSource});
      if(decision.action==='pause'){this.stop('执行模型请求暂停：'+decision.reason);throw Error('EXECUTOR_PAUSED');}
    }finally{this.controllers.delete(controller);this.executorWaiting=false;this.emit(this.snapshot());}
  }
  async execute(resuming,executor=null) {
    this.status='running';this.settling=true;this.startedAt=Date.now();const epoch=++this.epoch;this.refreshGlobalPolicy();
    if(this.goalAudit&&!resuming)this.record('goal','人工确认的自然语言终点已绑定任务',{goalAudit:this.goalAudit});
    if(this.executionMode==='model')this.record('agent','执行角色会话已确认',{source:this.executorSource,resuming});
    if(this.plan&&!resuming)this.record('plan','经用户授权的模型计划已绑定任务',{plan:this.plan,planAudit:this.planAudit});
    this.record('planner',`${resuming?'人工恢复':'开始任务'}：终点 ${this.objective}；只运行尚未通过的登记检查。`);
    const timer=setTimeout(()=>this.stop('任务超时'),Math.max(1,this.policy.timeoutMs-this.elapsed()));
    try {
      const steps=(this.plan?this.plan.steps.map(s=>s.tool):OBJECTIVES[this.objective]).filter(name=>!this.completedSteps.includes(name));
      if(this.executionMode==='model'){
        for(const name of steps){await this.modelStep(name,epoch,executor);await this.tool(name,epoch);}
      }else{
      while(this.completedSteps.length<(this.plan?this.plan.steps.length:OBJECTIVES[this.objective].length)){
        if(this.status!=='running'||epoch!==this.epoch)throw Error('STOPPED');
        const wave=readyTools(this.scheduler(),this.completedSteps);
        if(!wave.length)throw Error('SCHEDULE_DEPENDENCY_BLOCKED');
        this.record('scheduler','派发就绪检查：'+wave.join(' + '),{mode:this.scheduleMode,wave});
        const results=await Promise.allSettled(wave.map(name=>this.tool(name,epoch).catch(e=>{this.stop('异常暂停：'+e.message);throw e;})));
        const failed=results.find(r=>r.status==='rejected');if(failed)throw failed.reason;
      }
      }
      if(this.status!=='running'||epoch!==this.epoch)throw Error('STOPPED');
      const acceptanceReport=this.acceptanceReport();if(!acceptanceReport.met)throw Error('ACCEPTANCE_INCOMPLETE');
      this.status='completed';this.record('result',`结构化终点 ${this.objective} 已通过；任务结束。`,{objective:this.objective,verifiedSteps:[...this.completedSteps],acceptanceReport});
    } catch(e) {if(this.status==='running')this.stop(`异常暂停：${e.message}`);}
    finally {clearTimeout(timer);clearTimeout(this.authorizationTimer);this.elapsedMs=this.elapsed();this.startedAt=0;this.settling=false;this.emit(this.snapshot());}
    return this.snapshot();
  }
  stop(reason='人工停止') {
    if(this.status!=='running')return;
    this.status='paused';this.epoch++;
    for(const c of this.controllers)c.abort();
    this.record('stop',reason+'；停止派发新动作，等待在途请求取消。');
  }
}
