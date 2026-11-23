import './panel-test-navigation.mjs';
import {requireRuntime,packagedExecutable} from './runtime.mjs';
import {resolve} from 'node:path';
import fs from 'node:fs';
import assert from 'node:assert/strict';
const {_electron}=requireRuntime('playwright');const packaged=process.argv.includes('--packaged');
const data=resolve('artifacts',`model-ui-${packaged?'packaged':'source'}-${Date.now()}`);fs.mkdirSync(data,{recursive:true});
const env={...process.env,RANGEDESK_DATA:data};delete env.ELECTRON_RUN_AS_NODE;
const launch=()=>_electron.launch({executablePath:packaged?packagedExecutable():requireRuntime('electron'),args:packaged?[]:[process.cwd()],env,timeout:30000});
let app=await launch();let page;const errors=[];
async function ready(){page=await app.firstWindow();await page.locator("#advancedWorkbench").evaluate(el=>el.open=true);page.on('pageerror',e=>errors.push(e.message));await page.waitForFunction(()=>document.getElementById('profileStatus')?.textContent!=='正在载入配置…');await page.locator('details.model summary').click();}
async function waitText(id,text){await page.waitForFunction(({id,text})=>document.getElementById(id).textContent.includes(text),{id,text});}
async function mockTransport(){await app.evaluate(({dialog})=>{
  globalThis.approveModel=true;globalThis.transportMode='ok';globalThis.sentCount=0;globalThis.originalFetch=globalThis.fetch;
  dialog.showMessageBox=async()=>({response:globalThis.approveModel?1:0});
  globalThis.fetch=async(url,opts)=>{
    if(!String(url).startsWith('https:'))return globalThis.originalFetch(url,opts);
    globalThis.sentCount++;const body=JSON.parse(opts.body);globalThis.lastSent={body,authKind:opts.headers['x-api-key']?'x-api-key':'bearer',version:opts.headers['anthropic-version']};
    if(globalThis.transportMode==='401')return new Response('MOCK-SECRET-DO-NOT-DISPLAY',{status:401});
    if(globalThis.transportMode==='invalid')return new Response('<html>fixture error</html>');
    if(globalThis.transportMode==='wait')return new Promise((resolve,reject)=>opts.signal.addEventListener('abort',()=>reject(opts.signal.reason),{once:true}));
    return new Response(JSON.stringify(opts.headers['anthropic-version']?{content:[{type:'text',text:'RANGE_CONNECTION_OK'}],usage:{input_tokens:7,output_tokens:3}}:{choices:[{message:{content:'RANGE_CONNECTION_OK'}}],usage:{prompt_tokens:7,completion_tokens:3}}));
  };
});}
async function connection(expected){await page.locator('#key').fill('MOCK-SECRET-DO-NOT-DISPLAY');await page.locator('#testConnection').click();await waitText('connectionResult',expected);assert.equal(await page.locator('#key').inputValue(),'');}
try{
  await ready();
  await page.locator('#profileName').fill('OpenAI fixture');await page.locator('#endpoint').fill('https://example.com/v1/chat/completions');await page.locator('#model').fill('openai-fixture');await page.locator('#key').fill('MOCK-SECRET-DO-NOT-DISPLAY');
  await page.locator('#saveProfile').click();await waitText('profileStatus','配置已保存');assert.equal(await page.locator('#key').inputValue(),'');
  let stored=await page.evaluate(()=>window.desk.profiles());const openaiId=stored.selectedId;
  await page.locator('#newProfile').click();await page.locator('#profileName').fill('Anthropic fixture');await page.locator('#protocol').selectOption('anthropic');await page.locator('#endpoint').fill('https://example.com/v1/messages');await page.locator('#model').fill('anthropic-fixture');
  await page.locator('#anthropicAuth').selectOption('bearer');await page.locator('#saveProfile').click();await waitText('profileStatus','配置已保存');stored=await page.evaluate(()=>window.desk.profiles());const anthropicId=stored.selectedId;assert.equal(stored.profiles.length,2);
  await page.locator('#key').fill('MOCK-SECRET-DO-NOT-DISPLAY');await page.locator('#profileSelect').selectOption(openaiId);await waitText('profileStatus','已载入：OpenAI fixture');assert.equal(await page.locator('#key').inputValue(),'');assert.equal(await page.locator('#protocol').inputValue(),'openai');
  await page.locator('#profileName').fill('OpenAI updated');await page.locator('#saveProfile').click();await waitText('profileStatus','配置已保存');assert.equal((await page.evaluate(()=>window.desk.profiles())).profiles.length,2);
  const raw=fs.readFileSync(resolve(data,'model-profiles.json'),'utf8');assert(!raw.includes('MOCK-SECRET'));assert(!Object.hasOwn(JSON.parse(raw).profiles[0],'key'));
  await mockTransport();
  // Cancel native approval: no requests and no successful-connection message.
  await app.evaluate(()=>{globalThis.approveModel=false;});await connection('已取消发送');assert.equal(await app.evaluate(()=>globalThis.sentCount),0);
  await app.evaluate(()=>{globalThis.approveModel=true;});await connection('连接成功');let sent=await app.evaluate(()=>globalThis.lastSent);assert.equal(sent.body.max_completion_tokens,600);assert(sent.body.messages[1].content.includes('RANGE_CONNECTION_OK'));assert.equal((await page.evaluate(()=>window.desk.state())).calls,0);
  await page.locator('#profileSelect').selectOption(anthropicId);await waitText('profileStatus','已载入：Anthropic fixture');await connection('连接成功');sent=await app.evaluate(()=>globalThis.lastSent);assert.equal(sent.authKind,'bearer');assert.equal(sent.body.max_tokens,600);assert.equal(sent.version,'2023-06-01');
  await app.evaluate(()=>{globalThis.transportMode='401';});await connection('MODEL_HTTP_401');assert(!(await page.locator('#error').textContent()).includes('MOCK-SECRET'));
  await app.evaluate(()=>{globalThis.transportMode='invalid';});await connection('MODEL_INVALID_JSON');
  await app.evaluate(()=>{globalThis.transportMode='wait';});await page.locator('#key').fill('MOCK-SECRET-DO-NOT-DISPLAY');await page.locator('#testConnection').click();
  const deadline=Date.now()+5000;while(await app.evaluate(()=>globalThis.sentCount)<5){if(Date.now()>deadline)throw Error('SEND_WAIT_TIMEOUT');await new Promise(r=>setTimeout(r,20));}
  await page.locator('#cancelReview').click();await waitText('connectionResult','MODEL_CANCELLED');await page.waitForFunction(()=>!document.getElementById('testConnection').disabled);
  await connection('MODEL_SESSION_BUDGET_5');assert.equal(await app.evaluate(()=>globalThis.sentCount),5);
  await page.locator('details.model').screenshot({path:resolve('artifacts',`models-${packaged?'packaged':'source'}.png`)});
  // Application restart must restore selected profile but never a key or connection-success claim.
  await app.close();app=await launch();await ready();assert.equal(await page.locator('#profileSelect').inputValue(),anthropicId);assert.equal(await page.locator('#key').inputValue(),'');assert.match(await page.locator('#connectionResult').textContent(),/尚未测试/);
  await app.evaluate(({dialog})=>{dialog.showMessageBox=async()=>({response:0});});await page.locator('#deleteProfile').click();await new Promise(r=>setTimeout(r,80));assert.equal((await page.evaluate(()=>window.desk.profiles())).profiles.length,2);
  await app.evaluate(({dialog})=>{dialog.showMessageBox=async()=>({response:1});});await page.locator('#deleteProfile').click();await page.waitForFunction(()=>document.getElementById('profileSelect').options.length===2);assert.equal((await page.evaluate(()=>window.desk.profiles())).profiles.length,1);
  assert(!fs.readFileSync(resolve(data,'model-profiles.json'),'utf8').includes('MOCK-SECRET'));assert.deepEqual(errors,[]);
  console.log('MODEL_UI_PASS profiles-create-update-switch-delete restart-no-key openai anthropic approval-cancel connection-result auth-error invalid-json inflight-cancel shared-budget no-secret-on-disk');
}finally{await app.close();}
