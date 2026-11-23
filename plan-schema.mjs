export const PLAN_TOOLS=Object.freeze({
  health:{description:'读取内置靶场服务身份',acceptance:'synthetic=true 且 service=RangeDesk isolated fixture'},
  metadata:{description:'读取内置靶场演示元数据',acceptance:'synthetic=true 且 sampleVersion=demo-1'},
  proof:{description:'读取内置靶场预设标记',acceptance:'synthetic=true 且 marker=RANGE_PROOF_OK'}
});
const REQUIRED={health:['health'],metadata:['health','metadata'],proof:['health','metadata','proof']};
function exact(value,fields){return value&&typeof value==='object'&&!Array.isArray(value)&&Object.keys(value).length===fields.length&&fields.every(k=>Object.hasOwn(value,k));}
export function normalizePlanInput(input){
  if(!input||input.target!=='localhost'||typeof input.goal!=='string'||!input.goal.trim()||input.goal.length>500||!Object.hasOwn(REQUIRED,input.objective))throw Error('PLAN_INPUT_INVALID');
  return {target:input.target,goal:input.goal.trim(),objective:input.objective};
}
export function validatePlan(value,input){
  const task=normalizePlanInput(input);let plan=value;
  if(typeof value==='string'){
    if(Buffer.byteLength(value)>12000)throw Error('PLAN_TOO_LARGE');
    try{plan=JSON.parse(value);}catch{throw Error('PLAN_INVALID_JSON');}
  }
  if(!exact(plan,['schemaVersion','objective','summary','steps'])||plan.schemaVersion!==1||plan.objective!==task.objective||typeof plan.summary!=='string'||!plan.summary.trim()||plan.summary.length>500||!Array.isArray(plan.steps))throw Error('PLAN_SCHEMA_INVALID');
  const required=REQUIRED[task.objective];
  if(plan.steps.length!==required.length)throw Error('PLAN_STEPS_INVALID');
  const seen=new Set();
  for(const step of plan.steps){
    if(!exact(step,['tool','reason'])||!required.includes(step.tool)||seen.has(step.tool)||typeof step.reason!=='string'||!step.reason.trim()||step.reason.length>300)throw Error('PLAN_STEPS_INVALID');
    if(step.tool==='proof'&&(!seen.has('health')||!seen.has('metadata')))throw Error('PLAN_DEPENDENCY_INVALID');
    seen.add(step.tool);
  }
  return {schemaVersion:1,objective:plan.objective,summary:plan.summary.trim(),steps:plan.steps.map(s=>({tool:s.tool,reason:s.reason.trim()}))};
}
export function validatePlanAudit(audit){
  if(!exact(audit,['id','acceptedAt','source'])||typeof audit.id!=='string'||!/^[0-9a-f-]{36}$/.test(audit.id)||typeof audit.acceptedAt!=='string'||!Number.isFinite(Date.parse(audit.acceptedAt))||!exact(audit.source,['protocol','model'])||!['openai','anthropic'].includes(audit.source.protocol)||typeof audit.source.model!=='string'||!audit.source.model.trim()||audit.source.model.length>200)throw Error('PLAN_AUDIT_INVALID');
  return structuredClone(audit);
}
