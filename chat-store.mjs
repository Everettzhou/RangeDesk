import fs from 'node:fs';
import {taskEventPresentation} from './chat-presentation.mjs';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {atomicJson} from './project-policy.mjs';
const ID=/^[0-9a-f-]{36}$/;
const roles=['user','assistant','planner','executor','reviewer','tool','control'];
export class ChatStore {
  constructor(directory){this.file=join(directory,'chat-sessions.json');}
  validate(x){
    if(!x||x.schemaVersion!==1||!Array.isArray(x.sessions)||x.sessions.length>50||new Set(x.sessions.map(s=>s.id)).size!==x.sessions.length)throw Error('CHAT_STORE_INVALID');
    for(const s of x.sessions){if(!ID.test(s.id)||typeof s.title!=='string'||s.title.length>80||!Array.isArray(s.messages)||s.messages.length>200||typeof s.updatedAt!=='string')throw Error('CHAT_STORE_INVALID');
      for(const m of s.messages)if(!m||typeof m.id!=='string'||!roles.includes(m.role)||typeof m.text!=='string'||m.text.length>16000||!['complete','streaming','cancelled','failed','interrupted','truncated'].includes(m.status)||typeof m.createdAt!=='string')throw Error('CHAT_STORE_INVALID');
    }
    if(x.activeId!==null&&!x.sessions.some(s=>s.id===x.activeId))throw Error('CHAT_STORE_INVALID');return x;
  }
  read(){try{if(fs.statSync(this.file).size>5000000)throw Error('CHAT_STORE_LIMIT');return this.validate(JSON.parse(fs.readFileSync(this.file,'utf8')));}catch(e){if(e.code==='ENOENT')return {schemaVersion:1,activeId:null,sessions:[]};throw Error('CHAT_STORE_INVALID');}}
  write(x){this.validate(x);const data=JSON.stringify(x,null,2);if(Buffer.byteLength(data)>5000000)throw Error('CHAT_STORE_LIMIT');fs.mkdirSync(join(this.file,'..'),{recursive:true});try{atomicJson(this.file,x);}catch(e){throw Error('CHAT_STORE_WRITE_'+(/^(EPERM|EACCES|EBUSY|ENOSPC|EIO)$/.test(e.code||'')?e.code:'FAILED'));}}
}
export class ChatService {
  constructor({store,emit=()=>{}}){this.store=store;this.emit=emit;this.readError=null;try{this.state=store.read();}catch{this.readError='CHAT_STORE_INVALID';this.state={schemaVersion:1,activeId:null,sessions:[{id:randomUUID(),title:'会话存储读取失败',updatedAt:new Date().toISOString(),messages:[]}]};this.state.activeId=this.state.sessions[0].id;}this.revision=0;this.busy=null;this.bindings=new Map();this.saveError=this.readError;
    let dirty=false;for(const s of this.state.sessions)for(const m of s.messages){if(m.status==='streaming'){m.status='interrupted';dirty=true;}if(m.channel==='task'&&m.taskId&&m.environment)this.bindings.set(m.environment+':'+m.taskId,s.id);}
    if(!this.state.sessions.length)this.create();else if(dirty)this.store.write(this.state);
  }
  snapshot(){return {...structuredClone(this.state),revision:this.revision,busy:this.busy?{sessionId:this.busy.sessionId,messageId:this.busy.messageId}:null,saveError:this.saveError};}
  publish(){this.revision++;this.emit(this.snapshot());}
  session(id=this.state.activeId){const s=this.state.sessions.find(s=>s.id===id);if(!s)throw Error('CHAT_NOT_FOUND');return s;}
  commit(mutator){if(this.readError)throw Error(this.readError);const next=structuredClone(this.state);const result=mutator(next);this.store.write(next);this.state=next;this.saveError=null;this.publish();return result;}
  create(){if(this.state.sessions.length>=50)throw Error('CHAT_SESSION_LIMIT');const id=randomUUID();this.commit(x=>{x.sessions.push({id,title:'新对话',updatedAt:new Date().toISOString(),messages:[]});x.activeId=id;});return this.snapshot();}
  select(id){this.session(id);this.commit(x=>{x.activeId=id;});return this.snapshot();}
  rename(id,title){this.session(id);if(typeof title!=='string'||!title.trim()||title.trim().length>80)throw Error('CHAT_TITLE_INVALID');this.commit(x=>{x.sessions.find(s=>s.id===id).title=title.trim();});return this.snapshot();}
  remove(id){this.session(id);if(this.busy?.sessionId===id)throw Error('CHAT_BUSY');this.commit(x=>{x.sessions=x.sessions.filter(s=>s.id!==id);if(x.activeId===id)x.activeId=x.sessions[0]?.id||null;});if(!this.state.sessions.length)this.create();return this.snapshot();}
  append(sessionId,message){const m={id:randomUUID(),status:'complete',createdAt:new Date().toISOString(),...message};this.commit(x=>{const s=x.sessions.find(s=>s.id===sessionId);if(!s)throw Error('CHAT_NOT_FOUND');if(s.messages.length>=200)throw Error('CHAT_MESSAGE_LIMIT');s.messages.push(m);s.updatedAt=m.createdAt;});return m.id;}
  update(sessionId,id,patch){this.commit(x=>{const session=x.sessions.find(s=>s.id===sessionId),message=session?.messages.find(m=>m.id===id);if(!message)throw Error('CHAT_MESSAGE_NOT_FOUND');Object.assign(message,patch);session.updatedAt=new Date().toISOString();});}
  context(sessionId){const conversation=this.session(sessionId).messages.filter(m=>['user','assistant'].includes(m.role)&&m.channel==='consult'&&m.status==='complete');const result=[];for(const m of conversation.slice(-16).reverse()){const next={role:m.role,content:m.text};if(Buffer.byteLength(JSON.stringify([next,...result]))>18000)break;result.unshift(next);}while(result[0]?.role==='assistant')result.shift();return result;}
  async consult({sessionId,text,source,key,invoke}){
    if(this.busy)throw Error('CHAT_BUSY');this.session(sessionId);
    if(typeof text!=='string'||!text.trim()||text.length>4000)throw Error('CHAT_INPUT_INVALID');
    const sanitized=text.trim().split(key).join('[REDACTED]');
    if(this.session(sessionId).messages.length>198)throw Error('CHAT_MESSAGE_LIMIT');
    this.append(sessionId,{role:'user',text:sanitized,channel:'consult'});
    const messageId=this.append(sessionId,{role:'assistant',text:'',status:'streaming',channel:'consult',source});
    const controller=new AbortController();const job={sessionId,messageId,controller};this.busy=job;this.publish();
    const update=patch=>{const m=this.session(sessionId).messages.find(m=>m.id===messageId);Object.assign(m,patch);this.publish();};
    try{const result=await invoke(this.context(sessionId),controller.signal,p=>{if(this.busy===job&&!controller.signal.aborted)update({text:p.text,streaming:p.streaming});});controller.signal.throwIfAborted();update({...result,status:result.truncated?'truncated':'complete'});}
    catch(e){update({status:controller.signal.aborted||['CHAT_CANCELLED','MODEL_CANCELLED'].includes(e.message)?'cancelled':'failed',errorCode:/^(CHAT_[A-Z_]+|MODEL_[A-Z_0-9]+)$/.test(e.message)?e.message:'CHAT_REQUEST_FAILED'});}
    finally{this.busy=null;try{this.store.write(this.state);this.saveError=null;}catch{this.saveError='CHAT_SAVE_FAILED';}this.publish();}
    return this.snapshot();
  }
  stop(){this.busy?.controller.abort();return this.snapshot();}
  capture(kind,s){
    if(!s?.taskId)return;
    const key=kind+':'+s.taskId;let id=this.bindings.get(key);
    if(!id){id=this.state.activeId;this.bindings.set(key,id);}
    const session=this.state.sessions.find(x=>x.id===id);if(!session)return;
    try{const additions=(s.events||[]).map((e,index)=>({e,index})).filter(({index})=>!session.messages.some(m=>m.id===key+':'+index));
      if(!additions.length)return;
      this.commit(x=>{const target=x.sessions.find(x=>x.id===id);for(const {e,index} of additions){if(target.messages.length>=200)throw Error('CHAT_MESSAGE_LIMIT');
        const presentation=taskEventPresentation(e);
        target.messages.push({id:key+':'+index,...presentation,text:String(e.message).slice(0,16000),status:'complete',createdAt:e.time,channel:'task',environment:s.environment||kind,taskId:s.taskId,
          ...(e.source?{source:e.source}:{})});
      }target.updatedAt=new Date().toISOString();});
    }catch{this.saveError='CHAT_EVENT_SAVE_FAILED';this.publish();}
  }
}
