const PARAMETERS=['max_tokens','max_completion_tokens'];
export function validateModelConfig(config,{requireKey=true}={}) {
  if(!config||!['openai','anthropic'].includes(config.protocol)||typeof config.model!=='string'||!config.model.trim()||config.model.length>200)throw Error('MODEL_CONFIG_REQUIRED');
  let url;try{url=new URL(config.endpoint);}catch{throw Error('HTTPS_ENDPOINT_REQUIRED');}
  if(typeof config.endpoint!=='string'||config.endpoint.length>2048||url.protocol!=='https:'||url.username||url.password||url.search||url.hash)throw Error('HTTPS_ENDPOINT_REQUIRED');
  if(requireKey&&(typeof config.key!=='string'||!config.key.trim()||config.key.length>8192||/[\r\n]/.test(config.key)))throw Error('MODEL_CONFIG_REQUIRED');
  const tokenParameter=config.tokenParameter ?? 'max_tokens';
  const maxOutputTokens=config.maxOutputTokens ?? 600;
  const timeoutMs=config.timeoutMs ?? 30000;
  const anthropicAuth=config.anthropicAuth ?? 'x-api-key';
  const apiVersion=config.apiVersion ?? '2023-06-01';
  const workspaceId=config.workspaceId ?? '';
  if(!PARAMETERS.includes(tokenParameter)||!Number.isInteger(maxOutputTokens)||maxOutputTokens<64||maxOutputTokens>4096||!Number.isInteger(timeoutMs)||timeoutMs<1000||timeoutMs>60000)throw Error('MODEL_PARAMETER_INVALID');
  if(!['x-api-key','bearer'].includes(anthropicAuth)||typeof apiVersion!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(apiVersion)||typeof workspaceId!=='string'||workspaceId.length>200||!/^[-a-zA-Z0-9_]*$/.test(workspaceId))throw Error('MODEL_PARAMETER_INVALID');
  return {protocol:config.protocol,endpoint:url.href,model:config.model.trim(),tokenParameter,maxOutputTokens,timeoutMs,anthropicAuth,apiVersion,workspaceId};
}
