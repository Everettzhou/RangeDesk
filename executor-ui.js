function renderExecutorProfiles(profiles,preferredId){const previous=preferredId??$('executorProfile').value;$('executorProfile').replaceChildren();const empty=document.createElement('option');empty.value='';empty.textContent='选择已保存的执行模型';$('executorProfile').append(empty);for(const p of profiles){const o=document.createElement('option');o.value=p.id;o.textContent=`${p.name} · ${p.protocol} · ${p.model}`;$('executorProfile').append(o);}if(profiles.some(p=>p.id===previous))$('executorProfile').value=previous;}
function executorAuth(force=false){if(!force&&$('executionMode').value!=='model')return null;return {profileId:$('executorProfile').value,key:$('executorKey').value};}
function renderExecution(s){
  const running=s.status==='running'||s.active||s.settling;for(const id of ['executionMode','executorProfile','executorKey'])$(id).disabled=!!running;
  const locked=!!running&&s.executionMode==='model';
  for(const id of modelFields)$(id).disabled=!!modelsBusy||locked;$('review').disabled=!!modelsBusy||locked;$('testConnection').disabled=!!modelsBusy||locked;
  $('executionStatus').textContent=`执行方式：${s.executionMode==='model'?'模型引导':'确定性登记工具'}${s.executorSource?' · '+s.executorSource.protocol+' / '+s.executorSource.model:''}${s.executorWaiting?' · 等待模型决策':''} · 当前实例可回流 ${s.feedbackCount || 0} 条证据`;
  $('receiptList').replaceChildren();
  for(const r of s.receipts || []){const li=document.createElement('li');const title=document.createElement('strong');title.textContent=`#${r.sequence} ${r.tool} · ${{verified:'已验证',failed:'失败',cancelled:'已取消'}[r.status] || r.status} · ${r.durationMs} ms`;const pre=document.createElement('pre');pre.textContent=JSON.stringify({receiptId:r.id,planId:r.planId,evidence:r.evidence,errorCode:r.errorCode},null,2);li.append(title,pre);$('receiptList').append(li);}
}
$('executorProfile').onchange=()=>{$('executorKey').value='';};$('executionMode').onchange=()=>{$('executorKey').value='';};
window.desk.profiles().then(s=>renderExecutorProfiles(s.profiles,s.executorId)).catch(e=>showError(e.message));
