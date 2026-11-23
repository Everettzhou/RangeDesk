let modelsBusy=false;
let profileState={profiles:[],selectedId:null};
const modelFields=['profileSelect','profileName','protocol','endpoint','model','tokenParameter','maxOutputTokens','modelTimeout','anthropicAuth','apiVersion','workspaceId','key','saveProfile','newProfile','deleteProfile'];
function protocolUI(){$('anthropicFields').hidden=$('protocol').value!=='anthropic';$('tokenField').hidden=$('protocol').value!=='openai';}
function modelConfig(){return {protocol:$('protocol').value,endpoint:$('endpoint').value.trim(),model:$('model').value.trim(),key:$('key').value,
  tokenParameter:$('tokenParameter').value,maxOutputTokens:Number($('maxOutputTokens').value),timeoutMs:Number($('modelTimeout').value),anthropicAuth:$('anthropicAuth').value,apiVersion:$('apiVersion').value.trim(),workspaceId:$('workspaceId').value.trim()};}
function fillProfile(profile){
  const p=profile || {name:'',protocol:'openai',endpoint:'',model:'',tokenParameter:'max_completion_tokens',maxOutputTokens:600,timeoutMs:30000,anthropicAuth:'x-api-key',apiVersion:'2023-06-01',workspaceId:''};
  for(const name of ['protocol','endpoint','model','tokenParameter','maxOutputTokens','anthropicAuth','apiVersion','workspaceId'])$(name).value=p[name];
  $('profileName').value=p.name;$('modelTimeout').value=p.timeoutMs;$('key').value='';protocolUI();
  $('profileStatus').textContent=profile?`已载入：${profile.name}（不含密钥）`:'新建配置：尚未保存';
  $('connectionResult').textContent='当前配置尚未测试';
}
function renderProfiles(s){profileState=s;$('profileSelect').replaceChildren();
  const empty=document.createElement('option');empty.value='';empty.textContent='新配置 / 未保存';$('profileSelect').append(empty);
  for(const p of s.profiles){const o=document.createElement('option');o.value=p.id;o.textContent=`${p.name} · ${p.protocol} · ${p.model}`;$('profileSelect').append(o);}
  if(typeof renderExecutorProfiles==='function')renderExecutorProfiles(s.profiles);
  $('profileSelect').value=s.selectedId || '';fillProfile(s.profiles.find(p=>p.id===s.selectedId));
}
function modelBusy(busy){modelsBusy=busy;const locked=busy||(state?.status==='running'&&state?.executionMode==='model');for(const id of modelFields)$(id).disabled=locked;$('review').disabled=locked;$('testConnection').disabled=locked;$('cancelReview').disabled=!busy;if(typeof refreshPlanButtons==='function')refreshPlanButtons();if(typeof refreshGoalControls==='function')refreshGoalControls();}
const modelMessages={MODEL_ROLE_CONFIG_BUSY:'任务或模型请求正在运行，请先暂停再保存角色配置',MODEL_ROLE_INVALID:'无效的模型角色',GOAL_CONFIRM_REQUIRED:'自然语言终点尚未确认，或任务输入已变化',GOAL_MAPPING_STALE:'候选终点已失效或超过两分钟，请重新解析',GOAL_MAPPING_INVALID:'模型返回的终点映射格式不符合要求',GOAL_MAPPING_INVALID_JSON:'模型没有返回有效 JSON',GOAL_OBJECTIVE_INVALID:'模型建议不在现有验收目录中',GOAL_HISTORY_INVALID:'终点记录损坏，程序未覆盖文件',EXECUTOR_REAUTH_REQUIRED:'请为暂停的模型任务重新选择执行模型、填写密钥并确认继续',EXECUTOR_BUSY:'执行角色正在运行或等待确认',EXECUTOR_PROFILE_REQUIRED:'请选择已保存的执行模型配置',EXECUTOR_DECISION_INVALID:'执行模型返回格式或任务标识不匹配',EXECUTOR_STEP_MISMATCH:'执行模型提议与当前已采纳步骤不匹配',EXECUTOR_INVALID_JSON:'执行模型未返回有效 JSON',PLAN_STALE:'计划已过期或输入已变更，请重新生成',PLAN_INVALID_JSON:'模型没有返回有效的计划 JSON',PLAN_SCHEMA_INVALID:'模型计划字段或完成标准不符合要求',PLAN_STEPS_INVALID:'模型计划含未知、重复、缺失工具或额外参数',PLAN_DEPENDENCY_INVALID:'标记验证必须位于前置检查之后',PLAN_TOO_LARGE:'模型计划超过长度上限',PLAN_HISTORY_INVALID:'计划记录损坏，程序未覆盖文件',MODEL_CANCELLED:'请求已取消',MODEL_TIMEOUT:'请求超时，请检查网络或调整超时',MODEL_NETWORK_ERROR:'网络请求失败，请检查地址、代理和 TLS',MODEL_INVALID_JSON:'服务返回的内容不是有效 JSON',MODEL_OUTPUT_TRUNCATED:'供应商报告输出达到上限，未将截断内容作为有效结果；请检查输出预算',MODEL_NON_TEXT_RESPONSE:'响应只有非文本内容，未作为回答或成功结果',EMPTY_MODEL_RESPONSE:'响应没有可用文本，请检查模型、协议和输出预算',MODEL_RESPONSE_TOO_LARGE:'响应超过 200 KB',MODEL_INPUT_TOO_LARGE:'证据超过请求长度上限',MODEL_SESSION_BUDGET_5:'本应用会话的 5 次模型请求预算已用完',MODEL_CONFIG_REQUIRED:'请填写正确的模型和密钥',HTTPS_ENDPOINT_REQUIRED:'请填写无凭据、查询参数和片段的完整 HTTPS 地址',MODEL_PARAMETER_INVALID:'请检查 Token 字段、输出上限、超时与 Anthropic 参数',PROFILE_FILE_INVALID:'配置文件损坏；请先备份文件再修复，程序没有覆盖原文件',PROFILE_LIMIT_24:'最多保存 24 份配置'};
function modelError(error){const code=error.message.match(/GOAL_[A-Z_0-9]+|EXECUTOR_[A-Z_0-9]+|PLAN_[A-Z_0-9]+|MODEL_HTTP_\d{3}|MODEL_[A-Z_0-9]+|PROFILE_[A-Z_0-9]+|EMPTY_MODEL_RESPONSE|HTTPS_ENDPOINT_REQUIRED/)?.[0];
  const status=Number(code?.replace('MODEL_HTTP_',''));
  const http={400:'参数不被服务接受，请检查协议、模型 ID 和 Token 字段',401:'身份认证失败，请检查 API 密钥',403:'服务拒绝访问，请检查账号权限',404:'地址、模型或工作区未找到',429:'服务限流或额度不足，请到供应商处确认'};
  return `${http[status]||modelMessages[code]||(status>=500?'供应商服务异常，请稍后重试':error.message)}${code?' ['+code+']':''}`;
}
action('saveProfile',async()=>{const {key,...config}=modelConfig();const input={...config,name:$('profileName').value};if($('profileSelect').value)input.id=$('profileSelect').value;renderProfiles(await window.desk.saveProfile(input));$('profileStatus').textContent='配置已保存；密钥未保存';});
action('newProfile',()=>{$('profileSelect').value='';fillProfile(null);});
action('deleteProfile',async()=>{if(!$('profileSelect').value)throw Error('请先选择已保存的配置');renderProfiles(await window.desk.removeProfile($('profileSelect').value));});
$('profileSelect').onchange=async()=>{try{$('key').value='';if(!$('profileSelect').value){fillProfile(null);return;}renderProfiles(await window.desk.selectProfile($('profileSelect').value));}catch(e){showError(modelError(e));}};
for(const name of ['protocol','endpoint','model','tokenParameter','maxOutputTokens','modelTimeout','anthropicAuth','apiVersion','workspaceId']){
  $(name).addEventListener('input',()=>{$('key').value='';$('connectionResult').textContent='配置已变更，请重新测试';});
}
$('protocol').addEventListener('change',protocolUI);
async function callModel(connection){const config=modelConfig();modelBusy(true);if(connection)$('connectionResult').textContent='等待确认或连接结果…';
  try {
    const result=await (connection?window.desk.testConnection(config):window.desk.review(config));
    if(connection){$('connectionResult').textContent=typeof result==='string'?result:`连接成功 · ${result.latencyMs} ms · 回执${result.markerMatched?'匹配':'未匹配（已收到有效文本响应）'}\nToken 用量：输入 ${result.usage.inputTokens ?? '未返回'} / 输出 ${result.usage.outputTokens ?? '未返回'}`;}
    else $('modelResult').textContent=result;
  }catch(e){if(connection)$('connectionResult').textContent=modelError(e);throw Error(modelError(e));}
  finally{modelBusy(false);$('key').value='';}
}
action('review',()=>callModel(false));
action('testConnection',()=>callModel(true));
window.desk.profiles().then(renderProfiles).catch(e=>showError(modelError(e)));
