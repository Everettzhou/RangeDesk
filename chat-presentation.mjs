// Presentation only: a model statement never becomes tool evidence or permission.
const roleNames={user:'你',assistant:'咨询模型',planner:'规划角色',executor:'执行角色',reviewer:'独立审查',tool:'工具结果',control:'控制层'};
const labels={decision:'计划与决策记录（非工具证据）',review:'审查意见（非放行凭据）',evidence:'工具证据（不代表验收成功）',control:'控制记录',record:'历史记录（类型未标注）'};
const text=value=>typeof value==='string'?value:'';
const json=value=>JSON.stringify(value,null,2).slice(0,12000);
export function taskEventPresentation(e){
  const role=['planner','plan'].includes(e.kind)?'planner':['executor','agent'].includes(e.kind)?'executor':['review','reviewer'].includes(e.kind)?'reviewer':['receipt','evidence'].includes(e.kind)?'tool':'control';
  const decision=e.decision??e.plan;
  const evidence=e.receipt??e.result;
  const summary=text(e.decision?.reason)||text(e.decision?.summary)||text(e.plan?.summary);
  return {role,...(summary?{summary}:{}),...(decision?{decisionDetails:json(decision)}:{}),
    ...(evidence?{details:json(evidence),detailsKind:'evidence'}:{})};
}
export function presentChatMessage(m){
  const sections=[];
  if(text(m.summary))sections.push({key:'summary',kind:'summary',label:'决策摘要（非内部思维链）',text:m.summary});
  if(text(m.decisionDetails))sections.push({key:'decisionDetails',kind:'decision',label:labels.decision,text:m.decisionDetails});
  if(text(m.details)){
    // Legacy rows have no detailsKind. Infer only from known producer roles,
    // not from model text claiming to be a successful tool result.
    const inferred={planner:'decision',executor:'decision',reviewer:'review',tool:'evidence',control:'control'}[m.role]||'record';
    const kind=Object.hasOwn(labels,m.detailsKind)?m.detailsKind:inferred;
    sections.push({key:'details',kind,label:labels[kind],text:m.details});
  }
  return {roleLabel:roleNames[m.role]||'历史角色',statusLabel:m.channel==='task'&&m.status==='complete'?'消息已记录':null,sections};
}
