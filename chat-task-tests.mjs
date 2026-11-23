import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {ChatTask} from './chat-task.mjs';
import {ChatService,ChatStore} from './chat-store.mjs';
import {Projects} from './projects.mjs';
import {GlobalPolicy} from './project-policy.mjs';
import {Engine,OBJECTIVES} from './MODIFIED_FILE.mjs';
import {ReviewSession} from './review-session.mjs';
import {startLab} from './lab.mjs';
const config=()=>({protocol:'openai',endpoint:'https://example.com/api',model:'fixture',key:'SECRET_PLANNER_KEY'});
const plan=input=>({schemaVersion:1,objective:input.objective,summary:'检查预设标记',steps:OBJECTIVES[input.objective].map(tool=>({tool,reason:'核验 '+tool}))});
const decision=c=>({schemaVersion:1,taskId:c.taskId,stepIndex:c.stepIndex,action:'execute',tool:c.expectedTool,reason:'依据已有回执继续'});
const pause=()=>new Promise(r=>setImmediate(r));
async function fixture(fn){
  const directory=fs.mkdtempSync(join(tmpdir(),'rangedesk-chat-task-')),lab=await startLab({delay:5});
  const chat=new ChatService({store:new ChatStore(directory)}),projects=new Projects({directory}),modelSession=new ReviewSession(),journal=[];
  let task,engine;const globalPolicy=new GlobalPolicy({directory,emit:()=>engine?.refreshGlobalPolicy()});
  engine=new Engine({...lab,globalPolicy,emit:s=>{task?.bindState(s);chat.capture('local-fixture',s);projects.capture('local-fixture',s);}});
  const calls=[];task=new ChatTask({engine,modelSession,chat,projects,journal:{append:x=>journal.push(x)},generate:async(c,i)=>{calls.push({kind:'planner',input:i});return plan(i);},decide:async(c,x)=>{calls.push({kind:'executor',input:x});return decision(x);}});
  const input=(more={})=>({sessionId:chat.state.activeId,text:'检查内置标记',objective:'proof',plannerConfig:config(),executorConfig:{...config(),protocol:'anthropic',key:'SECRET_EXECUTOR_KEY'},...more});
  try{await fn({task,engine,chat,projects,modelSession,globalPolicy,journal,calls,input,directory});}finally{task.stop();await lab.close();}
}
test('一次目录授权完成规划与三步执行，真实回执绑定会话/项目，密钥释放',()=>fixture(async f=>{
  let confirmations=0;const input=f.input(),result=await f.task.start(input,async c=>{confirmations++;assert.equal(c.maxRequests,4);assert(!JSON.stringify(c).includes('SECRET_'));return true;});
  assert.equal(confirmations,1);assert.equal(result.status,'completed',JSON.stringify(result));assert.equal(f.engine.calls,3);assert.equal(f.modelSession.calls,4);assert.equal(f.calls.filter(c=>c.kind==='executor').length,3);
  assert.equal(f.projects.data.projects[0].milestones[0].status,'completed');assert(f.chat.session().messages.some(m=>m.details?.includes('RANGE_PROOF_OK')));assert.equal(f.journal[0].approvalMode,'user-approved-fixed-catalog');
  assert.equal(input.plannerConfig.key,'');assert.equal(input.executorConfig.key,'');assert(!fs.readFileSync(f.chat.store.file,'utf8').includes('SECRET_'));
}));
test('授权拒绝：零模型请求、零工具，不把取消当达标',()=>fixture(async f=>{const r=await f.task.start(f.input(),async()=>false);assert.equal(r.status,'declined');assert.equal(f.modelSession.calls,0);assert.equal(f.engine.calls,0);assert.equal(f.projects.data.projects[0].milestones.length,0);}));
test('并非严格 true 的批准不执行',()=>fixture(async f=>{const r=await f.task.start(f.input(),async()=>'yes');assert.equal(r.accepted,false);assert.equal(f.calls.length,0);}));
test('未知工具计划拒绝，不写已采纳记录、不执行工具',()=>fixture(async f=>{f.task.generate=async()=>({schemaVersion:1,objective:'proof',summary:'bad',steps:[{tool:'shell',reason:'bad'}]});const r=await f.task.start(f.input(),async()=>true);assert.equal(r.status,'failed');assert.equal(f.engine.calls,0);assert.equal(f.journal.length,0);}));
test('执行模型越步或虚构完成被已有控制层拒绝',()=>fixture(async f=>{f.task.decide=async(c,x)=>({...decision(x),tool:'proof'});const r=await f.task.start(f.input(),async()=>true);assert.equal(r.status,'paused');assert.equal(f.engine.calls,0);assert.equal(f.engine.acceptanceReport().met,false);}));
test('等待确认期间切换会话/项目，不迁移原任务或发送其他上下文',()=>fixture(async f=>{
  const id=f.chat.state.activeId,projectId=f.projects.data.activeId;
  const r=await f.task.start(f.input(),async()=>{f.chat.create();f.projects.create('第二项目');f.chat.append(f.chat.state.activeId,{role:'user',text:'OTHER_PRIVATE_TEXT',channel:'consult'});return true;});
  assert.equal(r.status,'completed');assert(f.chat.session(id).messages.some(m=>m.taskId===r.taskId));assert(!f.chat.session().messages.some(m=>m.taskId));
  assert.equal(f.projects.data.projects.find(p=>p.id===projectId).milestones.length,1);assert.equal(f.projects.data.projects[1].milestones.length,0);
  assert(!JSON.stringify(f.calls).includes('OTHER_PRIVATE_TEXT'));
}));
test('迟到授权在暂停后不能恢复执行',()=>fixture(async f=>{
  let release;const p=f.task.start(f.input(),()=>new Promise(r=>release=r));f.task.stop();assert.equal((await p).status,'cancelled');release(true);await pause();assert.equal(f.engine.calls,0);assert.equal(f.modelSession.calls,0);
}));
test('规划中停止，忽略迟到模型结果并释放共享请求槽',()=>fixture(async f=>{
  let release;f.task.generate=()=>new Promise(r=>release=r);const p=f.task.start(f.input(),async()=>true);for(let i=0;!release&&i<500;i++)await pause();if(!release)throw Error('TEST_PHASE_NOT_REACHED '+JSON.stringify(f.task.snapshot()));f.task.stop();assert.equal((await p).status,'cancelled');assert.equal(f.modelSession.busy,false);
  release(plan({objective:'proof'}));await pause();assert.equal(f.engine.calls,0);assert.equal(f.journal.length,0);
}));
test('执行角色等待期间强制暂停，迟到决策不会发出工具',()=>fixture(async f=>{
  let release;f.task.decide=()=>new Promise(r=>release=r);const p=f.task.start(f.input(),async()=>true);for(let i=0;!release&&i<500;i++)await pause();if(!release)throw Error('TEST_PHASE_NOT_REACHED '+JSON.stringify(f.task.snapshot()));f.task.stop();const result=await p;assert.equal(result.status,'paused');release(decision({taskId:f.engine.taskId,stepIndex:0,expectedTool:'health'}));await pause();assert.equal(f.engine.calls,0);assert.equal(f.modelSession.busy,false);
}));
test('规划期间收紧全局规则，在本地执行前再次拦截',()=>fixture(async f=>{
  f.task.generate=async(c,i)=>{f.globalPolicy.propose({local:false},'收紧');f.globalPolicy.decision(f.globalPolicy.pending.id,true);return plan(i);};
  const r=await f.task.start(f.input(),async()=>true);assert.equal(r.errorCode,'GLOBAL_ENVIRONMENT_BLOCKED');assert.equal(f.engine.calls,0);assert.equal(f.journal.length,0);
}));
test('预估预算不足时不弹确认、不发送模型请求',()=>fixture(async f=>{
  f.modelSession.calls=2;let called=false;await assert.rejects(f.task.start(f.input(),async()=>{called=true;return true;}),/BUDGET/);assert.equal(called,false);assert.equal(f.calls.length,0);
}));
test('只接受固定目录，空说明或未知完成标准不开始',()=>fixture(async f=>{
  for(const x of [{objective:'takeover'},{text:''},{text:'x'.repeat(501)}])await assert.rejects(f.task.start(f.input(x),async()=>true));
  assert.equal(f.modelSession.calls,0);assert.equal(f.engine.calls,0);
}));
test('已有工具任务、并行对话任务或待审批策略不会被替换',()=>fixture(async f=>{
  let release;const p=f.task.start(f.input(),()=>new Promise(r=>release=r));await assert.rejects(f.task.start(f.input(),async()=>true),/BUSY/);f.task.stop();await p;release(true);
  f.engine.requestPolicy({maxCalls:10});await assert.rejects(f.task.start(f.input(),async()=>true),/PENDING/);
}));
test('原始输入和模型摘要都屏蔽本次两把密钥',()=>fixture(async f=>{
  f.task.generate=async(c,i)=>({...plan(i),summary:'SECRET_EXECUTOR_KEY SECRET_PLANNER_KEY'});f.task.decide=async(c,x)=>({...decision(x),reason:'SECRET_PLANNER_KEY SECRET_EXECUTOR_KEY'});
  const r=await f.task.start(f.input({text:'检查 SECRET_EXECUTOR_KEY SECRET_PLANNER_KEY'}),async()=>true);assert.equal(r.status,'completed');
  for(const file of ['chat-sessions.json','projects.json'])assert(!fs.readFileSync(join(f.directory,file),'utf8').includes('SECRET_'));assert(!JSON.stringify(f.journal).includes('SECRET_'));
}));
test('重启只保留中断卡片，不保存自动执行授权或凭据',()=>fixture(async f=>{
  let release;const p=f.task.start(f.input(),()=>new Promise(r=>release=r));const restarted=new ChatService({store:new ChatStore(f.directory)});assert(restarted.session().messages.some(m=>m.status==='interrupted'));assert.equal(restarted.busy,null);f.task.stop();await p;release(true);
}));
test('写入规划审计失败时不执行工具',()=>fixture(async f=>{
  f.task.journal={append:()=>{throw Error('disk full');}};const r=await f.task.start(f.input(),async()=>true);assert.equal(r.status,'failed');assert.equal(f.engine.calls,0);
}));
test('记录容量不足先拒绝，避免任务发出后丢失会话回执',()=>fixture(async f=>{
  for(let i=0;i<161;i++)f.chat.append(f.chat.state.activeId,{role:'user',text:'history',channel:'consult'});
  await assert.rejects(f.task.start(f.input(),async()=>true),/HISTORY_CAPACITY/);assert.equal(f.modelSession.calls,0);
}));
test('失败后不自动重试；下一次健康检查可正常使用剩余预算',()=>fixture(async f=>{
  f.task.generate=async()=>{throw Error('MODEL_HTTP_503');};assert.equal((await f.task.start(f.input(),async()=>true)).status,'failed');
  f.task.generate=async(c,i)=>plan(i);const r=await f.task.start(f.input({objective:'health'}),async()=>true);assert.equal(r.status,'completed');assert.equal(f.engine.calls,1);assert.equal(f.modelSession.calls,3);
}));

test('达标后可追加第二个阶段，原证据不被覆盖',()=>fixture(async f=>{const first=await f.task.start(f.input({objective:'health',text:'第一阶段'}),async()=>true);assert.equal(first.status,'completed');const evidence=JSON.stringify(f.projects.data.projects[0].milestones[0]);const second=await f.task.start(f.input({objective:'health',text:'下一阶段'}),async()=>true);assert.equal(second.status,'completed');assert.equal(f.modelSession.calls,4);assert.equal(f.projects.data.projects[0].milestones.length,2);assert.equal(JSON.stringify(f.projects.data.projects[0].milestones[0]),evidence);assert.equal(f.projects.data.projects[0].status,'open');}));
