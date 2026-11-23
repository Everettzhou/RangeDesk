const TOOL_CHECKS={
  health:[{tool:'health',field:'synthetic',expected:true},{tool:'health',field:'service',expected:'RangeDesk isolated fixture'}],
  metadata:[{tool:'metadata',field:'synthetic',expected:true},{tool:'metadata',field:'sampleVersion',expected:'demo-1'}],
  proof:[{tool:'proof',field:'synthetic',expected:true},{tool:'proof',field:'marker',expected:'RANGE_PROOF_OK'}]
};
const CATALOG={
  health:{label:'确认内置服务身份',tools:['health'],description:'仅确认内置靶场服务身份，不核验版本或预设标记。'},
  metadata:{label:'核验内置服务与演示版本',tools:['health','metadata'],description:'确认服务身份和演示版本，不验证预设标记。'},
  proof:{label:'验证内置预设标记',tools:['health','metadata','proof'],description:'确认身份、演示版本和预设标记，不代表获取服务器权限。'}
};
export function goalCatalog(){return Object.fromEntries(Object.entries(CATALOG).map(([key,v])=>[key,{...structuredClone(v),checks:v.tools.flatMap(t=>structuredClone(TOOL_CHECKS[t]))}]));}
export function goalContract(objective){if(!Object.hasOwn(CATALOG,objective))throw Error('GOAL_OBJECTIVE_INVALID');return {catalogVersion:1,objective,...goalCatalog()[objective]};}
export function normalizeGoalInput(input){if(!input||input.target!=='localhost'||typeof input.goal!=='string'||!input.goal.trim()||input.goal.length>500)throw Error('GOAL_INPUT_INVALID');return {target:input.target,goal:input.goal.trim()};}
export function buildAcceptance(objective,receipts,{instanceId,taskId}){
  const contract=goalContract(objective);
  const checks=contract.checks.map(rule=>{const receipt=[...receipts].reverse().find(r=>r.instanceId===instanceId&&r.taskId===taskId&&r.status==='verified'&&r.tool===rule.tool);
    const actual=receipt?.evidence?.[rule.field] ?? null;
    return {...rule,actual,passed:!!receipt&&actual===rule.expected,receiptId:receipt?.id || null};
  });
  return {catalogVersion:1,objective,met:checks.every(c=>c.passed),checks};
}
export function validateGoalAudit(audit,input){
  const fields=['id','catalogVersion','input','objective','reason','source','confirmedAt'];
  const normalized=normalizeGoalInput(input);
  if(!audit||Array.isArray(audit)||Object.keys(audit).length!==fields.length||!fields.every(k=>Object.hasOwn(audit,k))||typeof audit.id!=='string'||!/^[0-9a-f-]{36}$/.test(audit.id)||audit.catalogVersion!==1||JSON.stringify(audit.input)!==JSON.stringify(normalized)||audit.objective!==(input.objective ?? 'proof')||!Object.hasOwn(CATALOG,audit.objective)||typeof audit.reason!=='string'||!audit.reason.trim()||audit.reason.length>500||typeof audit.confirmedAt!=='string'||!Number.isFinite(Date.parse(audit.confirmedAt))||!audit.source||Object.keys(audit.source).length!==2||!['openai','anthropic'].includes(audit.source.protocol)||typeof audit.source.model!=='string'||!audit.source.model.trim()||audit.source.model.length>200)throw Error('GOAL_AUDIT_INVALID');
  return structuredClone(audit);
}
