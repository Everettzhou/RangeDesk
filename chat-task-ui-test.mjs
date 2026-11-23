import './panel-test-navigation.mjs';
import fs from 'node:fs';
import {resolve} from 'node:path';
import assert from 'node:assert/strict';
import {requireRuntime,packagedExecutable} from './runtime.mjs';
const {_electron}=requireRuntime('playwright'),packaged=process.argv.includes('--packaged');
const data=resolve('artifacts','chat-task-'+(packaged?'packaged-':'source-')+Date.now());fs.mkdirSync(data,{recursive:true});
const env={...process.env,RANGEDESK_DATA:data};delete env.ELECTRON_RUN_AS_NODE;
const launch=()=>_electron.launch({executablePath:packaged?packagedExecutable():requireRuntime('electron'),args:packaged?[]:[process.cwd()],env});
let app=await launch(),page;const errors=[];
const task=()=>page.evaluate(()=>window.desk.chatTaskState());
const chat=()=>page.evaluate(()=>window.desk.chatState());
async function until(fn){const end=Date.now()+15000;while(Date.now()<end){if(await fn())return;await new Promise(r=>setTimeout(r,25));}throw Error('CHAT_TASK_UI_TIMEOUT');}
async function ready(){page=await app.firstWindow();page.on('pageerror',e=>errors.push(e.message));await page.waitForFunction(()=>document.getElementById('chatBusy').textContent==='就绪');}
async function mock(){await app.evaluate(({dialog})=>{
  globalThis.taskRequests=[];globalThis.taskApprovals=[];globalThis.taskAllow=false;globalThis.holdPlanner=false;globalThis.releasePlanner=null;
  dialog.showMessageBox=async(win,opts)=>{globalThis.taskApprovals.push(opts);return {response:globalThis.taskAllow?1:0};};
  const original=globalThis.fetch;globalThis.fetch=async(url,opts)=>{
    if(new URL(url).hostname==='127.0.0.1')return original(url,opts);
    const body=JSON.parse(opts.body),input=JSON.parse(body.messages.at(-1).content),executor=!!input.expectedTool;
    globalThis.taskRequests.push({protocol:body.system?'anthropic':'openai',input});
    if(!executor&&globalThis.holdPlanner)await new Promise((resolve,reject)=>{globalThis.releasePlanner=resolve;opts.signal.addEventListener('abort',()=>reject(opts.signal.reason),{once:true});});
    const answer=executor?{schemaVersion:1,taskId:input.taskId,stepIndex:input.stepIndex,action:'execute',tool:input.expectedTool,reason:'依据已验证回执继续'}:
      {schemaVersion:1,objective:input.objective,summary:'执行固定目录 <img src=x onerror="window.INJECTED=1">',steps:({health:['health'],metadata:['metadata','health'],proof:['health','metadata','proof']}[input.objective]).map(tool=>({tool,reason:'核验 '+tool}))};
    return new Response(JSON.stringify(body.system?{content:[{type:'text',text:JSON.stringify(answer)}]}:{choices:[{message:{content:JSON.stringify(answer)}}]}));
  };
});}
async function setup(){
  await page.evaluate(async()=>{await window.desk.saveProfile({name:'规划配置',protocol:'openai',endpoint:'https://example.com/api',model:'planner-fixture'});await window.desk.saveProfile({name:'执行配置',protocol:'anthropic',endpoint:'https://example.com/api',model:'executor-fixture'});});
  await page.locator('#chatRefreshProfiles').click();const p=await page.evaluate(()=>window.desk.profiles());
  await page.locator('#chatProfile').selectOption(p.profiles.find(x=>x.name==='规划配置').id);
  await page.locator('#chatMode').selectOption('execute');await page.locator('#chatTaskExecutor').selectOption(p.profiles.find(x=>x.name==='执行配置').id);
}
async function send(text){await page.locator('#chatInput').fill(text);await page.locator('#chatKey').fill('TEST_PLANNER_SECRET');await page.locator('#chatTaskExecutorKey').fill('TEST_EXECUTOR_SECRET');await page.locator('#chatSend').click();}
async function ipcError(method,...args){return page.evaluate(async({method,args})=>{try{await window.desk[method](...args);return 'accepted';}catch(e){return e.message;}},{method,args});}
try{
  await ready();await mock();await setup();const original=(await chat()).activeId;
  await send('验证内置标记');await until(async()=>(await task()).current?.phase==='declined');assert.equal(await app.evaluate(()=>globalThis.taskRequests.length),0);assert.equal((await page.evaluate(()=>window.desk.state())).calls,0);
  await app.evaluate(()=>{globalThis.taskAllow=true;});await send('验证内置标记');await until(async()=>(await task()).current?.phase==='completed'&&!(await task()).busy);
  const state=await page.evaluate(()=>window.desk.state());assert.equal(state.calls,3);assert.equal(state.executionMode,'model');assert.equal(state.scheduler.mode,'plan');assert.equal(state.acceptanceReport.met,true);
  const requests=await app.evaluate(()=>globalThis.taskRequests);assert.equal(requests.length,4);assert.equal(requests[0].protocol,'openai');assert(requests.slice(1).every(x=>x.protocol==='anthropic'));assert.deepEqual(requests.slice(1).map(x=>x.input.receipts.length),[0,1,2]);
  const approvals=await app.evaluate(()=>globalThis.taskApprovals);assert.equal(approvals.length,2);assert(approvals[1].detail.includes('固定'));assert(!approvals[1].detail.includes('TEST_PLANNER_SECRET'));
  assert.equal((await chat()).sessions.find(x=>x.id===original).messages.filter(m=>m.role==='tool').length,6);assert.equal(await page.locator('#chatMessages img').count(),0);assert.equal(await page.evaluate(()=>window.INJECTED),undefined);assert.equal(await page.locator('#chatKey').inputValue(),'');assert.equal(await page.locator('#chatTaskExecutorKey').inputValue(),'');
  const projectState=await page.evaluate(()=>window.desk.projectState());assert.equal(projectState.projects.projects[0].milestones[0].status,'completed');assert.equal(projectState.projects.projects[0].status,'open');
  await page.screenshot({path:resolve('artifacts','chat-task-'+(packaged?'packaged':'source')+'.png')});
  await send('预算不足不会再请求');await until(async()=>(await page.locator('#chatError').textContent()).length>0);assert.equal(await app.evaluate(()=>globalThis.taskRequests.length),4);
  const saved=fs.readFileSync(resolve(data,'chat-sessions.json'),'utf8');assert(!saved.includes('TEST_PLANNER_SECRET'));assert(!saved.includes('TEST_EXECUTOR_SECRET'));
  await app.close();app=await launch();await ready();await mock();assert.equal((await task()).busy,false);assert.equal((await page.evaluate(()=>window.desk.state())).calls,0);
  await setup();await app.evaluate(()=>{globalThis.taskAllow=true;globalThis.holdPlanner=true;});await send('规划中可以强制暂停');await until(async()=>await app.evaluate(()=>!!globalThis.releasePlanner));
  assert((await ipcError('run',{target:'localhost',goal:'不能抢占',objective:'health'})).includes('CHAT_TASK_BUSY'));
  assert((await ipcError('chatDelete',original)).includes('CHAT_TASK_BUSY'));
  await page.locator('#chatNew').click();const second=(await chat()).activeId;assert.notEqual(second,original);await page.evaluate(()=>window.desk.projectCreate('规划中新增项目'));
  await page.locator('#chatTaskStop').click();await until(async()=>!(await task()).busy);assert.equal((await task()).current.phase,'cancelled');assert.equal((await page.evaluate(()=>window.desk.state())).calls,0);assert.equal((await chat()).sessions.find(s=>s.id===second).messages.length,0);
  await page.setViewportSize({width:1000,height:720});await page.locator('#chatMode').selectOption('execute');await page.locator('#chatTaskStop').scrollIntoViewIfNeeded();assert(await page.locator('#chatTaskStop').isVisible());assert.deepEqual(errors,[]);
  console.log('CHAT_TASK_UI_PASS '+(packaged?'packaged':'source')+' one-consent dual-protocol real-fixture receipts project-binding cancel no-retry restart budget secrets-not-saved text-only');
}catch(e){console.log('CHAT_TASK_UI_FAILURE',JSON.stringify(await task()));console.log('CHAT_ERROR',await page.locator('#chatError').textContent());throw e;}finally{await app.close();}
