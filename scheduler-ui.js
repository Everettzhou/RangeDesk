function renderScheduler(s){
  if(!s.scheduler||!s.budget)return;
  const busy=s.status==='running'||s.active>0||s.settling;
  $('scheduleMode').disabled=!!busy;$('requestParallel').disabled=!!busy||!!s.pending;
  const proposal=s.policySuggestion;
  $('suggestPolicy').disabled=!!busy||!!s.pending||!proposal||!!proposal.blocked.length||!Object.keys(proposal.patch).length;
  $('policySuggestion').textContent=proposal?[...proposal.reasons,...proposal.blocked].join('；'):'';
  $('scheduleStatus').textContent=`${s.scheduler.label} · 当前并发 ${s.active}/${s.policy.concurrency}`;
  const labels={ready:'就绪',blocked:'等待依赖',running:'执行中',passed:'通过',failed:'失败',cancelled:'已取消'};
  $('scheduleNodes').replaceChildren();for(const n of s.scheduler.nodes){const li=document.createElement('li');li.textContent=`${n.tool} · ${labels[n.state] || n.state} · 前置：${n.dependencies.join(' + ') || '无'}${n.receiptId?' · 回执 '+n.receiptId:''}`;$('scheduleNodes').append(li);}
  const b=s.budget,m=s.modelBudget;
  $('toolBudget').textContent=`已用 ${b.toolCalls.used}/${b.toolCalls.limit} · 剩余 ${b.toolCalls.remaining} · 尚待派发 ${b.toolCalls.needed}${b.toolCalls.canFinish?'':' · 余额不足以覆盖剩余检查'}`;
  $('timeBudget').textContent=`已用 ${(b.time.usedMs/1000).toFixed(1)} 秒 / ${(b.time.limitMs/1000).toFixed(1)} 秒 · 剩余 ${(b.time.remainingMs/1000).toFixed(1)} 秒`;
  $('modelBudget').textContent=m?`已发送 ${m.used}/${m.limit} · 剩余 ${m.remaining}${m.busy?' · 请求/确认处理中':''}`:'未载入';
  $('tokenBudget').textContent=m?`已知输入 ${m.reportedInputTokens} / 输出 ${m.reportedOutputTokens} · ${m.unknownUsageCalls} 次用量不完整 · 费用未知`:'未载入';
  $('modelLedger').textContent=m?JSON.stringify(m.requests,null,2):'[]';
}
action('requestParallel',()=>window.desk.request({concurrency:2}));
action('suggestPolicy',()=>window.desk.suggestPolicy());
$('scheduleMode').addEventListener('change',()=>{$('error').hidden=true;});
let budgetPolling=false;
async function refreshBudget(){if(budgetPolling)return;budgetPolling=true;try{renderScheduler(await window.desk.state());}catch(e){showError(e.message);}finally{budgetPolling=false;}}
refreshBudget();setInterval(refreshBudget,500);
