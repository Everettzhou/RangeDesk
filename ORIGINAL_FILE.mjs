import { randomUUID } from 'node:crypto';
export const HARD_CONCURRENCY = 2;
const TOOLS = Object.freeze({health: '/health', metadata: '/metadata', proof: '/proof'});
export class Engine {
  constructor({origin, token, emit = () => {}}) {
    const u = new URL(origin);
    if (u.hostname !== '127.0.0.1' || u.protocol !== 'http:' || u.pathname !== '/' || u.username || u.password || u.search || u.hash) throw Error('LAB_ORIGIN_REQUIRED');
    this.origin = u.origin; this.token = token; this.emit = emit;
    this.policy = {concurrency: 1, maxCalls: 8, timeoutMs: 15000};
    this.status = 'idle'; this.events = []; this.calls = 0; this.active = 0;
    this.controllers = new Set(); this.pending = null; this.version = 1; this.epoch = 0;
  }
  record(kind, message, extra = {}) {
    const event = {time: new Date().toISOString(), kind, message, ...extra};
    this.events.push(event); this.emit(this.snapshot()); return event;
  }
  snapshot() {return {status:this.status, policy:{...this.policy}, version:this.version,
    calls:this.calls, active:this.active, pending:this.pending ? structuredClone(this.pending) : null,
    events:structuredClone(this.events), target:this.target || 'localhost', goal:this.goal || '', mode:'固定靶场脚本；非自主模型入侵'};}
  requestPolicy(patch) {
    if (this.status === 'running') throw Error('PAUSE_BEFORE_POLICY_CHANGE');
    if (!patch || !Object.keys(patch).length || Object.keys(patch).some(k => !Object.hasOwn(this.policy,k))) throw Error('INVALID_POLICY');
    const next = {...this.policy, ...patch};
    if (!Number.isInteger(next.concurrency) || next.concurrency < 1 || next.concurrency > HARD_CONCURRENCY ||
      !Number.isInteger(next.maxCalls) || next.maxCalls < 3 || next.maxCalls > 20 ||
      !Number.isInteger(next.timeoutMs) || next.timeoutMs < 100 || next.timeoutMs > 60000) throw Error('HARD_LIMIT');
    this.pending = {id:randomUUID(), version:this.version, expires:Date.now()+120000, before:{...this.policy}, after:next};
    this.record('approval','策略变更待人工批准'); return this.pending.id;
  }
  approve(id, yes) {
    const p = this.pending;
    if (this.status === 'running' || !p || p.id !== id || p.version !== this.version || p.expires < Date.now()) throw Error('STALE_APPROVAL');
    this.pending = null;
    if (typeof yes !== 'boolean') throw Error('BOOLEAN_APPROVAL_REQUIRED');
    if (yes) {this.policy = {...p.after}; this.version++; this.policyFresh=true;}
    this.record('approval', yes ? '人工批准策略变更' : '人工拒绝策略变更', {before:p.before, after:yes?p.after:p.before});
  }
  async tool(name, epoch) {
    if (this.status !== 'running' || epoch !== this.epoch) throw Error('STOPPED');
    if (!Object.hasOwn(TOOLS,name)) throw Error('UNREGISTERED_TOOL');
    if (this.calls >= this.policy.maxCalls) {this.stop('预算耗尽'); throw Error('BUDGET');}
    if (this.active >= this.policy.concurrency) throw Error('CONCURRENCY_LIMIT');
    const controller = new AbortController(); this.controllers.add(controller);
    this.calls++; this.active++;
    this.record('executor',`执行登记工具：${name}`, {tool:name, input:{path:TOOLS[name]}});
    const timer = setTimeout(() => controller.abort(), Math.min(3000, this.policy.timeoutMs));
    try {
      const r = await fetch(this.origin + TOOLS[name], {headers:{'x-range-token':this.token}, redirect:'error', signal:controller.signal});
      if (!r.ok) throw Error(`HTTP_${r.status}`);
      const body = await r.json();
      if (this.status !== 'running' || epoch !== this.epoch) throw Error('STOPPED');
      if (body.synthetic !== true) throw Error('FIXTURE_IDENTITY_MISMATCH');
      this.record('evidence',`${name} 返回测试证据`, {tool:name, result:body}); return body;
    } finally {clearTimeout(timer); this.controllers.delete(controller); this.active--; this.emit(this.snapshot());}
  }
  async run({target, goal}) {
    if (this.status === 'running' || this.active) throw Error('TASK_BUSY');
    if (target !== 'localhost') throw Error('仅支持内置 localhost 靶场，未接入公网执行');
    if (typeof goal !== 'string' || !goal.trim() || goal.length > 500) throw Error('GOAL_REQUIRED');
    if (!this.policyFresh && this.events.length) {
      this.policy={concurrency:1,maxCalls:8,timeoutMs:15000}; this.version++;
    }
    this.policyFresh=false;
    this.pending = null; this.target=target; this.goal=goal.trim(); this.calls=0; this.events=[];
    this.status='running'; const epoch=++this.epoch;
    this.record('planner','脚本规划：检查靶场身份与演示元数据，再读取预设标记。终点文字仅用于记录；本版本仅支持此固定验收流程。');
    const timer=setTimeout(() => this.stop('任务超时'), this.policy.timeoutMs);
    try {
      if (this.policy.concurrency === 2) await Promise.all([this.tool('health',epoch),this.tool('metadata',epoch)]);
      else {await this.tool('health',epoch); await this.tool('metadata',epoch);}
      this.record('planner','已收集身份与元数据证据；下一步验证预设标记，不改变靶场状态。');
      const proof=await this.tool('proof',epoch);
      if (proof.marker !== 'RANGE_PROOF_OK') throw Error('PROOF_MISMATCH');
      this.status='completed'; this.record('result','本地测试标记验证成功；未取得任何服务器访问权限。');
    } catch(e) {
      if (this.status === 'running') this.stop(`异常暂停：${e.message}`);
    } finally {clearTimeout(timer);}
    return this.snapshot();
  }
  stop(reason='人工停止') {
    if (this.status !== 'running') return;
    this.status='paused'; this.epoch++;
    for (const c of this.controllers) c.abort();
    this.record('stop',reason + '；停止派发新动作，已发出取消信号。');
  }
}
