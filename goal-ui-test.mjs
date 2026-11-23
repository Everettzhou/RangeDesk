import './panel-test-navigation.mjs';
import {requireRuntime,packagedExecutable} from './runtime.mjs';
import {resolve} from 'node:path';
import fs from 'node:fs';
import assert from 'node:assert/strict';
const {_electron}=requireRuntime('playwright'),packaged=process.argv.includes('--packaged');
const data=resolve('artifacts',`goal-ui-${packaged?'packaged':'source'}-${Date.now()}`);fs.mkdirSync(data,{recursive:true});
const env={...process.env,RANGEDESK_DATA:data};delete env.ELECTRON_RUN_AS_NODE;
const launch=()=>_electron.launch({executablePath:packaged?packagedExecutable():requireRuntime('electron'),args:packaged?[]:[process.cwd()],env,timeout:30000});
let app=await launch(),page;const errors=[];
async function until(fn){const end=Date.now()+12000;while(Date.now()<end){if(await fn())return;await new Promise(r=>setTimeout(r,25));}throw Error('STATE_WAIT_TIMEOUT');}
async function text(id,value){await page.waitForFunction(({id,value})=>document.getElementById(id).textContent.includes(value),{id,value});}
async function status(value){await until(async()=>{const s=await page.evaluate(()=>window.desk.state());return s.status===value&&!s.settling&&!s.active;});}
async function ready(){page=await app.firstWindow();await page.locator("#advancedWorkbench").evaluate(el=>el.open=true);page.on('pageerror',e=>errors.push(e.message));await page.waitForFunction(()=>document.getElementById('profileStatus')?.textContent!=='正在载入配置…');await page.locator('details.model summary').click();await page.locator('#endpoint').fill('https://example.com/api');await page.locator('#model').fill('goal-fixture');}
async function mock(){await app.evaluate(({dialog})=>{
  globalThis.mappingMode='health';globalThis.approveGoal=true;globalThis.dialogs=[];globalThis.requests=[];globalThis.originalFetch=globalThis.fetch;
  dialog.showMessageBox=async(win,opts)=>{globalThis.dialogs.push(opts);return {response:globalThis.approveGoal?1:0};};
  globalThis.fetch=async(url,opts)=>{if(!String(url).startsWith('https:'))return globalThis.originalFetch(url,opts);
    const body=JSON.parse(opts.body),payload=JSON.parse(body.messages.at(-1).content);globalThis.requests.push({protocol:body.system?'anthropic':'openai',payload});
    if(globalThis.mappingMode==='wait')return new Promise((resolve,reject)=>{if(opts.signal.aborted)reject(opts.signal.reason);else opts.signal.addEventListener('abort',()=>reject(opts.signal.reason),{once:true});});
    let answer;if(payload.objective){const steps={health:['health'],metadata:['metadata','health'],proof:['health','metadata','proof']}[payload.objective];answer={schemaVersion:1,objective:payload.objective,summary:'fixture plan',steps:steps.map(tool=>({tool,reason:'verify fixture'}))};}
    else {const mode=globalThis.mappingMode,other=['clarify','unsupported'].includes(mode);answer={schemaVersion:1,status:other?mode:'mapped',objective:other?null:mode,reason:'固定目录的测试建议',question:mode==='clarify'?'需要核验哪个终点？':null};}
    const text=JSON.stringify(answer);return new Response(JSON.stringify(body.system?{content:[{type:'text',text}]}:{choices:[{message:{content:text}}]}));
  };
});}
async function parse(mode,goal,protocol='openai'){await app.evaluate((electron,x)=>{globalThis.mappingMode=x;},mode);await page.locator('#protocol').selectOption(protocol);await page.locator('#goal').fill(goal);await page.locator('#key').fill('MOCK-GOAL-KEY');await page.locator('#mapGoal').click();await text('goalMappingStatus',mode==='clarify'?'需要补充说明':mode==='unsupported'?'现有验收目录未覆盖':'等待确认建议');}
async function ipcError(method,args){return page.evaluate(async({method,args})=>{try{await window.desk[method](...args);return 'accepted';}catch(e){return e.message;}},{method,args});}
async function restart(){await app.close();app=await launch();await ready();await mock();}
try{
  await ready();await mock();assert.equal((await page.evaluate(()=>window.desk.goalState())).mode,'manual');
  await page.locator('#goalMode').selectOption('assisted');await text('goalMappingStatus','请解析并确认');
  const input={target:'localhost',goal:'只确认身份，不看版本',objective:'health'},config={protocol:'openai',endpoint:'https://example.com',model:'fixture',key:'MOCK-GOAL-KEY'};
  assert.match(await ipcError('run',[input]),/GOAL_CONFIRM_REQUIRED/);assert.match(await ipcError('generatePlan',[{input,config}]),/GOAL_CONFIRM_REQUIRED/);
  await parse('health',input.goal);assert.equal(await page.locator('#objective').inputValue(),'proof');assert.equal((await page.evaluate(()=>window.desk.state())).calls,0);assert(await page.locator('#run').isDisabled());assert.equal(await page.locator('#goalCriteria li').count(),2);
  const request=(await app.evaluate(()=>globalThis.requests))[0];assert.deepEqual(request.payload,{target:'localhost',goal:input.goal});
  const dialog=(await app.evaluate(()=>globalThis.dialogs))[0];assert(dialog.detail.includes(input.goal));assert(dialog.detail.includes('不发送当前手选终点'));assert(!dialog.detail.includes('MOCK-GOAL-KEY'));
  await page.locator('#confirmGoal').click();await text('goalMappingStatus','终点已确认');assert.equal(await page.locator('#objective').inputValue(),'health');assert.equal((await page.evaluate(()=>window.desk.state())).calls,0);
  await page.locator('#run').click();await status('completed');let state=await page.evaluate(()=>window.desk.state());assert.equal(state.calls,1);assert.equal(state.goalAudit.input.goal,input.goal);assert.equal(state.acceptanceReport.met,true);assert.equal(await page.locator('#acceptanceRows tr').count(),2);assert.equal(await page.locator('#key').inputValue(),'');
  // A second protocol maps to metadata; normal planning consumes the same confirmed goal contract.
  await parse('metadata','不要验证标记，只核验元数据','anthropic');await page.locator('#confirmGoal').click();await text('goalMappingStatus','终点已确认');await page.locator('#key').fill('MOCK-GOAL-KEY');await page.locator('#generatePlan').click();await text('planStatus','待人工采纳');await page.locator('#acceptPlan').click();await text('planStatus','已采纳');await page.locator('#runPlan').click();await status('completed');state=await page.evaluate(()=>window.desk.state());assert.equal(state.calls,2);assert.equal(state.goalAudit.source.protocol,'anthropic');assert.equal(state.acceptanceReport.checks.length,4);assert(state.planAudit);assert.equal(state.objective,'metadata');
  const exportPath=resolve(data,'goal-export.json');await app.evaluate(({dialog},p)=>{dialog.showSaveDialog=async()=>({canceled:false,filePath:p});},exportPath);await page.locator('#export').click();await text('modelResult','记录已导出');assert.deepEqual(JSON.parse(fs.readFileSync(exportPath)).goalAudit,state.goalAudit);assert.equal(JSON.parse(fs.readFileSync(exportPath)).acceptanceReport.met,true);
  await page.locator('section.goal-mapping').screenshot({path:resolve('artifacts',`goal-${packaged?'packaged':'source'}.png`)});await page.locator('section.acceptance').screenshot({path:resolve('artifacts',`goal-report-${packaged?'packaged':'source'}.png`)});
  await page.locator('#goal').fill('变更后的要求');await text('goalMappingStatus','建议已失效');assert(await page.locator('#run').isDisabled());assert.match(await ipcError('run',[{...input,goal:'变更后的要求',objective:'metadata'}]),/CONFIRM_REQUIRED/);
  await restart();let gs=await page.evaluate(()=>window.desk.goalState());assert.equal(gs.mode,'manual');assert.equal(gs.current,null);assert((await page.evaluate(()=>window.desk.goalHistory())).some(x=>x.status==='confirmed'));assert.equal((await page.evaluate(()=>window.desk.state())).calls,0);
  // Ambiguity, unsupported requests and rejection never substitute a default executable objective.
  for(const [mode,goal] of [['clarify','帮我检查一下'],['unsupported','检查并修改配置']]){await parse(mode,goal);assert(await page.locator('#confirmGoal').isDisabled());assert(await page.locator('#run').isDisabled());assert.match(await ipcError('run',[{...input,goal}]),/CONFIRM/);assert.equal((await page.evaluate(()=>window.desk.state())).calls,0);}
  await parse('proof','验证内置预设标记');await page.locator('#rejectGoal').click();await text('goalMappingStatus','已拒绝建议');assert(await page.locator('#run').isDisabled());
  // Changing input during an in-flight parse cancels it and rejects late results.
  await app.evaluate(()=>{globalThis.mappingMode='wait';});await page.locator('#key').fill('MOCK-GOAL-KEY');await page.locator('#mapGoal').click();await until(async()=>(await app.evaluate(()=>globalThis.requests)).length===4);await page.locator('#goal').fill('新输入使请求失效');await until(async()=>await page.locator('#mapGoal').isEnabled());gs=await page.evaluate(()=>window.desk.goalState());assert.notEqual(gs.current?.status,'confirmed');assert(await page.locator('#run').isDisabled());
  await parse('health','确认身份');await page.locator('#confirmGoal').click();await text('goalMappingStatus','终点已确认');
  // Fifth sent request exhausts the shared session budget; no sixth network call.
  const before=(await app.evaluate(()=>globalThis.requests)).length;assert.equal(before,5);const budget=await ipcError('mapGoal',[{input,config}]);assert.match(budget,/MODEL_SESSION_BUDGET_5/);assert.equal((await app.evaluate(()=>globalThis.requests)).length,before);assert(await page.locator('#run').isDisabled());
  await page.locator('#goalMode').selectOption('manual');await text('goalMappingStatus','手动模式');await page.locator('#objective').selectOption('health');await page.locator('#run').click();await status('completed');assert.equal((await page.evaluate(()=>window.desk.state())).goalAudit,null);
  await restart();await app.evaluate(()=>{globalThis.approveGoal=false;});await page.locator('#key').fill('MOCK-GOAL-KEY');await page.locator('#mapGoal').click();await text('goalMappingStatus','已取消解析');assert.equal((await app.evaluate(()=>globalThis.requests)).length,0);assert.equal((await page.evaluate(()=>window.desk.state())).calls,0);
  for(const file of fs.readdirSync(resolve(data,'tasks')))assert(!fs.readFileSync(resolve(data,'tasks',file),'utf8').includes('MOCK-GOAL-KEY'));
  assert(!fs.readFileSync(resolve(data,'goal-history.json'),'utf8').includes('MOCK-GOAL-KEY'));assert.deepEqual(errors,[]);
  console.log('GOAL_UI_PASS dual-protocol mapping-confirmation IPC-gates no-auto-run plan-binding actual-acceptance export invalidation clarification unsupported reject cancellation budget restart manual-mode no-secret-on-disk no-renderer-errors');
}catch(e){console.error(JSON.stringify(await page.evaluate(()=>({status:document.getElementById('goalMappingStatus').textContent,error:document.getElementById('error').textContent})),null,2));console.error(JSON.stringify(await app.evaluate(()=>({requests:globalThis.requests,dialogs:globalThis.dialogs})),null,2));throw e;}finally{await app.close();}


