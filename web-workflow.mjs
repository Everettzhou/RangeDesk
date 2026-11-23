import {validateAuthorizationBinding} from './public-authorization.mjs';
import {Engine} from './MODIFIED_FILE.mjs';
import {WebDriver} from './web-rehearsal.mjs';
export class WebWorkflow {
  constructor({store,globalPolicy=null,authorizationStore=null,criteriaStore=null,activeProject=()=>null,emit=()=>{},driverFactory=x=>new WebDriver(x)}={}){this.criteriaStore=criteriaStore;this.authorizationStore=authorizationStore;this.activeProject=activeProject;this.store=store;this.globalPolicy=globalPolicy;this.emit=emit;this.driverFactory=driverFactory;this.engine=null;this.revision=0;this.lease=0;this.awaiting=false;this.used=0;this.saveError=null;}
  snapshot(){return {revision:this.revision,awaiting:this.awaiting,used:this.used,limit:10,task:this.engine?.snapshot()||null,saveError:this.saveError};}
  publish(){this.revision++;this.emit(this.snapshot());}
  busy(){return this.awaiting||this.engine?.status==='running'||this.engine?.settling;}
  makeEngine(driver,allowPublicModel=false,authorization=null,criteriaBinding=null){const engine=new Engine({allowPublicModel,criteriaBinding,authorization,authorize:this.authorizationStore?(b,url)=>this.authorizationStore.check(b,url):null,globalPolicy:this.globalPolicy,origin:driver.scope.url,driver,emit:state=>{try{if(state.taskId)this.store?.save(state);this.saveError=null;}catch{this.saveError='WEB_HISTORY_WRITE_FAILED';}this.publish();}});driver.authorize=()=>engine.checkAuthorization();return engine;}
  binding(driver){return this.authorizationStore?this.authorizationStore.bind(this.activeProject(),driver.scope.url):null;}
  attach(driver,allowPublicModel=false,authorization=null,criteriaBinding=null){this.engine=this.makeEngine(driver,allowPublicModel,authorization,criteriaBinding);}
  prepareModel(scope,objective='proof'){if(this.busy())throw Error('TASK_BUSY');if(this.used>=10)throw Error('WEB_SESSION_BUDGET');const driver=this.driverFactory(scope),authorization=this.binding(driver);return this.makeEngine(driver,true,authorization,this.criteriaStore?.freeze(authorization?.projectId||this.activeProject(),objective)||null);}
  adoptModel(engine,{resume=false}={}){if(this.busy())throw Error('TASK_BUSY');if(this.used>=10)throw Error('WEB_SESSION_BUDGET');if(!engine.allowPublicModel||engine.driver?.environment!=='public-web'||resume&&this.engine!==engine)throw Error('WEB_MODEL_BINDING_INVALID');engine.checkAuthorization();this.used++;this.engine=engine;this.publish();}
  stop(){this.lease++;this.awaiting=false;this.engine?.stop('人工停止公网任务');this.publish();return this.snapshot();}
  async start(input,approve,{resume=false}={}) {
    if(this.busy())throw Error('TASK_BUSY');if(this.used>=10)throw Error('WEB_SESSION_BUDGET');
    let driver,task,authorization,criteriaBinding;
    if(resume){if(this.engine?.executionMode==='model')throw Error('WEB_MODEL_REAUTH_REQUIRED');if(this.engine?.status!=='paused')throw Error('NO_PAUSED_TASK');driver=this.engine.driver;task=this.engine.snapshot();authorization=this.engine.authorization;criteriaBinding=this.engine.criteriaBinding;this.engine.checkAuthorization();}
    else {
      if(!input||Object.keys(input).some(k=>!['scope','goal','objective'].includes(k)))throw Error('WEB_INPUT_INVALID');
      driver=this.driverFactory(input.scope);task={target:driver.scope.url,goal:input.goal,objective:input.objective||'proof',scheduleMode:'health-first'};
      authorization=this.binding(driver);criteriaBinding=this.criteriaStore?.freeze(authorization?.projectId||this.activeProject(),task.objective)||null;
      const check=new Engine({globalPolicy:this.globalPolicy,origin:driver.scope.url,driver});check.validateInput(task);
    }
    const lease=++this.lease;this.awaiting=true;this.publish();
    let yes;
    try{yes=await approve({scope:driver.scope,task,resume,authorization,criteriaBinding});}finally{if(lease===this.lease){this.awaiting=false;this.publish();}}
    if(lease!==this.lease||yes!==true)return {accepted:false};
    if(this.authorizationStore)this.authorizationStore.check(authorization,driver.scope.url);
    this.used++;
    if(!resume)this.attach(driver,false,authorization,criteriaBinding);
    this.pending=(resume?this.engine.resume():this.engine.run(task)).catch(()=>{this.engine.stop('公网执行失败');}).finally(()=>this.publish());
    return {accepted:true};
  }
  restore(record){if(this.busy())throw Error('TASK_BUSY');if(record?.environment!=='public-web'||record.synthetic!==false)throw Error('CHECKPOINT_ENVIRONMENT_MISMATCH');const driver=this.driverFactory({url:record.publicScope?.url,resolver:record.publicScope?.resolver,proxyPort:record.publicScope?.proxyPort});const model=record.executionMode==='model';if(this.authorizationStore&&!record.authorization)throw Error('WEB_AUTH_LEGACY_CHECKPOINT');const authorization=this.authorizationStore?validateAuthorizationBinding(record.authorization,driver.scope.url):null;if(authorization)this.authorizationStore.ready(authorization.projectId);const criteriaBinding=this.criteriaStore?this.criteriaStore.restore(record,authorization?.projectId):record.criteriaBinding||null;if(criteriaBinding)record={...record,criteriaBinding,criteriaSchemaVersion:1};const candidate=new Engine({globalPolicy:this.globalPolicy,allowPublicModel:model,origin:driver.scope.url,driver});candidate.restore(record);this.attach(driver,model,authorization,criteriaBinding);this.engine.restore(record);return this.snapshot();}
  request(patch){if(this.busy()||!this.engine)throw Error('PAUSE_BEFORE_POLICY_CHANGE');if(patch?.concurrency&&patch.concurrency!==1)throw Error('WEB_SERIAL_REQUIRED');this.engine.requestPolicy(patch);return this.snapshot();}
  approve(id,yes){if(this.awaiting||!this.engine)throw Error('TASK_BUSY');this.engine.approve(id,yes);return this.snapshot();}
  clear(){if(this.busy())throw Error('TASK_BUSY');this.lease++;this.engine=null;this.publish();return this.snapshot();}
}
