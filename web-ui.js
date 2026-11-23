(() => {
  const el=id=>document.getElementById(id);let state,revision=-1;
  const labels={idle:'就绪',running:'执行中',paused:'已暂停',completed:'登记步骤与冻结标准已满足'};
  function render(s){if(s.revision<revision)return;revision=s.revision;state=s;
    const t=s.task,busy=s.awaiting||t?.status==='running'||t?.settling;
    el('webStatus').textContent=s.awaiting?'等待执行确认':labels[t?.status]||'就绪';
    el('webRun').disabled=!!busy;el('webResume').disabled=!!busy||t?.status!=='paused'||!!t?.pending||t?.executionMode==='model';el('webResume').title=t?.executionMode==='model'?'请使用聊天公网任务入口重新授权执行模型':'';
    el('webStop').disabled=!busy;el('webClear').disabled=!!busy;el('webExport').disabled=!!busy||!t;
    el('webRequest').disabled=!!busy||!t||!!t.pending;el('webRestore').disabled=!!busy;
    el('webApprove').disabled=!t?.pending||!!busy;el('webReject').disabled=!t?.pending||!!busy;
    el('webBudget').textContent=`本会话确认 ${s.used}/${s.limit}；工具 ${t?.calls||0}/${t?.policy.maxCalls||8}；结果只说明当前所选测试。`;
    el('webReport').textContent=JSON.stringify(t||{plan:['health: 单接口 GET 基线','metadata: 相同接口 GET，携带随机 Origin','proof: 比较跨域响应头'],confirmedVulnerability:false},null,2);
    if(s.saveError)el('webError').textContent=s.saveError;
  }
  const act=(id,fn)=>el(id).onclick=async()=>{try{el('webError').textContent='';const result=await fn();if(result?.revision!==undefined)render(result);}catch(e){el('webError').textContent=e.message;}};
  act('webRun',()=>window.desk.webRun({scope:{url:el('webUrl').value,resolver:el('webResolver').value,proxyPort:el('webProxy').value?Number(el('webProxy').value):null},goal:el('webGoal').value,objective:el('webObjective').value}));
  act('webStop',()=>window.desk.webStop());act('webResume',()=>window.desk.webResume());act('webClear',()=>window.desk.webClear());
  act('webRequest',()=>window.desk.webRequest({maxCalls:Number(el('webCalls').value),timeoutMs:Number(el('webTime').value)}));
  act('webApprove',()=>window.desk.webApprove(state.task.pending.id,true));act('webReject',()=>window.desk.webApprove(state.task.pending.id,false));
  act('webExport',async()=>{const path=await window.desk.webExport();if(path)el('webError').textContent='已导出：'+path;});
  act('webHistory',async()=>{const rows=await window.desk.webHistory();el('webHistorySelect').replaceChildren();for(const row of rows){const option=document.createElement('option');option.value=row.taskId;option.textContent=row.time+' · '+row.status+' · '+row.goal;el('webHistorySelect').append(option);}});
  act('webRead',async()=>{el('webHistoryText').textContent=JSON.stringify(await window.desk.webRead(el('webHistorySelect').value),null,2);});
  act('webRestore',async()=>{const s=await window.desk.webRestore(el('webHistorySelect').value);const t=s.task;el('webUrl').value=t.target;el('webGoal').value=t.goal;el('webObjective').value=t.objective;el('webResolver').value=t.publicScope.resolver;el('webProxy').value=t.publicScope.proxyPort||'';return s;});
  for(const id of ['webUrl','webGoal','webObjective','webResolver','webProxy'])el(id).addEventListener('input',()=>{window.desk.webStop().catch(e=>el('webError').textContent=e.message);});
  window.desk.onWebState(render);window.desk.webState().then(render);
})();
