import fs from 'node:fs';import {join} from 'node:path';import {atomicJson} from './project-policy.mjs';
const ID=/^[0-9a-f-]{36}$/;
export class CampaignStore{
 constructor(directory){this.directory=directory;}
 path(id){if(!ID.test(id))throw Error('CAMPAIGN_TASK_ID_INVALID');return join(this.directory,'campaigns',id+'.json');}
 save(state){if(!state?.taskId)return;const path=this.path(state.taskId);fs.mkdirSync(join(this.directory,'campaigns'),{recursive:true});atomicJson(path,state);atomicJson(join(this.directory,'last-campaign.json'),state);}
 read(id){const path=this.path(id);if(fs.statSync(path).size>4000000)throw Error('CAMPAIGN_HISTORY_TOO_LARGE');return JSON.parse(fs.readFileSync(path,'utf8'));}
 list(){const dir=join(this.directory,'campaigns');if(!fs.existsSync(dir))return [];return fs.readdirSync(dir).filter(n=>ID.test(n.slice(0,-5))&&n.endsWith('.json')).map(n=>{try{const s=this.read(n.slice(0,-5));return {taskId:s.taskId,status:s.status,goal:s.goal,time:s.events.at(-1)?.time||'',confirmedVulnerability:s.acceptanceReport?.confirmedVulnerability===true};}catch{return null;}}).filter(Boolean).sort((a,b)=>b.time.localeCompare(a.time)).slice(0,50);}
}
