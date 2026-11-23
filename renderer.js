const $=id=>document.getElementById(id);let state;
const names={idle:'就绪',running:'执行中',paused:'已暂停',completed:'已完成'};
function render(s){state=s;$('status').textContent=names[s.status]||s.status;$('stateText').textContent=names[s.status]||s.status;
  $('calls').textContent=`${s.calls} / ${s.policy.maxCalls}`;$('active').textContent=`${s.active} / ${s.policy.concurrency}`;$('version').textContent=`v${s.version}`;
  $('timeout').textContent=`${s.policy.timeoutMs/1000} 秒`;
  const busy=s.status==='running'||s.active>0||s.settling;$('resume').disabled=busy||s.status!=='paused'||!!s.pending;$('objective').disabled=busy;$('restoreHistory').disabled=busy;$('requestBudget').disabled=busy||!!s.pending;$('run').disabled=busy;$('stop').disabled=s.status!=='running';$('target').disabled=busy;$('goal').disabled=busy;
  $('request').disabled=busy||s.policy.concurrency===2||!!s.pending;
  $('approval').hidden=!s.pending;
  if(s.pending)$('diff').textContent=JSON.stringify({source:s.pending.source,reason:s.pending.reason,before:s.pending.before,after:s.pending.after},null,2);
  if(s.events.length){$('events').replaceChildren();for(const event of s.events){const div=document.createElement('div');div.className='event '+event.kind;const time=document.createElement('time');time.textContent=event.time.slice(11,19)+' UTC · '+event.kind;div.append(time,document.createTextNode(event.message));if(event.result){const pre=document.createElement('pre');pre.textContent=JSON.stringify(event.result);div.append(pre);}$('events').append(div);}$('events').scrollTop=$('events').scrollHeight;}
  if(s.saveError)showError(s.saveError);
  if(typeof refreshPlanButtons==='function')refreshPlanButtons();
  if(typeof renderExecution==='function')renderExecution(s);
  if(typeof refreshGoalControls==='function')refreshGoalControls();
  if(typeof renderAcceptance==='function')renderAcceptance(s);
  if(typeof renderScheduler==='function')renderScheduler(s);
}
function showError(message){const tips={SCHEDULE_APPROVAL_REQUIRED:'并行路径需要先申请并批准并发 2；新任务需重新批准',SCHEDULE_PLAN_ORDER_REQUIRED:'已采纳计划保持原顺序，请使用默认流程选择其他路径',SCHEDULE_INVALID:'请选择有效调度路径',NO_POLICY_SUGGESTION:'当前没有需要申请的策略调整',POLICY_HARD_LIMIT_REACHED:'剩余检查需求超过硬上限，策略建议未提交',RESOLVE_PENDING_APPROVAL:'请先批准或拒绝待处理的策略申请'};for(const [code,tip] of Object.entries(tips))if(message.includes(code)){message=tip+' ['+code+']';break;}$('error').hidden=false;$('error').textContent=message;}
function action(id,fn){$(id).onclick=async()=>{try{$('error').hidden=true;await fn();}catch(e){showError(e.message);}};}
action('run',async()=>{if($('target').value.trim()!=='localhost')throw Error('当前版本仅支持内置 localhost 靶场。');if(!$('goal').value.trim())throw Error('请填写终点说明');await window.desk.run({target:$('target').value.trim(),goal:$('goal').value.trim(),objective:$('objective').value,scheduleMode:$('scheduleMode').value});});
action('resume',async()=>{if(state.executionMode==='model'){try{await window.desk.resumeExecutor(executorAuth(true));}finally{$('executorKey').value='';}}else await window.desk.resume();});
action('requestBudget',()=>window.desk.request({maxCalls:Number($('maxCalls').value),timeoutMs:Number($('timeoutMs').value)}));
action('stop',()=>window.desk.stop());
action('request',()=>window.desk.request({concurrency:2}));
action('approve',()=>window.desk.approve(state.pending.id,true));
action('reject',()=>window.desk.approve(state.pending.id,false));
action('export',async()=>{const path=await window.desk.export();if(path){$('modelResult').textContent='记录已导出：'+path;}});
window.desk.onState(render);window.desk.state().then(s=>{render(s);if(s.previous)$('history').textContent=JSON.stringify(s.previous,null,2);}).catch(e=>showError(e.message));

action('cancelReview',()=>window.desk.cancelReview());
async function refreshHistory(){
  const items=await window.desk.history();$('historySelect').replaceChildren();
  for(const item of items){const option=document.createElement('option');option.value=item.taskId;option.textContent=`${item.time} · ${names[item.status]||item.status} · ${item.goal}`;$('historySelect').append(option);}
}
action('refreshHistory',refreshHistory);
action('loadHistory',async()=>{$('history').textContent=JSON.stringify(await window.desk.readHistory($('historySelect').value),null,2);});
action('restoreHistory',async()=>{
  const s=await window.desk.restore($('historySelect').value);render(s);$('target').value=s.target;$('goal').value=s.goal;$('objective').value=s.objective;$('scheduleMode').value=s.scheduleMode==='plan'?'auto':s.scheduleMode || 'auto';
  $('history').textContent=JSON.stringify(s,null,2);
});
refreshHistory().catch(e=>showError(e.message));
