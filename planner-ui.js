let planState=null;
function planInput(){return {target:$('target').value.trim(),goal:$('goal').value.trim(),objective:$('objective').value};}
function refreshPlanButtons(){
  const busy=modelsBusy||state?.status==='running'||state?.active>0||state?.settling;
  const expired=planState&&Date.now()>=planState.expiresAt;
  $('generatePlan').disabled=!!busy||!!state?.pending;
  $('feedbackPlan').disabled=!!busy||!!state?.pending||!state?.feedbackCount;
  $('acceptPlan').disabled=!!busy||!planState||planState.status!=='pending'||expired;
  $('rejectPlan').disabled=!!busy||!planState||planState.status!=='pending'||expired;
  $('runPlan').disabled=!!busy||!planState||planState.status!=='accepted'||expired;
  if(typeof goalReady==='function'&&!goalReady()){for(const id of ['generatePlan','feedbackPlan','acceptPlan','runPlan'])$(id).disabled=true;}
  if(expired&&['pending','accepted'].includes(planState.status))$('planStatus').textContent='计划已过期，请重新生成';
}
function renderPlan(record){planState=record;const names={pending:'待人工采纳',accepted:'已采纳，尚未执行',rejected:'已拒绝',consumed:'已绑定任务',invalidated:'已失效'};
  $('planStatus').textContent=record?`${names[record.status] || record.status}${record.reason?' · '+record.reason:''}`:'尚未生成模型计划';
  $('planSummary').textContent=record?.plan.summary || '';
  $('planContext').textContent=record?`模型：${record.source.model}（${record.source.protocol}） · 目标：${record.input.target} · 完成标准：${record.input.objective}\n任务说明：${record.input.goal}\n采纳与启动截止：${new Date(record.expiresAt).toISOString()}（UTC）`:'尚未生成';
  $('planSteps').replaceChildren();
  const checks={health:'服务身份匹配且 synthetic=true',metadata:'演示版本 demo-1 且 synthetic=true',proof:'标记 RANGE_PROOF_OK 且 synthetic=true'};
  for(const step of record?.plan.steps || []){const li=document.createElement('li');const title=document.createElement('strong');title.textContent=step.tool;const reason=document.createElement('p');reason.textContent=step.reason;const check=document.createElement('small');check.textContent='机器验收：'+checks[step.tool];li.append(title,reason,check);$('planSteps').append(li);}
  $('planPreview').textContent=record?JSON.stringify({id:record.id,source:record.source,feedbackReceiptIds:record.feedbackReceiptIds || [],input:record.input,plan:record.plan,expiresAt:new Date(record.expiresAt).toISOString()},null,2):'计划仅能包含已登记的只读检查；模型文字不会当作命令执行。';
  refreshPlanButtons();
}
async function requestPlan(withFeedback=false){
  const config=modelConfig(),input=planInput();modelBusy(true);$('planStatus').textContent='等待确认或模型计划…';
  try{const result=await (withFeedback?window.desk.generatePlanFromEvidence({config,input}):window.desk.generatePlan({config,input}));renderPlan(result.plan);if(result.cancelled)$('planStatus').textContent='已取消生成计划';}
  catch(e){$('planStatus').textContent=modelError(e);throw Error(modelError(e));}
  finally{modelBusy(false);$('key').value='';}
}
action('generatePlan',()=>requestPlan());
action('feedbackPlan',()=>requestPlan(true));
action('acceptPlan',async()=>renderPlan(await window.desk.decidePlan(planState.id,true,planInput())));
action('rejectPlan',async()=>renderPlan(await window.desk.decidePlan(planState.id,false,planInput())));
action('runPlan',async()=>{try{const result=await window.desk.runPlan(planState.id,planInput(),executorAuth());if(result.cancelled)$('executionStatus').textContent='已取消模型执行确认';}finally{$('executorKey').value='';}});
action('planHistory',async()=>{$('planHistoryText').textContent=JSON.stringify(await window.desk.planHistory(),null,2);});
for(const id of ['target','goal','objective','protocol','endpoint','model','tokenParameter','maxOutputTokens','modelTimeout','anthropicAuth','apiVersion','workspaceId']){
  $(id).addEventListener('input',()=>{if(planState&&['pending','accepted'].includes(planState.status))renderPlan({...planState,status:'invalidated',reason:'输入已变更'});window.desk.invalidatePlan().catch(e=>showError(e.message));});
}
$('profileSelect').addEventListener('change',()=>window.desk.invalidatePlan().catch(e=>showError(e.message)));
$('newProfile').addEventListener('click',()=>window.desk.invalidatePlan().catch(e=>showError(e.message)));
window.desk.onPlan(renderPlan);window.desk.planState().then(renderPlan).catch(e=>showError(e.message));
setInterval(refreshPlanButtons,1000);
