import fs from 'node:fs';
import {join} from 'node:path';
const VALID_ID=/^[0-9a-f-]{36}$/;
export class TaskStore {
  constructor(directory){this.directory=directory;}
  path(id){if(!VALID_ID.test(id))throw Error('INVALID_TASK_ID');return join(this.directory,'tasks',id+'.json');}
  write(path,state){fs.mkdirSync(join(this.directory,'tasks'),{recursive:true});fs.writeFileSync(path+'.tmp',JSON.stringify(state,null,2),{mode:0o600});fs.renameSync(path+'.tmp',path);}
  save(state){if(!state.taskId)return;this.write(this.path(state.taskId),state);this.write(join(this.directory,'last-task.json'),state);}
  previous(){try{return JSON.parse(fs.readFileSync(join(this.directory,'last-task.json'),'utf8'));}catch(e){if(e.code==='ENOENT')return null;throw Error('HISTORY_READ_FAILED');}}
  read(id){const path=this.path(id);if(fs.statSync(path).size>2000000)throw Error('HISTORY_TOO_LARGE');return JSON.parse(fs.readFileSync(path,'utf8'));}
  list(){const dir=join(this.directory,'tasks');if(!fs.existsSync(dir))return [];return fs.readdirSync(dir).filter(n=>VALID_ID.test(n.slice(0,-5))&&n.endsWith('.json')).map(n=>{
    try{const s=this.read(n.slice(0,-5));return {taskId:s.taskId,status:s.status,goal:s.goal,objective:s.objective,time:s.events.at(-1)?.time || ''};}catch{return null;}
  }).filter(Boolean).sort((a,b)=>b.time.localeCompare(a.time)).slice(0,50);}
}
