import './panel-test-navigation.mjs';
import {requireRuntime,packagedExecutable} from './runtime.mjs';
import {resolve} from 'node:path';
import fs from 'node:fs';
import assert from 'node:assert/strict';
const {_electron}=requireRuntime('playwright');const packaged=process.argv.includes('--packaged');
const data=resolve('artifacts',`executor-ui-${packaged?'packaged':'source'}-${Date.now()}`);fs.mkdirSync(data,{recursive:true});
const env={...process.env,RANGEDESK_DATA:data};delete env.ELECTRON_RUN_AS_NODE;
const launch=()=>_electron.launch({executablePath:packaged?packagedExecutable():requireRuntime('electron'),args:packaged?[]:[process.cwd()],env,timeout:30000});
let app=await launch(),page;const errors=[];let plannerId,executorId;
async function until(fn){const end=Date.now()+10000;while(Date.now()<end){if(await fn())return;await new Promise(r=>setTimeout(r,25));}throw Error('STATE_WAIT_TIMEOUT');}
async function status(value){await until(async()=>{const s=await page.evaluate(()=>window.desk.state());return s.status===value&&!s.settling&&!s.active;});}
async function text(id,value){await page.waitForFunction(({id,value})=>document.getElementById(id).textContent.includes(value),{id,value});}
async function ready(){page=await app.firstWindow();await page.locator("#advancedWorkbench").evaluate(el=>el.open=true);page.on('pageerror',e=>errors.push(e.message));await page.waitForFunction(()=>document.getElementById('profileStatus')?.textContent!=='正在载入配置…');await page.locator('details.model summary').click();}
async function mock(){await app.evaluate(({dialog})=>{
  globalThis.executorMode='execute';globalThis.allowExecutor=true;globalThis.dialogs=[];globalThis.modelRequests=[];globalThis.originalFetch=globalThis.fetch;
  dialog.showMessageBox=async(win,opts)=>{globalThis.dialogs.push(opts);return {response:opts.message==='确认启用模型执行角色？'&&!globalThis.allowExecutor?0:1};};
  globalThis.fetch=async(url,opts)=>{
    if(!String(url).startsWith('https:'))return globalThis.originalFetch(url,opts);
    const body=JSON.parse(opts.body),payload=JSON.parse(body.messages.at(-1).content);
    globalThis.modelRequests.push({model:body.model,payload});let answer;
    if(payload.expectedTool){
      if(globalThis.executorMode==='wait')return new Promise((resolve,reject)=>opts.signal.addEventListener('abort',()=>reject(opts.signal.reason),{once:true}));
      const pause=globalThis.executorMode==='pause-health'&&payload.expectedTool==='health';
      answer={schemaVersion:1,taskId:payload.taskId,stepIndex:payload.stepIndex,action:pause?'pause':'execute',tool:pause?null:globalThis.executorMode==='invalid'?'shell':payload.expectedTool,reason:pause?'需要人工核查':'前序回执已核对'};
    }else{
      const tools=payload.objective==='proof'?['metadata','health','proof']:payload.objective==='metadata'?['metadata','health']:['health'];
      answer={schemaVersion:1,objective:payload.objective,summary:'fixture planner',steps:tools.map(tool=>({tool,reason:'verify fixture'}))};
    }
    const result=JSON.stringify(answer);return new Response(JSON.stringify(body.system?{content:[{type:'text',text:result}]}:{choices:[{message:{content:result}}]}));
  };
});}
async function saveProfile(name,protocol,model){await page.locator('#newProfile').click();await page.locator('#profileName').fill(name);await page.locator('#protocol').selectOption(protocol);await page.locator('#endpoint').fill('https://example.com/'+protocol);await page.locator('#model').fill(model);await page.locator('#saveProfile').click();await text('profileStatus','配置已保存');return (await page.evaluate(()=>window.desk.profiles())).selectedId;}
async function plan(){await page.locator('#profileSelect').selectOption(plannerId);await text('profileStatus','已载入：Planner');await page.locator('#key').fill('MOCK-PLANNING-KEY');await page.locator('#generatePlan').click();await text('planStatus','待人工采纳');await page.locator('#acceptPlan').click();await text('planStatus','已采纳');await page.locator('#executionMode').selectOption('model');await page.locator('#executorProfile').selectOption(executorId);}
async function start(){await page.locator('#executorKey').fill('MOCK-EXECUTION-KEY');await page.locator('#runPlan').click();}
async function restart(){await app.close();app=await launch();await ready();await mock();}
try{
  await ready();await mock();plannerId=await saveProfile('Planner','openai','planner-fixture');executorId=await saveProfile('Executor','anthropic','executor-fixture');
  await plan();await app.evaluate(()=>{globalThis.allowExecutor=false;});await start();await text('executionStatus','已取消');assert.equal((await page.evaluate(()=>window.desk.state())).calls,0);assert.equal((await page.evaluate(()=>window.desk.planState())).status,'accepted');
  await app.evaluate(()=>{globalThis.allowExecutor=true;});await start();await status('completed');
  let state=await page.evaluate(()=>window.desk.state());assert.equal(state.executionMode,'model');assert.equal(state.calls,3);assert.equal(state.receipts.length,3);assert.equal(state.executorSource.protocol,'anthropic');assert.equal(state.planAudit.source.protocol,'openai');assert.equal(await page.locator('#executorKey').inputValue(),'');
  let requests=await app.evaluate(()=>globalThis.modelRequests);assert.equal(requests.length,4);assert.deepEqual(requests.filter(r=>r.payload.expectedTool).map(r=>r.payload.receipts.length),[0,1,2]);assert(requests.filter(r=>r.payload.expectedTool).every(r=>r.model==='executor-fixture'));
  const consent=(await app.evaluate(()=>globalThis.dialogs)).find(x=>x.message==='确认启用模型执行角色？');assert(consent.detail.includes('最多 3 次'));assert(consent.detail.includes('当前任务当前实例'));assert(!consent.detail.includes('MOCK-EXECUTION-KEY'));
  await page.locator('section.execution summary').click();assert.equal(await page.locator('#receiptList li').count(),3);
  const exportPath=resolve(data,'executor-export.json');await app.evaluate(({dialog},path)=>{dialog.showSaveDialog=async()=>({canceled:false,filePath:path});},exportPath);await page.locator('#export').click();await text('modelResult','记录已导出');assert.equal(JSON.parse(fs.readFileSync(exportPath)).receipts.length,3);
  // Evidence returns to planner only through a new explicit approval, and links the source receipt IDs.
  await page.locator('#key').fill('MOCK-PLANNING-KEY');await page.locator('#feedbackPlan').click();await text('planStatus','待人工采纳');const followup=await page.evaluate(()=>window.desk.planState());assert.deepEqual(followup.feedbackReceiptIds,state.receipts.map(r=>r.id));requests=await app.evaluate(()=>globalThis.modelRequests);assert.equal(requests.at(-1).payload.feedback.length,3);assert((await app.evaluate(()=>globalThis.dialogs)).at(-1).detail.includes('3 条已验证回执'));
  await page.locator('section.execution').screenshot({path:resolve('artifacts',`executor-${packaged?'packaged':'source'}.png`)});
  // A paused model task cannot silently resume using deterministic tools.
  await restart();await plan();await app.evaluate(()=>{globalThis.executorMode='pause-health';});await start();await status('paused');state=await page.evaluate(()=>window.desk.state());const pausedId=state.taskId;assert.equal(state.calls,1);
  const direct=await page.evaluate(async()=>{try{await window.desk.resume();return 'accepted';}catch(e){return e.message;}});assert.match(direct,/EXECUTOR_REAUTH_REQUIRED/);
  await app.evaluate(()=>{globalThis.executorMode='execute';});await page.locator('#executorKey').fill('MOCK-EXECUTION-KEY');await page.locator('#resume').click();await status('completed');state=await page.evaluate(()=>window.desk.state());assert.equal(state.taskId,pausedId);assert.equal(state.calls,3);assert.equal(state.receipts.length,3);
  requests=await app.evaluate(()=>globalThis.modelRequests);assert.deepEqual(requests.filter(r=>r.payload.expectedTool).map(r=>r.payload.receipts.length),[0,1,1,2]);
  // Stop cancels model wait before HTTP dispatch; invalid proposal on a later resume also dispatches nothing.
  await restart();await plan();await app.evaluate(()=>{globalThis.executorMode='wait';});await start();await until(async()=>(await page.evaluate(()=>window.desk.state())).executorWaiting);await page.locator('#stop').click();await status('paused');assert.equal((await page.evaluate(()=>window.desk.state())).calls,0);
  await app.evaluate(()=>{globalThis.executorMode='invalid';});await page.locator('#executorKey').fill('MOCK-EXECUTION-KEY');await page.locator('#resume').click();await until(async()=>(await app.evaluate(()=>globalThis.modelRequests)).length===3);await status('paused');state=await page.evaluate(()=>window.desk.state());assert.equal(state.calls,0);assert(state.events.some(e=>e.message.includes('EXECUTOR_STEP_MISMATCH')));
  for(const file of fs.readdirSync(resolve(data,'tasks')))assert(!/MOCK-(PLANNING|EXECUTION)-KEY/.test(fs.readFileSync(resolve(data,'tasks',file),'utf8')));
  assert(!/MOCK-(PLANNING|EXECUTION)-KEY/.test(fs.readFileSync(resolve(data,'plan-history.json'),'utf8')));assert.deepEqual(errors,[]);
  console.log('EXECUTOR_UI_PASS separate-models bounded-consent sequential-feedback receipts export planner-feedback pause reauthorization no-downgrade stop invalid-tool no-secret-on-disk');
}finally{await app.close();}
