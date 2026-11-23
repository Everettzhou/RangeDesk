import {requireRuntime} from './runtime.mjs';
import {resolve} from 'node:path';
import fs from 'node:fs';
const {_electron}=requireRuntime('playwright'),data=resolve('artifacts','public-chat-presence-'+Date.now());fs.mkdirSync(data,{recursive:true});
const env={...process.env,RANGEDESK_DATA:data};delete env.ELECTRON_RUN_AS_NODE;
const app=await _electron.launch({executablePath:requireRuntime('electron'),args:[resolve(process.argv[2]||'.')],env});let present=false;
try{const page=await app.firstWindow();await page.waitForFunction(()=>window.desk);present=await page.locator('#chatMode option[value=execute-public]').count()===1&&await page.evaluate(()=>typeof window.desk.chatTaskRun==='function');console.log('PUBLIC_CHAT_PRESENT='+present);await page.waitForLoadState('load');await app.evaluate(()=>new Promise(r=>setTimeout(r,50)));}finally{await app.close();}process.exitCode=present?0:1;
