let publicState={revision:-1,busy:false,current:null};
const publicMessages={PUBLIC_PROXY_INVALID:'本机代理端口应为 1–65535 的整数',PUBLIC_PROXY_CONNECT_FAILED:'本机代理未建立目标隧道',PUBLIC_TARGET_INVALID:'请填写单个公网域名或 HTTPS 根地址，不带路径、查询参数、凭据或其他端口',PUBLIC_DNS_ADDRESS_REJECTED:'DNS 返回为空、过多或包含特殊用途地址，本次未发出 HTTPS 请求',PUBLIC_DNS_FAILED:'系统 DNS 查询失败，可核对网络或选择加密 DNS',PUBLIC_DOH_FAILED:'加密 DNS 服务请求失败',PUBLIC_DOH_RESPONSE_INVALID:'加密 DNS 返回异常或无此域名',PUBLIC_TIMEOUT:'检查超过 15 秒，已停止',PUBLIC_CANCELLED:'检查已取消',PUBLIC_TLS_FAILED:'TLS 证书或连接验证失败',PUBLIC_TLS_UNVERIFIED:'TLS 证书未通过验证',PUBLIC_PEER_MISMATCH:'实际连接地址与本次选定地址不一致',PUBLIC_HEADERS_TOO_LARGE:'响应头超过读取上限',PUBLIC_CONNECTION_FAILED:'公网连接失败，请核对域名和网络',PUBLIC_BUSY:'已有公网检查在进行',PUBLIC_SESSION_BUDGET:'本次应用会话的 10 次公网检查已用完',PUBLIC_HISTORY_WRITE_FAILED:'公网记录写入失败，可导出当前报告',PUBLIC_HISTORY_INVALID:'公网历史文件格式异常，原文件已保留',PUBLIC_REPORT_NOT_READY:'请等待检查结束后再导出'};
function publicErrorText(e){const code=(typeof e==='string'?e:e.message).match(/PUBLIC_[A-Z_]+/)?.[0];return (publicMessages[code] || (typeof e==='string'?e:e.message))+(code?' ['+code+']':'');}
function renderPublic(s){
 if(s.revision<publicState.revision)return;publicState=s;const c=s.current;
 const labels={'awaiting-confirmation':'等待外发确认',resolving:'正在解析 DNS',connecting:'正在检查 HTTPS',completed:'公网诊断已完成',failed:'公网诊断失败',cancelled:'公网诊断已停止',declined:'已取消外发'};
 $('publicStatus').textContent=labels[c?.status] || '尚未开始';$('publicBudget').textContent=`本会话已确认 ${s.used}/${s.limit} · 剩余 ${s.remaining} 次`;
 $('runPublic').disabled=s.busy||s.remaining<=0;$('cancelPublic').disabled=!s.busy;$('exportPublic').disabled=s.busy||!c;
 $('publicError').textContent=s.saveError?publicErrorText(s.saveError):c?.errorCode?publicErrorText(c.errorCode):'';
 $('publicConclusion').textContent=c?.status==='completed'?`已收到 ${c.target.hostname} 的 HTTP ${c.observation.statusCode} 响应，TLS 校验通过。${c.observation.redirect?'重定向未跟随。':c.observation.httpOk?'':'该状态码不表示服务正常。'}这是连接观察，不是整站安全结论。`:'';
 $('publicReport').textContent=c?JSON.stringify(c,null,2):'尚无公网观察';
}
action('runPublic',async()=>{try{renderPublic(await window.desk.runPublic({target:$('publicTarget').value,resolver:$('publicResolver').value,proxyPort:$('publicProxyPort').value?Number($('publicProxyPort').value):null}));}catch(e){$('publicError').textContent=publicErrorText(e);}});
action('cancelPublic',()=>window.desk.cancelPublic());
action('exportPublic',async()=>{try{const path=await window.desk.exportPublic();if(path)$('publicError').textContent='公网报告已导出：'+path;}catch(e){$('publicError').textContent=publicErrorText(e);}});
action('refreshPublicHistory',async()=>{try{$('publicHistory').textContent=JSON.stringify(await window.desk.publicHistory(),null,2);}catch(e){$('publicError').textContent=publicErrorText(e);}});
for(const field of ['publicTarget','publicResolver','publicProxyPort'])$(field).addEventListener('input',()=>{window.desk.cancelPublic().catch(e=>{$('publicError').textContent=publicErrorText(e);});});
window.desk.onPublicState(renderPublic);window.desk.publicState().then(renderPublic).catch(e=>{$('publicError').textContent=publicErrorText(e);});
