import fs from 'node:fs';
import {resolve,join} from 'node:path';
import {spawnSync} from 'node:child_process';
import assert from 'node:assert/strict';
import {requireRuntime} from './runtime.mjs';
const source=resolve(process.argv[2]||'.');
const dir=fs.mkdtempSync(resolve('artifacts/startup-regression-'));
const results=[];
for(const mode of ['normal','close-during-load','missing-file']){
  const output=join(dir,mode+'.json'),boot=join(dir,mode+'.cjs');
  fs.writeFileSync(boot,[
    "const {app,BrowserWindow,dialog}=require('electron');const fs=require('node:fs');",
    "const result={mode:"+JSON.stringify(mode)+",dialogs:[],failures:[],loaded:false,closed:false};",
    "const save=()=>fs.writeFileSync("+JSON.stringify(output)+",JSON.stringify(result));",
    "dialog.showErrorBox=(title,message)=>{result.dialogs.push({title,message});save();};",
    "const original=BrowserWindow.prototype.loadFile;",
    "BrowserWindow.prototype.loadFile=function(path,...args){return original.call(this,"+(mode==='missing-file'?JSON.stringify(join(dir,'absent-index.html')):'path')+",...args).catch(e=>{result.failures.push({message:e.message,code:e.code});save();throw e;});};",
    "app.on('browser-window-created',(_,w)=>{w.hide();w.on('closed',()=>{result.closed=true;save();});",
    mode==='close-during-load'?"w.webContents.once('did-start-loading',()=>w.close());":"",
    "w.webContents.once('did-finish-load',()=>{result.loaded=true;save();"+(mode==='normal'?"setTimeout(()=>app.quit(),30);":"")+"});});",
    "app.on('quit',save);require("+JSON.stringify(join(source,'main.cjs'))+");"
  ].join('\n'));
  const env={...process.env,RANGEDESK_DATA:join(dir,mode+'-data')};delete env.ELECTRON_RUN_AS_NODE;
  const r=spawnSync(requireRuntime('electron'),[boot],{env,windowsHide:true,encoding:'utf8',timeout:20000});
  if(r.error)throw r.error;assert.equal(r.status,0,r.stderr);const result=JSON.parse(fs.readFileSync(output,'utf8'));results.push(result);console.log(JSON.stringify(result));
}
assert.equal(results[0].loaded,true);assert.equal(results[0].dialogs.length,0);
assert.equal(results[1].closed,true);assert.equal(results[1].dialogs.length,0,'closing a window during load must not report startup failure');
assert.equal(results[2].dialogs.length,1,'a genuine missing-file failure must still be reported');
assert(results[2].dialogs[0].message.includes('ERR_FILE_NOT_FOUND'));
console.log('STARTUP_REGRESSION_PASS normal close-during-load genuine-missing-file');
