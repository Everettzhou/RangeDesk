---
name: design-principles
description: RangeDesk 做方案取舍时使用的持久原则。在比较实现路径、决定是否扩大能力、处理授权/审批/证据/恢复，或所有者纠正了代理决策时使用。只改文案、注释或不涉及行为选择的机械编辑时跳过。
---

# 设计原则

这些原则来自 `README.md` 和当前代码。公开仓库的 git 历史只有初始提交和 0.4.1 发布提交，看不出逐步取舍，因此「所有者在两条路之间怎么选」是从代码行为归纳的，标为草案，待所有者确认。

做决定时先对照这些原则。若两条原则冲突，授权、人工审批和独立证据优先于便利或自动完成。

决策结束后用一句话写出：**本次决策依据的原则是「…」**。若同时用了多条，写出起决定作用的那一条。

所有者纠正代理之后，把纠正理由补成一条新原则，写进本文件，并标明来源是所有者纠正。不要只改这一次的代码而不留下原则。

## 原则

1. **授权范围先于模型意图。** 没有有效项目授权或活动合同时，不派发目标请求。例：`public-authorization.mjs` 的 `check()`，`campaign-authorization.mjs` 的 `freeze()` / `check()`，`tests.mjs` 在发出请求前拦截公网目标。

2. **全局规则只收缩，不授予。** 规则层不能增加工具、目标或硬上限。例：`project-policy.mjs` 开头写明 restriction overlay；`index.html` 写明放宽规则不会新增工具或扩大已授权目标。

3. **模型输出是建议，控制层才派发。** 模型只能选择已登记动作，并且要经过结构化校验。例：`execution-agent.mjs` 只允许 `execute` 当前工具或 `pause`；`planner.mjs` 写明模型文字不能授权工具。

4. **成功只来自当前实例的独立回执。** 模型自述、单次状态码、阶段跑完，都不算验收通过。例：`goal-contract.mjs` 的 `buildAcceptance()`，`campaign-verdict.mjs` 要求基线、写入、读回和 canary 同时成立。

5. **失败即暂停，预算不因换路重置。** 不自动重试，不自动改走另一条路径。例：`scheduler-tests.mjs` 要求并行一支失败后不派发 `proof`；`campaign-engine-tests.mjs` 要求请求预算耗尽后保持 `paused-limit`。

6. **高影响动作逐次人工批准，批准不可重放。** 审批值必须是布尔，过期、版本不匹配或重复提交都拒绝。例：`engine.mjs` 的 `approve()`，`main.cjs` 对授权和预算使用原生对话框，默认按钮是取消。路径以清理 PR https://github.com/Everettzhou/RangeDesk/pull/2 合并后为准。

7. **重启只恢复记录，不恢复执行。** 载入历史后保持暂停，队列项留在原地。例：`README.md`；`campaign-queue-tests.mjs` 的「重启保留排队项，载入任务不自动派发队列」；`projects.mjs` 把遗留的 `running` 标成 `interrupted`。

8. **秘密不落盘，跨边界先脱敏。** 配置文件不保存 API 密钥；活动日志、模型和界面看到的是脱敏后的数据。例：`profiles.mjs` 的字段列表不含 `key`；`campaign-redact.mjs`；`chat-ui-test.mjs` 检查凭据不落盘。

9. **本地合成证据与真实公网观察分开陈述。** 夹具通过只说明原型路径可用。例：`README.md` 能力边界；`lab.mjs` 返回 `synthetic: true`；`public-network.mjs` 的历史记录要求 `synthetic: false`。

10. **界面隔离，主进程守门。** 渲染进程不能直接碰 Node 或任意 IPC 发送方。例：`main.cjs` 创建窗口时设置 `contextIsolation`、`sandbox`，`handle()` 校验 `event.sender` 与页面 URL；`index.html` 的 CSP 为 `default-src 'none'`。

草案说明：原则 1–10 都能在 README 或代码中找到对应行为。把它们表述成「所有者做选择时的偏好」仍待所有者确认。若某条不符合实际取舍，由所有者改正后，按上面的纠正流程更新。
