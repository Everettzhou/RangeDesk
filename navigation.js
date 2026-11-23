(() => {
  const main=document.querySelector('main'),nav=document.querySelector('aside nav');
  const buttons=[...nav.querySelectorAll('button[data-section]')];
  const names={workspace:'演练工作台',collaboration:'双角色协作',evidence:'证据与审批'};
  const descriptions={workspace:'对话、演练配置与任务执行。切换板块不会重启或停止任务。',collaboration:'模型配置、目标解析、规划与执行角色协作。',evidence:'工具回执、验收结果、项目权限与审批记录。'};
  const panels={},positions=new Map();let current=null;
  const shell=document.createElement('header');shell.className='section-shell';
  const identity=document.createElement('div'),eyebrow=document.createElement('p'),title=document.createElement('h1'),description=document.createElement('p');
  eyebrow.className='eyebrow';eyebrow.textContent='RANGEDESK / WORKSPACE';title.id='sectionTitle';description.id='sectionDescription';description.className='muted';identity.append(eyebrow,title,description);
  const controls=document.createElement('div'),stop=document.createElement('button'),status=document.createElement('span');controls.className='section-controls';stop.id='sectionEmergencyStop';stop.type='button';stop.className='danger';stop.textContent='■ 强制暂停';status.id='sectionStopStatus';status.setAttribute('role','status');controls.append(stop,status);shell.append(identity,controls);main.prepend(shell);
  for(const [key,name] of Object.entries(names)){
    const panel=document.createElement('section');panel.id='panel-'+key;panel.className='workspace-panel';panel.dataset.panel=key;panel.setAttribute('role','region');panel.setAttribute('aria-label',name);panel.tabIndex=-1;panel.hidden=true;panel.inert=true;main.append(panel);panels[key]=panel;
    const button=buttons.find(b=>b.dataset.section===key);button?.setAttribute('aria-controls',panel.id);
  }
  function move(selector,key){const node=document.querySelector(selector);if(node)panels[key].append(node);}
  move('#chatWorkspace','workspace');move('#advancedWorkbench','workspace');
  for(const selector of ['details.model','section.goal-mapping','section.planner','section.timeline'])move(selector,'collaboration');
  for(const selector of ['#projectWorkspace','section.acceptance','section.execution','section.policy','details.history'])move(selector,'evidence');
  const emptyColumns=document.querySelector('#advancedWorkbench > .columns');if(emptyColumns&&!emptyColumns.children.length)emptyColumns.remove();
  // Errors and the emergency control remain available regardless of the active panel.
  const error=document.getElementById('error');if(error)main.append(error);
  const advanced=document.getElementById('advancedWorkbench');advanced.querySelector(':scope > summary').textContent='高级演练工具：本地任务、公网测试与调度';
  function shortcut(key,label,selector){const b=document.createElement('button');b.type='button';b.className='panel-shortcut';b.textContent=label;b.addEventListener('click',()=>reveal(document.querySelector(selector)));panels[key].prepend(b);}
  shortcut('collaboration','配置本次演练目标 →','#goal');shortcut('evidence','选择建议模型 / 填写本次密钥 →','#chatProfile');
  function show(key,{focus=true,reset=false}={}){
    if(!panels[key])return false;
    if(current!==key){if(current)positions.set(current,window.scrollY);for(const [name,panel] of Object.entries(panels)){panel.hidden=name!==key;panel.inert=name!==key;}current=key;main.dataset.activePanel=key;}
    for(const b of buttons){const selected=b.dataset.section===key;b.classList.toggle('selected',selected);if(selected)b.setAttribute('aria-current','page');else b.removeAttribute('aria-current');}
    title.textContent=names[key];description.textContent=descriptions[key];
    window.scrollTo({top:reset?0:positions.get(key)||0,left:0,behavior:'instant'});
    if(focus)panels[key].focus({preventScroll:true});
    return true;
  }
  function reveal(target){
    if(!target)return false;const panel=target.closest('.workspace-panel');if(!panel)return false;show(panel.dataset.panel,{focus:false});
    for(let node=target;node&&node!==panel;node=node.parentElement)if(node.matches('details'))node.open=true;
    if(!target.matches('input,select,textarea,button,a,[tabindex]'))target.tabIndex=-1;
    target.focus({preventScroll:true});target.scrollIntoView({block:'start',behavior:'instant'});return true;
  }
  nav.addEventListener('click',event=>{const b=event.target.closest('button[data-section]');if(b&&nav.contains(b))show(b.dataset.section);});
  document.querySelector('.chat-sidebar')?.addEventListener('click',event=>{if(event.target.closest('button'))show('workspace',{focus:false});});
  stop.addEventListener('click',async()=>{
    status.textContent='正在请求强制暂停…';
    const methods=['stop','webStop','campaignStop','chatTaskStop','cancelReview','chatStop','cancelPublic','globalSuggestCancel'];
    const results=await Promise.allSettled(methods.map(method=>Promise.resolve().then(()=>window.desk[method]())));
    const failures=results.filter(r=>r.status==='rejected').length;status.textContent=failures?`暂停请求有 ${failures} 项未确认，请查看任务状态。`:'已发送强制暂停；已发生的网络效果不会撤销。';
  });
  window.rangePanels=Object.freeze({show,reveal});
  show('workspace',{focus:false,reset:true});
})();
