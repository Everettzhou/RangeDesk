import fs from 'node:fs';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';

// This is a restriction overlay, not a way to grant capabilities to a driver.
export const DEFAULT_RULES=Object.freeze({local:true,publicWeb:true,publicDiagnostics:true,tools:['health','metadata','proof'],maxCalls:20,maxConcurrency:2,maxTaskMs:60000});
export function validateRules(r){
  if(!r||Array.isArray(r)||Object.keys(r).length!==7||Object.keys(r).some(k=>!Object.hasOwn(DEFAULT_RULES,k))||
    ['local','publicWeb','publicDiagnostics'].some(k=>typeof r[k]!=='boolean')||!Array.isArray(r.tools)||r.tools.length>4||new Set(r.tools).size!==r.tools.length||r.tools.some(t=>!['health','metadata','proof','campaign'].includes(t))||
    !Number.isInteger(r.maxCalls)||r.maxCalls<1||r.maxCalls>20||!Number.isInteger(r.maxConcurrency)||r.maxConcurrency<1||r.maxConcurrency>2||!Number.isInteger(r.maxTaskMs)||r.maxTaskMs<100||r.maxTaskMs>60000)throw Error('GLOBAL_RULES_INVALID');
  return Object.fromEntries(Object.keys(DEFAULT_RULES).map(k=>[k,k==='tools'?[...r[k]].sort():r[k]]));
}
export function readJson(path,initial,validate){
  try{const raw=fs.readFileSync(path);if(raw.length>8*1024*1024)throw Error('STORE_TOO_LARGE');const data=JSON.parse(raw.toString('utf8'));validate(data);return data;}
  catch(e){if(e.code==='ENOENT')return structuredClone(initial);throw Error('STORE_INVALID');}
}
export function atomicJson(path,data){
  const bytes=JSON.stringify(data,null,2);if(Buffer.byteLength(bytes)>8*1024*1024)throw Error('STORE_TOO_LARGE');
  const tmp=path+'.'+randomUUID()+'.tmp';try{fs.writeFileSync(tmp,bytes,{flag:'wx',mode:0o600});for(let attempt=0;;attempt++){try{fs.renameSync(tmp,path);break;}catch(e){if(attempt>=4||!['EPERM','EACCES','EBUSY'].includes(e.code))throw e;Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,15);}}}finally{if(fs.existsSync(tmp))fs.unlinkSync(tmp);}
}
export class GlobalPolicy {
  constructor({directory,emit=()=>{},write=atomicJson,now=Date.now}={}){
    this.path=join(directory,'global-policy.json');fs.mkdirSync(directory,{recursive:true});this.emit=emit;this.write=write;this.now=now;this.pending=null;this.error=null;
    try{this.data=readJson(this.path,{schemaVersion:1,version:1,rules:validateRules(DEFAULT_RULES),audit:[]},s=>{
      if(s.schemaVersion!==1||!Number.isInteger(s.version)||s.version<1||!Array.isArray(s.audit)||s.audit.length>1000||s.version!==s.audit.filter(a=>a.approved).length+1)throw Error('INVALID');validateRules(s.rules);
      let rules=validateRules(DEFAULT_RULES),version=1;const versions=new Map([[1,rules]]);
      for(const a of s.audit){if(!a||typeof a.id!=='string'||typeof a.approved!=='boolean'||a.baseVersion!==version||JSON.stringify(validateRules(a.before))!==JSON.stringify(rules))throw Error('INVALID');validateRules(a.after);if(a.modelSource!==undefined){const m=a.modelSource;if(!m||Object.keys(m).length!==6||!['requestId','baseVersion','binding','protocol','model','endpoint'].every(k=>Object.hasOwn(m,k))||typeof m.requestId!=='string'||m.baseVersion!==a.baseVersion||!/^([a-f0-9]{64})$/.test(m.binding)||!['openai','anthropic'].includes(m.protocol)||typeof m.model!=='string'||typeof m.endpoint!=='string')throw Error('INVALID');}if(a.rollbackVersion!==undefined&&(!Number.isInteger(a.rollbackVersion)||a.rollbackVersion>=version||!versions.has(a.rollbackVersion)||JSON.stringify(validateRules(a.after))!==JSON.stringify(versions.get(a.rollbackVersion))))throw Error('INVALID');if(a.approved){rules=validateRules(a.after);version++;versions.set(version,rules);}}
      if(JSON.stringify(rules)!==JSON.stringify(validateRules(s.rules)))throw Error('INVALID');
    });}catch(e){this.error=e.message;this.data={schemaVersion:1,version:0,rules:validateRules(DEFAULT_RULES),audit:[]};}
  }
  snapshot(){return {...structuredClone(this.data),pending:structuredClone(this.pending),error:this.error,versions:this.error?[]:this.versions()};}
  versions(){let version=1;const rows=[{version,rules:validateRules(DEFAULT_RULES)}];for(const a of this.data.audit)if(a.approved)rows.push({version:++version,rules:validateRules(a.after)});return structuredClone(rows);}
  proposeRollback(version,reason){this.assertReady();if(!Number.isInteger(version)||version<1||version>=this.data.version)throw Error('GLOBAL_ROLLBACK_VERSION');const target=this.versions().find(v=>v.version===version);if(!target)throw Error('GLOBAL_ROLLBACK_VERSION');return this.propose(target.rules,reason,version);}
  assertReady(){if(this.error)throw Error('GLOBAL_POLICY_UNAVAILABLE');}
  propose(patch,reason,rollbackVersion,modelSource){
    this.assertReady();if(!patch||Array.isArray(patch)||!Object.keys(patch).length||Object.keys(patch).some(k=>!Object.hasOwn(DEFAULT_RULES,k))||typeof reason!=='string'||!reason.trim()||reason.length>500)throw Error('GLOBAL_PROPOSAL_INVALID');
    const after=validateRules({...this.data.rules,...patch});const diff=Object.keys(after).filter(k=>JSON.stringify(after[k])!==JSON.stringify(this.data.rules[k])).map(field=>({field,before:this.data.rules[field],after:after[field]}));
    if(!diff.length)throw Error('GLOBAL_NO_CHANGE');
    this.pending={id:randomUUID(),baseVersion:this.data.version,before:structuredClone(this.data.rules),after,diff,reason:reason.trim(),expires:this.now()+120000,...(rollbackVersion===undefined?{}:{rollbackVersion}),...(modelSource===undefined?{}:{modelSource:structuredClone(modelSource)})};this.emit(this.snapshot());return this.snapshot();
  }
  decision(id,yes){
    this.assertReady();if(typeof yes!=='boolean')throw Error('BOOLEAN_APPROVAL_REQUIRED');const p=this.pending;
    if(!p||id!==p.id||p.baseVersion!==this.data.version||p.expires<=this.now())throw Error('GLOBAL_APPROVAL_STALE');
    if(this.data.audit.length>=1000)throw Error('GLOBAL_AUDIT_LIMIT');
    const next=structuredClone(this.data);next.audit.push({...p,approved:yes,decidedAt:new Date(this.now()).toISOString()});if(yes){next.rules=p.after;next.version++;}
    this.write(this.path,next);this.data=next;this.pending=null;this.emit(this.snapshot());return this.snapshot();
  }
  check({environment,tool,calls=0,active=0,elapsedMs=0}){
    this.assertReady();const r=this.data.rules,env={ 'local-fixture':'local','public-web':'publicWeb','public-diagnostics':'publicDiagnostics'}[environment];
    if(!env||!r[env])throw Error('GLOBAL_ENVIRONMENT_BLOCKED');
    if(environment!=='public-diagnostics'&&!r.tools.includes(tool))throw Error('GLOBAL_TOOL_BLOCKED');
    if(calls>=r.maxCalls)throw Error('GLOBAL_CALL_BUDGET');if(active>=r.maxConcurrency)throw Error('GLOBAL_CONCURRENCY');if(elapsedMs>=r.maxTaskMs)throw Error('GLOBAL_TIME_BUDGET');
    return {version:this.data.version,remainingMs:Math.max(1,r.maxTaskMs-elapsedMs)};
  }
}
