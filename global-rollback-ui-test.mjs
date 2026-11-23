import './panel-test-navigation.mjs';
import {requireRuntime,packagedExecutable} from './runtime.mjs';
import {resolve} from 'node:path';
import fs from 'node:fs';
import assert from 'node:assert/strict';
const {_electron}=requireRuntime('playwright'),packaged=process.argv.includes('--packaged');
const data=resolve('artifacts',`rollback-projects-${packaged?'packaged':'source'}-${Date.now()}`);fs.mkdirSync(data,{recursive:true});
const env={...process.env,RANGEDESK_DATA:data};delete env.ELECTRON_RUN_AS_NODE;
const launch=()=>_electron.launch({executablePath:packaged?packagedExecutable():requireRuntime('electron'),args:packaged?[]:[process.cwd()],env});
let app=await launch(),page;const errors=[];
const state=()=>page.evaluate(()=>window.desk.projectState());
async function ready(){page=await app.firstWindow();page.on('pageerror',e=>errors.push(e.message));await page.waitForFunction(()=>document.getElementById('projectSummary').textContent!=='载入中');}
async function until(fn){const until=Date.now()+15000;while(Date.now()<until){if(await fn())return;await new Promise(r=>setTimeout(r,30));}throw Error('PROJECT_UI_WAIT_TIMEOUT');}
const project=async id=>(await state()).projects.projects.find(p=>p.id===id);
try{
  await ready();await app.evaluate(({dialog})=>{globalThis.allowRules=false;dialog.showMessageBox=async()=>({response:globalThis.allowRules?1:0});});
  await page.locator('#chatProjects').click();await page.locator('#projectTitle').fill('持续演练项目 <img src=x>');await page.locator('#projectCreate').click();await until(async()=>(await state()).projects.projects.length===2);const id=(await state()).projects.activeId;
  await page.locator('#projectInstruction').fill('核验第一阶段');await page.locator('#projectQueue').click();await until(async()=>(await project(id)).milestones.length===1);assert.equal((await page.evaluate(()=>window.desk.state())).calls,0);
  await page.locator('#projectMilestones button').click();assert.equal(await page.locator('#goal').inputValue(),'核验第一阶段');await page.locator('#run').click();await until(async()=>(await project(id)).milestones[0].status==='completed');
  const frozen=JSON.stringify((await project(id)).milestones[0]);assert.equal((await project(id)).status,'open');
  await page.locator('#objective').selectOption('health');await page.locator('#goal').fill('后续独立标准');await page.locator('#run').click();await until(async()=>(await project(id)).milestones[1]?.status==='completed');assert.equal(JSON.stringify((await project(id)).milestones[0]),frozen);assert.equal((await project(id)).milestones[1].criteria.objective,'health');
  await page.locator('#chatProjects').click();await page.locator('#projectInstruction').fill('不打断当前任务的后续指令');await page.locator('#projectQueue').click();await until(async()=>(await project(id)).milestones.length===3);
  const first=(await state()).projects.projects[0].id;await page.locator('#projectSelect').selectOption(first);await until(async()=>(await state()).projects.activeId===first);assert.equal((await state()).projects.projects[0].milestones.length,0);await page.locator('#projectSelect').selectOption(id);
  assert.equal(await page.locator('#projectMilestones img').count(),0);await page.locator('#projectWorkspace').scrollIntoViewIfNeeded();await page.screenshot({path:resolve('artifacts',`rollback-projects-${packaged?'packaged':'source'}.png`)});
  await page.locator('#rule-local').uncheck();await page.locator('#globalReason').fill('测试全项目暂停派发');await page.locator('#globalPropose').click();await until(async()=>!!(await state()).policy.pending);assert.equal((await state()).policy.version,1);assert((await page.locator('#globalDiff').textContent()).includes('local'));
  await page.locator('#globalApprove').click();assert.equal((await state()).policy.version,1);await app.evaluate(()=>{globalThis.allowRules=true;});await page.locator('#globalApprove').click();await until(async()=>(await state()).policy.version===2);
  await page.locator('#run').click();await until(async()=>(await page.evaluate(()=>window.desk.state())).status==='paused');assert.equal((await page.evaluate(()=>window.desk.state())).calls,0);
  await page.locator('#globalRollbackVersion').selectOption('1');await page.locator('#globalReason').fill('回退到历史 v1');await page.locator('#globalRollbackPropose').click();await until(async()=>!!(await state()).policy.pending);await page.locator('#globalApprove').click();await until(async()=>(await state()).policy.version===3);assert.equal((await page.evaluate(()=>window.desk.state())).status,'paused');
  await page.locator('#resume').click();await until(async()=>(await page.evaluate(()=>window.desk.state())).status==='completed');assert.equal((await project(id)).milestones.filter(m=>m.status==='completed').length,3);assert.equal((await state()).policy.audit.length,2);assert.equal((await state()).policy.audit[1].rollbackVersion,1);assert.equal((await state()).policy.versions.length,3);
  await page.locator('#globalVersion').scrollIntoViewIfNeeded();await page.screenshot({path:resolve('artifacts',`rollback-rules-${packaged?'packaged':'source'}.png`)});
  const before=(await state()).projects.projects;await app.close();app=await launch();await ready();assert.deepEqual((await state()).projects.projects,before);assert.equal((await state()).policy.version,3);assert.equal((await page.evaluate(()=>window.desk.state())).calls,0);
  await page.setViewportSize({width:1000,height:720});await page.locator('#chatProjects').click();assert(await page.locator('#projectQueue').isVisible());assert.deepEqual(errors,[]);
  console.log(`GLOBAL_ROLLBACK_UI_PASS ${packaged?'packaged':'source'} queue-without-execution continuous-milestones immutable-criteria project-isolation native-approval-cancel global-block resume-not-automatic persisted-restart text-only`);
}catch(e){console.log('PROJECT_UI_FAILURE',JSON.stringify(await state()));console.log('UI_ERRORS',errors);throw e;}finally{await app.close();}
