(()=>{
 const el=id=>document.getElementById(id),dialog=el('roleModelDialog'),form=el('roleModelForm');let role=null,profiles=[],saving=false,opener=null,loadId=0;
 const fields={name:'roleModelName',protocol:'roleModelProtocol',model:'roleModelId',endpoint:'roleModelEndpoint',tokenParameter:'roleModelTokenParameter',maxOutputTokens:'roleModelTokens',timeoutMs:'roleModelTimeout',anthropicAuth:'roleModelAuth',apiVersion:'roleModelApiVersion',workspaceId:'roleModelWorkspace'};
 const defaults=()=>({name:role==='planner'?'规划模型':'执行模型',protocol:'openai',model:'',endpoint:'',tokenParameter:'max_tokens',maxOutputTokens:600,timeoutMs:30000,anthropicAuth:'x-api-key',apiVersion:'2023-06-01',workspaceId:''});
 const protocol=()=>{el('roleModelOpenai').hidden=el('roleModelProtocol').value!=='openai';el('roleModelAnthropic').hidden=el('roleModelProtocol').value!=='anthropic';};
 function fill(profile){const value=profile||defaults();for(const [key,id] of Object.entries(fields))el(id).value=value[key];el('roleModelKey').value='';protocol();}
 function cards(state){for(const [r,id] of [['planner',state.selectedId],['executor',state.executorId]]){const p=state.profiles.find(p=>p.id===id);el(r+'RoleModel').textContent=p?`${p.name} · ${p.model} · 点击配置 →`:'点击配置'+(r==='planner'?'规划':'执行')+'模型 →';}}
 async function open(r,button){if(dialog.open)return;const epoch=++loadId;role=r;opener=button;dialog.dataset.role=r;el('roleModelTitle').textContent=r==='planner'?'配置规划模型':'配置执行模型';el('roleModelError').textContent='';el('roleModelSave').disabled=true;dialog.showModal();
  try{const state=await window.desk.profiles();if(!dialog.open||epoch!==loadId)return;profiles=state.profiles;cards(state);el('roleModelProfile').replaceChildren();const empty=document.createElement('option');empty.value='';empty.textContent='新建配置';el('roleModelProfile').append(empty);for(const p of profiles){const o=document.createElement('option');o.value=p.id;o.textContent=p.name+' · '+p.protocol+' · '+p.model;el('roleModelProfile').append(o);}const selected=r==='planner'?el('profileSelect').value||state.selectedId:el('executorProfile').value||state.executorId;el('roleModelProfile').value=profiles.some(p=>p.id===selected)?selected:'';fill(profiles.find(p=>p.id===selected));el('roleModelSave').disabled=false;el('roleModelProfile').focus();}catch(e){if(epoch===loadId)el('roleModelError').textContent=modelError(e);}
 }
 function close(){if(saving)return;loadId++;el('roleModelKey').value='';dialog.close();opener?.focus({preventScroll:true});}
 for(const button of document.querySelectorAll('[data-model-role]'))button.addEventListener('click',()=>open(button.dataset.modelRole,button));
 el('roleModelProfile').onchange=()=>fill(profiles.find(p=>p.id===el('roleModelProfile').value));el('roleModelProtocol').onchange=protocol;
 for(const key of ['protocol','model','endpoint'])el(fields[key]).addEventListener('input',()=>el('roleModelKey').value='');
 el('roleModelCancel').onclick=close;dialog.addEventListener('cancel',event=>{event.preventDefault();close();});dialog.addEventListener('close',()=>{el('roleModelKey').value='';});
 el('roleModelPause').onclick=()=>{if(!saving)close();el('sectionEmergencyStop').click();};
 form.addEventListener('submit',async event=>{event.preventDefault();if(saving)return;saving=true;el('roleModelError').textContent='';el('roleModelSave').disabled=true;el('roleModelCancel').disabled=true;
  let key=el('roleModelKey').value;try{
   const input=Object.fromEntries(Object.entries(fields).map(([name,id])=>[name,['maxOutputTokens','timeoutMs'].includes(name)?Number(el(id).value):el(id).value.trim()]));if(el('roleModelProfile').value)input.id=el('roleModelProfile').value;
   if(!window.rangeChatRoles)throw Error('聊天入口尚未就绪，请稍后重试');const saved=await window.desk.saveRoleProfile(role,input),id=role==='planner'?saved.selectedId:saved.executorId;
   if(role==='planner'){renderProfiles(saved);el('key').value=key;}else{
    const previous=el('profileSelect').value;profileState=saved;el('profileSelect').replaceChildren();const empty=document.createElement('option');empty.value='';empty.textContent='新配置 / 未保存';el('profileSelect').append(empty);for(const p of saved.profiles){const o=document.createElement('option');o.value=p.id;o.textContent=p.name+' · '+p.protocol+' · '+p.model;el('profileSelect').append(o);}el('profileSelect').value=previous;renderExecutorProfiles(saved.profiles,id);el('executorKey').value=key;
   }
   await window.rangeChatRoles.apply(role,id,key);cards(saved);el('profileStatus').textContent=(role==='planner'?'规划':'执行')+'角色配置已保存；密钥未保存';saving=false;close();
  }catch(e){el('roleModelError').textContent=modelError(e);}finally{key='';saving=false;el('roleModelSave').disabled=false;el('roleModelCancel').disabled=false;}
 });
 window.desk.profiles().then(cards).catch(()=>{});
})();
