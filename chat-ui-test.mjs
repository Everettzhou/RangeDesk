import './panel-test-navigation.mjs';
import {requireRuntime,packagedExecutable} from './runtime.mjs';
import {resolve} from 'node:path';
import fs from 'node:fs';
import assert from 'node:assert/strict';
const {_electron}=requireRuntime('playwright'),packaged=process.argv.includes('--packaged');
const data=resolve('artifacts',`chat-${packaged?'packaged':'source'}-${Date.now()}`);fs.mkdirSync(data,{recursive:true});const env={...process.env,RANGEDESK_DATA:data};delete env.ELECTRON_RUN_AS_NODE;
const launch=()=>_electron.launch({executablePath:packaged?packagedExecutable():requireRuntime('electron'),args:packaged?[]:[process.cwd()],env});
let app=await launch(),page;const errors=[];
async function ready(){page=await app.firstWindow();page.on('pageerror',e=>errors.push(e.message));await page.waitForFunction(()=>document.getElementById('chatBusy').textContent==='就绪');}
const state=()=>page.evaluate(()=>window.desk.chatState());
async function until(fn){const end=Date.now()+15000;while(Date.now()<end){if(await fn())return;await new Promise(r=>setTimeout(r,25));}throw Error('CHAT_UI_WAIT_TIMEOUT');}
async function mock(){await app.evaluate(({dialog})=>{
  globalThis.chatRequests=[];globalThis.chatWait=false;globalThis.allowDelete=false;dialog.showMessageBox=async()=>({response:globalThis.allowDelete?1:0});
  const originalFetch=globalThis.fetch;globalThis.fetch=async(url,opts)=>{if(new URL(url).hostname==='127.0.0.1')return originalFetch(url,opts);const body=JSON.parse(opts.body);globalThis.chatRequests.push({url,body});let timer;
    const stream=new ReadableStream({start(controller){const enc=new TextEncoder();const send=x=>controller.enqueue(enc.encode('data: '+JSON.stringify(x)+'\n\n'));
      if(body.system){send({type:'message_start',message:{usage:{input_tokens:4}}});send({type:'content_block_delta',delta:{type:'text_delta',text:'Claude 第一段'}});}
      else send({choices:[{delta:{content:'第一段'},finish_reason:null}]});
      if(!globalThis.chatWait)timer=setTimeout(()=>{if(body.system){send({type:'content_block_delta',delta:{type:'text_delta',text:'，完成。'}});send({type:'message_delta',delta:{stop_reason:'end_turn'},usage:{output_tokens:5}});send({type:'message_stop'});}else{send({choices:[{delta:{content:'，完成。 <img src=x onerror="window.INJECTED=1">'},finish_reason:'stop'}],usage:{prompt_tokens:4,completion_tokens:5}});controller.enqueue(enc.encode('data: [DONE]\n\n'));}controller.close();},400);
      opts.signal.addEventListener('abort',()=>{clearTimeout(timer);try{controller.error(opts.signal.reason);}catch{}},{once:true});
    },cancel(){clearTimeout(timer);}});return new Response(stream,{headers:{'content-type':'text/event-stream'}});
  };
});}
async function profile(protocol){await page.evaluate(protocol=>window.desk.saveProfile({name:protocol==='openai'?'咨询模型 A':'咨询模型 B',protocol,endpoint:'https://example.com/api',model:protocol==='openai'?'mock-openai':'mock-claude'}),protocol);await page.locator('#chatRefreshProfiles').click();await until(async()=>await page.locator('#chatProfile option').count()>=(protocol==='openai'?2:3));const profiles=await page.evaluate(()=>window.desk.profiles());await page.locator('#chatProfile').selectOption(profiles.selectedId);}
async function send(text){await page.locator('#chatKey').fill('SECRET_TEST_CHAT_KEY');await page.locator('#chatInput').fill(text);await page.locator('#chatSend').click();}
try {
  await ready();await mock();assert.equal(await page.locator('#advancedWorkbench').evaluate(el=>el.open),false);const first=(await state()).activeId;
  await profile('openai');await send('请解释任务记录');await until(async()=>(await state()).busy!==null);await page.waitForFunction(()=>document.getElementById('chatMessages').textContent.includes('第一段'));assert.equal((await state()).sessions[0].messages.at(-1).status,'streaming');await page.locator('#chatInput').fill('下一条未发送草稿');
  await until(async()=>!(await state()).busy);assert((await state()).sessions[0].messages.at(-1).text.includes('完成'));assert.equal(await page.locator('#chatInput').inputValue(),'下一条未发送草稿');assert.equal(await page.evaluate(()=>window.INJECTED),undefined);assert.equal(await page.locator('#chatMessages img').count(),0);assert.equal(await page.locator('#chatKey').inputValue(),'');
  await profile('anthropic');await send('继续解释');await until(async()=>!!(await state()).busy);await until(async()=>!(await state()).busy);assert.equal((await state()).sessions[0].messages.at(-1).source.protocol,'anthropic');
  await app.evaluate(()=>{globalThis.chatWait=true;});await send('取消这个请求');await until(async()=>!!(await state()).busy);await page.locator('#chatNew').click();await until(async()=>(await state()).activeId!==first);const second=(await state()).activeId;await page.locator('#chatStop').click();await until(async()=>!(await state()).busy);assert.equal((await state()).sessions.find(s=>s.id===second).messages.length,0);assert.equal((await state()).sessions.find(s=>s.id===first).messages.at(-1).status,'cancelled');
  await page.locator('#chatRename').click();await page.locator('#chatName').fill('本地演练对话');await page.locator('#chatRenameSave').click();await until(async()=>(await state()).sessions.find(s=>s.id===second).title==='本地演练对话');
  await page.locator('#chatMode').selectOption('task');await page.locator('#chatInput').fill('检查本地预设标记');await page.locator('#chatSend').click();await until(async()=>await page.locator('#advancedWorkbench').evaluate(el=>el.open));assert.equal((await page.evaluate(()=>window.desk.state())).calls,0);assert.equal(await page.locator('#goal').inputValue(),'检查本地预设标记');
  await page.locator('#run').click();await page.waitForFunction(()=>document.getElementById('status').textContent==='已完成');await page.locator('aside nav').getByRole('button',{name:'演练工作台',exact:false}).click();
  const taskChat=(await state()).sessions.find(s=>s.id===second);assert(taskChat.messages.some(m=>m.role==='tool'&&m.details?.includes('RANGE_PROOF_OK')));assert(taskChat.messages.some(m=>m.role==='planner'));assert(taskChat.messages.some(m=>m.role==='executor'));
  await page.locator('#chatDelete').click();assert.equal((await state()).sessions.length,2);await app.evaluate(()=>{globalThis.allowDelete=true;});
  await page.setViewportSize({width:1360,height:960});await page.screenshot({path:resolve('artifacts',`chat-${packaged?'packaged':'source'}.png`)});
  const saved=fs.readFileSync(resolve(data,'chat-sessions.json'),'utf8');assert(!saved.includes('SECRET_TEST_CHAT_KEY'));assert.equal(await app.evaluate(()=>globalThis.chatRequests.length),3);
  await app.close();app=await launch();await ready();assert.equal((await state()).busy,null);assert.equal((await state()).sessions.length,2);assert.equal((await page.evaluate(()=>window.desk.state())).calls,0);assert.equal(await page.locator('#chatKey').inputValue(),'');
  await mock();await app.evaluate(()=>{globalThis.allowDelete=true;});await page.locator('#chatDelete').click();await until(async()=>(await state()).sessions.length===1);assert.equal((await state()).activeId,first);
  await page.setViewportSize({width:1000,height:720});await page.locator('#chatInput').fill('窄窗口草稿');assert(await page.locator('#chatSend').isVisible());await page.screenshot({path:resolve('artifacts',`chat-narrow-${packaged?'packaged':'source'}.png`)});
  assert.deepEqual(errors,[]);console.log(`CHAT_UI_PASS ${packaged?'packaged':'source'} streamed-openai streamed-anthropic cancel isolation rename delete restart task-events text-only credentials-not-persisted`);
}finally{await app.close();}
