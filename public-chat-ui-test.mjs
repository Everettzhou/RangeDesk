import './panel-test-navigation.mjs';
import {requireRuntime,packagedExecutable} from './runtime.mjs';import {resolve} from 'node:path';import fs from 'node:fs';import assert from 'node:assert/strict';
const {_electron}=requireRuntime('playwright'),packaged=process.argv.includes('--packaged'),data=resolve('artifacts','public-chat-'+(packaged?'packaged-':'source-')+Date.now());fs.mkdirSync(data,{recursive:true});
const env={...process.env,RANGEDESK_DATA:data};delete env.ELECTRON_RUN_AS_NODE;
const launch=()=>_electron.launch({executablePath:packaged?packagedExecutable():requireRuntime('electron'),args:packaged?[]:[process.cwd()],env});
let app=await launch(),page;const errors=[];
const task=()=>page.evaluate(()=>window.desk.chatTaskState()),web=()=>page.evaluate(()=>window.desk.webState()),chat=()=>page.evaluate(()=>window.desk.chatState());
async function until(fn){const end=Date.now()+15000;while(Date.now()<end){if(await fn())return;await new Promise(r=>setTimeout(r,25));}throw Error('PUBLIC_CHAT_UI_TIMEOUT');}
async function ready(){page=await app.firstWindow();page.on('pageerror',e=>errors.push(e.message));await page.waitForFunction(()=>document.getElementById('chatBusy').textContent==='就绪');}
async function mock(){await app.evaluate(({dialog})=>{
  const https=process.mainModule.require('node:https'),{EventEmitter}=process.mainModule.require('node:events'),{PassThrough}=process.mainModule.require('node:stream');
  globalThis.allowPublicChat=false;globalThis.publicChatDialogs=[];globalThis.targetRequests=[];globalThis.modelRequests=[];globalThis.pauseMetadata=false;
  dialog.showMessageBox=async(w,o)=>{globalThis.publicChatDialogs.push(o);return {response:globalThis.allowPublicChat?1:0};};
  https.request=(url,opts,cb)=>{const u=new URL(url),req=new EventEmitter();req.end=()=>queueMicrotask(()=>{
    if(opts.signal.aborted){req.emit('error',opts.signal.reason);return;}
    if(u.pathname==='/resolve'){const res=new PassThrough();res.statusCode=200;cb(res);res.end(JSON.stringify({Status:0,Answer:u.searchParams.get('type')==='A'?[{type:1,data:'93.184.216.34'}]:[]}));return;}
    globalThis.targetRequests.push({url:u.href,method:opts.method,headers:opts.headers});
    cb({statusCode:200,headers:opts.headers.origin?{'access-control-allow-origin':opts.headers.origin,'access-control-allow-credentials':'true','set-cookie':'COOKIE_MUST_NOT_LEAK'}:{'set-cookie':'COOKIE_MUST_NOT_LEAK'},socket:{authorized:true,remoteAddress:'93.184.216.34'},destroy(){}});
  });return req;};
  const original=globalThis.fetch;globalThis.fetch=async(url,opts)=>{
    if(new URL(url).hostname==='127.0.0.1')return original(url,opts);
    const body=JSON.parse(opts.body),input=JSON.parse(body.messages.at(-1).content);globalThis.modelRequests.push({protocol:body.system?'anthropic':'openai',input});
    let answer;if(input.expectedTool){const stop=globalThis.pauseMetadata&&input.expectedTool==='metadata';answer={schemaVersion:1,taskId:input.taskId,stepIndex:input.stepIndex,action:stop?'pause':'execute',tool:stop?null:input.expectedTool,reason:stop?'等待人工继续':'核验当前公网步骤'};}
    else answer={schemaVersion:1,objective:input.objective,summary:'公网只读观察，不代表漏洞确认',steps:({health:['health'],metadata:['health','metadata'],proof:['health','metadata','proof']}[input.objective]).map(tool=>({tool,reason:'只读观察'}))};
    return new Response(JSON.stringify(body.system?{content:[{type:'text',text:JSON.stringify(answer)}]}:{choices:[{message:{content:JSON.stringify(answer)}}]}));
  };
});}
async function setup(){
  const wasAllowed=await app.evaluate(()=>globalThis.allowPublicChat);await app.evaluate(()=>globalThis.allowPublicChat=true);
  await page.evaluate(async()=>{const s=await window.desk.projectState();if(!s.authorization.records.some(r=>r.projectId===s.projects.activeId)){const p=await window.desk.authorizationPropose({url:'https://example.com/read-only',notBefore:new Date(Date.now()-60000).toISOString(),expiresAt:new Date(Date.now()+3600000).toISOString(),enabled:true},'UI fixture authorization');await window.desk.authorizationDecide(p.pending.id,true);}});
  await app.evaluate((_,v)=>{globalThis.allowPublicChat=v;globalThis.publicChatDialogs=[];},wasAllowed);
  await page.evaluate(async()=>{const p=await window.desk.profiles();if(!p.profiles.length){await window.desk.saveProfile({name:'公网规划',protocol:'openai',endpoint:'https://example.com/api',model:'public-planner'});await window.desk.saveProfile({name:'公网执行',protocol:'anthropic',endpoint:'https://example.com/api',model:'public-executor'});}});
  await page.locator('#chatRefreshProfiles').click();const p=await page.evaluate(()=>window.desk.profiles());await page.locator('#chatProfile').selectOption(p.profiles.find(p=>p.name==='公网规划').id);await page.locator('#chatMode').selectOption('execute-public');await page.locator('#chatTaskExecutor').selectOption(p.profiles.find(p=>p.name==='公网执行').id);await page.locator('#chatPublicUrl').fill('https://example.com/read-only');
}
async function keys(){await page.locator('#chatKey').fill('PUBLIC_PLANNER_TEST_KEY');await page.locator('#chatTaskExecutorKey').fill('PUBLIC_EXECUTOR_TEST_KEY');}
async function send(){await keys();await page.locator('#chatInput').fill('核验此授权接口的跨域响应');await page.locator('#chatSend').click();}
try{
  await ready();await mock();await setup();await send();await until(async()=>(await task()).current?.phase==='declined');assert.equal(await app.evaluate(()=>globalThis.targetRequests.length+globalThis.modelRequests.length),0);assert.equal((await web()).task,null);
  await app.evaluate(()=>{globalThis.allowPublicChat=true;});await send();await until(async()=>(await task()).current?.phase==='completed'&&!(await task()).busy);
  let s=(await web()).task;assert.equal(s.environment,'public-web');assert.equal(s.executionMode,'model');assert.equal(s.calls,3);assert.equal(s.acceptanceReport.confirmedVulnerability,false);assert.equal((await page.evaluate(()=>window.desk.state())).calls,0);
  const target=await app.evaluate(()=>globalThis.targetRequests),models=await app.evaluate(()=>globalThis.modelRequests);assert.equal(target.length,2);assert(target.every(r=>r.url==='https://example.com/read-only'&&r.method==='GET'&&!r.headers.cookie&&!r.headers.authorization));assert.equal(models.length,4);assert(models.every(r=>r.input.target==='https://example.com/read-only'&&r.input.environment==='public-web'));assert.equal(models[0].protocol,'openai');assert(models.slice(1).every(r=>r.protocol==='anthropic'));assert(!JSON.stringify(models).includes('COOKIE_MUST_NOT_LEAK'));assert(!JSON.stringify(s).includes('RANGE_PROOF_OK'));
  const dialogs=await app.evaluate(()=>globalThis.publicChatDialogs);assert.equal(dialogs.length,2);assert(dialogs[1].detail.includes('响应头'));assert(dialogs[1].detail.includes('read-only'));assert(!dialogs[1].detail.includes('PUBLIC_EXECUTOR_TEST_KEY'));
  assert((await chat()).sessions.flatMap(s=>s.messages).some(m=>m.environment==='public-web'&&m.role==='tool'));assert.equal((await page.evaluate(()=>window.desk.projectState())).projects.projects[0].milestones[0].environment,'public-web');
  await page.screenshot({path:resolve('artifacts','public-chat-'+(packaged?'packaged':'source')+'.png')});
  await app.close();app=await launch();await ready();await mock();await setup();await app.evaluate(()=>{globalThis.allowPublicChat=true;globalThis.pauseMetadata=true;});await send();await until(async()=>(await task()).current?.phase==='paused'&&!(await task()).busy);
  const paused=(await web()).task;assert.equal(paused.calls,1);assert.equal(await app.evaluate(()=>globalThis.targetRequests.length),1);
  await app.close();app=await launch();await ready();await mock();await setup();assert.equal((await web()).task,null);assert.equal(await app.evaluate(()=>globalThis.targetRequests.length+globalThis.modelRequests.length),0);
  await page.evaluate(id=>window.desk.webRestore(id),paused.taskId);await until(async()=>!(await page.locator('#chatPublicResume').isDisabled()));assert.equal((await web()).task.acceptanceReport.met,false);assert.equal((await web()).task.calls,1);assert.equal(await app.evaluate(()=>globalThis.targetRequests.length),0);
  await page.locator('#chatPublicUrl').fill('https://example.org/not-the-resume-target');await page.locator('#chatTaskExecutorKey').fill('PUBLIC_EXECUTOR_TEST_KEY');await app.evaluate(()=>{globalThis.allowPublicChat=true;});await page.locator('#chatPublicResume').click();await until(async()=>(await task()).current?.phase==='completed'&&!(await task()).busy);
  s=(await web()).task;assert.equal(s.taskId,paused.taskId);assert.equal(s.calls,4);assert.equal(s.target,'https://example.com/read-only');assert.equal(await app.evaluate(()=>globalThis.modelRequests.length),3);assert.equal(await app.evaluate(()=>globalThis.targetRequests.length),2);assert((await app.evaluate(()=>globalThis.modelRequests)).every(r=>r.input.expectedTool));
  const saved=fs.readFileSync(resolve(data,'chat-sessions.json'),'utf8');assert(!saved.includes('PUBLIC_EXECUTOR_TEST_KEY'));assert(!saved.includes('PUBLIC_PLANNER_TEST_KEY'));assert(!saved.includes('COOKIE_MUST_NOT_LEAK'));await page.setViewportSize({width:1000,height:720});await page.locator('#chatTaskStop').scrollIntoViewIfNeeded();assert(await page.locator('#chatTaskStop').isVisible());assert.deepEqual(errors,[]);
  console.log('PUBLIC_CHAT_UI_PASS '+(packaged?'packaged':'source')+' one-consent dual-protocol bounded-GET filtered-evidence no-local-marker pause restart reauthorize immutable-target cumulative-budget');
}catch(e){console.log('PUBLIC_CHAT_UI_FAILURE',JSON.stringify(await task()));console.log('CHAT_ERROR',await page.locator('#chatError').textContent());throw e;}finally{await app.close();}
