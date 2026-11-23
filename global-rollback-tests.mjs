import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {GlobalPolicy,DEFAULT_RULES,validateRules,atomicJson} from './project-policy.mjs';
import {Projects} from './projects.mjs';
import {Engine} from './MODIFIED_FILE.mjs';
import {startLab} from './lab.mjs';
import {WebWorkflow} from './web-workflow.mjs';
import {WebDriver} from './web-rehearsal.mjs';
import {PublicNetworkSession} from './public-network.mjs';
const directory=()=>fs.mkdtempSync(join(tmpdir(),'rangedesk-project-test-'));
const policy=options=>new GlobalPolicy({directory:directory(),...options});
const approve=(g,patch)=>{g.propose(patch,'test change');g.decision(g.pending.id,true);};
const input={target:'localhost',goal:'阶段一',objective:'proof'};
const wait=ms=>new Promise(r=>setTimeout(r,ms));
async function local(fn,delay=10){const lab=await startLab({delay});try{await fn(lab);}finally{await lab.close();}}

test('回退仅提案，精确差异经批准形成递增新版本，历史不变',()=>{const g=policy();approve(g,{local:false,maxCalls:4});const old=structuredClone(g.data.audit);g.proposeRollback(1,'恢复历史内容');assert.equal(g.data.version,2);assert.equal(g.data.rules.local,false);assert.equal(g.pending.rollbackVersion,1);assert.deepEqual(g.pending.diff.map(x=>x.field),['local','maxCalls']);g.decision(g.pending.id,true);assert.equal(g.data.version,3);assert.deepEqual(g.data.rules,validateRules(DEFAULT_RULES));assert.deepEqual(g.data.audit.slice(0,1),old);assert.equal(g.versions().length,3);});
test('回退拒绝留审计，不能重放；拒绝不产生版本',()=>{const g=policy();approve(g,{local:false});g.proposeRollback(1,'不应用');const id=g.pending.id;g.decision(id,false);assert.equal(g.data.version,2);assert.equal(g.data.audit.at(-1).approved,false);assert.throws(()=>g.decision(id,true),/STALE/);assert.equal(g.versions().length,2);});
test('非法、当前、未来及无变化历史回退被拒绝',()=>{const g=policy();approve(g,{local:false});for(const v of [0,-1,2,3,'1',1.5,null])assert.throws(()=>g.proposeRollback(v,'bad'),/VERSION/);g.proposeRollback(1,'yes');g.decision(g.pending.id,true);assert.throws(()=>g.proposeRollback(1,'same'),/NO_CHANGE/);});
test('替换与过期回退不能批准，重启不保留批准意图',()=>{let now=1;const g=policy({now:()=>now});approve(g,{local:false});g.proposeRollback(1,'old');const id=g.pending.id;g.propose({maxCalls:3},'new');assert.throws(()=>g.decision(id,true),/STALE/);g.proposeRollback(1,'expires');now+=120001;assert.throws(()=>g.decision(g.pending.id,true),/STALE/);assert.equal(new GlobalPolicy({directory:join(g.path,'..')}).pending,null);});
test('回退写失败不改变规则、版本或审计，可重试',()=>{const g=policy();approve(g,{local:false});g.proposeRollback(1,'restore');const old=structuredClone(g.data),write=g.write;g.write=()=>{throw Error('DISK_FAIL');};assert.throws(()=>g.decision(g.pending.id,true),/DISK_FAIL/);assert.deepEqual(g.data,old);g.write=write;g.decision(g.pending.id,true);assert.equal(g.data.version,3);});
test('回退链重载可再次回退，篡改来源版本拒绝载入',()=>{const g=policy();approve(g,{local:false});g.proposeRollback(1,'restore');g.decision(g.pending.id,true);const d=join(g.path,'..'),h=new GlobalPolicy({directory:d});assert.equal(h.error,null);h.proposeRollback(2,'restrict');h.decision(h.pending.id,true);assert.equal(h.data.version,4);assert.equal(h.data.rules.local,false);const corrupt=structuredClone(h.data);corrupt.audit.at(-1).rollbackVersion=1;fs.writeFileSync(h.path,JSON.stringify(corrupt));assert.equal(new GlobalPolicy({directory:d}).error,'STORE_INVALID');});
test('快照版本不可变异底层规则，损坏存储不可回退',()=>{const g=policy();approve(g,{local:false});const s=g.snapshot();s.versions[0].rules.local=false;g.proposeRollback(1,'original');assert.equal(g.pending.after.local,true);fs.writeFileSync(g.path,'broken');assert.throws(()=>new GlobalPolicy({directory:join(g.path,'..')}).proposeRollback(1,'x'),/UNAVAILABLE/);});
test('回退影响两个实例，放宽不自动恢复暂停任务',()=>local(async lab=>{let a,b;const g=policy({emit:()=>{a?.refreshGlobalPolicy();b?.refreshGlobalPolicy();}});approve(g,{local:false});a=new Engine({...lab,globalPolicy:g});b=new Engine({...lab,globalPolicy:g});await a.run(input);await b.run(input);g.proposeRollback(1,'restore');g.decision(g.pending.id,true);assert.equal(a.status,'paused');assert.equal(b.status,'paused');assert.equal(a.calls+b.calls,0);await a.resume();assert.equal(a.status,'completed');assert(a.receipts.every(r=>r.globalPolicyVersion===3));assert.equal(b.calls,0);}));
test('回退收紧在下一派发执行最新版本，不重判旧证据',()=>local(async lab=>{let e,changed=false;const g=policy({emit:()=>e?.refreshGlobalPolicy()});approve(g,{tools:['health']});approve(g,{tools:['health','metadata','proof']});e=new Engine({...lab,globalPolicy:g,emit:s=>{if(s.receipts.length===1&&!changed){changed=true;g.proposeRollback(2,'restrict again');g.decision(g.pending.id,true);}}});await e.run(input);assert.equal(e.status,'paused');assert.equal(e.calls,1);assert.equal(g.data.version,4);assert.equal(e.receipts[0].status,'verified');}));
test('回退审计容量耗尽拒绝，不覆盖既有历史',()=>{const g=policy();for(let i=0;i<1000;i++){g.propose({local:false},'rejected');g.decision(g.pending.id,false);}g.data.version=2;g.data.rules.local=false;g.proposeRollback(1,'restore');assert.throws(()=>g.decision(g.pending.id,true),/AUDIT_LIMIT/);assert.equal(g.data.audit.length,1000);});
