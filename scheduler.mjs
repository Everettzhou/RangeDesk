const PATHS={auto:'依策略调度', 'health-first':'身份优先串行', 'metadata-first':'版本优先串行',parallel:'独立检查并行',plan:'已采纳计划顺序'};
const STEPS={health:['health'],metadata:['health','metadata'],proof:['health','metadata','proof']};
export function resolveSchedule(mode='auto',plan=null){
  if(typeof mode!=='string'||!Object.hasOwn(PATHS,mode))throw Error('SCHEDULE_INVALID');
  if(plan){if(!['auto','plan'].includes(mode))throw Error('SCHEDULE_PLAN_ORDER_REQUIRED');return 'plan';}
  if(mode==='plan')throw Error('SCHEDULE_PLAN_REQUIRED');return mode;
}
export function scheduleGraph({objective='proof',scheduleMode='auto',plan=null,concurrency=1,completed=[],running=[],receipts=[],instanceId,taskId}){
  const mode=resolveSchedule(scheduleMode,plan);if(!Object.hasOwn(STEPS,objective))throw Error('OBJECTIVE_REQUIRED');
  let order=plan?plan.steps.map(s=>s.tool):[...STEPS[objective]];
  if(mode==='metadata-first')order.sort((a,b)=>['metadata','health','proof'].indexOf(a)-['metadata','health','proof'].indexOf(b));
  const serial=['health-first','metadata-first','plan'].includes(mode),width=serial?1:Math.min(2,concurrency);
  const nodes=order.map((tool,index)=>{
    const dependencies=serial?(index?[order[index-1]]:[]):tool==='proof'?['health','metadata']:[];
    const last=[...receipts].reverse().find(r=>r.tool===tool&&r.taskId===taskId&&r.instanceId===instanceId);
    const state=completed.includes(tool)?'passed':running.includes(tool)?'running':last&&last.status!=='verified'?last.status:dependencies.every(x=>completed.includes(x))?'ready':'blocked';
    return {tool,dependencies,state,receiptId:last?.id ?? null};
  });
  return {mode,label:PATHS[mode],maxParallel:width,nodes};
}
export function readyTools(graph,completed,running=[]){return graph.nodes.filter(n=>!completed.includes(n.tool)&&!running.includes(n.tool)&&n.dependencies.every(t=>completed.includes(t))).slice(0,Math.max(0,graph.maxParallel-running.length)).map(n=>n.tool);}
export function budgetView({calls,policy,elapsedMs,remainingSteps,active=0}){
  return {toolCalls:{used:calls,limit:policy.maxCalls,remaining:Math.max(0,policy.maxCalls-calls),needed:remainingSteps,canFinish:policy.maxCalls-calls>=remainingSteps},time:{usedMs:Math.max(0,Math.floor(elapsedMs)),limitMs:policy.timeoutMs,remainingMs:Math.max(0,Math.floor(policy.timeoutMs-elapsedMs))},concurrency:{active,limit:policy.concurrency},hardLimits:{concurrency:2,maxCalls:20,timeoutMs:60000}};
}
export function suggestPolicy({status,graph,budget,policy}){
  const patch={},reasons=[],blocked=[];
  if(!['idle','paused'].includes(status))return {patch,reasons:['当前任务状态没有可申请的建议'],blocked};
  if(!budget.toolCalls.canFinish){const needed=budget.toolCalls.used+budget.toolCalls.needed;if(needed<=20){patch.maxCalls=Math.max(3,needed);reasons.push(`剩余 ${budget.toolCalls.needed} 步，需要总调用预算 ${needed}`);}else blocked.push('剩余检查所需调用超过硬上限 20');}
  if(budget.time.remainingMs<1000&&budget.toolCalls.needed>0){const next=Math.min(60000,budget.time.usedMs+5000);if(next>policy.timeoutMs){patch.timeoutMs=next;reasons.push('剩余执行时间不足 1 秒，建议增加至最多余量 5 秒（并非完成时长保证）');}else blocked.push('任务时间已达硬上限 60000ms');}
  const independent=graph.nodes.filter(n=>!['passed','running'].includes(n.state)&&n.dependencies.length===0).length;
  if(['auto','parallel'].includes(graph.mode)&&policy.concurrency===1&&independent>1){patch.concurrency=2;reasons.push('两个独立只读检查可并行，建议并发上限 2');}
  if(!reasons.length&&!blocked.length)reasons.push('现有策略满足当前已知需求，无需变更');
  return {patch,reasons,blocked};
}
