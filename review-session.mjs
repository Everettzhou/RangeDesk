import {randomUUID} from 'node:crypto';
export class ReviewSession {
  constructor(){this.limit=5;this.budgetPending=null;this.budgetAudit=[];this.calls=0;this.controller=null;this.requests=[];}
  get busy(){return this.controller!==null;}
  cancel(){this.controller?.abort();}
  snapshot(){const rows=structuredClone(this.requests);return {limit:this.limit,budgetPending:structuredClone(this.budgetPending),budgetAudit:structuredClone(this.budgetAudit),used:this.calls,remaining:Math.max(0,this.limit-this.calls),busy:this.busy,requests:rows,reportedInputTokens:rows.reduce((n,r)=>n+(r.inputTokens ?? 0),0),reportedOutputTokens:rows.reduce((n,r)=>n+(r.outputTokens ?? 0),0),unknownUsageCalls:rows.filter(r=>r.inputTokens===null||r.outputTokens===null).length,cost:null};}
  proposeBudget(limit){if(!Number.isInteger(limit)||limit<=this.limit||limit>20||this.budgetAudit.length>=100)throw Error('MODEL_BUDGET_INVALID');this.budgetPending={id:randomUUID(),before:this.limit,after:limit,expires:Date.now()+120000};return this.snapshot();}
  decideBudget(id,yes){if(typeof yes!=='boolean')throw Error('BOOLEAN_APPROVAL_REQUIRED');const p=this.budgetPending;if(!p||p.id!==id||p.before!==this.limit||p.expires<=Date.now())throw Error('MODEL_BUDGET_STALE');this.budgetAudit.push({...p,approved:yes,used:this.calls,at:new Date().toISOString()});if(yes)this.limit=p.after;this.budgetPending=null;return this.snapshot();}
  async run({approve,invoke,isCurrent=()=>true,kind='other'}) {
    if(this.busy)throw Error('MODEL_BUSY');if(this.calls>=this.limit)throw Error('MODEL_SESSION_BUDGET_5');
    if(!['goal','planner','executor','connection','review','other'].includes(kind))throw Error('MODEL_KIND_INVALID');
    const controller=new AbortController();this.controller=controller;let row,finished=false;
    try {
      if(!await approve())return '已取消发送';
      if(controller.signal.aborted||!isCurrent())throw Error('MODEL_CANCELLED');
      this.calls++;row={sequence:this.calls,kind,status:'in-flight',startedAt:new Date().toISOString(),durationMs:null,inputTokens:null,outputTokens:null};this.requests.push(row);const started=Date.now();
      try{
        const answer=await invoke(controller.signal,usage=>{if(finished||!usage)return;for(const key of ['inputTokens','outputTokens'])row[key]=Number.isSafeInteger(usage[key])&&usage[key]>=0?usage[key]:null;});
        if(controller.signal.aborted||!isCurrent())throw Error('MODEL_CANCELLED');
        row.status='succeeded';return answer;
      }catch(e){row.status=controller.signal.aborted||e.message==='MODEL_CANCELLED'?'cancelled':'failed';throw e;}
      finally{finished=true;row.durationMs=Math.max(0,Date.now()-started);}
    } finally {finished=true;if(this.controller===controller)this.controller=null;}
  }
}
