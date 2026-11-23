import {publicReviewContext,validatePublicReview,reviewPublicPlan} from './public-review.mjs';
import {randomUUID} from 'node:crypto';
import {OBJECTIVES} from './MODIFIED_FILE.mjs';
import {normalizePlanInput,validatePlan} from './plan-schema.mjs';
import {validateDecision} from './execution-agent.mjs';
import {validateModelConfig} from './model-config.mjs';
export function abortable(promise,signal){
  return new Promise((resolve,reject)=>{
    const abort=()=>reject(Error('MODEL_CANCELLED'));signal.addEventListener('abort',abort,{once:true});
    Promise.resolve(promise).then(resolve,reject).finally(()=>signal.removeEventListener('abort',abort));
    if(signal.aborted)abort();
  });
}
export class ChatTask {
  constructor({engine,modelSession,chat,projects,journal,generate,decide,review=reviewPublicPlan,emit=()=>{}}){
    Object.assign(this,{engine,modelSession,chat,projects,journal,generate,decide,review,emit});this.job=null;this.last=null;this.revision=0;
  }
  get busy(){return !!this.job;}
  publicJob(j){if(!j)return null;return {id:j.id,sessionId:j.sessionId,projectId:j.projectId,taskId:j.taskId,phase:j.phase,environment:j.environment,target:j.input.target,resume:j.resume,objective:j.input.objective,goal:j.input.goal,errorCode:j.errorCode||null};}
  snapshot(){return {revision:this.revision,busy:this.busy,current:this.publicJob(this.job)||this.last};}
  publish(){this.revision++;this.emit(this.snapshot());}
  bindState(s){
    const j=this.job;if(!j||j.phase!=='executing'||!s.taskId||s.taskId===j.previousTaskId)return;
    if(j.taskId&&j.taskId!==s.taskId)return;
    if(s.environment!==j.environment)return;
    if(s.target!==j.input.target||s.goal!==j.input.goal||s.objective!==j.input.objective)throw Error('CHAT_TASK_BINDING_MISMATCH');
    j.taskId=s.taskId;
    this.chat.bindings.set(j.environment+':'+s.taskId,j.sessionId);
    this.projects.bindings.set(j.environment+':'+s.taskId,j.projectId);
  }
  stop(){
    if(!this.job)return this.snapshot();const j=this.job;j.controller.abort();this.modelSession.cancel();
    if(j.taskId===j.engine.taskId)j.engine.stop('人工暂停对话任务');
    j.phase='cancelling';this.publish();return this.snapshot();
  }
  scope(input,engine=this.engine,resume=false){
    engine.checkAuthorization();
    const tools=resume?engine.plan.steps.filter(s=>!engine.completedSteps.includes(s.tool)).map(s=>s.tool):OBJECTIVES[input.objective];
    for(const [i,tool] of tools.entries())engine.globalPolicy?.check({environment:engine.driver?.environment||'local-fixture',tool,calls:(resume?engine.calls:0)+i,active:0,elapsedMs:resume?engine.elapsed():0});
  }
  async start({sessionId,text,objective,plannerConfig,executorConfig,reviewerConfig=null,bridge=null},approve){
    const engine=bridge?.engine||this.engine,resuming=bridge?.resume===true,environment=engine.driver?.environment||'local-fixture';
    if(this.busy||this.chat.busy)throw Error('CHAT_TASK_BUSY');engine.assertIdle();
    if(resuming&&(engine.status!=='paused'||engine.executionMode!=='model'||!engine.plan))throw Error('WEB_MODEL_REAUTH_REQUIRED');
    if(this.modelSession.busy)throw Error('MODEL_BUSY');if(engine.pending)throw Error('RESOLVE_PENDING_APPROVAL');
    if(resuming&&engine.calls+engine.plan.steps.filter(s=>!engine.completedSteps.includes(s.tool)).length>engine.policy.maxCalls)throw Error('BUDGET_APPROVAL_REQUIRED');
    if(resuming&&engine.elapsed()>=engine.policy.timeoutMs)throw Error('TIME_APPROVAL_REQUIRED');
    const cleanPlanner=validateModelConfig(plannerConfig,{requireKey:!resuming}),cleanExecutor=validateModelConfig(executorConfig);
    if(reviewerConfig&&environment!=='public-web')throw Error('PUBLIC_REVIEW_ONLY');
    const cleanReviewer=reviewerConfig?validateModelConfig(reviewerConfig):null;
    const keys=[plannerConfig.key,executorConfig.key,reviewerConfig?.key].filter(Boolean);
    const redact=s=>keys.reduce((v,k)=>v.split(k).join('[REDACTED]'),s);
    const input=(bridge?.normalize||normalizePlanInput)({target:engine.driver?.scope.url||'localhost',goal:typeof text==='string'?redact(text):text,objective});
    const origin=environment+':'+engine.taskId;if(resuming)sessionId=this.chat.bindings.get(origin)||sessionId;
    this.scope(input,engine,resuming);this.chat.session(sessionId);
    if(this.chat.session(sessionId).messages.length>160)throw Error('CHAT_TASK_HISTORY_CAPACITY');
    if(this.projects.error||this.projects.saveError)throw Error('PROJECT_STORE_UNAVAILABLE');
    const project=(engine.authorization?this.projects.data.projects.find(p=>p.id===engine.authorization.projectId):null)||(resuming?this.projects.data.projects.find(p=>p.milestones.some(m=>m.taskId===engine.taskId&&m.environment===environment)):null)||this.projects.data.projects.find(p=>p.id===this.projects.data.activeId);
    if(!project||!resuming&&project.milestones.length>=200)throw Error('MILESTONE_LIMIT');
    const maxRequests=(resuming?engine.plan.steps.filter(s=>!engine.completedSteps.includes(s.tool)).length:1+OBJECTIVES[objective].length)+(cleanReviewer?1:0);
    if(this.modelSession.calls+maxRequests>(this.modelSession.limit??5))throw Error('MODEL_SESSION_BUDGET_5');
    const j={id:randomUUID(),sessionId,projectId:project.id,taskId:resuming?engine.taskId:null,previousTaskId:resuming?null:engine.taskId,engine,environment,resume:resuming,input,phase:'confirming',controller:new AbortController(),messageId:null,errorCode:null};
    this.job=j;this.publish();let accepted=false;
    const current=()=>this.job===j&&!j.controller.signal.aborted;
    const ensure=()=>{if(!current())throw Error('MODEL_CANCELLED');};
    const progress=(phase,text,extra={})=>{j.phase=phase;this.chat.update(sessionId,j.messageId,{text,...extra});this.publish();};
    try{
      this.chat.append(sessionId,{role:'user',text:input.goal,channel:'task'});
      j.messageId=this.chat.append(sessionId,{role:'control',text:'等待确认目标范围、登记任务与模型数据发送范围。',channel:'task',status:'streaming'});
      const yes=await abortable(approve({input,project:{id:project.id,title:project.title},planner:cleanPlanner,executor:cleanExecutor,reviewer:cleanReviewer,maxRequests,tools:[...OBJECTIVES[objective]],environment,criteriaBinding:engine.criteriaBinding,authorization:engine.authorization,scope:engine.driver?.scope||null,resume:resuming,previousTaskId:resuming?engine.taskId:null,runId:j.id}),j.controller.signal);
      ensure();if(yes!==true){progress('declined','已取消：未调用模型，未启动工具。',{status:'cancelled'});return {accepted:false,status:'declined'};}
      accepted=true;const acceptedAt=new Date().toISOString();this.scope(input,engine,resuming);
      let plan=engine.plan,audit=engine.planAudit;
      if(!resuming){
      progress('planning','用户已授权本次固定工具目录；正在生成并校验计划。');
      const generated=await this.modelSession.run({kind:'planner',approve:async()=>true,isCurrent:current,
        invoke:(signal,onUsage)=>abortable((bridge?.generate||this.generate)({...plannerConfig,signal:AbortSignal.any([signal,j.controller.signal]),onUsage},input),AbortSignal.any([signal,j.controller.signal]))});
      ensure();
      plan=(bridge?.validatePlan||validatePlan)(generated,input);plan.summary=redact(plan.summary);for(const step of plan.steps)step.reason=redact(step.reason);
      (bridge?.validatePlan||validatePlan)(plan,input);this.scope(input,engine,resuming);engine.assertIdle();
      const source={protocol:cleanPlanner.protocol,model:cleanPlanner.model};
      audit={id:j.id,acceptedAt,source};
      this.journal.append({id:j.id,input,plan,source,status:'consumed',approvalMode:'user-approved-fixed-catalog',acceptedAt,environment,sessionId,projectId:j.projectId,authorizedTools:OBJECTIVES[objective]});
      this.chat.append(sessionId,{role:'planner',channel:'task',text:'计划符合已批准的固定目录，将自动开始登记检查。',summary:plan.summary,details:JSON.stringify(plan,null,2),source});
      }else this.journal.append({id:j.id,status:'resumed',approvalMode:'user-approved-fixed-catalog',acceptedAt,taskId:engine.taskId,environment,sessionId,projectId:j.projectId});
      if(cleanReviewer){
        progress('reviewing','独立审查模型正在检查已批准计划；尚未派发本轮工具。');
        const reviewId=randomUUID(),context=publicReviewContext({reviewId,input,plan,engine,resume:resuming});
        const source={protocol:cleanReviewer.protocol,model:cleanReviewer.model};
        const record={id:reviewId,kind:'public-plan-review',runId:j.id,taskId:resuming?engine.taskId:null,environment,sessionId,projectId:j.projectId,context,source,acceptedAt};
        this.journal.append({...record,status:'review-pending'});
        try{
          const result=await this.modelSession.run({kind:'review',approve:async()=>true,isCurrent:current,
            invoke:(signal,onUsage)=>{const combined=AbortSignal.any([signal,j.controller.signal]);return abortable(this.review({...reviewerConfig,signal:combined,onUsage},structuredClone(context)),combined);}});
          ensure();
          const verdict=validatePublicReview(result,context);verdict.summary=redact(verdict.summary);
          if(publicReviewContext({reviewId,input,plan,engine,resume:resuming}).binding!==context.binding)throw Error('PUBLIC_REVIEW_STALE');
          this.scope(input,engine,resuming);engine.assertIdle();
          this.journal.append({...record,status:'review-complete',verdict});
          this.chat.append(sessionId,{role:'reviewer',channel:'task',environment,text:verdict.verdict==='allow'?'独立审查：允许继续已批准目录（仍受程序权限检查）。':'独立审查：建议暂停；未启动本轮工具。',summary:verdict.summary,details:JSON.stringify({context,verdict},null,2),source});
          if(verdict.verdict==='pause'){progress('review-paused','审查建议暂停；未发送本轮目标请求。可调整任务说明后重新授权；现有任务与历史保持。',{status:'cancelled'});return {accepted:true,status:'review-paused',taskId:j.taskId};}
        }catch(e){
          const errorCode=/^[A-Z][A-Z_0-9]+$/.test(e.message)?e.message:'PUBLIC_REVIEW_FAILED';
          this.journal.append({...record,status:'review-failed',errorCode});throw e;
        }
      }
      progress('executing','正在执行登记任务；工具证据将逐步回传。');
      bridge?.activate();
      let boundTask=null,left=resuming?plan.steps.filter(s=>!engine.completedSteps.includes(s.tool)).length:plan.steps.length;
      const executor={source:{protocol:cleanExecutor.protocol,model:cleanExecutor.model},decide:async(context,toolSignal)=>{
        ensure();if(left<=0||JSON.stringify(context.plan)!==JSON.stringify(plan)||boundTask&&boundTask!==context.taskId)throw Error('EXECUTOR_LEASE_INVALID');boundTask=context.taskId;left--;
        engine.globalCheck(context.expectedTool);
        const answer=await this.modelSession.run({kind:'executor',approve:async()=>true,isCurrent:()=>current()&&!toolSignal.aborted,
          invoke:(signal,onUsage)=>{const combined=AbortSignal.any([signal,toolSignal,j.controller.signal]);return abortable((bridge?.decide||this.decide)({...executorConfig,signal:combined,onUsage},context),combined);}});
        ensure();const decision=validateDecision(answer,context);return {...decision,reason:redact(decision.reason)};
      }};
      const state=await (resuming?engine.resume(executor):engine.run({...input,plan,planAudit:audit,scheduleMode:'auto'},executor));
      // stop() changes the phase, but the final Engine snapshot still contains observed evidence.
      const completed=state.status==='completed'&&state.acceptanceReport.met===true;
      progress(completed?'completed':'paused',completed?(environment==='public-web'?'所选公网检查及冻结的阶段条件已满足，不代表确认漏洞或利用成功；项目保持开放。':'本阶段已通过真实工具验收；项目保持开放，可追加下一阶段。'):'本阶段未达标或已暂停，请查看验收报告中的实际值。修改项目标准不会改写本任务；已发生请求不能撤回，恢复需重新确认模型会话。',{status:completed?'complete':'cancelled'});
      return {accepted:true,status:completed?'completed':'paused',taskId:state.taskId};
    }catch(e){
      j.errorCode=/^[A-Z][A-Z_0-9]+$/.test(e.message)?e.message:'CHAT_TASK_FAILED';
      const cancelled=j.controller.signal.aborted||e.message==='MODEL_CANCELLED';
      j.phase=cancelled?'cancelled':'failed';
      if(j.taskId===j.engine.taskId)j.engine.stop('对话任务停止：'+j.errorCode);
      if(j.messageId)try{this.chat.update(sessionId,j.messageId,{text:cancelled?'本次对话任务已取消，不会自动重试。':'对话任务未完成：'+j.errorCode,status:cancelled?'cancelled':'failed',errorCode:j.errorCode});}catch{this.chat.saveError='CHAT_TASK_SAVE_FAILED';}
      return {accepted,status:j.phase,errorCode:j.errorCode,taskId:j.taskId};
    }finally{
      plannerConfig.key='';executorConfig.key='';if(reviewerConfig)reviewerConfig.key='';keys.fill('');this.last=this.publicJob(j);this.job=null;this.publish();
    }
  }
}
