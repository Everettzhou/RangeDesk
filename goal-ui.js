let goalState={mode:'manual',current:null,catalog:{}};
function goalInput(){return {target:$('target').value.trim(),goal:$('goal').value.trim()};}
function goalReady(){if(goalState.mode==='manual')return true;const c=goalState.current;return c?.status==='confirmed'&&JSON.stringify(c.input)===JSON.stringify(goalInput())&&c.mapping.objective===$('objective').value;}
function refreshGoalControls(){
  const taskBusy=state?.status==='running'||state?.active>0||state?.settling;
  const busy=!!taskBusy||modelsBusy;
  $('goalMode').disabled=!!taskBusy;$('mapGoal').disabled=busy;
  $('objective').disabled=!!taskBusy||goalState.mode==='assisted';
  const c=goalState.current,expired=c&&Date.now()>=c.expiresAt;
  $('confirmGoal').disabled=busy||!c||c.status!=='pending'||expired;
  $('rejectGoal').disabled=busy||!c||c.status!=='pending'||expired;
  $('run').disabled=!!taskBusy||!goalReady();
  if(c?.status==='pending'&&expired)$('goalMappingStatus').textContent='候选终点已过期，请重新解析';
  if(typeof refreshPlanButtons==='function')refreshPlanButtons();
}
function renderGoal(s){
  if(s.revision<goalState.revision||JSON.stringify(s)===JSON.stringify(goalState))return;
  goalState=s;$('goalMode').value=s.mode;const c=s.current;
  const labels={pending:'等待确认建议',confirmed:'终点已确认',clarify:'需要补充说明',unsupported:'现有验收目录未覆盖',rejected:'已拒绝建议',invalidated:'输入已变更，建议已失效'};
  $('goalMappingStatus').textContent=s.mode==='manual'?'手动模式：说明仅作备注，以手选完成标准为准':c?(labels[c.status] || c.status):'自然语言模式：请解析并确认后再开始';
  $('goalMappingDetails').textContent=c?`原始说明：${c.input.goal}\n模型：${c.source.protocol} / ${c.source.model}\n建议：${c.mapping.objective || '暂无可执行终点'}\n说明：${c.mapping.reason}${c.mapping.question?'\n请补充：'+c.mapping.question:''}`:'解析不会执行工具；模型仅在固定验收目录中提出建议。';
  $('goalCriteria').replaceChildren();
  for(const check of s.catalog[c?.mapping.objective]?.checks || []){const li=document.createElement('li');li.textContent=`${check.tool}.${check.field} 必须等于 ${JSON.stringify(check.expected)}`;$('goalCriteria').append(li);}
  if(c?.status==='confirmed')$('objective').value=c.mapping.objective;
  refreshGoalControls();
}
action('mapGoal',async()=>{
  const input=goalInput(),config=modelConfig();modelBusy(true);$('goalMappingStatus').textContent='等待外发确认或解析结果…';
  try{const result=await window.desk.mapGoal({input,config});renderGoal(result.state);if(result.cancelled)$('goalMappingStatus').textContent='已取消解析，当前终点未确认';}
  catch(e){$('goalMappingStatus').textContent=modelError(e);throw Error(modelError(e));}
  finally{modelBusy(false);$('key').value='';}
});
action('confirmGoal',async()=>renderGoal(await window.desk.confirmGoal(goalState.current.id,true,goalInput())));
action('rejectGoal',async()=>renderGoal(await window.desk.confirmGoal(goalState.current.id,false,goalInput())));
action('goalHistory',async()=>{$('goalHistoryText').textContent=JSON.stringify(await window.desk.goalHistory(),null,2);});
$('goalMode').onchange=async()=>{try{renderGoal(await window.desk.setGoalMode($('goalMode').value));}catch(e){showError(modelError(e));renderGoal(await window.desk.goalState());}};
for(const id of ['target','goal','objective'])$(id).addEventListener('input',()=>{
  if(goalState.mode==='assisted'&&goalState.current)renderGoal({...goalState,current:{...goalState.current,status:'invalidated'}});
  window.desk.invalidateGoal().catch(e=>showError(e.message));
});
function renderAcceptance(s){
  const r=s.acceptanceReport;$('acceptanceStatus').textContent=r?`验收：${r.objective} · ${r.met?'所有条件已满足':'尚未满足全部条件'}`:'尚无验收报告';
  $('acceptanceRows').replaceChildren();
  for(const check of r?.checks || []){const row=document.createElement('tr');for(const value of [`${check.tool}.${check.field}`,JSON.stringify(check.expected),check.receiptId?JSON.stringify(check.actual):'尚无当前实例证据',check.passed?'通过':'未通过',check.receiptId || '—']){const td=document.createElement('td');td.textContent=value;row.append(td);}$('acceptanceRows').append(row);}
}
window.desk.onGoalState(renderGoal);window.desk.goalState().then(renderGoal).catch(e=>showError(e.message));
setInterval(refreshGoalControls,1000);

