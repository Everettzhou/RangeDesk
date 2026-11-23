const {app,BrowserWindow,ipcMain,dialog}=require('electron');
const {join}=require('node:path');
const {pathToFileURL}=require('node:url');
const fs=require('node:fs');
const {fork}=require('node:child_process');
app.setPath('userData',process.env.RANGEDESK_DATA || join(app.getPath('appData'),'RangeDesk-Prototype'));
let publicNetwork,publicHistory,webWorkflow,webStore,chat,projects,globalPolicy,chatTask,authorizationStore,criteriaStore,campaignAuthorization,campaignRequests,campaignTask,campaignStore,closing=false;
function send(channel,value){if(!closing&&win&&!win.isDestroyed()&&!win.webContents.isDestroyed())win.webContents.send(channel,value);}
let win,engine,lab,taskStore,modelSession,profileStore,plans,planJournal,goals,goalJournal,plannerRevision=0,executorBusy=false,executorConsentBusy=false,lastSaveError='';
function assertModelAvailable(){if(chatTask?.busy||campaignTask?.busy)throw Error('CHAT_TASK_BUSY');if(executorBusy||executorConsentBusy)throw Error('EXECUTOR_BUSY');}
function planBinding(){return JSON.stringify({revision:plannerRevision,goalRevision:goals?.revision || 0,taskId:engine.taskId || null,version:engine.version,epoch:engine.epoch,pendingId:engine.pending?.id || null});}
function invalidatePlan(reason){plannerRevision++;return plans?.invalidate(reason);}
const ui=pathToFileURL(join(__dirname,'index.html')).href;
function snapshot(){return {...engine.snapshot(),modelBudget:modelSession?.snapshot(),saveError:lastSaveError};}
function save(state){
  chatTask?.bindState(state);chat?.capture('local-fixture',state);projects?.capture('local-fixture',state);
  state={...state,modelBudget:modelSession?.snapshot()};
  try{taskStore.save(state);lastSaveError='';}catch(e){lastSaveError='本地日志保存失败：'+(e.code || 'WRITE_FAILED');}
  send('state',{...state,saveError:lastSaveError});
}
function handle(name,fn){ipcMain.handle(name,async(event,...args)=>{
  if(event.sender!==win.webContents || event.senderFrame!==win.webContents.mainFrame || event.senderFrame?.url!==ui)throw Error('INVALID_SENDER');
  return fn(...args);
});}
app.whenReady().then(async()=>{
  const {GlobalPolicy}=await import('./project-policy.mjs');
  const {Projects}=await import('./projects.mjs');
  const sendProject=()=>{send('projectState',{projects:projects.snapshot(),policy:globalPolicy.snapshot(),authorization:authorizationStore?.snapshot(),publicCriteria:criteriaStore?.snapshot(),campaignAuthorization:campaignAuthorization?.snapshot()});};
  projects=new Projects({directory:app.getPath('userData'),emit:sendProject});
  globalPolicy=new GlobalPolicy({directory:app.getPath('userData'),emit:()=>{engine?.refreshGlobalPolicy();webWorkflow?.engine?.refreshGlobalPolicy();publicNetwork?.refreshGlobalPolicy();campaignTask?.engine?.refresh();sendProject();}});
  const {PublicAuthorization}=await import('./public-authorization.mjs');
  authorizationStore=new PublicAuthorization({directory:app.getPath('userData'),projectExists:id=>!projects.error&&projects.data.projects.some(p=>p.id===id),emit:()=>{webWorkflow?.engine?.refreshGlobalPolicy();const j=chatTask?.job;if(j?.environment==='public-web'){try{j.engine.checkAuthorization();}catch{chatTask.stop();}}sendProject();}});
  const {PublicCriteria}=await import('./public-criteria.mjs');
  criteriaStore=new PublicCriteria({directory:app.getPath('userData'),projectExists:id=>!projects.error&&projects.data.projects.some(p=>p.id===id),emit:sendProject});
  const {CampaignAuthorization}=await import('./campaign-authorization.mjs');
  campaignAuthorization=new CampaignAuthorization({directory:app.getPath('userData'),projectExists:id=>!projects.error&&projects.data.projects.some(p=>p.id===id),emit:()=>{campaignTask?.engine?.refresh();sendProject();}});
  const {CampaignRequests}=await import('./campaign-requests.mjs');
  campaignRequests=new CampaignRequests({directory:app.getPath('userData'),authorization:campaignAuthorization,emit:s=>send('extensionState',s)});
  const {ChatStore,ChatService}=await import('./chat-store.mjs');
  const {streamChat}=await import('./chat-stream.mjs');
  chat=new ChatService({store:new ChatStore(app.getPath('userData')),emit:state=>{send('chatState',{...state,modelBudget:modelSession?.snapshot()});}});
  const {PublicNetworkSession,PublicHistory}=await import('./public-network.mjs');
  publicHistory=new PublicHistory(app.getPath('userData'));
  publicNetwork=new PublicNetworkSession({globalPolicy,persist:record=>publicHistory.append(record),emit:state=>{send('publicState',state);}});
  const {mapGoal,GoalCoordinator,GoalJournal}=await import('./goal-mapper.mjs');
  const {normalizeGoalInput}=await import('./goal-contract.mjs');
  goalJournal=new GoalJournal(app.getPath('userData'));
  goals=new GoalCoordinator({persist:record=>goalJournal.append(record),emit:value=>{send('goalState',value);}});
  const {decideNext}=await import('./execution-agent.mjs');
  const {Engine}=await import('./MODIFIED_FILE.mjs');
  const {generatePlan,PlanCoordinator,PlanJournal}=await import('./planner.mjs');
  const {normalizePlanInput}=await import('./plan-schema.mjs');
  planJournal=new PlanJournal(app.getPath('userData'));
  plans=new PlanCoordinator({persist:record=>planJournal.append(record),emit:plan=>{send('plan',plan);}});
  const {review,testConnection}=await import('./models.mjs');
  const {validateModelConfig}=await import('./model-config.mjs');
  const {ProfileStore}=await import('./profiles.mjs');
  profileStore=new ProfileStore(app.getPath('userData'));
  const {TaskStore}=await import('./store.mjs');
  const {ReviewSession}=await import('./review-session.mjs');
  taskStore=new TaskStore(app.getPath('userData'));modelSession=new ReviewSession();
  const {WebWorkflow}=await import('./web-workflow.mjs');
  webStore=new TaskStore(join(app.getPath('userData'),'public-web'));
  webWorkflow=new WebWorkflow({store:webStore,globalPolicy,authorizationStore,criteriaStore,activeProject:()=>projects.data.activeId,emit:state=>{chatTask?.bindState(state.task||{});chat?.capture('public-web',state.task);projects?.capture('public-web',state.task);send('webState',state);}});
  lab=fork(join(__dirname,'lab.mjs'),[],{execPath:process.execPath,env:{...process.env,ELECTRON_RUN_AS_NODE:'1'},stdio:['ignore','ignore','ignore','ipc'],windowsHide:true});
  const info=await new Promise((resolve,reject)=>{
    const finish=(err,value)=>{clearTimeout(t);lab.off('error',fail);lab.off('exit',exited);err?reject(err):resolve(value);};
    const fail=e=>finish(e),exited=()=>finish(Error('LAB_EXIT'));
    const t=setTimeout(()=>finish(Error('LAB_START_TIMEOUT')),10000);
    lab.once('message',x=>finish(null,x));lab.once('error',fail);lab.once('exit',exited);
  });
  engine=new Engine({...info,globalPolicy,emit:save});
  const {ChatTask}=await import('./chat-task.mjs');
  const {normalizePublicPlanInput,validatePublicPlan,generatePublicPlan,decidePublicNext}=await import('./public-model.mjs');
  chatTask=new ChatTask({engine,modelSession,chat,projects,journal:planJournal,
    generate:(config,input)=>generatePlan(config,input,fetch,[],{catalogConsent:true}),decide:decideNext,
    emit:state=>send('chatTaskState',state)});
  const {CampaignTask}=await import('./campaign-task.mjs');const {CampaignStore}=await import('./campaign-store.mjs');
  campaignStore=new CampaignStore(app.getPath('userData'));
  campaignTask=new CampaignTask({requests:campaignRequests,authorization:campaignAuthorization,globalPolicy,store:campaignStore,chat,projects,modelSession,emit:state=>send('campaignState',state)});
  lab.on('exit',()=>engine.stop('靶场子进程已退出'));
  lab.on('error',()=>engine.stop('靶场子进程异常'));
  let previous=null;
  try{previous=taskStore.previous();}catch(e){lastSaveError=e.message;}
  win=new BrowserWindow({width:1360,height:960,minWidth:1000,minHeight:720,title:'RangeDesk · 任务工作台',backgroundColor:'#0c1220',webPreferences:{preload:join(__dirname,'preload.cjs'),contextIsolation:true,nodeIntegration:false,sandbox:true}});
  win.once('close',()=>{closing=true;});
  win.webContents.setWindowOpenHandler(()=>({action:'deny'}));
  win.webContents.on('will-navigate',(e,url)=>{if(url!==ui)e.preventDefault();});
  async function authorizeExecutor(auth,plan,remainingSteps){
    assertModelAvailable();if(modelSession.busy)throw Error('MODEL_BUSY');
    if(!auth||typeof auth.profileId!=='string')throw Error('EXECUTOR_PROFILE_REQUIRED');
    const profile=profileStore.list().profiles.find(p=>p.id===auth.profileId);if(!profile)throw Error('PROFILE_NOT_FOUND');
    const config={...profile,key:auth.key};const clean=validateModelConfig(config);
    if(modelSession.calls+remainingSteps>(modelSession.limit??5))throw Error('MODEL_SESSION_BUDGET_5');
    executorConsentBusy=true;
    let approved=false;
    try{
      const choice=await dialog.showMessageBox(win,{type:'question',buttons:['取消','允许本次逐步执行'],defaultId:0,cancelId:0,message:'确认启用模型执行角色？',detail:`执行模型：${clean.model}（${clean.protocol}）\n地址：${clean.endpoint}\n最多 ${remainingSteps} 次模型请求，每次输出上限 ${clean.maxOutputTokens} tokens。\n后续步骤会自动发送本计划和当前任务当前实例的已验证工具回执；不发送其他任务或本机文件。请求可能产生 API 费用。模型只能建议执行下一项已采纳工具或暂停，控制层负责校验与派发。暂停后继续需要再次确认和密钥。`});
      approved=choice.response===1;
    }finally{executorConsentBusy=false;if(!approved){config.key='';auth.key='';}}
    if(!approved)return null;
    let left=remainingSteps,released=false,boundTask=null;
    const descriptor={source:{protocol:clean.protocol,model:clean.model},
      dispose:()=>{released=true;config.key='';auth.key='';descriptor.decide=null;},
      decide:async(context,signal)=>{
        if(released||left<=0||JSON.stringify(context.plan)!==JSON.stringify(plan))throw Error('EXECUTOR_LEASE_INVALID');
        if(boundTask&&boundTask!==context.taskId)throw Error('EXECUTOR_LEASE_INVALID');boundTask=context.taskId;left--;
        return modelSession.run({kind:'executor',approve:async()=>true,isCurrent:()=>!released&&!signal.aborted,
          invoke:(sessionSignal,onUsage)=>decideNext({...config,onUsage,signal:AbortSignal.any([signal,sessionSignal])},context)});
      }
    };return descriptor;
  }
  function startExecution(task,executor,resume=false){
    executorBusy=!!executor;
    const pending=resume?engine.resume(executor):engine.run(task,executor);
    pending.catch(e=>engine.record('error',e.message)).finally(()=>{executor?.dispose();executorBusy=false;});
    return {accepted:true};
  }
  const webConfirm=async({scope,task,resume,authorization,criteriaBinding})=>{
    const answer=await dialog.showMessageBox(win,{type:'question',buttons:['取消','确认执行所列测试'],defaultId:0,cancelId:0,message:resume?'继续此公网 Web 测试？':'确认此单接口在测试范围内？',detail:JSON.stringify({criteriaBinding,authorization,url:scope.url,resolver:scope.resolver,proxyPort:scope.proxyPort,objective:task.objective,steps:['health: GET 基线','metadata: GET 随机 Origin','proof: 本地证据比较'],limits:'串行、每个完整流程最多 2 个目标 GET，失败不重试；不携带 Cookie 或登录凭据；不跟随重定向；不保存正文',effect:'请选择已确认无写入副作用的 GET 接口。真实系统可能产生访问日志。清空任务不会恢复业务系统。完成不等于漏洞确认。',models:'本轮不向模型发送公网证据。'},null,2)});
    return answer.response===1;
  };
  handle('projectState',()=>({projects:projects.snapshot(),policy:globalPolicy.snapshot(),authorization:authorizationStore?.snapshot(),publicCriteria:criteriaStore?.snapshot(),campaignAuthorization:campaignAuthorization?.snapshot()}));
  handle('authorizationPropose',(grant,reason)=>{projects.select(projects.data.activeId);return authorizationStore.propose(projects.data.activeId,grant,reason);});
  handle('authorizationDecide',async(id,yes)=>{
    if(typeof yes!=='boolean')throw Error('BOOLEAN_APPROVAL_REQUIRED');
    if(yes){const p=authorizationStore.snapshot().pending;if(!p||p.id!==id)throw Error('WEB_AUTH_APPROVAL_STALE');const project=projects.data.projects.find(x=>x.id===p.projectId);const answer=await dialog.showMessageBox(win,{type:'question',buttons:['取消','批准此项目授权变更'],defaultId:0,cancelId:0,message:'确认此公网接口的测试授权范围？',detail:JSON.stringify({project:{id:p.projectId,title:project?.title},...p,limits:'仅已有单 HTTPS URL 只读 Web 目录；不是通配域名/网段，不新增工具。请自行确认真实授权和无写入副作用。已发生请求无法撤销；撤销或到期停止后续并尝试取消在途请求。'},null,2)});yes=answer.response===1;}
    return authorizationStore.decision(id,yes);
  });
  handle('criteriaPropose',(settings,reason)=>{projects.select(projects.data.activeId);return criteriaStore.propose(projects.data.activeId,settings,reason);});
  handle('criteriaDecide',async(id,yes)=>{
    if(typeof yes!=='boolean')throw Error('BOOLEAN_APPROVAL_REQUIRED');
    if(yes){const p=criteriaStore.snapshot().pending;if(!p||p.id!==id)throw Error('WEB_CRITERIA_APPROVAL_STALE');const project=projects.data.projects.find(x=>x.id===p.projectId);const answer=await dialog.showMessageBox(win,{type:'question',buttons:['取消','批准新任务的验收标准'],defaultId:0,cancelId:0,message:'确认本项目公网阶段验收标准变更？',detail:JSON.stringify({project:{id:p.projectId,title:project?.title},...p,effect:'仅新建任务采用新版本；运行中、暂停及历史任务维持原标准，不会因放宽标准被改判成功。只比较已有状态码/跨域观察，不增加请求、工具或目标；满足不等于漏洞确认。'},null,2)});yes=answer.response===1;}
    return criteriaStore.decision(id,yes);
  });
  async function campaignImpact(pending){
    const answer=await dialog.showMessageBox(win,{type:'warning',buttons:['拒绝此动作','仅批准这一次'],defaultId:0,cancelId:0,message:pending.action?.parentActionId?'批准这一次恢复请求？':'批准这一次高影响漏洞验证？',detail:JSON.stringify({taskId:pending.taskId,action:pending.action,recovery:pending.recovery,binding:{actionHash:pending.actionHash,contractFingerprint:pending.contractFingerprint,globalPolicyVersion:pending.globalPolicyVersion,expires:new Date(pending.expires).toISOString()},effect:'批准仅适用于上述精确请求摘要，不扩展到其他目标、账号或后续动作。已发生的业务效果不能撤回；未独立验证的恢复不宣称完成。'},null,2)});return answer.response===1;
  }
  function assertCampaignAvailable(){assertModelAvailable();if(webWorkflow.busy())throw Error('TASK_BUSY');}
  handle('campaignAuthorizationPropose',(grant,reason)=>{projects.select(projects.data.activeId);return campaignAuthorization.propose(projects.data.activeId,grant,reason);});
  handle('campaignAuthorizationDecide',async(id,yes)=>{
    if(typeof yes!=='boolean')throw Error('BOOLEAN_APPROVAL_REQUIRED');if(yes){const p=campaignAuthorization.snapshot().pending;if(!p||p.id!==id)throw Error('CAMPAIGN_APPROVAL_STALE');const answer=await dialog.showMessageBox(win,{type:'warning',buttons:['取消','批准此活动合同'],defaultId:0,cancelId:0,message:'批准自适应漏洞验证的目标、账号别名、动作和预算？',detail:JSON.stringify({...p,meaning:'合同只允许登记动作；高影响动作仍需逐次批准。模型不能新增目标、账号、方法、参数或恢复操作。'},null,2)});yes=answer.response===1;}return campaignAuthorization.decision(id,yes);
  });
  handle('extensionState',()=>campaignRequests.snapshot());
  handle('extensionRequest',input=>{if(!input||Object.keys(input).sort().join(',')!=='input,taskId'||input.taskId!==campaignTask.engine?.taskId)throw Error('EXTENSION_TASK_REQUIRED');return campaignRequests.request(campaignTask.engine,input.input);});
  handle('extensionDecide',async(id,yes)=>{
    if(typeof yes!=='boolean')throw Error('BOOLEAN_APPROVAL_REQUIRED');const row=campaignRequests.pending(id);if(yes){if(row.input.kind!=='budget')throw Error('EXTENSION_ASSET_REQUIRES_CONTRACT');const version=globalPolicy.data.version;const a=await dialog.showMessageBox(win,{type:'warning',buttons:['取消','批准累计预算上限'],defaultId:0,cancelId:0,message:'追加本任务预算？用量不清零，不自动继续。',detail:JSON.stringify({request:row,globalRules:globalPolicy.data.rules,meaning:'仍受最新全局规则、原合同范围与应用会话模型额度限制。'},null,2)});if(a.response!==1)return campaignRequests.snapshot();if(globalPolicy.data.version!==version)throw Error('EXTENSION_RULES_CHANGED');}return campaignRequests.decide(id,yes);
  });
  handle('extensionStageAsset',id=>{if(campaignTask.busy)throw Error('CAMPAIGN_BUSY');const row=campaignRequests.pending(id);if(row.binding.projectId!==projects.data.activeId)throw Error('EXTENSION_PROJECT_MISMATCH');return campaignRequests.stageAsset(id);});
  handle('modelBudgetPropose',limit=>modelSession.proposeBudget(limit));
  handle('modelBudgetDecide',async(id,yes)=>{if(typeof yes!=='boolean')throw Error('BOOLEAN_APPROVAL_REQUIRED');if(yes){const p=modelSession.snapshot().budgetPending;if(!p||p.id!==id)throw Error('MODEL_BUDGET_STALE');const a=await dialog.showMessageBox(win,{type:'warning',buttons:['取消','批准模型调用上限'],defaultId:0,cancelId:0,message:'追加本次应用会话模型预算？可能产生费用，不自动发出请求。',detail:JSON.stringify({...p,used:modelSession.calls,hardLimit:20},null,2)});if(a.response!==1)return modelSession.snapshot();}const s=modelSession.decideBudget(id,yes);send('chatState',{...chat.snapshot(),modelBudget:s});send('state',snapshot());return s;});
  handle('campaignState' ,()=>campaignTask.snapshot());
  handle('campaignStop',()=>campaignTask.stop());
  handle('campaignEnqueue',input=>{if(!input||Object.keys(input).some(k=>!['taskId','sessionId','text','requestId','transientSecrets'].includes(k)))throw Error('CAMPAIGN_QUEUE_INPUT_INVALID');try{return campaignTask.enqueue(input);}finally{if(Array.isArray(input.transientSecrets))input.transientSecrets.fill('');}});
  handle('campaignQueueCancel',input=>{if(!input||Object.keys(input).some(k=>!['taskId','sessionId','instructionId'].includes(k)))throw Error('CAMPAIGN_QUEUE_INPUT_INVALID');return campaignTask.cancelQueued(input);});
  handle('campaignRun',async input=>{
    assertCampaignAvailable();if(!input||Object.keys(input).some(k=>!['sessionId','text','profileId','key','executorProfileId','executorKey','reviewEnabled','reviewerProfileId','reviewerKey','connection','credentials','resume','append','queueId'].includes(k)))throw Error('CAMPAIGN_INPUT_INVALID');if(input.queueId!==undefined&&(typeof input.queueId!=='string'||input.append!==true||input.resume===true||input.text))throw Error('CAMPAIGN_QUEUE_INPUT_INVALID');const resume=input.resume===true,append=input.append===true;if(input.append!==undefined&&typeof input.append!=='boolean'||append&&resume||input.resume!==undefined&&typeof input.resume!=='boolean'||input.reviewEnabled!==undefined&&typeof input.reviewEnabled!=='boolean')throw Error('CAMPAIGN_INPUT_INVALID');
    const profiles=profileStore.list().profiles,planner=profiles.find(p=>p.id===input.profileId),executor=profiles.find(p=>p.id===(input.executorProfileId||input.profileId));if(!planner||!executor)throw Error('PROFILE_NOT_FOUND');const plannerConfig={...planner,key:input.key},executorConfig={...executor,key:executor.id===planner.id?(input.executorKey||input.key):input.executorKey},reviewer=input.reviewEnabled?profiles.find(p=>p.id===input.reviewerProfileId):null;if(input.reviewEnabled&&!reviewer)throw Error('PROFILE_NOT_FOUND');const reviewerConfig=reviewer?{...reviewer,key:input.reviewerKey}:null;
    try{return await (input.queueId?campaignTask.dispatchQueued.bind(campaignTask):campaignTask.start.bind(campaignTask))({instructionId:input.queueId,sessionId:input.sessionId,text:input.text,plannerConfig,executorConfig,reviewerConfig,connection:input.connection,credentials:input.credentials||{},resume,append},async consent=>{
      invalidatePlan('自适应活动授权');const answer=await dialog.showMessageBox(win,{type:'warning',buttons:['取消','批准冻结合同并自动分析'],defaultId:0,cancelId:0,message:append?'为同一任务追加新阶段？':resume?'重新授权继续此自适应活动？':'批准此自适应漏洞验证活动？',detail:JSON.stringify({...consent,approval:'合同内分析和无需新增权限的步骤自动继续；高影响动作逐次暂停批准。401/403 会记录并尝试其他候选，不作为终止或漏洞结论。',data:'模型将接收本次目标、冻结验收条件、本任务先前阶段摘要、合同投影、候选 ID 与脱敏证据；不接收 API 密钥、测试账号 secret 或其他会话/项目。',limits:'请求、时间、模型与高影响次数均累计；强制暂停、撤销和到期始终优先。'},null,2)});return answer.response===1;
    },campaignImpact);
    }finally{plannerConfig.key='';executorConfig.key='';if(reviewerConfig)reviewerConfig.key='';input.key='';input.executorKey='';input.reviewerKey='';if(input.credentials)for(const k of Object.keys(input.credentials))input.credentials[k]='';}
  });
  handle('campaignHistory',()=>campaignStore.list());handle('campaignRead',id=>campaignStore.read(id));
  handle('campaignRestore',id=>{assertCampaignAvailable();return campaignTask.restore(campaignStore.read(id));});
  handle('campaignRecover',async input=>{assertCampaignAvailable();if(!input||Object.keys(input).some(k=>k!=='credentials'))throw Error('CAMPAIGN_INPUT_INVALID');try{return await campaignTask.recover(input.credentials||{},campaignImpact);}finally{if(input.credentials)for(const k of Object.keys(input.credentials))input.credentials[k]='';}});
  handle('campaignExport',async()=>{const record=campaignTask.snapshot().task;if(!record||campaignTask.busy)throw Error('CAMPAIGN_REPORT_NOT_READY');const answer=await dialog.showSaveDialog(win,{defaultPath:'RangeDesk-campaign.json',filters:[{name:'JSON',extensions:['json']}]});if(answer.canceled)return null;fs.writeFileSync(answer.filePath,JSON.stringify(record,null,2),{mode:0o600});return answer.filePath;});
  handle('projectCreate',title=>projects.create(title));
  handle('projectSelect',id=>projects.select(id));
  handle('projectQueue',instruction=>projects.enqueue(instruction));
  const {RuleSuggestionService}=await import('./rule-suggestion.mjs');const ruleSuggestions=new RuleSuggestionService({policy:globalPolicy,session:modelSession});
  handle('globalSuggestDiagnostic',()=>ruleSuggestions.diagnostic());
  handle('globalSuggestCancel',()=>{ruleSuggestions.cancel();return {cancelled:true};});
  handle('globalSuggest',async input=>{assertModelAvailable();if(!input||Object.keys(input).some(k=>!['profileId','key','goal'].includes(k)))throw Error('RULE_INPUT_INVALID');const profile=profileStore.list().profiles.find(p=>p.id===input.profileId);if(!profile)throw Error('PROFILE_NOT_FOUND');try{return await ruleSuggestions.suggest({...profile,key:input.key},input.goal,async consent=>{const answer=await dialog.showMessageBox(win,{type:'question',buttons:['取消','发送规则并生成建议'],defaultId:0,cancelId:0,message:'允许模型生成全局规则建议？',detail:JSON.stringify(consent,null,2)});return answer.response===1;});}finally{input.key='';}});
  handle('globalRollbackPropose',(version,reason)=>globalPolicy.proposeRollback(version,reason));
  handle('globalPropose',(patch,reason)=>globalPolicy.propose(patch,reason));
  handle('globalDecide',async(id,yes)=>{
    if(typeof yes!=='boolean')throw Error('BOOLEAN_APPROVAL_REQUIRED');
    if(yes){const p=globalPolicy.snapshot().pending;if(!p||p.id!==id)throw Error('GLOBAL_APPROVAL_STALE');
      const answer=await dialog.showMessageBox(win,{type:'question',buttons:['取消','批准并应用全项目'],defaultId:0,cancelId:0,message:p.rollbackVersion?'批准全局规则回退为历史 v'+p.rollbackVersion+' 的内容？':'批准这份全局执行规则差异？',detail:'影响所有项目的本地任务、公网 Web 与诊断；不会扩大目标授权或增加工具能力。已发生的请求不能撤回。\n'+JSON.stringify(p,null,2)});
      if(answer.response!==1)return globalPolicy.snapshot();
    }
    return globalPolicy.decision(id,yes);
  });
  handle('chatTaskState',()=>chatTask.snapshot());
  handle('chatTaskStop',()=>chatTask.stop());
  handle('chatTaskRun',async input=>{
    assertModelAvailable();
    if(!input||Object.keys(input).some(k=>!['sessionId','text','objective','profileId','key','executorProfileId','executorKey','environment','scope','resume','reviewEnabled','reviewerProfileId','reviewerKey'].includes(k)))throw Error('CHAT_TASK_INPUT_INVALID');
    const environment=input.environment||'local-fixture';if(!['local-fixture','public-web'].includes(environment)||input.resume!==undefined&&typeof input.resume!=='boolean')throw Error('CHAT_TASK_INPUT_INVALID');
    if(environment==='local-fixture'&&(input.scope||input.resume))throw Error('CHAT_TASK_INPUT_INVALID');
    if(input.reviewEnabled!==undefined&&typeof input.reviewEnabled!=='boolean'||input.reviewEnabled&&environment!=='public-web')throw Error('CHAT_TASK_INPUT_INVALID');
    let bridge=null,text=input.text,objective=input.objective;
    if(environment==='public-web'){
      const resume=input.resume===true,lease=webWorkflow.lease,previous=webWorkflow.engine;
      const publicEngine=resume?previous:webWorkflow.prepareModel(input.scope,input.objective??'proof');
      if(!publicEngine||resume&&(publicEngine.status!=='paused'||publicEngine.executionMode!=='model'||!publicEngine.allowPublicModel))throw Error('WEB_MODEL_REAUTH_REQUIRED');
      if(resume){if(input.scope)throw Error('WEB_RESUME_SCOPE_IMMUTABLE');text=publicEngine.goal;objective=publicEngine.objective;}
      bridge={engine:publicEngine,resume,normalize:normalizePublicPlanInput,validatePlan:validatePublicPlan,generate:(c,i)=>generatePublicPlan(c,i,fetch,publicEngine.criteriaBinding),decide:(config,context)=>decidePublicNext(config,context,publicEngine.driver.scope.url),activate:()=>{if(webWorkflow.lease!==lease||webWorkflow.engine!==previous)throw Error('WEB_MODEL_STALE');webWorkflow.adoptModel(publicEngine,{resume});}};
    }
    const profiles=profileStore.list().profiles,planner=profiles.find(p=>p.id===input.profileId),executor=profiles.find(p=>p.id===(input.executorProfileId||input.profileId));
    if(!planner||!executor)throw Error('PROFILE_NOT_FOUND');
    const plannerConfig={...planner,key:input.key},executorConfig={...executor,key:executor.id===planner.id?(input.executorKey||input.key):input.executorKey};
    const reviewer=input.reviewEnabled?profiles.find(p=>p.id===input.reviewerProfileId):null;
    if(input.reviewEnabled&&!reviewer)throw Error('PROFILE_NOT_FOUND');
    const reviewerConfig=reviewer?{...reviewer,key:input.reviewerKey}:null;
    try{return await chatTask.start({sessionId:input.sessionId,text,objective,plannerConfig,executorConfig,reviewerConfig,bridge},async consent=>{
      invalidatePlan('对话固定目录任务申请');
      const answer=await dialog.showMessageBox(win,{type:'question',buttons:['取消','批准本次目录并自动执行'],defaultId:0,cancelId:0,message:environment==='public-web'?(input.resume?'重新授权并继续此公网模型任务？':'确认授权此公网单接口与模型证据发送？'):'确认在内置靶场自动规划和执行？',detail:JSON.stringify({...consent,scope:consent.scope||'只运行本地合成靶场的固定工具，不访问公网业务系统，不执行任意命令。',network:environment==='public-web'?'请选择已明确授权、无写入副作用的单个 HTTPS GET 接口。一个新完整任务最多两次 GET，不跟随重定向，不携带 Cookie/登录凭据、不读正文、不重试。DNS/TLS/公网地址校验保持。恢复已完成检查不会重复；重启新实例需重查且累计预算不重置。':'仅回环靶场',meaning:environment==='public-web'?'测试完成不是漏洞确认或利用成功。服务端日志等已发生效果无法撤回；暂停仅取消在途并停止后续。':'合成靶场证据',data:environment==='public-web'?'规划模型接收授权 URL、说明、公网目录及本任务冻结的阶段条件；执行模型接收同一 URL、计划、冻结阶段条件、当前实例的状态码、已筛选响应头和对比证据。不会发送响应正文、Cookie、登录凭据、其他会话/项目或本机文件。':'规划模型只接收当前任务说明与目录；执行模型接收计划和当前任务当前实例的已验证回执。不发送其他对话、其他项目或本机文件。',review:consent.reviewer?'启用独立审查：向所选审查端点发送当前 URL、说明、计划、规则版本、累计调用次数，以及恢复时当前任务当前实例已验证步骤的状态摘要（不发送响应头/正文）。审查只能允许本目录继续或暂停，不是漏洞证明，不能覆盖程序权限。最多增加 1 次模型调用。':'未启用独立模型审查；程序权限检查仍有效。',approval:'批准后仅自动采纳严格符合所列目录的计划，各步骤不再询问。模型不能修改目标、标准、权限或全局规则。强制暂停始终有效。',cost:'模型请求可能收费；与其他功能共用每应用会话 5 次上限，失败不自动重试。'},null,2)});
      return answer.response===1;
    });}finally{plannerConfig.key='';executorConfig.key='';if(reviewerConfig)reviewerConfig.key='';input.key='';input.executorKey='';input.reviewerKey='';}
  });
  handle('chatState',()=>({...chat.snapshot(),modelBudget:modelSession?.snapshot()}));
  handle('chatCreate',()=>chat.create());
  handle('chatSelect',id=>chat.select(id));
  handle('chatRename',(id,title)=>chat.rename(id,title));
  handle('chatDelete',async id=>{if(chatTask.job?.sessionId===id||campaignTask.job?.sessionId===id)throw Error('CHAT_TASK_BUSY');const session=chat.session(id);const answer=await dialog.showMessageBox(win,{type:'question',buttons:['取消','删除此对话'],defaultId:0,cancelId:0,message:'删除本地对话？',detail:session.title+'；不撤销已执行任务，原任务历史仍保留。'});return answer.response===1?chat.remove(id):chat.snapshot();});
  handle('chatStop',()=>{chat.stop();return chat.snapshot();});
  handle('chatSend',async input=>{
    assertModelAvailable();if(modelSession.busy)throw Error('MODEL_BUSY');
    if(!input||Object.keys(input).some(k=>!['sessionId','text','profileId','key'].includes(k)))throw Error('CHAT_INPUT_INVALID');
    const profile=profileStore.list().profiles.find(p=>p.id===input.profileId);if(!profile)throw Error('PROFILE_NOT_FOUND');
    const config={...profile,key:input.key};const clean=validateModelConfig(config);
    try{return await chat.consult({sessionId:input.sessionId,text:input.text,key:input.key,source:{protocol:clean.protocol,model:clean.model},
      invoke:(messages,chatSignal,onText)=>modelSession.run({kind:'other',approve:async()=>true,isCurrent:()=>!chatSignal.aborted,
        invoke:(signal,onUsage)=>streamChat({...config,signal:AbortSignal.any([signal,chatSignal]),onUsage},messages,{onText}).catch(e=>{if(chatSignal.aborted)throw Error('MODEL_CANCELLED');throw e;})})});}
    finally{config.key='';input.key='';}
  });
  handle('chatDraft',input=>{
    if(!input||Object.keys(input).some(k=>!['sessionId','text'].includes(k))||typeof input.text!=='string'||!input.text.trim()||input.text.length>500)throw Error('CHAT_INPUT_INVALID');
    if(chatTask.busy)throw Error('CHAT_TASK_BUSY');if(chat.busy)throw Error('CHAT_BUSY');
    chat.append(input.sessionId,{role:'user',text:input.text.trim(),channel:'task'});
    chat.append(input.sessionId,{role:'control',text:'任务草稿已记录。请在高级任务面板选择环境、目标与完成标准。当前尚未启动工具；本批不把自由文本自动转换成可执行指令。',channel:'task'});
    return chat.snapshot();
  });
  function assertWebMutable(){if(chatTask.job?.environment==='public-web'||campaignTask.busy)throw Error('CHAT_TASK_BUSY');}
  handle('webState',()=>webWorkflow.snapshot());
  handle('webRun',input=>{assertWebMutable();return webWorkflow.start(input,webConfirm);});
  handle('webResume',()=>{assertWebMutable();return webWorkflow.start(null,webConfirm,{resume:true});});
  handle('webStop',()=>{if(chatTask.job?.environment==='public-web')chatTask.stop();return webWorkflow.stop();});
  handle('webClear',()=>{assertWebMutable();return webWorkflow.clear();});
  handle('webRequest',patch=>{assertWebMutable();return webWorkflow.request(patch);});
  handle('webApprove',(id,yes)=>{assertWebMutable();return webWorkflow.approve(id,yes);});
  handle('webHistory',()=>webStore.list());
  handle('webRead',id=>webStore.read(id));
  handle('webRestore',id=>{assertWebMutable();return webWorkflow.restore(webStore.read(id));});
  handle('webExport',async()=>{const record=webWorkflow.snapshot().task;if(!record||webWorkflow.busy())throw Error('WEB_REPORT_NOT_READY');const answer=await dialog.showSaveDialog(win,{defaultPath:'RangeDesk-public-web.json',filters:[{name:'JSON',extensions:['json']}]});if(answer.canceled)return null;fs.writeFileSync(answer.filePath,JSON.stringify(record,null,2));return answer.filePath;});
  handle('publicState',()=>publicNetwork.snapshot());
  handle('publicHistory',()=>publicHistory.read());
  handle('cancelPublic',()=>{publicNetwork.cancel();return publicNetwork.snapshot();});
  handle('runPublic',input=>publicNetwork.run(input,async target=>{
    const answer=await dialog.showMessageBox(win,{type:'question',buttons:['取消','开始公网诊断'],defaultId:0,cancelId:0,message:'确认检查此公网域名？',detail:`目标：${target.url}\n解析：${target.resolver==='alidns'?'阿里公共 DNS over HTTPS（dns.alidns.com）':target.resolver==='doh'?'Cloudflare DNS over HTTPS（cloudflare-dns.com）':'系统 DNS 服务器'}\n连接：${target.proxyPort?'本机 HTTP 代理 127.0.0.1:'+target.proxyPort:'直接连接'}\n查询 DNS A/AAAA，并向通过地址校验的单一地址发出一次 HTTPS HEAD / 请求。保持域名证书校验；不跟随重定向、不读取正文，不发送 Cookie、密钥、任务记录或文件。总时限 15 秒，本应用会话最多 10 次。结果单独存入公网诊断历史，不参与本地合成标记验收。`});
    return answer.response===1;
  }));
  handle('exportPublic',async()=>{
    const captured=publicNetwork.snapshot().current;if(!captured||['awaiting-confirmation','resolving','connecting'].includes(captured.status))throw Error('PUBLIC_REPORT_NOT_READY');
    const answer=await dialog.showSaveDialog(win,{defaultPath:'RangeDesk-public-network.json',filters:[{name:'JSON',extensions:['json']}]});
    if(answer.canceled)return null;fs.writeFileSync(answer.filePath,JSON.stringify(captured,null,2));return answer.filePath;
  });
  handle('state',()=>({...snapshot(),previous}));
  handle('run',input=>{
    assertModelAvailable();engine.assertIdle();engine.validateInput(input);engine.assertScheduleAllowed(input);if(input.goalAudit)throw Error('GOAL_AUDIT_IPC_REQUIRED');const goalAudit=goals.resolve(input);if(input.plan||input.planAudit)throw Error('PLAN_IPC_REQUIRED');invalidatePlan('已启动默认流程任务');modelSession.cancel();
    engine.run({...input,goalAudit}).catch(e=>engine.record('error',e.message));return {accepted:true};
  });
  handle('resume',()=>{if(chatTask.busy)throw Error('CHAT_TASK_BUSY');if(executorConsentBusy)throw Error('EXECUTOR_BUSY');if(engine.executionMode==='model')throw Error('EXECUTOR_REAUTH_REQUIRED');invalidatePlan('恢复已有任务');modelSession.cancel();return engine.resume();});
  handle('stop',()=>{chatTask.stop();invalidatePlan('人工停止');engine.stop();modelSession.cancel();return snapshot();});
  handle('suggestPolicy',()=>{engine.requestSuggestedPolicy();invalidatePlan('调度策略建议申请');return snapshot();});
  handle('request',patch=>{engine.requestPolicy(patch);invalidatePlan('策略申请变更');return snapshot();});
  handle('approve',(id,yes)=>{engine.approve(id,yes);invalidatePlan('策略审批变更');return snapshot();});
  handle('history',()=>taskStore.list());
  handle('readHistory',id=>taskStore.read(id));
  handle('restore',id=>{if(chatTask.busy)throw Error('CHAT_TASK_BUSY');engine.assertIdle();invalidatePlan('载入历史任务');modelSession.cancel();return engine.restore(taskStore.read(id));});
  handle('export',async()=>{
    const captured=snapshot();
    const r=await dialog.showSaveDialog(win,{defaultPath:'RangeDesk-record.json',filters:[{name:'JSON',extensions:['json']}]});
    if(!r.canceled){fs.writeFileSync(r.filePath,JSON.stringify(captured,null,2));return r.filePath;}return null;
  });
  handle('goalState',()=>goals.snapshot());
  handle('goalHistory',()=>goalJournal.read());
  handle('setGoalMode',mode=>{assertModelAvailable();engine.assertIdle();modelSession.cancel();const value=goals.setMode(mode);invalidatePlan('终点模式变更');return value;});
  handle('invalidateGoal',()=>{assertModelAvailable();engine.assertIdle();modelSession.cancel();const value=goals.invalidate();invalidatePlan('自然语言终点输入变更');return value;});
  handle('mapGoal',async payload=>{
    assertModelAvailable();engine.assertIdle();if(modelSession.busy)throw Error('MODEL_BUSY');
    const input=normalizeGoalInput(payload?.input);const revision=goals.begin(input);invalidatePlan('解析自然语言终点');
    const config=payload?.config;const clean=validateModelConfig(config);const binding=planBinding();
    const mapping=await modelSession.run({kind:'goal',
      isCurrent:()=>goals.revision===revision&&binding===planBinding(),
      approve:async()=>{
        const choice=await dialog.showMessageBox(win,{type:'question',buttons:['取消','发送任务说明并解析终点'],defaultId:0,cancelId:0,message:'确认发送任务说明以解析验收终点？',detail:`地址：${clean.endpoint}\n模型：${clean.model}（${clean.protocol}）\n目标：${input.target}\n任务说明：${input.goal}\n只发送以上内容和固定验收目录，不发送当前手选终点、任务证据或文件。可能产生 API 费用，共用每会话 5 次预算。解析不会更改终点或启动任务，建议须再次人工确认。`});
        return choice.response===1;
      },
      invoke:(signal,onUsage)=>mapGoal({...config,signal,onUsage},input)
    });
    if(typeof mapping==='string')return {cancelled:true,state:goals.snapshot()};
    engine.assertIdle();if(binding!==planBinding())throw Error('GOAL_MAPPING_STALE');
    return {cancelled:false,state:goals.propose(mapping,input,{protocol:clean.protocol,model:clean.model},revision)};
  });
  handle('confirmGoal',(id,yes,input)=>{engine.assertIdle();const value=goals.confirm(id,yes,input);invalidatePlan('终点映射确认变更');return value;});
  handle('planState',()=>plans.snapshot());
  handle('planHistory',()=>planJournal.read());
  handle('invalidatePlan',()=>{assertModelAvailable();modelSession.cancel();return invalidatePlan('任务或模型输入变更');});
  async function planRequest(payload,withFeedback=false){
    assertModelAvailable();
    engine.assertIdle();if(engine.pending)throw Error('RESOLVE_PENDING_APPROVAL');if(modelSession.busy)throw Error('MODEL_BUSY');
    const input=normalizePlanInput(payload?.input);goals.resolve(input);const config=payload?.config;const clean=validateModelConfig(config);
    const feedback=withFeedback?engine.evidenceFeedback():[];if(withFeedback&&!feedback.length)throw Error('NO_EVIDENCE');
    invalidatePlan('重新生成计划');const binding=planBinding();
    const plan=await modelSession.run({kind:'planner',
      isCurrent:()=>binding===planBinding(),
      approve:async()=>{
        const choice=await dialog.showMessageBox(win,{type:'question',buttons:['取消','发送任务说明并生成计划'],defaultId:0,cancelId:0,message:'确认将当前任务说明发送给规划模型？',detail:`地址：${clean.endpoint}\n协议：${clean.protocol}\n模型：${clean.model}\n目标：${input.target}\n完成标准：${input.objective}\n任务说明：${input.goal}\n本次发送以上任务输入、内置工具目录${withFeedback?`及当前任务 ${feedback.length} 条已验证回执`:``}，不发送其他任务或本机文件。请求可能产生 API 费用，与连接测试、复核共用每会话 5 次预算。生成计划不会执行工具。`});
        return choice.response===1;
      },
      invoke:(signal,onUsage)=>generatePlan({...config,signal,onUsage},input,fetch,feedback)
    });
    if(typeof plan==='string')return {cancelled:true,plan:plans.snapshot()};
    engine.assertIdle();if(binding!==planBinding())throw Error('PLAN_STALE');
    return {cancelled:false,plan:plans.propose(plan,input,binding,{protocol:clean.protocol,model:clean.model},feedback.map(r=>r.id))};
  }
  handle('generatePlan',payload=>planRequest(payload));
  handle('generatePlanFromEvidence',payload=>planRequest(payload,true));
  handle('decidePlan',(id,yes,input)=>{engine.assertIdle();goals.resolve(input);return plans.decide(id,yes,input,planBinding());});
  handle('runPlan',async(id,input,auth=null)=>{
    assertModelAvailable();engine.assertIdle();engine.validateInput(input);if(engine.pending)throw Error('RESOLVE_PENDING_APPROVAL');
    const goalAudit=goals.resolve(input);const binding=planBinding();const proposal=plans.check(id,input,binding,'accepted');
    const executor=auth?await authorizeExecutor(auth,proposal.plan,proposal.plan.steps.length):null;
    if(auth&&!executor)return {accepted:false,cancelled:true};
    try{
      engine.assertIdle();if(binding!==planBinding())throw Error('PLAN_STALE');
      const accepted=plans.consume(id,input,binding);modelSession.cancel();plannerRevision++;
      const task={...accepted.input,goalAudit,plan:accepted.plan,planAudit:{id:accepted.id,acceptedAt:accepted.acceptedAt,source:accepted.source}};
      return startExecution(task,executor);
    }catch(e){executor?.dispose();throw e;}
  });
  handle('resumeExecutor',async auth=>{
    assertModelAvailable();engine.assertIdle();
    if(engine.status!=='paused'||engine.executionMode!=='model'||!engine.plan)throw Error('EXECUTOR_REAUTH_REQUIRED');
    if(engine.pending)throw Error('RESOLVE_PENDING_APPROVAL');
    if(engine.calls>=engine.policy.maxCalls)throw Error('BUDGET_APPROVAL_REQUIRED');
    if(engine.elapsed()>=engine.policy.timeoutMs)throw Error('TIME_APPROVAL_REQUIRED');
    const binding=planBinding();const remaining=engine.plan.steps.filter(s=>!engine.completedSteps.includes(s.tool)).length;
    const executor=await authorizeExecutor(auth,engine.plan,remaining);if(!executor)return {accepted:false,cancelled:true};
    try{engine.assertIdle();if(binding!==planBinding())throw Error('PLAN_STALE');invalidatePlan('模型执行恢复');return startExecution(null,executor,true);}catch(e){executor.dispose();throw e;}
  });
  handle('profiles',()=>profileStore.list());
  handle('saveRoleProfile',(role,input)=>{assertModelAvailable();engine.assertIdle();if(modelSession.busy||chat.busy||webWorkflow.busy())throw Error('MODEL_ROLE_CONFIG_BUSY');const result=profileStore.saveRole(role,input);invalidatePlan('角色模型配置保存');return result;});
  handle('saveProfile',input=>{assertModelAvailable();const result=profileStore.save(input);invalidatePlan('模型配置保存');modelSession.cancel();return result;});
  handle('selectProfile',id=>{assertModelAvailable();invalidatePlan('模型配置切换');modelSession.cancel();return profileStore.select(id);});
  handle('removeProfile',async id=>{
    assertModelAvailable();
    const profile=profileStore.list().profiles.find(p=>p.id===id);if(!profile)throw Error('PROFILE_NOT_FOUND');
    const choice=await dialog.showMessageBox(win,{type:'question',buttons:['取消','删除配置'],defaultId:0,cancelId:0,message:`删除模型配置“${profile.name}”？`,detail:'仅删除本地配置，不影响服务商账户。'});
    if(choice.response!==1)return profileStore.list();invalidatePlan('模型配置删除');modelSession.cancel();return profileStore.remove(id);
  });
  handle('testConnection',async config=>{
    assertModelAvailable();
    const clean=validateModelConfig(config);
    return modelSession.run({kind:'connection',
      approve:async()=>{
        const choice=await dialog.showMessageBox(win,{type:'question',buttons:['取消','发送连接测试'],defaultId:0,cancelId:0,message:'确认发送一次模型连接测试？',detail:`地址：${clean.endpoint}\n协议：${clean.protocol}\n模型：${clean.model}\n输出上限：${clean.maxOutputTokens} tokens\n只发送固定测试消息，不发送任务证据或本机文件。该请求可能产生 API 费用；与证据复核共用每会话 5 次调用预算。`});
        return choice.response===1;
      },
      invoke:(signal,onUsage)=>testConnection({...config,signal,onUsage})
    });
  });
  handle('cancelReview',()=>{chatTask.stop();if(executorBusy)engine.stop('人工取消执行模型请求');invalidatePlan('取消模型请求');modelSession.cancel();return {cancelled:true};});
  handle('review',async config=>{
    assertModelAvailable();
    const clean=validateModelConfig(config);const url=new URL(clean.endpoint);
    const evidence=engine.events.filter(e=>e.kind==='evidence');
    if(!evidence.length)throw Error('NO_EVIDENCE');
    const taskId=engine.taskId;
    return modelSession.run({kind:'review',
      isCurrent:()=>engine.taskId===taskId,
      approve:async()=>{
        const approval=await dialog.showMessageBox(win,{type:'question',buttons:['取消','发送本次合成证据'],defaultId:0,cancelId:0,message:'确认向此 API 发送原始合成靶场证据？',detail:`服务：${url.origin}\n模型：${config.model}\n只发送当前任务的证据，不发送终点说明、其他任务或本机文件。`});
        return approval.response===1;
      },
      invoke:async(signal,onUsage)=>{
        try{return await review({...config,evidence,signal,onUsage});}
        catch(e){if(signal.aborted)throw Error('MODEL_CANCELLED');throw Error(/^MODEL_|^EMPTY_MODEL_RESPONSE/.test(e.message)?e.message:'MODEL_REQUEST_FAILED');}
      }
    });
  });
  await win.loadFile(join(__dirname,'index.html'));
}).catch(e=>{if(closing&&['ERR_FAILED','ERR_ABORTED'].includes(e.code))console.warn('STARTUP_LOAD_CANCELLED_ON_CLOSE',e.code);else dialog.showErrorBox('RangeDesk 启动失败',e.message);app.quit();});
app.on('window-all-closed',()=>app.quit());
app.on('before-quit',()=>{closing=true;chatTask?.stop();campaignTask?.stop();chat?.stop();webWorkflow?.stop();publicNetwork?.cancel();engine?.stop('应用退出');modelSession?.cancel();lab?.kill();});
