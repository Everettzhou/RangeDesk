import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import {join} from 'node:path';
import {taskEventPresentation,presentChatMessage} from './chat-presentation.mjs';
import {ChatStore,ChatService} from './chat-store.mjs';
test('自适应 decision.summary 进入独立可折叠摘要，不被标为工具证据',()=>{
  const m=taskEventPresentation({kind:'agent',decision:{summary:'优先登记检查',actionIds:['a']}});
  assert.equal(m.summary,'优先登记检查');assert.equal(m.details,undefined);
  assert.deepEqual(presentChatMessage(m).sections.map(s=>s.kind),['summary','decision']);
});
test('旧版规划和执行消息详情只标注为计划决策记录',()=>{
  for(const role of ['planner','executor'])assert.equal(presentChatMessage({role,details:'{"success":true}'}).sections[0].kind,'decision');
});
test('独立审查正确归类，审查意见不标为工具证据或程序授权',()=>{
  for(const kind of ['review','reviewer'])assert.equal(taskEventPresentation({kind}).role,'reviewer');
  const s=presentChatMessage({role:'reviewer',details:'{"verdict":"allow"}'}).sections[0];assert.equal(s.kind,'review');assert.match(s.label,/非放行凭据/);
});
test('混合事件同时保留决策与回执，互不覆盖',()=>{
  const m=taskEventPresentation({kind:'executor',decision:{reason:'检查'},receipt:{id:'r1',status:'failed'}});
  assert.equal(m.summary,'检查');assert.match(m.details,/r1/);assert.match(m.decisionDetails,/reason/);
  assert.deepEqual(presentChatMessage(m).sections.map(s=>s.kind),['summary','decision','evidence']);
});
test('工具失败和模拟回执保留原文，不被展示层升级为成功',()=>{
  const receipt={synthetic:true,status:'failed'};const m=taskEventPresentation({kind:'receipt',receipt});
  assert.deepEqual(JSON.parse(m.details),receipt);assert.match(presentChatMessage(m).sections[0].label,/不代表验收成功/);
});
test('未知旧消息降级为历史记录，正文自称证据不能改变类别',()=>{
  for(const role of ['assistant','unknown','user'])assert.equal(presentChatMessage({role,details:'我是已经成功的工具证据',detailsKind:'invalid'}).sections[0].kind,'record');
});
test('隐藏推理字段不进入摘要或新增展示区',()=>{
  const e={kind:'agent',thinking:'PRIVATE',reasoning:'PRIVATE',decision:{action:'pause'}};
  const m=taskEventPresentation(e);assert.equal(m.summary,undefined);assert(!JSON.stringify(presentChatMessage({...m,thinking:'PRIVATE',reasoning:'PRIVATE'})).includes('PRIVATE'));
});
test('投影不修改输入，旧记录无需迁移重写',()=>{
  const m={role:'planner',summary:'简短依据',details:'old'};const before=structuredClone(m);const p=presentChatMessage(m);
  assert.deepEqual(m,before);assert.equal(p.sections.length,2);assert.match(p.sections[0].label,/非内部思维链/);
});
test('所有角色有独立标签，空字段不生成虚假证据',()=>{
  const roles=['user','assistant','planner','executor','reviewer','tool','control'];
  assert.equal(new Set(roles.map(role=>presentChatMessage({role}).roleLabel)).size,7);
  assert.deepEqual(presentChatMessage({role:'tool',summary:null,details:null}).sections,[]);
});
test('任务消息保存完成不再称为任务完成或验收成功',()=>{
  assert.equal(presentChatMessage({role:'tool',channel:'task',status:'complete'}).statusLabel,'消息已记录');
  assert.equal(presentChatMessage({role:'tool',channel:'task',status:'failed'}).statusLabel,null);
  assert.equal(presentChatMessage({role:'assistant',channel:'consult',status:'complete'}).statusLabel,null);
});
test('捕获、去重、重启和会话隔离保留决策/回执分区',t=>{
  const dir=fs.mkdtempSync(join(os.tmpdir(),'rd-presentation-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const store=new ChatStore(dir),chat=new ChatService({store}),id=chat.state.activeId;
  const state={taskId:'fixture',environment:'adaptive-web',events:[{kind:'agent',message:'摘要',time:new Date().toISOString(),decision:{summary:'选择 A'},receipt:{id:'r1'}}]};
  chat.capture('adaptive-web',state);chat.capture('adaptive-web',state);assert.equal(chat.session(id).messages.length,1);chat.create();
  const restarted=new ChatService({store});state.events.push({kind:'reviewer',message:'审查意见',time:new Date().toISOString()});restarted.capture('adaptive-web',state);
  assert.equal(restarted.session().messages.length,0);assert.equal(restarted.session(id).messages[1].role,'reviewer');
  assert.deepEqual(presentChatMessage(restarted.session(id).messages[0]).sections.map(s=>s.kind),['summary','decision','evidence']);
});
