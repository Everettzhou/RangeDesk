import {validateFrozenCriteria} from './public-criteria.mjs';
import {validateCampaignObjective} from './campaign-context.mjs';
import fs from 'node:fs';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {readJson,atomicJson} from './project-policy.mjs';
const text=(s,n)=>typeof s==='string'&&s.trim()&&s.length<=n;
const environments=['local-fixture','public-web','adaptive-web'];
export class Projects {
  constructor({directory,emit=()=>{},write=atomicJson}={}){
    fs.mkdirSync(directory,{recursive:true});this.path=join(directory,'projects.json');this.emit=emit;this.write=write;this.error=null;this.saveError=null;this.bindings=new Map();this.revision=0;
    const first={id:randomUUID(),title:'默认项目',status:'open',milestones:[]};
    try{this.data=readJson(this.path,{schemaVersion:1,activeId:first.id,projects:[first]},s=>{
      if(s.schemaVersion!==1||!Array.isArray(s.projects)||s.projects.length<1||s.projects.length>50||!s.projects.some(p=>p.id===s.activeId)||new Set(s.projects.map(p=>p.id)).size!==s.projects.length)throw Error('INVALID');
      const tasks=new Set(),ids=new Set();
      for(const p of s.projects){if(!text(p.id,36)||!text(p.title,80)||p.status!=='open'||!Array.isArray(p.milestones)||p.milestones.length>200)throw Error('INVALID');
        for(const m of p.milestones){if(!text(m.id,36)||ids.has(m.id)||m.criteriaVersion!==1||!['queued','running','paused','completed','interrupted'].includes(m.status)||!text(m.instruction,500))throw Error('INVALID');ids.add(m.id);if(m.criteria)this.validateCriteria(m.criteria);if(m.campaignObjective){if(m.environment!=='adaptive-web'||m.campaignObjective.projectId!==p.id)throw Error('INVALID');validateCampaignObjective(m.campaignObjective,m.authorization,m.criteria?.goal);}if(m.phaseCriteria){validateFrozenCriteria(m.phaseCriteria,m.criteria?.objective);if(m.phaseCriteria.projectId!==p.id||m.environment!=='public-web')throw Error('INVALID');}if(m.taskId){const key=m.environment+':'+m.taskId+':'+(m.stageId||m.taskId);if(m.stageId&&(m.environment!=='adaptive-web'||!/^[0-9a-f-]{36}$/.test(m.stageId)))throw Error('INVALID');if(!environments.includes(m.environment)||!text(m.taskId,36)||!m.criteria||tasks.has(key))throw Error('INVALID');tasks.add(key);}else if(m.status!=='queued')throw Error('INVALID');}
      }
    });const next=structuredClone(this.data);let changed=false;for(const p of next.projects)for(const m of p.milestones)if(m.status==='running'){m.status='interrupted';changed=true;}if(changed){this.write(this.path,next);this.data=next;}}
    catch(e){this.error=e.message;this.data={schemaVersion:1,activeId:first.id,projects:[first]};}
  }
  validateCriteria(c){if(!c||Object.keys(c).length!==3||!text(c.target,2048)||!text(c.goal,500)||!['health','metadata','proof','campaign'].includes(c.objective))throw Error('PROJECT_CRITERIA_INVALID');}
  snapshot(){return {...structuredClone(this.data),revision:this.revision,error:this.error,saveError:this.saveError};}
  commit(fn){if(this.error)throw Error('PROJECT_STORE_UNAVAILABLE');const next=structuredClone(this.data);fn(next);this.write(this.path,next);this.data=next;this.saveError=null;this.revision++;this.emit(this.snapshot());return this.snapshot();}
  create(title){if(!text(title,80))throw Error('PROJECT_TITLE_INVALID');return this.commit(s=>{if(s.projects.length>=50)throw Error('PROJECT_LIMIT');const p={id:randomUUID(),title:title.trim(),status:'open',milestones:[]};s.projects.push(p);s.activeId=p.id;});}
  select(id){return this.commit(s=>{if(!s.projects.some(p=>p.id===id))throw Error('PROJECT_NOT_FOUND');s.activeId=id;});}
  enqueue(instruction){if(!text(instruction,500))throw Error('PROJECT_INSTRUCTION_INVALID');return this.commit(s=>{const p=s.projects.find(p=>p.id===s.activeId);if(p.milestones.length>=200)throw Error('MILESTONE_LIMIT');p.milestones.push({id:randomUUID(),instruction:instruction.trim(),criteriaVersion:1,criteria:null,status:'queued',createdAt:new Date().toISOString()});});}
  // Called only by trusted Engine emit callbacks, never by an IPC snapshot setter.
  capture(environment,state){
    if(!state?.taskId||!environments.includes(environment))return;
    const key=environment+':'+state.taskId;
    if(!this.bindings.has(key))this.bindings.set(key,this.data.projects.find(p=>p.milestones.some(m=>m.taskId===state.taskId&&m.environment===environment))?.id||state.authorization?.projectId||this.data.activeId);
    try{
      let existing=this.data.projects.flatMap(p=>p.milestones).find(m=>m.taskId===state.taskId&&m.environment===environment&&(m.stageId||m.taskId)===(state.stageId||state.taskId));
      if(existing?.status==='completed')return; // terminal evidence and criteria are immutable
      const criteria={target:state.target,goal:state.goal,objective:state.objective};this.validateCriteria(criteria);
      if(existing?.phaseCriteria&&JSON.stringify(existing.phaseCriteria)!==JSON.stringify(state.criteriaBinding))throw Error('PROJECT_PHASE_CRITERIA_MISMATCH');
      if(existing&&JSON.stringify(existing.criteria)!==JSON.stringify(criteria))throw Error('PROJECT_BINDING_MISMATCH');
      if(state.objectiveContext){if(environment!=='adaptive-web')throw Error('PROJECT_BINDING_MISMATCH');validateCampaignObjective(state.objectiveContext,state.contract,state.goal);}
      if(existing?.campaignObjective&&JSON.stringify(existing.campaignObjective)!==JSON.stringify(state.objectiveContext))throw Error('PROJECT_BINDING_MISMATCH');
      this.commit(s=>{
        let m=s.projects.flatMap(p=>p.milestones).find(m=>m.taskId===state.taskId&&m.environment===environment&&(m.stageId||m.taskId)===(state.stageId||state.taskId));
        if(!m){const p=s.projects.find(p=>p.id===this.bindings.get(key));m=p.milestones.find(m=>m.status==='queued'&&m.instruction===state.goal);
          if(!m){if(p.milestones.length>=200)throw Error('MILESTONE_LIMIT');m={id:randomUUID(),instruction:state.goal,criteriaVersion:1,createdAt:new Date().toISOString()};p.milestones.push(m);}
          Object.assign(m,{taskId:state.taskId,...(state.stageId?{stageId:state.stageId}:{}),environment,criteria,synthetic:state.synthetic,startedAt:new Date().toISOString()});
        }
        if(state.objectiveContext&&!m.campaignObjective)m.campaignObjective=structuredClone(state.objectiveContext);
        m.instanceId=state.instanceId;m.status=['completed','confirmed'].includes(state.status)&&state.acceptanceReport?.met===true?'completed':['running','awaiting-impact-approval'].includes(state.status)?'running':'paused';
        if(state.criteriaBinding&&!m.phaseCriteria)m.phaseCriteria=structuredClone(state.criteriaBinding);
        m.authorization=structuredClone(state.authorization||state.contract||null);m.calls=state.calls;m.globalPolicyVersion=state.globalPolicyVersion??null;m.acceptance=structuredClone(state.acceptanceReport);m.receipts=structuredClone((state.receipts||[]).filter(r=>!state.stageId||r.instanceId===state.instanceId));m.updatedAt=new Date().toISOString();
        if(m.status==='completed')m.completedAt=m.updatedAt;
      });
    }catch(e){this.saveError=e.message;this.revision++;this.emit(this.snapshot());}
  }
}
