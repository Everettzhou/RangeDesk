import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {Engine} from './MODIFIED_FILE.mjs';
import {WebDriver,normalizeWebScope,webGet} from './web-rehearsal.mjs';
import {WebWorkflow} from './web-workflow.mjs';
const scope={url:'https://example.com/read-only',resolver:'alidns',proxyPort:null};
const input={target:scope.url,goal:'检查跨域响应',objective:'proof',scheduleMode:'health-first'};
const pin={address:'93.184.216.34',family:4};
function fixture(mode='reflect') {
  const calls=[];let resolveCalls=0;
  const driver=new WebDriver(scope,{resolve:async()=>{resolveCalls++;return [pin];},get:async(s,p,origin,signal)=>{
    signal.throwIfAborted();calls.push({url:s.url,origin});
    return {statusCode:mode==='denied'?403:200,tlsVerified:true,bodyRead:false,redirectFollowed:false,headers:origin&&mode==='reflect'?{'access-control-allow-origin':origin,'access-control-allow-credentials':'true'}:{}};
  }});
  return {driver,calls,get resolveCalls(){return resolveCalls;}};
}
function engine(driver,emit){return new Engine({origin:scope.url,driver,emit});}
test('公网范围只接受指定 HTTPS 路径，拒绝查询、凭据、端口与额外字段',()=>{
  assert.equal(normalizeWebScope(scope).url,scope.url);
  for(const url of ['http://example.com/','https://a:b@example.com/','https://example.com/?token=x','https://example.com/#x','https://127.0.0.1/','https://example.com:8080/','https://example.com/%0a'])assert.throws(()=>normalizeWebScope({url}));
  assert.throws(()=>normalizeWebScope({...scope,command:'x'}));
});
test('共享 Engine 完成两次 GET 三个工具回执，未把配置反射判为利用成功',async()=>{
  const f=fixture(),e=engine(f.driver);const s=await e.run(input);
  assert.equal(s.status,'completed');assert.equal(s.calls,3);assert.equal(f.calls.length,2);assert.equal(f.resolveCalls,1);
  assert.equal(s.environment,'public-web');assert.equal(s.synthetic,false);assert.equal(s.acceptanceReport.met,true);
  assert.equal(s.acceptanceReport.verdict,'credentialed-origin-reflection-observed');assert.equal(s.acceptanceReport.confirmedVulnerability,false);
  assert.equal(s.events.find(x=>x.kind==='executor').input.url,scope.url);assert(!JSON.stringify(s).includes('RANGE_PROOF_OK'));assert(s.receipts.every(r=>r.evidence.synthetic===false));
});
test('访问被拒绝仅为不可判定，不报告未发现漏洞',async()=>{const s=await engine(fixture('denied').driver).run(input);assert.equal(s.acceptanceReport.verdict,'inconclusive');});
test('未观察反射不代表系统无漏洞',async()=>{const s=await engine(fixture('none').driver).run(input);assert.equal(s.acceptanceReport.verdict,'not-observed');assert.equal(s.acceptanceReport.confirmedVulnerability,false);});
test('三个完成标准只执行所需步骤',async()=>{for(const [objective,count] of [['health',1],['metadata',2],['proof',3]]){const f=fixture(),s=await engine(f.driver).run({...input,objective});assert.equal(s.calls,count);assert.equal(f.calls.length,Math.min(count,2));}});
test('公网目标绑定，拒绝本地标记目标与并行路径',async()=>{const e=engine(fixture().driver);await assert.rejects(e.run({...input,target:'localhost'}),/WEB_SCOPE_MISMATCH/);await assert.rejects(e.run({...input,scheduleMode:'parallel'}),/WEB_SERIAL_REQUIRED/);});
test('混合私网 DNS 在发出 GET 前拒绝',async()=>{const f=fixture();f.driver.resolve=async()=>[pin,{address:'127.0.0.1',family:4}];const s=await engine(f.driver).run(input);assert.equal(s.status,'paused');assert.equal(f.calls.length,0);assert.equal(s.receipts[0].status,'failed');});
test('暂停后保留预算与已完成步骤，继续后不重复基线',async()=>{
  const f=fixture();let e,once=false;e=engine(f.driver,s=>{if(!once&&s.receipts.length===1){once=true;e.stop();}});
  await e.run(input);assert.equal(e.status,'paused');assert.equal(e.calls,1);await e.resume();assert.equal(e.status,'completed');assert.equal(e.calls,3);assert.equal(f.calls.length,2);
});
test('重启恢复清除旧证据效力、重新解析并核验，保留累计预算',async()=>{
  const f=fixture();let e,once=false;e=engine(f.driver,s=>{if(!once&&s.receipts.length===1){once=true;e.stop();}});await e.run(input);
  const snapshot=e.snapshot(),g=fixture(),other=engine(g.driver);other.restore(snapshot);assert.equal(other.acceptanceReport().met,false);await other.resume();assert.equal(other.calls,4);assert.equal(g.calls.length,2);assert.equal(other.status,'completed');
});
test('公网与本地检查点互斥，连接配置不能替换',async()=>{
  const f=fixture();let e;e=engine(f.driver,s=>{if(s.receipts.length===1)e.stop();});await e.run(input);const s=e.snapshot();
  assert.throws(()=>engine(fixture().driver).restore({...s,synthetic:true}),/CHECKPOINT/);
  assert.throws(()=>engine(fixture().driver).restore({...s,publicScope:{...s.publicScope,proxyPort:42}}),/CHECKPOINT/);
  assert.throws(()=>new Engine({origin:'http://127.0.0.1:1'}).restore(s));
});
test('复用预算审批，不允许突破硬上限',async()=>{
  const f=fixture();let e;e=engine(f.driver,s=>{if(s.receipts.length===1)e.stop();});await e.run(input);
  assert.throws(()=>e.requestPolicy({maxCalls:21}),/HARD_LIMIT/);const id=e.requestPolicy({maxCalls:10});e.approve(id,true);assert.equal(e.policy.maxCalls,10);assert.throws(()=>e.approve(id,true),/STALE/);
});
test('未确认与迟到确认均零外发',async()=>{
  const f=fixture(),w=new WebWorkflow({driverFactory:()=>f.driver});await w.start({scope,goal:'test'},async()=>false);assert.equal(f.calls.length,0);assert.equal(w.used,0);
  let release;const pending=w.start({scope,goal:'test'},()=>new Promise(r=>release=r));w.stop();release(true);assert.equal((await pending).accepted,false);assert.equal(f.calls.length,0);
});
test('同任务并发启动被阻止，取消在途不会计为验证成功',async()=>{
  const f=fixture();f.driver.get=(s,p,o,signal)=>new Promise((resolve,reject)=>signal.addEventListener('abort',()=>reject(signal.reason),{once:true}));
  const w=new WebWorkflow({driverFactory:()=>f.driver});await w.start({scope,goal:'test'},async()=>true);await assert.rejects(w.start({scope,goal:'test'},async()=>true),/TASK_BUSY/);
  await new Promise(r=>setImmediate(r));w.stop();await w.pending;assert.equal(w.engine.status,'paused');assert.equal(w.engine.receipts[0].status,'cancelled');
});
test('保存失败显式报告，不取消真实回执',async()=>{const w=new WebWorkflow({driverFactory:()=>fixture().driver,store:{save(){throw Error('disk');}}});await w.start({scope,goal:'test'},async()=>true);await w.pending;assert.equal(w.engine.status,'completed');assert.equal(w.saveError,'WEB_HISTORY_WRITE_FAILED');});
test('会话上限十次，清空与载入不重置会话预算',async()=>{const w=new WebWorkflow({driverFactory:()=>fixture().driver});for(let i=0;i<10;i++){await w.start({scope,goal:'test'},async()=>true);await w.pending;w.clear();}assert.equal(w.used,10);await assert.rejects(w.start({scope,goal:'test'},async()=>true),/WEB_SESSION_BUDGET/);});
test('WebWorkflow 恢复使用公网范围，拒绝本地记录',async()=>{const w=new WebWorkflow({driverFactory:()=>fixture().driver});await w.start({scope,goal:'test'},async()=>true);w.stop();await w.pending;const s=w.engine.snapshot();const n=new WebWorkflow({driverFactory:()=>fixture().driver});n.restore(s);assert.equal(n.engine.status,'paused');assert.throws(()=>n.restore({...s,environment:'local-fixture'}),/CHECKPOINT/);});
test('实际 HTTPS 请求选项固定域名与 IP，不发送 Cookie，不读取响应正文',async()=>{
  let options,destroyed=false;const request=(url,opts,cb)=>{options=opts;const req=new EventEmitter();req.end=()=>queueMicrotask(()=>cb({statusCode:302,headers:{'set-cookie':'SECRET',location:'https://127.0.0.1/'},socket:{authorized:true,remoteAddress:pin.address},destroy(){destroyed=true;}}));return req;};
  const result=await webGet(normalizeWebScope(scope),pin,'https://rd.invalid',new AbortController().signal,request);
  assert.equal(options.method,'GET');assert.equal(options.rejectUnauthorized,true);assert.equal(options.headers.origin,'https://rd.invalid');assert(!options.headers.cookie);assert(!options.headers.authorization);
  assert.equal(result.statusCode,302);assert.equal(result.bodyRead,false);assert.equal(result.redirectFollowed,false);assert.equal(destroyed,true);assert(!JSON.stringify(result).includes('SECRET'));
  options.lookup('example.com',{},(err,ip)=>{assert.ifError(err);assert.equal(ip,pin.address);});
});
test('TLS 或实际连接地址不匹配时拒绝',async()=>{for(const socket of [{authorized:false,remoteAddress:pin.address},{authorized:true,remoteAddress:'127.0.0.1'}]){const request=(u,o,cb)=>{const r=new EventEmitter();r.end=()=>queueMicrotask(()=>cb({socket,destroy(){}}));return r;};await assert.rejects(webGet(normalizeWebScope(scope),pin,null,new AbortController().signal,request));}});
