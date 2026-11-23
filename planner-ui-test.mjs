import './panel-test-navigation.mjs';
import {requireRuntime,packagedExecutable} from './runtime.mjs';
import {resolve} from 'node:path';
import fs from 'node:fs';
import assert from 'node:assert/strict';
const {_electron}=requireRuntime('playwright');const packaged=process.argv.includes('--packaged');
const data=resolve('artifacts',`planner-ui-${packaged?'packaged':'source'}-${Date.now()}`);fs.mkdirSync(data,{recursive:true});
const env={...process.env,RANGEDESK_DATA:data};delete env.ELECTRON_RUN_AS_NODE;
const launch=()=>_electron.launch({executablePath:packaged?packagedExecutable():requireRuntime('electron'),args:packaged?[]:[process.cwd()],env,timeout:30000});
let app=await launch(),page;const errors=[];
async function ready(){page=await app.firstWindow();await page.locator("#advancedWorkbench").evaluate(el=>el.open=true);page.on('pageerror',e=>errors.push(e.message));await page.waitForFunction(()=>document.getElementById('profileStatus')?.textContent!=='正在载入配置…');await page.locator('details.model summary').click();}
async function text(id,value){await page.waitForFunction(({id,value})=>document.getElementById(id).textContent.includes(value),{id,value});}
async function until(fn){const deadline=Date.now()+10000;while(Date.now()<deadline){if(await fn())return;await new Promise(r=>setTimeout(r,30));}throw Error('STATE_WAIT_TIMEOUT');}
async function setupMock(){await app.evaluate(({dialog})=>{
  globalThis.planMode='ok';globalThis.sent=0;globalThis.approval=true;globalThis.lastApproval=null;globalThis.originalFetch=globalThis.fetch;
  dialog.showMessageBox=async(win,options)=>{globalThis.lastApproval=options;return {response:globalThis.approval?1:0};};
  globalThis.fetch=async(url,opts)=>{
    if(!String(url).startsWith('https:'))return globalThis.originalFetch(url,opts);
    globalThis.sent++;const body=JSON.parse(opts.body);const input=JSON.parse(body.messages.at(-1).content);globalThis.lastInput=input;
    if(globalThis.planMode==='wait')return new Promise((resolve,reject)=>opts.signal.addEventListener('abort',()=>reject(opts.signal.reason),{once:true}));
    const tools=input.objective==='proof'?['metadata','health','proof']:input.objective==='metadata'?['metadata','health']:['health'];
    const plan={schemaVersion:1,objective:input.objective,summary:'模型计划：逐项核对登记证据',steps:tools.map(tool=>({tool,reason:'核对该项合成证据'}))};
    if(globalThis.planMode==='invalid')plan.steps[0].tool='shell';
    const result=JSON.stringify(plan);
    return new Response(JSON.stringify(body.system?{content:[{type:'text',text:result}]}:{choices:[{message:{content:result}}]}));
  };
});}
async function config(protocol){await page.locator('#protocol').selectOption(protocol);await page.locator('#endpoint').fill('https://example.com/v1/'+(protocol==='openai'?'chat/completions':'messages'));await page.locator('#model').fill(protocol+'-fixture');}
async function generate(expected='待人工采纳'){await page.locator('#key').fill('MOCK-PLANNER-SECRET');await page.locator('#generatePlan').click();await text('planStatus',expected);await until(async()=>!await page.locator('#generatePlan').isDisabled());assert.equal(await page.locator('#key').inputValue(),'');}
try{
  await ready();await setupMock();await config('openai');
  // Explicit external-send consent contains task text; cancel performs no network request.
  await app.evaluate(()=>{globalThis.approval=false;});await generate('已取消生成');assert.equal(await app.evaluate(()=>globalThis.sent),0);
  await app.evaluate(()=>{globalThis.approval=true;});await generate();assert.equal((await page.evaluate(()=>window.desk.state())).calls,0);
  const confirmation=await app.evaluate(()=>globalThis.lastApproval);assert(confirmation.detail.includes('任务说明：'));assert(confirmation.detail.includes('验证预设测试标记后停止'));assert(!confirmation.detail.includes('MOCK-PLANNER-SECRET'));
  let draft=await page.evaluate(()=>window.desk.planState());assert.equal(draft.status,'pending');assert.equal(await page.locator('#planSteps li').count(),3);assert.equal(await page.locator('#planSteps strong').first().textContent(),'metadata');assert.deepEqual(draft.plan.steps.map(x=>x.tool),['metadata','health','proof']);
  const premature=await page.evaluate(async({id,input})=>{try{await window.desk.runPlan(id,input);return 'accepted';}catch(e){return e.message;}},{id:draft.id,input:draft.input});assert.match(premature,/PLAN_STALE/);
  await page.locator('#acceptPlan').click();await text('planStatus','已采纳');assert.equal((await page.evaluate(()=>window.desk.state())).calls,0);
  await page.locator('#runPlan').click();await until(async()=>{const s=await page.evaluate(()=>window.desk.state());return s.status==='completed'&&!s.settling;});
  const completed=await page.evaluate(()=>window.desk.state());assert.equal(completed.planAudit.id,draft.id);assert.deepEqual(completed.events.filter(e=>e.kind==='executor').map(e=>e.tool),['metadata','health','proof']);
  const exportPath=resolve(data,'plan-export.json');await app.evaluate(({dialog},file)=>{dialog.showSaveDialog=async()=>({canceled:false,filePath:file});},exportPath);await page.locator('#export').click();await text('modelResult','记录已导出');assert.equal(JSON.parse(fs.readFileSync(exportPath)).planAudit.id,draft.id);
  // Second protocol: preview and rejection never dispatch tools.
  await config('anthropic');await page.locator('#objective').selectOption('health');await generate();draft=await page.evaluate(()=>window.desk.planState());assert.equal(draft.source.protocol,'anthropic');
  await page.locator('#rejectPlan').click();await text('planStatus','已拒绝');assert.equal((await page.evaluate(()=>window.desk.state())).taskId,completed.taskId);
  // Invalid model instruction is rejected before it can become a pending plan.
  await app.evaluate(()=>{globalThis.planMode='invalid';});await generate('PLAN_STEPS_INVALID');assert.notEqual((await page.evaluate(()=>window.desk.planState())).status,'pending');
  // Input edit during model request cancels and discards the result.
  await app.evaluate(()=>{globalThis.planMode='wait';});await page.locator('#key').fill('MOCK-PLANNER-SECRET');await page.locator('#generatePlan').click();await until(async()=>await app.evaluate(()=>globalThis.sent)===4);await page.locator('#goal').fill('输入变更取消规划');await text('planStatus','MODEL_CANCELLED');await until(async()=>!await page.locator('#generatePlan').isDisabled());
  // Accepted plan becomes unusable after a draft input change.
  await app.evaluate(()=>{globalThis.planMode='ok';});await generate();await page.locator('#acceptPlan').click();await text('planStatus','已采纳');draft=await page.evaluate(()=>window.desk.planState());
  await page.locator('#goal').fill('新的任务说明');await text('planStatus','已失效');assert(await page.locator('#runPlan').isDisabled());
  const stale=await page.evaluate(async p=>{try{await window.desk.runPlan(p.id,p.input);return 'accepted';}catch(e){return e.message;}},draft);assert.match(stale,/PLAN_STALE/);
  // Restart clears active approvals, while history remains readable.
  await app.close();app=await launch();await ready();await setupMock();assert.equal(await page.evaluate(()=>window.desk.planState()),null);
  await config('openai');await page.locator('#objective').selectOption('health');await generate();await page.locator('#acceptPlan').click();await text('planStatus','已采纳');
  await page.locator('section.planner').screenshot({path:resolve('artifacts',`planner-${packaged?'packaged':'source'}.png`)});
  await app.close();app=await launch();await ready();assert.equal(await page.evaluate(()=>window.desk.planState()),null);assert.equal((await page.evaluate(()=>window.desk.state())).calls,0);
  const history=await page.evaluate(()=>window.desk.planHistory());assert(history.some(p=>p.status==='accepted'));assert(history.some(p=>p.status==='rejected'));assert(history.some(p=>p.status==='consumed'));
  assert(!fs.readFileSync(resolve(data,'plan-history.json'),'utf8').includes('MOCK-PLANNER-SECRET'));assert.deepEqual(errors,[]);
  console.log('PLANNER_UI_PASS openai anthropic external-consent preview-no-execution accept-no-execution reject execute-approved-order plan-export invalid-tool input-change-cancel stale-approval restart-no-auto-approval no-key-on-disk');
}finally{await app.close();}
