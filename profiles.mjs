import fs from 'node:fs';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {validateModelConfig} from './model-config.mjs';
const ID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const FIELDS=['id','name','protocol','endpoint','model','tokenParameter','maxOutputTokens','timeoutMs','anthropicAuth','apiVersion','workspaceId'];
export function normalizeProfile(input){
  if(!input||Array.isArray(input)||Object.keys(input).some(k=>!FIELDS.includes(k)))throw Error('PROFILE_FIELDS_INVALID');
  if(typeof input.name!=='string'||!input.name.trim()||input.name.length>80||(input.id!==undefined&&!ID.test(input.id)))throw Error('PROFILE_INVALID');
  return {id:input.id ?? randomUUID(),name:input.name.trim(),...validateModelConfig(input,{requireKey:false})};
}
export class ProfileStore {
  constructor(directory){this.directory=directory;this.file=join(directory,'model-profiles.json');}
  list(){
    let raw;try{if(fs.statSync(this.file).size>100000)throw Error('PROFILE_FILE_INVALID');raw=JSON.parse(fs.readFileSync(this.file,'utf8'));}catch(e){if(e.code==='ENOENT')return {schemaVersion:1,selectedId:null,executorId:null,profiles:[]};throw Error('PROFILE_FILE_INVALID');}
    try {
      if(raw.schemaVersion!==1||!Array.isArray(raw.profiles)||raw.profiles.length>24)throw Error();
      const profiles=raw.profiles.map(normalizeProfile);
      if(raw.profiles.some(x=>!ID.test(x.id))||new Set(profiles.map(x=>x.id)).size!==profiles.length||(raw.selectedId!==null&&!profiles.some(p=>p.id===raw.selectedId)))throw Error();
      const executorId=raw.executorId??null;if(executorId!==null&&!profiles.some(p=>p.id===executorId))throw Error();return {schemaVersion:1,selectedId:raw.selectedId,executorId,profiles};
    }catch{throw Error('PROFILE_FILE_INVALID');}
  }
  write(state){fs.mkdirSync(this.directory,{recursive:true});fs.writeFileSync(this.file+'.tmp',JSON.stringify(state,null,2),{mode:0o600});fs.renameSync(this.file+'.tmp',this.file);return state;}
  save(input){const profile=normalizeProfile(input);const state=this.list();const index=state.profiles.findIndex(p=>p.id===profile.id);
    if(input.id&&index<0)throw Error('PROFILE_NOT_FOUND');
    if(index<0){if(state.profiles.length>=24)throw Error('PROFILE_LIMIT_24');state.profiles.push(profile);}else state.profiles[index]=profile;
    state.selectedId=profile.id;return this.write(state);
  }
  saveRole(role,input){
    if(!['planner','executor'].includes(role))throw Error('MODEL_ROLE_INVALID');
    let profile=normalizeProfile(input);const state=this.list(),existing=input.id?state.profiles.find(p=>p.id===input.id):null;
    if(input.id&&!existing)throw Error('PROFILE_NOT_FOUND');
    // Role editing never silently mutates a shared saved configuration.
    if(!existing||JSON.stringify(existing)!==JSON.stringify(profile)){
      if(state.profiles.length>=24)throw Error('PROFILE_LIMIT_24');
      if(existing)profile={...profile,id:randomUUID()};state.profiles.push(profile);
    }else profile=existing;
    if(role==='planner')state.selectedId=profile.id;else state.executorId=profile.id;
    return this.write(state);
  }
  select(id){const state=this.list();if(!state.profiles.some(p=>p.id===id))throw Error('PROFILE_NOT_FOUND');state.selectedId=id;return this.write(state);}
  remove(id){const state=this.list();if(!state.profiles.some(p=>p.id===id))throw Error('PROFILE_NOT_FOUND');state.profiles=state.profiles.filter(p=>p.id!==id);if(state.selectedId===id)state.selectedId=null;if(state.executorId===id)state.executorId=null;return this.write(state);}
}
