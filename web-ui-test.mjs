import './panel-test-navigation.mjs';
import {requireRuntime,packagedExecutable} from './runtime.mjs';
import {resolve} from 'node:path';
import fs from 'node:fs';
import assert from 'node:assert/strict';
const {_electron}=requireRuntime('playwright'),packaged=process.argv.includes('--packaged');
const data=resolve('artifacts',`web-ui-${packaged?'packaged':'source'}-${Date.now()}`);fs.mkdirSync(data,{recursive:true});
const env={...process.env,RANGEDESK_DATA:data};delete env.ELECTRON_RUN_AS_NODE;
const launch=()=>_electron.launch({executablePath:packaged?packagedExecutable():requireRuntime('electron'),args:packaged?[]:[process.cwd()],env});
let app=await launch(),page;const errors=[];
async function ready(){page=await app.firstWindow();await page.locator("#advancedWorkbench").evaluate(el=>el.open=true);page.on('pageerror',e=>errors.push(e.message));await page.waitForFunction(()=>document.getElementById('webBudget').textContent.includes('本会话确认'));}
async function mock(){await app.evaluate(({dialog},out)=>{
  const https=process.mainModule.require('node:https'),{EventEmitter}=process.mainModule.require('node:events'),{PassThrough}=process.mainModule.require('node:stream');
  globalThis.webCalls=[];globalThis.webAllow=true;globalThis.webWait=false;globalThis.webDelay=0;
  dialog.showMessageBox=async()=>{if(globalThis.webDelay)await new Promise(r=>setTimeout(r,globalThis.webDelay));return {response:globalThis.webAllow?1:0};};
  dialog.showSaveDialog=async()=>({canceled:false,filePath:out});
  https.request=(url,opts,cb)=>{const u=new URL(url);const req=new EventEmitter();req.end=()=>queueMicrotask(()=>{
    globalThis.webCalls.push({url:u.href,headers:opts.headers,method:opts.method});
    if(u.pathname==='/resolve'){const res=new PassThrough();res.statusCode=200;cb(res);res.end(JSON.stringify({Status:0,Answer:u.searchParams.get('type')==='A'?[{type:1,data:'93.184.216.34'}]:[]}));return;}
    if(globalThis.webWait&&opts.headers.origin){if(opts.signal.aborted)req.emit('error',opts.signal.reason);else opts.signal.addEventListener('abort',()=>req.emit('error',opts.signal.reason),{once:true});return;}
    const res={statusCode:200,headers:opts.headers.origin?{'access-control-allow-origin':opts.headers.origin,'access-control-allow-credentials':'true','set-cookie':'SECRET'}:{},socket:{authorized:true,remoteAddress:'93.184.216.34'},destroy(){}};cb(res);
  });return req;};
},resolve(data,'export.json'));}
const state=()=>page.evaluate(()=>window.desk.webState());
async function until(predicate){const end=Date.now()+15000;while(Date.now()<end){if(await predicate())return;await new Promise(r=>setTimeout(r,30));}throw Error('WAIT_TIMEOUT');}
try {
  await ready();await mock();await page.evaluate(async()=>{const s=await window.desk.projectState();if(!s.authorization.records.some(r=>r.projectId===s.projects.activeId)){const p=await window.desk.authorizationPropose({url:'https://example.com/read-only',notBefore:new Date(Date.now()-60000).toISOString(),expiresAt:new Date(Date.now()+3600000).toISOString(),enabled:true},'UI fixture authorization');await window.desk.authorizationDecide(p.pending.id,true);}});await page.locator('#webUrl').fill('https://example.com/read-only');
  await app.evaluate(()=>{globalThis.webAllow=false;});await page.locator('#webRun').click();await until(async()=>!(await state()).awaiting);assert.equal(await app.evaluate(()=>globalThis.webCalls.length),0);
  await app.evaluate(()=>{globalThis.webAllow=true;});await page.locator('#webRun').click();await until(async()=>(await state()).task?.status==='completed');
  let s=await state();assert.equal(s.task.calls,3);assert.equal(s.task.environment,'public-web');assert.equal(s.task.acceptanceReport.verdict,'credentialed-origin-reflection-observed');assert.equal((await page.evaluate(()=>window.desk.state())).calls,0);
  await page.locator('#webExport').click();await until(()=>fs.existsSync(resolve(data,'export.json')));assert.equal(JSON.parse(fs.readFileSync(resolve(data,'export.json'))).synthetic,false);assert(!fs.readFileSync(resolve(data,'export.json'),'utf8').includes('SECRET'));
  await page.locator('section.public-web details').last().evaluate(el=>el.open=true);await page.locator('#webHistory').click();await page.locator('#webHistorySelect option').first().waitFor({state:'attached'});await page.locator('#webRead').click();await page.waitForFunction(()=>document.getElementById('webHistoryText').textContent.includes('public-web'));
  await page.locator('section.public-web').screenshot({path:resolve('artifacts',`web-${packaged?'packaged':'source'}.png`)});
  await app.evaluate(()=>{globalThis.webDelay=150;});const before=await app.evaluate(()=>globalThis.webCalls.length);
  await page.evaluate(()=>{document.getElementById('webRun').click();const el=document.getElementById('webUrl');el.value='https://example.com/changed';el.dispatchEvent(new Event('input'));});
  await new Promise(r=>setTimeout(r,250));assert.equal(await app.evaluate(()=>globalThis.webCalls.length),before);
  await app.evaluate(()=>{globalThis.webDelay=0;globalThis.webWait=true;});await page.locator('#webUrl').fill('https://example.com/read-only');await page.locator('#webRun').click();
  await until(async()=>(await state()).task?.calls===2&&(await state()).task?.status==='running');await page.locator('#webStop').click();await until(async()=>!(await state()).task?.settling);
  s=await state();const pausedId=s.task.taskId;assert.equal(s.task.status,'paused');
  await page.locator('section.public-web details').first().evaluate(el=>el.open=true);await page.locator('#webCalls').fill('12');await page.locator('#webRequest').click();await until(async()=>!!(await state()).task.pending);await page.locator('#webApprove').click();assert.equal((await state()).task.policy.maxCalls,12);
  await app.close();app=await launch();await ready();await mock();assert.equal((await state()).task,null);assert.equal(await app.evaluate(()=>globalThis.webCalls.length),0);
  await page.locator('section.public-web details').last().evaluate(el=>el.open=true);await page.locator('#webHistory').click();await page.locator('#webHistorySelect').selectOption(pausedId);await page.locator('#webRestore').click();await until(async()=>(await state()).task?.status==='paused');
  assert.equal((await state()).task.acceptanceReport.met,false);assert.equal(await app.evaluate(()=>globalThis.webCalls.length),0);
  await page.locator('#webResume').click();await until(async()=>(await state()).task.status==='completed');assert.equal((await state()).task.calls,5);
  await page.locator('#webClear').click();assert.equal((await state()).task,null);assert.equal((await page.evaluate(()=>window.desk.webHistory())).length,2);
  assert.deepEqual(errors,[]);console.log(`WEB_UI_PASS ${packaged?'packaged':'source'} consent cancel-race shared-engine receipts budgets export restart restore clear history local-isolation`);
}finally{await app.close();}
