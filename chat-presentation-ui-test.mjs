import './panel-test-navigation.mjs';
import {requireRuntime,packagedExecutable} from './runtime.mjs';
import {ChatStore,ChatService} from './chat-store.mjs';
import {resolve} from 'node:path';
import fs from 'node:fs';
import assert from 'node:assert/strict';
const {_electron}=requireRuntime('playwright'),packaged=process.argv.includes('--packaged');
const data=resolve('artifacts',`chat-presentation-${packaged?'packaged':'source'}-${Date.now()}`);fs.mkdirSync(data,{recursive:true});
const chat=new ChatService({store:new ChatStore(data)}),id=chat.state.activeId;
chat.append(id,{role:'user',text:'展示登记检查的记录',channel:'task'});
chat.append(id,{role:'planner',text:'旧版规划记录',summary:'用户可读依据',details:'{"steps":["registered"]}',channel:'task'});
chat.append(id,{role:'reviewer',text:'独立审查意见，仅供程序检查参考',details:'{"verdict":"allow"}',channel:'task'});
chat.capture('adaptive-web',{taskId:'ui-fixture',environment:'adaptive-web',events:[
  {kind:'agent',time:new Date().toISOString(),message:'候选决策记录',decision:{summary:'根据已有响应选择登记检查',actionIds:['a']}},
  {kind:'receipt',time:new Date().toISOString(),message:'模拟工具失败回执（不代表验收成功）',receipt:{synthetic:true,status:'failed',body:'<img src=x onerror="window.INJECTED=1">'}}
]});
const other=chat.create().activeId;chat.select(id);
const env={...process.env,RANGEDESK_DATA:data};delete env.ELECTRON_RUN_AS_NODE;
const launch=()=>_electron.launch({executablePath:packaged?packagedExecutable():requireRuntime('electron'),args:packaged?[]:[process.cwd()],env});
let app=await launch(),page;const errors=[];
async function ready(){page=await app.firstWindow();page.on('pageerror',e=>errors.push(e.message));await page.waitForFunction(()=>document.querySelectorAll('#chatMessages article').length===5);}
try{
  await ready();assert.equal(await page.locator('#chatMode').inputValue(),'consult');
  assert.equal(await page.locator('#chatMessages details[data-kind="evidence"]').count(),1);
  assert.equal(await page.locator('.role-planner details[data-kind="decision"]').count(),1);
  assert.equal(await page.locator('.role-reviewer details[data-kind="review"]').count(),1);
  assert.equal(await page.locator('.role-executor details[data-kind="summary"]').count(),1);
  assert.match(await page.locator('.role-tool .chat-message-meta').textContent(),/消息已记录/);
  assert(!/完成/.test(await page.locator('.role-tool .chat-message-meta').textContent()));
  assert.equal(await page.locator('#chatMessages details[open]').count(),0);
  await page.locator('.role-executor details[data-kind="summary"] summary').click();
  await page.evaluate(id=>window.desk.chatRename(id,'展示验收'),id);
  await page.waitForFunction(()=>document.getElementById('chatTitle').textContent==='展示验收');
  assert.equal(await page.locator('.role-executor details[data-kind="summary"]').evaluate(e=>e.open),true);
  await page.locator('.role-tool summary').click();assert.equal(await page.locator('#chatMessages img').count(),0);assert.equal(await page.evaluate(()=>window.INJECTED),undefined);
  await page.setViewportSize({width:1360,height:960});await page.screenshot({path:resolve('artifacts',`chat-presentation-${packaged?'packaged':'source'}.png`),fullPage:true});
  await page.evaluate(id=>window.desk.chatSelect(id),other);await page.waitForFunction(()=>document.querySelectorAll('#chatMessages article').length===0);
  await page.evaluate(id=>window.desk.chatSelect(id),id);await page.waitForFunction(()=>document.querySelectorAll('#chatMessages article').length===5);
  assert.equal(await page.locator('#chatMessages details[open]').count(),0);
  await app.close();app=await launch();await ready();assert.equal(await page.locator('.role-reviewer details[data-kind="review"]').count(),1);assert.equal(await page.locator('.role-tool details[data-kind="evidence"]').count(),1);
  assert.deepEqual(errors,[]);console.log(`CHAT_PRESENTATION_UI_PASS ${packaged?'packaged':'source'} roles summaries evidence review legacy collapse isolate restart text-only`);
}finally{await app.close();}
