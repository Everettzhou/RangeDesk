import './panel-test-navigation.mjs';
import {requireRuntime,packagedExecutable} from './runtime.mjs';
import {resolve} from 'node:path';
import fs from 'node:fs';
import assert from 'node:assert/strict';
const {_electron}=requireRuntime('playwright');
const packaged=process.argv.includes('--packaged');
const data=resolve('artifacts',`workflow-ui-${packaged?'packaged':'source'}-${Date.now()}`);
fs.mkdirSync(data,{recursive:true});
const env={...process.env,RANGEDESK_DATA:data};delete env.ELECTRON_RUN_AS_NODE;
const launch=()=>_electron.launch({executablePath:packaged?packagedExecutable():requireRuntime('electron'),args:packaged?[]:[process.cwd()],env,timeout:30000});
let app=await launch();
const errors=[];
try {
  let page=await app.firstWindow();await page.locator("#advancedWorkbench").evaluate(el=>el.open=true);await page.waitForSelector('#run');page.on('pageerror',e=>errors.push(e.message));
  const waitState=async predicate=>{const deadline=Date.now()+15000;while(Date.now()<deadline){const s=await page.evaluate(()=>window.desk.state());if(predicate(s))return s;await new Promise(r=>setTimeout(r,30));}throw Error('STATE_WAIT_TIMEOUT');};
  const waitDone=()=>waitState(s=>s.status==='completed'&&!s.settling);
  for(const [objective,count] of [['health',1],['metadata',2],['proof',3]]){
    const previousId=(await page.evaluate(()=>window.desk.state())).taskId;
    await page.locator('#objective').selectOption(objective);await page.locator('#run').click();
    await waitState(s=>s.taskId!==previousId);await waitDone();
    assert.equal((await page.evaluate(()=>window.desk.state())).calls,count);
  }
  // IPC validation must reject malformed input instead of returning accepted:true.
  const invalid=await page.evaluate(async()=>{try{await window.desk.run(null);return 'accepted';}catch(e){return e.message;}});
  assert.match(invalid,/TASK_INPUT_REQUIRED/);
  // Verify renderer -> IPC -> fetch cancellation using synthetic transport, no provider access.
  await app.evaluate(({dialog})=>{
    globalThis.originalFetch=globalThis.fetch;
    globalThis.fetch=(url,options)=>String(url).startsWith('https:')?new Promise((resolve,reject)=>{
      globalThis.mockModelStarted=true;
      options.signal.addEventListener('abort',()=>reject(Error('cancelled mock')),{once:true});
    }):globalThis.originalFetch(url,options);
    dialog.showMessageBox=async()=>({response:1});
  });
  await page.locator('details.model summary').click();
  await page.locator('#endpoint').fill('https://example.com/v1/chat/completions');
  await page.locator('#model').fill('mock-model');await page.locator('#key').fill('MOCK-ONLY-SECRET');
  await page.locator('#review').click();
  for(let i=0;i<100;i++){if(await app.evaluate(()=>globalThis.mockModelStarted))break;await new Promise(r=>setTimeout(r,20));}
  assert(await app.evaluate(()=>globalThis.mockModelStarted));
  await page.locator('#cancelReview').click();await page.waitForFunction(()=>!document.getElementById('review').disabled);
  assert.match(await page.locator('#error').textContent(),/MODEL_CANCELLED/);assert.equal(await page.locator('#key').inputValue(),'');
  await app.evaluate(()=>{globalThis.fetch=globalThis.originalFetch;});
  // Pause via actual IPC while first request is in flight; resume with visible control.
  await page.evaluate(async()=>{await window.desk.run({target:'localhost',goal:'resume acceptance',objective:'proof'});await window.desk.stop();});
  await waitState(s=>s.status==='paused'&&!s.active&&!s.settling);
  let paused=await page.evaluate(()=>window.desk.state());const id=paused.taskId;
  await page.locator('#maxCalls').fill('12');await page.locator('#timeoutMs').fill('30000');await page.locator('#requestBudget').click();
  await page.locator('#approve').click();await waitState(s=>s.policy.maxCalls===12);
  await page.locator('#resume').click();await waitDone();const resumed=await page.evaluate(()=>window.desk.state());
  assert.equal(resumed.taskId,id);assert.equal(resumed.calls,paused.calls+3);assert.equal(resumed.policy.maxCalls,12);
  // Create another interrupted task, close, and explicitly restore the archived checkpoint.
  await page.evaluate(async()=>{await window.desk.run({target:'localhost',goal:'restart acceptance',objective:'metadata'});await window.desk.stop();});
  await waitState(s=>s.status==='paused'&&!s.active&&!s.settling);
  paused=await page.evaluate(()=>window.desk.state());
  const history=await page.evaluate(()=>window.desk.history());assert.equal(history.length,5);
  await app.close();app=await launch();page=await app.firstWindow();await page.locator("#advancedWorkbench").evaluate(el=>el.open=true);page.on('pageerror',e=>errors.push(e.message));await page.waitForSelector('#run');
  const idle=await page.evaluate(()=>window.desk.state());assert.equal(idle.status,'idle');assert.equal(idle.calls,0);
  await page.locator('details.history summary').click();await page.locator('#refreshHistory').click();
  await page.waitForFunction(()=>document.getElementById('historySelect').options.length===5);
  await page.locator('#historySelect').selectOption(paused.taskId);await page.locator('#loadHistory').click();
  await page.waitForFunction(()=>document.getElementById('history').textContent.includes('restart acceptance'));
  await page.locator('#restoreHistory').click();await page.waitForFunction(()=>document.getElementById('status').textContent==='已暂停');
  assert.equal((await page.evaluate(()=>window.desk.state())).calls,paused.calls);
  await page.locator('#resume').click();await waitDone();
  const restored=await page.evaluate(()=>window.desk.state());assert.equal(restored.taskId,paused.taskId);assert.equal(restored.calls,paused.calls+2);
  assert.equal(restored.completedSteps.length,2);
  await page.screenshot({path:resolve('artifacts',`workflow-${packaged?'packaged':'source'}.png`),fullPage:true});
  assert.equal(errors.length,0);
  for(const file of fs.readdirSync(resolve(data,'tasks')))assert(!fs.readFileSync(resolve(data,'tasks',file),'utf8').includes('MOCK-ONLY-SECRET'));
  console.log('WORKFLOW_UI_PASS objectives ipc-validation model-cancel key-cleared budget-approval resume history restart-revalidation no-secret-on-disk no-renderer-errors');
} finally {await app.close();}
