import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import {join} from 'node:path';
import {Engine} from './MODIFIED_FILE.mjs';
import {startLab} from './lab.mjs';
import {TaskStore} from './store.mjs';
import {ReviewSession} from './review-session.mjs';
import {review} from './models.mjs';
const input={target:'localhost',goal:'fixture goal'};
async function fixture(fn){const lab=await startLab({delay:10});try{await fn(new Engine(lab),lab);}finally{await lab.close();}}
function stopAfter(engine,name){engine.emit=s=>{if(s.status==='running'&&s.completedSteps.includes(name)){engine.emit=()=>{};engine.stop();}};}
test('结构化终点 health/metadata/proof 控制实际调用数',()=>fixture(async e=>{for(const [objective,count] of [['health',1],['metadata',2],['proof',3]]){const s=await e.run({...input,objective});assert.equal(s.status,'completed');assert.equal(s.calls,count);assert.equal(s.completedSteps.length,count);}}));
test('未知终点与缺失输入在请求前拒绝',()=>fixture(async e=>{await assert.rejects(e.run({...input,objective:'shell'}),/OBJECTIVE/);await assert.rejects(e.run(null),/INPUT/);assert.equal(e.calls,0);}));
test('非法审批类型不吞掉合法待审批记录',()=>fixture(async e=>{const id=e.requestPolicy({concurrency:2});assert.throws(()=>e.approve(id,'yes'),/BOOLEAN/);assert.equal(e.pending.id,id);e.approve(id,true);assert.equal(e.policy.concurrency,2);}));
test('审批过期边界及空数组被拒绝',()=>fixture(async e=>{assert.throws(()=>e.requestPolicy([]),/INVALID/);const id=e.requestPolicy({concurrency:2});e.pending.expires=Date.now();assert.throws(()=>e.approve(id,true),/STALE/);}));
test('任务日志保留生效审批差异',()=>fixture(async e=>{e.approve(e.requestPolicy({concurrency:2}),true);const s=await e.run(input);assert(s.events.some(x=>x.kind==='approval'&&x.after?.concurrency===2));}));
test('同进程暂停恢复跳过已验证步骤，保留任务 ID 和预算',()=>fixture(async e=>{stopAfter(e,'health');const paused=await e.run(input);assert.equal(paused.status,'paused');assert.deepEqual(paused.completedSteps,['health']);assert.equal(paused.calls,1);const s=await e.resume();assert.equal(s.taskId,paused.taskId);assert.equal(s.status,'completed');assert.equal(s.calls,3);assert(s.elapsedMs>=paused.elapsedMs);}));
test('已完成任务不接受 resume',()=>fixture(async e=>{await e.run(input);await assert.rejects(e.resume(),/NO_PAUSED/);}));
test('恢复等待审批处理，过期预算需要显式提升',()=>fixture(async e=>{stopAfter(e,'health');await e.run(input);e.elapsedMs=e.policy.timeoutMs;await assert.rejects(e.resume(),/TIME_APPROVAL/);const id=e.requestPolicy({timeoutMs:30000});await assert.rejects(e.resume(),/PENDING/);e.approve(id,true);assert.equal((await e.resume()).status,'completed');}));
test('调用预算不能通过暂停继续重置',()=>fixture(async e=>{stopAfter(e,'health');await e.run(input);e.calls=8;await assert.rejects(e.resume(),/BUDGET_APPROVAL/);e.approve(e.requestPolicy({maxCalls:10}),true);const s=await e.resume();assert.equal(s.calls,10);assert.equal(s.status,'completed');}));
test('新实例恢复清除旧步骤，需要人工继续并重新核验',()=>fixture(async(e,lab)=>{stopAfter(e,'health');const paused=await e.run(input);const next=new Engine(lab);const loaded=next.restore(paused);assert.equal(loaded.status,'paused');assert.equal(loaded.calls,1);assert.deepEqual(loaded.completedSteps,[]);assert.equal((await next.resume()).calls,4);assert.equal(next.status,'completed');}));
test('损坏检查点与越界策略在改变状态前拒绝',()=>fixture(async e=>{assert.throws(()=>e.restore({}),/CHECKPOINT/);stopAfter(e,'health');const s=await e.run(input);const next=new Engine({origin:e.origin,token:e.token});assert.throws(()=>next.restore({...s,policy:{...s.policy,maxCalls:999}}),/HARD/);assert.equal(next.status,'idle');}));
test('并发失败返回时全部请求已退出且没有迟到证据',async()=>{
  const server=http.createServer((req,res)=>{if(req.url==='/health')res.writeHead(500).end();else setTimeout(()=>res.end(JSON.stringify({synthetic:true,sampleVersion:'demo-1'})),100);});
  await new Promise(r=>server.listen(0,'127.0.0.1',r));
  try{const e=new Engine({origin:`http://127.0.0.1:${server.address().port}`,token:'test'});e.approve(e.requestPolicy({concurrency:2}),true);const s=await e.run(input);assert.equal(s.status,'paused');assert.equal(s.active,0);assert.equal(s.settling,false);const n=s.events.length;await new Promise(r=>setTimeout(r,150));assert.equal(e.events.length,n);assert(!e.events.some(x=>x.kind==='result'));}
  finally{server.closeAllConnections();await new Promise(r=>server.close(r));}
});
test('超大工具响应被截断并暂停',async()=>{
  const server=http.createServer((req,res)=>res.end('x'.repeat(70000)));await new Promise(r=>server.listen(0,'127.0.0.1',r));
  try{const e=new Engine({origin:`http://127.0.0.1:${server.address().port}`,token:'test'});const s=await e.run(input);assert.equal(s.status,'paused');assert(s.events.some(e=>e.message.includes('TOOL_RESPONSE_TOO_LARGE')));}
  finally{server.closeAllConnections();await new Promise(r=>server.close(r));}
});
test('多任务历史原子保存、读取、目录穿越拒绝',()=>fixture(async e=>{
  const dir=fs.mkdtempSync(join(os.tmpdir(),'rangedesk-store-'));try{const store=new TaskStore(dir);assert.equal(store.previous(),null);for(let n=0;n<3;n++)store.save(await e.run({...input,objective:'health',goal:`task ${n}`}));assert.equal(store.list().length,3);assert.equal(store.previous().goal,'task 2');assert.equal(store.read(store.list()[0].taskId).status,'completed');assert.throws(()=>store.read('../escape'),/INVALID_TASK/);assert(!fs.readdirSync(join(dir,'tasks')).some(n=>n.endsWith('.tmp')));}
  finally{fs.rmSync(dir,{recursive:true,force:true});}
}));
test('持久化失败显式抛出而非报告成功',()=>{const dir=fs.mkdtempSync(join(os.tmpdir(),'rangedesk-store-'));try{fs.writeFileSync(join(dir,'block'),'x');const store=new TaskStore(join(dir,'block'));assert.throws(()=>store.save({taskId:'12345678-1234-1234-1234-123456789abc'}));}finally{fs.rmSync(dir,{recursive:true,force:true});}});
test('模型审批期间取消不发出请求、不消费调用预算',async()=>{const s=new ReviewSession();let approve,called=0;const pending=s.run({approve:()=>new Promise(r=>approve=r),invoke:async()=>{called++;}});s.cancel();approve(true);await assert.rejects(pending,/CANCELLED/);assert.equal(called,0);assert.equal(s.calls,0);assert.equal(s.busy,false);});
test('模型在途取消传递 signal 且不显示迟到结果',async()=>{const s=new ReviewSession();let started;const ready=new Promise(r=>started=r);const pending=s.run({approve:async()=>true,invoke:signal=>new Promise((resolve,reject)=>{started();signal.addEventListener('abort',()=>reject(Error('MODEL_CANCELLED')),{once:true});})});await ready;s.cancel();await assert.rejects(pending,/CANCELLED/);assert.equal(s.busy,false);assert.equal(s.calls,1);});
test('跨任务模型审批失效',async()=>{const s=new ReviewSession();await assert.rejects(s.run({approve:async()=>true,isCurrent:()=>false,invoke:async()=>assert.fail('should not send')}),/CANCELLED/);assert.equal(s.calls,0);});
test('模型并发与五次会话预算',async()=>{const s=new ReviewSession();let done;const p=s.run({approve:()=>new Promise(r=>done=r),invoke:async()=>''});await assert.rejects(s.run({}),/BUSY/);done(false);await p;for(let i=0;i<5;i++)await s.run({approve:async()=>true,invoke:async()=>'ok'});await assert.rejects(s.run({}),/BUDGET/);});
test('模型超大流在读取过程中取消',async()=>{let cancelled=false;const c={protocol:'openai',endpoint:'https://example.com',model:'fixture',key:'fixture',evidence:[]};await assert.rejects(review(c,async()=>new Response(new ReadableStream({pull(controller){controller.enqueue(new Uint8Array(200001));},cancel(){cancelled=true;}}))),/TOO_LARGE/);assert.equal(cancelled,true);});
test('模型外部取消 signal 已接入实际 fetch 选项',async()=>{const controller=new AbortController();controller.abort();await assert.rejects(review({protocol:'openai',endpoint:'https://example.com',model:'fixture',key:'fixture',evidence:[],signal:controller.signal},async(url,opts)=>{assert(opts.signal.aborted);opts.signal.throwIfAborted();}),/MODEL_CANCELLED/);});

test('损坏事件检查点在恢复前拒绝',()=>fixture(async e=>{stopAfter(e,'health');const s=await e.run(input);assert.throws(()=>e.restore({...s,events:[{}]}),/INVALID_CHECKPOINT/);}));
