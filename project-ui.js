(()=>{
  const $=id=>document.getElementById(id);let state=null;
  const status={queued:'待执行',running:'执行中',paused:'已暂停',completed:'阶段达标',interrupted:'重启中断'};
  const act=async fn=>{try{$('projectError').textContent='';await fn();render(await window.desk.projectState());}catch(e){$('projectError').textContent=e.message;}};
  function render(s){
    state=s;const p=s.projects.projects.find(p=>p.id===s.projects.activeId);
    $('projectSelect').replaceChildren(...s.projects.projects.map(p=>{const o=document.createElement('option');o.value=p.id;o.textContent=p.title;return o;}));$('projectSelect').value=p.id;
    $('projectSummary').textContent=`${p.title} · 持续开放 · ${p.milestones.filter(m=>m.status==='completed').length}/${p.milestones.length} 阶段达标`;
    $('projectMilestones').replaceChildren(...p.milestones.map((m,i)=>{
      const el=document.createElement('article');el.className='milestone';const title=document.createElement('h3');title.textContent=`${i+1}. ${m.instruction}`;el.append(title);
      const meta=document.createElement('p');meta.textContent=`${status[m.status]} · 任务结构 v${m.criteriaVersion}${m.phaseCriteria?' · 公网验收 v'+m.phaseCriteria.version:''}${m.environment?' · '+m.environment:''}${m.synthetic?' · 合成靶场证据':''}`;el.append(meta);
      if(m.status==='queued'){const b=document.createElement('button');b.textContent='送入任务配置（不自动执行）';b.onclick=()=>{const publicMode=$('projectEnvironment').value==='public-web';const input=$(publicMode?'webGoal':'goal');input.value=m.instruction;input.dispatchEvent(new Event('input',{bubbles:true}));window.rangePanels.reveal(input);};el.append(b);}
      if(m.criteria){const d=document.createElement('details'),summary=document.createElement('summary'),pre=document.createElement('pre');summary.textContent='冻结的标准、任务绑定与证据';pre.textContent=JSON.stringify({taskId:m.taskId,stageId:m.stageId,instanceId:m.instanceId,criteria:m.criteria,globalPolicyVersion:m.globalPolicyVersion,authorization:m.authorization,phaseCriteria:m.phaseCriteria,campaignObjective:m.campaignObjective,acceptance:m.acceptance,receipts:m.receipts},null,2);d.append(summary,pre);el.append(d);}return el;
    }));
    const c=s.publicCriteria;if(c){const current=c.records.find(r=>r.projectId===p.id),pending=c.pending?.projectId===p.id?c.pending:null;const description=current?`项目验收 v${current.version} · HTTP ${current.settings.expectedStatus??'任意'} · 跨域 ${current.settings.expectedCors}`:'项目验收 v0 · 只要求所选登记步骤完成';$('criteriaSummary').textContent=c.error||description;$('chatCriteriaHint').textContent='公网新任务：'+description+'；恢复保持原任务标准。';$('criteriaDiff').textContent=pending?JSON.stringify(pending,null,2):'没有本项目待批准差异。';$('criteriaApprove').disabled=!pending||!!c.error;$('criteriaReject').disabled=!pending||!!c.error;$('criteriaAudit').textContent=JSON.stringify(c.audit.filter(x=>x.projectId===p.id),null,2);}
    const a=s.authorization;if(a){const current=a.records.find(r=>r.projectId===p.id),pending=a.pending?.projectId===p.id?a.pending:null;
    $('authorizationSummary').textContent=a.error||(!current?'尚未登记授权：公网 Web 不会派发。':`授权 v${current.version} · ${!current.grant.enabled?'已撤销':Date.now()<Date.parse(current.grant.notBefore)?'尚未生效':Date.now()>=Date.parse(current.grant.expiresAt)?'已到期':'有效'} · ${current.grant.url} · ${current.grant.notBefore} 至 ${current.grant.expiresAt}（UTC；派发时校验）`);
    $('authorizationDiff').textContent=pending?JSON.stringify(pending,null,2):'没有本项目待批准差异。';$('authorizationApprove').disabled=!pending||!!a.error;$('authorizationReject').disabled=!pending||!!a.error;$('authorizationAudit').textContent=JSON.stringify(a.audit.filter(x=>x.projectId===p.id),null,2);}
    const g=s.policy;$('globalVersion').textContent=`全项目规则 v${g.version}`;$('globalCurrent').textContent=JSON.stringify(g.rules,null,2);
    $('globalDiff').textContent=g.pending?JSON.stringify(g.pending,null,2):'没有待批准差异。';$('globalApprove').disabled=!g.pending||!!g.error;$('globalReject').disabled=!g.pending||!!g.error;
    const selected=$('globalRollbackVersion').value;$('globalRollbackVersion').replaceChildren(...(g.versions||[]).filter(v=>v.version<g.version).map(v=>{const o=document.createElement('option');o.value=v.version;o.textContent='历史 v'+v.version;return o;}));if([...$('globalRollbackVersion').options].some(o=>o.value===selected))$('globalRollbackVersion').value=selected;$('globalRollbackPropose').disabled=!!g.error||!$('globalRollbackVersion').options.length;
    $('globalAudit').textContent=JSON.stringify(g.audit,null,2);
    if(s.projects.error||s.projects.saveError||g.error)$('projectError').textContent=`保存/载入异常：${s.projects.error||s.projects.saveError||g.error}；未覆盖损坏文件。全局规则不可用时不派发工具。`;
  }
  function fillCriteria(){const c=state.publicCriteria?.records.find(r=>r.projectId===state.projects.activeId)?.settings;$('criteriaStatus').value=c?.expectedStatus??'';$('criteriaCors').value=c?.expectedCors||'any';$('criteriaReason').value='';}
  $('criteriaLoad').onclick=fillCriteria;
  $('criteriaPropose').onclick=()=>act(()=>window.desk.criteriaPropose({expectedStatus:$('criteriaStatus').value===''?null:Number($('criteriaStatus').value),expectedCors:$('criteriaCors').value},$('criteriaReason').value));
  $('criteriaApprove').onclick=()=>act(()=>window.desk.criteriaDecide(state.publicCriteria.pending.id,true));$('criteriaReject').onclick=()=>act(()=>window.desk.criteriaDecide(state.publicCriteria.pending.id,false));
  function fillAuthorization(){fillCriteria();const c=state.authorization?.records.find(r=>r.projectId===state.projects.activeId)?.grant;$('authorizationUrl').value=c?.url||'';$('authorizationStart').value=(c?.notBefore||new Date(Date.now()-60000).toISOString()).slice(0,16);$('authorizationEnd').value=(c?.expiresAt||new Date(Date.now()+86400000).toISOString()).slice(0,16);$('authorizationEnabled').checked=c?.enabled??true;$('authorizationReason').value='';}
  $('authorizationLoad').onclick=fillAuthorization;
  $('authorizationPropose').onclick=()=>act(()=>window.desk.authorizationPropose({url:$('authorizationUrl').value,notBefore:new Date($('authorizationStart').value+'Z').toISOString(),expiresAt:new Date($('authorizationEnd').value+'Z').toISOString(),enabled:$('authorizationEnabled').checked},$('authorizationReason').value));
  $('authorizationApprove').onclick=()=>act(()=>window.desk.authorizationDecide(state.authorization.pending.id,true));$('authorizationReject').onclick=()=>act(()=>window.desk.authorizationDecide(state.authorization.pending.id,false));
  function fillRules(){const r=state.policy.rules;for(const k of ['local','publicWeb','publicDiagnostics'])$('rule-'+k).checked=r[k];for(const t of ['health','metadata','proof','campaign'])$('tool-'+t).checked=r.tools.includes(t);for(const k of ['maxCalls','maxConcurrency','maxTaskMs'])$('rule-'+k).value=r[k];}
  $('chatProjects').onclick=()=>{window.rangePanels.reveal($('projectWorkspace'));};
  $('projectSelect').onchange=()=>act(async()=>{render(await window.desk.projectSelect($('projectSelect').value).then(()=>window.desk.projectState()));fillAuthorization();});
  $('projectCreate').onclick=()=>act(async()=>{await window.desk.projectCreate($('projectTitle').value);$('projectTitle').value='';render(await window.desk.projectState());fillAuthorization();});
  $('projectQueue').onclick=()=>act(async()=>{await window.desk.projectQueue($('projectInstruction').value);$('projectInstruction').value='';});
  $('globalLoad').onclick=fillRules;
  $('globalModelSuggest').onclick=()=>act(async()=>{const input={profileId:$('chatProfile').value,key:$('chatKey').value,goal:$('globalReason').value};$('chatKey').value='';$('globalModelSuggest').disabled=true;$('globalModelCancel').disabled=false;$('globalModelDiagnostic').textContent='';$('globalModelStatus').textContent='等待数据发送确认 / 模型建议；规则尚未改变';try{const result=await window.desk.globalSuggest(input);$('globalModelStatus').textContent=result.cancelled?'已取消，规则未改变':'建议已生成，请审阅下方差异并批准；尚未应用';}catch(e){$('globalModelStatus').textContent='建议失败，未应用规则；不会自动重试。';throw e;}finally{$('globalModelDiagnostic').textContent=JSON.stringify(await window.desk.globalSuggestDiagnostic().catch(()=>null),null,2);input.key='';$('globalModelSuggest').disabled=false;$('globalModelCancel').disabled=true;}});
  $('globalModelCancel').onclick=()=>act(()=>window.desk.globalSuggestCancel());
  $('globalRollbackPropose').onclick=()=>act(()=>window.desk.globalRollbackPropose(Number($('globalRollbackVersion').value),$('globalReason').value));
  $('globalPropose').onclick=()=>act(()=>{
    const rules={};for(const k of ['local','publicWeb','publicDiagnostics'])rules[k]=$('rule-'+k).checked;rules.tools=['health','metadata','proof','campaign'].filter(t=>$('tool-'+t).checked);for(const k of ['maxCalls','maxConcurrency','maxTaskMs'])rules[k]=Number($('rule-'+k).value);
    return window.desk.globalPropose(rules,$('globalReason').value);
  });
  $('globalApprove').onclick=()=>act(()=>window.desk.globalDecide(state.policy.pending.id,true));$('globalReject').onclick=()=>act(()=>window.desk.globalDecide(state.policy.pending.id,false));
  window.desk.onProjectState(render);act(async()=>{render(await window.desk.projectState());fillRules();fillAuthorization();});
})();
