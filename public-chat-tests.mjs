import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import {join} from 'node:path';import {tmpdir} from 'node:os';
import {ChatTask} from './chat-task.mjs';import {ChatService,ChatStore} from './chat-store.mjs';import {Projects} from './projects.mjs';import {GlobalPolicy} from './project-policy.mjs';import {ReviewSession} from './review-session.mjs';import {WebWorkflow} from './web-workflow.mjs';import {WebDriver} from './web-rehearsal.mjs';import {Engine} from './MODIFIED_FILE.mjs';import {normalizePublicPlanInput,validatePublicPlan,generatePublicPlan,decidePublicNext} from './public-model.mjs';
const scope={url:'https://example.com/read-only',resolver:'alidns',proxyPort:null},input={target:scope.url,goal:'检查跨域响应',objective:'proof'};
const config=()=>({protocol:'openai',endpoint:'https://example.com/api',model:'fixture',key:'PUBLIC_MODEL_SECRET'});
const plan=(objective='proof')=>({schemaVersion:1,objective,summary:'只读观察，不代表确认漏洞',steps:({health:['health'],metadata:['health','metadata'],proof:['health','metadata','proof']}[objective]).map(tool=>({tool,reason:'observe'}))});
const decision=c=>({schemaVersion:1,taskId:c.taskId,stepIndex:c.stepIndex,action:'execute',tool:c.expectedTool,reason:'依据本任务回执继续'});
function fixture(){
  const directory=fs.mkdtempSync(join(tmpdir(),'rd-public-chat-')),chat=new ChatService({store:new ChatStore(directory)}),projects=new Projects({directory}),modelSession=new ReviewSession(),sends=[],models=[],journal=[];
  let task,workflow;const policy=new GlobalPolicy({directory,emit:()=>workflow?.engine?.refreshGlobalPolicy()});
  const create=()=>new WebDriver(scope,{resolve:async()=>[{address:'93.184.216.34',family:4}],get:async(s,p,o,signal)=>{signal.throwIfAborted();sends.push({url:s.url,origin:o});return {statusCode:200,tlsVerified:true,bodyRead:false,redirectFollowed:false,headers:o?{'access-control-allow-origin':o,'access-control-allow-credentials':'true'}:{}};}});
  workflow=new WebWorkflow({globalPolicy:policy,driverFactory:create,emit:s=>{task?.bindState(s.task||{});chat.capture('public-web',s.task);projects.capture('public-web',s.task);}});
  task=new ChatTask({engine:new Engine({origin:'http://127.0.0.1:1',globalPolicy:policy}),chat,projects,modelSession,journal:{append:r=>journal.push(r)}});
  function bridge(resume=false){const engine=resume?workflow.engine:workflow.prepareModel(scope);return {engine,resume,normalize:normalizePublicPlanInput,validatePlan:validatePublicPlan,generate:async(c,i)=>{models.push({kind:'planner',input:i});return plan(i.objective);},decide:async(c,x)=>{models.push({kind:'executor',input:x});return decision(x);},activate:()=>workflow.adoptModel(engine,{resume})};}
  const request=(b=bridge())=>({sessionId:chat.state.activeId,text:b.resume?b.engine.goal:input.goal,objective:b.resume?b.engine.objective:'proof',plannerConfig:config(),executorConfig:config(),bridge:b});
  return {directory,chat,projects,modelSession,workflow,task,policy,sends,models,journal,bridge,request};
}
test('公网计划只接受规范化 HTTPS 单路径和严格顺序',()=>{
  assert.equal(normalizePublicPlanInput(input).target,scope.url);assert.deepEqual(validatePublicPlan(plan(),input),plan());
  for(const target of ['http://example.com/','https://127.0.0.1/','https://example.com/?secret=x','https://u:p@example.com/'])assert.throws(()=>normalizePublicPlanInput({...input,target}));
  assert.throws(()=>validatePublicPlan({...plan(),steps:[plan().steps[1],plan().steps[0],plan().steps[2]]},input),/ORDER/);
  assert.throws(()=>validatePublicPlan({...plan(),url:'https://elsewhere.example/'},input));
});
test('一次授权完成公网模型流程：两次 GET、三条回执，零本地标记',async()=>{
  const f=fixture();let confirms=0;const r=await f.task.start(f.request(),async c=>{confirms++;assert.equal(c.scope.url,scope.url);assert.equal(c.environment,'public-web');return true;});
  assert.equal(r.status,'completed');assert.equal(confirms,1);assert.equal(f.sends.length,2);assert.equal(f.modelSession.calls,4);assert.equal(f.workflow.used,1);
  const s=f.workflow.engine.snapshot();assert.equal(s.executionMode,'model');assert.equal(s.acceptanceReport.confirmedVulnerability,false);assert.equal(s.acceptanceReport.met,true);assert.equal(s.receipts.length,3);assert(s.receipts.every(r=>r.evidence.synthetic===false));assert(!JSON.stringify(s).includes('RANGE_PROOF_OK'));
  assert.equal(f.projects.data.projects[0].milestones[0].environment,'public-web');assert(f.chat.session().messages.some(m=>m.taskId===r.taskId&&m.environment==='public-web'));assert.equal(f.task.engine.calls,0);
});
test('未批准不调用模型、不查 DNS、不发 GET，不替换当前公网任务',async()=>{const f=fixture();await f.workflow.start({scope,goal:'old',objective:'health'},async()=>true);await f.workflow.pending;const old=f.workflow.engine,count=f.sends.length;const r=await f.task.start(f.request(),async()=>false);assert.equal(r.status,'declined');assert.equal(f.workflow.engine,old);assert.equal(f.sends.length,count);assert.equal(f.models.length,0);});
test('普通公网引擎仍拒绝未启用的模型桥接',async()=>{const f=fixture(),d=f.workflow.driverFactory(scope),e=new Engine({origin:scope.url,driver:d});await assert.rejects(e.run({...input,plan:plan()},null),/PUBLIC_MODEL_BRIDGE_PENDING/);assert.equal(f.sends.length,0);});
test('全局公网开关关闭时模型和目标均零外发',async()=>{const f=fixture();f.policy.propose({publicWeb:false},'disable');f.policy.decision(f.policy.pending.id,true);await assert.rejects(f.task.start(f.request(),async()=>true),/GLOBAL_ENVIRONMENT_BLOCKED/);assert.equal(f.models.length,0);assert.equal(f.sends.length,0);});
test('模型改变目标或步骤顺序被拒绝，原任务不替换',async()=>{const f=fixture(),b=f.bridge();b.generate=async()=>({...plan(),steps:[plan().steps[1],plan().steps[0],plan().steps[2]]});assert.equal((await f.task.start(f.request(b),async()=>true)).status,'failed');assert.equal(f.workflow.engine,null);assert.equal(f.sends.length,0);});
test('公网模型会话预算不足先拒绝，不作隐式重试',async()=>{const f=fixture();f.modelSession.calls=2;await assert.rejects(f.task.start(f.request(),async()=>true),/BUDGET/);assert.equal(f.models.length,0);assert.equal(f.sends.length,0);});
test('公网模型暂停后重新授权恢复，不重复已验证基线并保留预算',async()=>{
  const f=fixture(),b=f.bridge();b.decide=async(c,x)=>x.expectedTool==='metadata'?{...decision(x),action:'pause',tool:null}:decision(x);
  const first=await f.task.start(f.request(b),async()=>true);assert.equal(first.status,'paused');assert.equal(f.workflow.engine.calls,1);const taskId=first.taskId;
  await assert.rejects(f.workflow.start(null,async()=>true,{resume:true}),/REAUTH/);
  const req=f.request(f.bridge(true));req.plannerConfig.key='';const r=await f.task.start(req,async c=>{assert.equal(c.resume,true);assert.equal(c.maxRequests,2);return true;});
  assert.equal(r.status,'completed');assert.equal(r.taskId,taskId);assert.equal(f.workflow.engine.calls,3);assert.equal(f.sends.length,2);assert.equal(f.modelSession.calls,5);assert.equal(f.workflow.used,2);
});
test('公网模型历史恢复不自动运行，新实例重查且累计调用不清零',async()=>{
  const f=fixture(),b=f.bridge();b.decide=async(c,x)=>x.expectedTool==='metadata'?{...decision(x),action:'pause',tool:null}:decision(x);
  await f.task.start(f.request(b),async()=>true);const old=f.workflow.engine.snapshot(),g=fixture();g.workflow.restore(old);assert.equal(g.sends.length,0);assert.equal(g.workflow.engine.calls,1);assert.equal(g.workflow.engine.acceptanceReport().met,false);
  const r=await g.task.start(g.request(g.bridge(true)),async()=>true);assert.equal(r.status,'completed');assert.equal(g.workflow.engine.calls,4);assert.equal(g.sends.length,2);assert.equal(g.modelSession.calls,3);
});
test('切换会话/项目不转移公网回执，恢复仍归属于原项目',async()=>{
  const f=fixture(),id=f.chat.state.activeId,pid=f.projects.data.activeId,b=f.bridge();b.decide=async(c,x)=>x.expectedTool==='metadata'?{...decision(x),action:'pause',tool:null}:decision(x);
  await f.task.start(f.request(b),async()=>{f.chat.create();f.projects.create('other');return true;});
  const r=await f.task.start(f.request(f.bridge(true)),async()=>true);assert.equal(r.status,'completed');assert.equal(f.projects.data.projects.find(p=>p.id===pid).milestones[0].status,'completed');assert.equal(f.projects.data.projects[1].milestones.length,0);assert.equal(f.chat.session().messages.length,0);assert(f.chat.session(id).messages.some(m=>m.taskId===r.taskId));
});
test('私网 DNS 混入阻止实际 GET，模型意见不能覆盖地址校验',async()=>{const f=fixture(),b=f.bridge();b.engine.driver.resolve=async()=>[{address:'127.0.0.1',family:4}];const r=await f.task.start(f.request(b),async()=>true);assert.equal(r.status,'paused');assert.equal(f.sends.length,0);assert.equal(b.engine.acceptanceReport().met,false);});
test('在途目标请求可被强制取消，迟到结果不产生成功证据',async()=>{
  const f=fixture(),b=f.bridge();let began;b.engine.driver.get=(s,p,o,signal)=>new Promise((resolve,reject)=>{began=true;signal.addEventListener('abort',()=>reject(signal.reason),{once:true});});
  const p=f.task.start(f.request(b),async()=>true);for(let i=0;!began&&i<500;i++)await new Promise(r=>setImmediate(r));assert(began);f.task.stop();assert.equal((await p).status,'paused');assert.equal(b.engine.receipts[0].status,'cancelled');assert.equal(b.engine.acceptanceReport().met,false);
});
test('公网请求适配器依旧不支持未知操作，接入模型未增加工具',async()=>{const f=fixture(),b=f.bridge();b.decide=async(c,x)=>({...decision(x),tool:'shell'});assert.equal((await f.task.start(f.request(b),async()=>true)).status,'paused');assert.equal(f.sends.length,0);});
test('模型使用实际公网目录与环境，两个协议仅发送绑定的任务数据',async()=>{
  for(const protocol of ['openai','anthropic']){let payload;const fetcher=async(u,o)=>{payload=JSON.parse(o.body);return new Response(JSON.stringify(protocol==='openai'?{choices:[{message:{content:JSON.stringify(plan())}}]}:{content:[{type:'text',text:JSON.stringify(plan())}]}));};
    await generatePublicPlan({...config(),protocol},input,fetcher);const sent=JSON.parse(payload.messages.at(-1).content);assert.equal(sent.environment,'public-web');assert.equal(sent.target,scope.url);assert(!JSON.stringify(payload).includes('PUBLIC_MODEL_SECRET'));
    const c={taskId:'task',stepIndex:0,expectedTool:'health',plan:plan(),receipts:[]};await decidePublicNext({...config(),protocol},c,scope.url,async(u,o)=>{const data=JSON.parse(o.body);assert.equal(JSON.parse(data.messages.at(-1).content).target,scope.url);return new Response(JSON.stringify(protocol==='openai'?{choices:[{message:{content:JSON.stringify(decision(c))}}]}:{content:[{type:'text',text:JSON.stringify(decision(c))}]}));});
  }
});
test('公网会话次数上限仍适用，准备与恢复不会绕开上限',()=>{const f=fixture();f.workflow.used=10;assert.throws(()=>f.bridge(),/WEB_SESSION_BUDGET/);});

test('恢复前检查原任务剩余预算，不在预算不足时消耗模型调用',async()=>{const f=fixture(),b=f.bridge();b.decide=async(c,x)=>x.expectedTool==='metadata'?{...decision(x),action:'pause',tool:null}:decision(x);await f.task.start(f.request(b),async()=>true);const used=f.modelSession.calls;f.workflow.engine.calls=7;await assert.rejects(f.task.start(f.request(f.bridge(true)),async()=>true),/BUDGET_APPROVAL_REQUIRED/);assert.equal(f.modelSession.calls,used);});
