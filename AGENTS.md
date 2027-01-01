# RangeDesk 代理说明

RangeDesk 0.4.1 是基于 Electron 与 Node.js 的多模型安全演练桌面平台，面向本地靶场和明确授权的测试。对话、规划、受控工具执行、规则审查和证据追踪都在同一工作台完成。产品边界见 `README.md`：它是受控验证原型，用于自有环境或已获授权的范围。

Codex 会自动读取本文件。仓库级技能在 `.agents/skills/`。做方案取舍时使用 `design-principles`；判断整体或子系统是否达标时使用 `project-goals`。原则和目标里标了「草案」的条目，以所有者确认为准。

本说明里的路径按清理 PR https://github.com/Everettzhou/RangeDesk/pull/2 之后的布局书写。该 PR 合并前，`main` 上仍是 `MODIFIED_FILE.mjs`，探针也还在根目录。先合并或基于该清理分支工作，再按下面的路径改代码。

## 布局

业务源码和测试仍在仓库根目录，没有 `src/`。手工探针在 `scripts/manual/`。按文件名分组：

| 分组 | 文件 | 作用 |
| --- | --- | --- |
| 桌面壳 | `main.cjs`、`preload.cjs`、`index.html`、`style.css`、`renderer.js`、`navigation.js` | 主进程、IPC、CSP 页面、导航。渲染进程只通过 `window.desk` 调用主进程。 |
| 本地引擎 | `engine.mjs`、`lab.mjs`、`tool-executor.mjs`、`store.mjs`、`runtime.mjs` | 当前任务引擎、回环合成靶场、登记工具、任务落盘、版本与打包路径。`engine.mjs` 导出 `Engine`，`main.cjs` 与 `build.mjs` 都引用它。本地工具请求走 `node:http`，取消要等到 socket 关闭。 |
| 模型与角色 | `models.mjs`、`model-config.mjs`、`profiles.mjs`、`review-session.mjs`、`planner.mjs`、`plan-schema.mjs`、`execution-agent.mjs`、`goal-contract.mjs`、`goal-mapper.mjs`、`scheduler.mjs` | OpenAI 兼容 / Anthropic 请求、配置校验、规划、执行决策、终点合同、调度与预算。 |
| 对话 | `chat-store.mjs`、`chat-stream.mjs`、`chat-presentation.mjs`、`chat-task.mjs`、`chat-ui.js` | 多会话、流式咨询、任务模式、决策摘要展示。 |
| 项目与规则 | `projects.mjs`、`project-policy.mjs`、`rule-suggestion.mjs` | 项目阶段、全局限制层、规则建议。全局规则只收缩能力。 |
| 公网只读 | `public-network.mjs`、`public-proxy.mjs`、`public-authorization.mjs`、`public-criteria.mjs`、`public-model.mjs`、`public-review.mjs`、`web-rehearsal.mjs`、`web-workflow.mjs` | 公网诊断、精确 URL 授权、冻结验收、单接口 GET 演练。 |
| 自适应活动 | `campaign-*.mjs`、`campaign-ui.js` | 活动合同、目录、传输、引擎、阶段、队列、脱敏、裁决。 |
| 界面脚本 | `*-ui.js` | 各面板的渲染进程逻辑。 |
| 单元测试 | `tests.mjs`、`*-tests.mjs` | `npm test` 列入的 30 个文件，使用 `node:test`。 |
| 界面测试 | `ui-test.mjs`、`*-ui-test.mjs`、`panel-test-navigation.mjs` | Playwright 启动 Electron。`npm run test:ui` 与 `npm run test:campaign-ui` 只覆盖其中两个；`npm run test:ui:all` 跑全部源码界面测试。 |
| 存在性检查 | `*-presence-test.mjs` | 检查页面节点或源码关键字是否还在。`npm run test:presence` 跑全部。 |
| 手工脚本 | `scripts/manual/*.mjs` | 探针和联调脚本，不在 `npm test` 里。 |
| 构建与锁定 | `package.json`、`package-lock.json`、`build.mjs` | 脚本入口与依赖锁定；`build.mjs` 复制 Windows Electron 运行时并改名为 `RangeDesk.exe`。 |

`scripts/manual/public-live-smoke.mjs` 会访问 `example.com`，并写入已被忽略的 `iterations/`。

## 安装、运行、构建、测试

需要支持 `node --test` 的 Node.js。依赖只有 `electron` 与 `playwright`。

```sh
npm install
npm test
npm start
```

`npm test` 跑 `package.json` 里列出的单元测试，使用本地夹具和模拟供应商，不需要真实模型密钥。

界面与启动（需要图形环境；本仓库的 UI 测试会自己拉起 Electron）：

```sh
npm run test:ui
npm run test:campaign-ui
npm run test:ui:all
npm run test:presence
npm run test:startup
node <具体的>-ui-test.mjs
```

Windows 打包：

```sh
npm run build
node ui-test.mjs --packaged
```

产物路径是 `release/RangeDesk-0.4.1-win-x64/RangeDesk.exe`。`build.mjs` 假定运行时里有 `electron.exe`。

下面是在 Linux x64、Node.js v24.24.0 上实际跑过的结果，供对照。所有者日常环境是 Windows x64，Windows 上的同一组命令这次没有复跑。

清理 PR 合并前，`main` 上的 `npm test` 在该 Linux 环境是 488 项里 487 通过、1 失败，失败用例是 `scheduler-tests.mjs` 的「并行单支失败取消同波并阻止proof，不自动切换或重试」。

清理分支上复测的结果：

- `npm install` 成功。
- `npm test`：488/488 通过。上述 scheduler 用例连续复跑 5 次通过。
- `npm start` 能拉起 Electron 进程；这次用超时结束，没有做交互验收。
- `npm run build` 失败：Linux Electron 运行时没有 `electron.exe`。
- `npm run test:ui`、`npm run test:campaign-ui`、`npm run test:ui:all`、`npm run test:presence`、`npm run test:startup` 通过。
- `node ui-test.mjs --packaged` 未跑，因为 Linux 上没有 Windows 产物。

密钥只在应用内按次填写。不要把密钥写进源码、测试、截图、日志或提交。

## 编码约定

这些是从现有代码里看到的写法，新代码按同样方式写。

- 主进程与预加载用 CommonJS（`.cjs`）；业务模块用 ESM（`.mjs`）；界面用浏览器脚本（`.js`）。
- 无 TypeScript、无打包器、无 lint 脚本。模块保持单文件、具名导出。
- 多数业务文件几乎不留空格，语句挤在少量行里。`lab.mjs`、`tests.mjs` 更疏。跟随正在改的那个文件，不要为了格式去重排无关文件。
- 失败时抛出稳定错误码字符串，例如 `LAB_ORIGIN_REQUIRED`、`WEB_AUTH_REQUIRED`、`BOOLEAN_APPROVAL_REQUIRED`。界面再把错误码译成中文。
- 外部输入做精确字段校验：拒绝未知键、通配符、多余路径和凭据。参考 `validateCampaignGrant`、`normalizeWebScope`、`validateModelConfig`。
- 模型只返回约定 JSON。规划、执行、审查的提示词都声明输入是数据，并要求不输出思维链。
- 持久化用临时文件再替换，权限 `0o600`。损坏的存储进入错误态，不覆盖旧文件。见 `atomicJson`、`readJson`。
- 测试名用中文描述行为。单元测试放在对应的 `*-tests.mjs`；要动界面或 IPC 时补或更新对应的 `*-ui-test.mjs`。
- 新增需要打进桌面包的运行文件时，同步改 `build.mjs` 的复制清单。

## 禁止事项

- 只在自有环境或已有明确授权的目标上做演练。不要扩大目标、工具、方法或预算，不要绕过 `PublicAuthorization`、`CampaignAuthorization`、`GlobalPolicy` 或引擎里的范围检查。
- 不要把模型自述、单次 HTTP 状态码或「清理请求已接受」写成漏洞确认或业务已恢复。确认只来自当前任务、当前实例的独立回执，见 `goal-contract.mjs` 与 `campaign-verdict.mjs`。
- 不要在重启、载入历史、规则放宽或预算追加后自动继续执行。恢复记录可以，派发必须再次明确发生。
- 不要把 API 密钥、活动账号 secret、Cookie 写入磁盘、导出或模型上下文。活动侧脱敏见 `campaign-redact.mjs`。
- 不要削弱 `main.cjs` 的 IPC 发送方校验，以及 `contextIsolation: true`、`nodeIntegration: false`、`sandbox: true`。
- 不要为了让测试变绿而放宽授权、预算、审批或验收断言。
- 不要在仓库根目录留下 `ORIGINAL_FILE.mjs`、`MODIFIED_FILE.mjs` 这类草稿副本，也不要把探针或联调输出写回根目录。现行引擎文件是 `engine.mjs`。
- 不要提交 `node_modules/`、`release/`、`artifacts/`、`.env`、用户数据或真实测试日志。依赖变更时同步更新 `package-lock.json`。
- 不要运行 `scripts/manual/public-live-smoke.mjs`，除非所有者明确要求一次真实公网联调，并且目标已授权。
- 未经所有者要求，不要再做根目录大搬家或批量重命名。

## 完成定义

声称改动完成之前，至少满足：

1. `npm test` 全部通过。不要为了让测试变绿而放宽 scheduler 或其他安全断言。
2. 改了界面、IPC、审批或启动路径时，跑 `npm run test:ui:all`；动了窗口启动时再跑 `npm run test:startup`。`npm run test:ui` 覆盖不到其余面板。
3. 改了打包清单或主进程入口时，在 Windows x64 上跑 `npm run build`，并视情况跑 `node ui-test.mjs --packaged`。
4. 授权、预算、暂停、恢复、脱敏相关行为有对应测试，并且测试仍然证明越权请求发不出去。
5. 工作区没有新的草稿文件、密钥或生成物。
6. 若决策依据了某条设计原则，按 `design-principles` 写出原则名称。

## 建议安装的第三方技能

下面这些来自 [obra/superpowers](https://github.com/obra/superpowers)，由所有者自行安装，不要把它们 vendoring 进本仓库：

- `systematic-debugging`：先定位原因，再改代码。
- `verification-before-completion`：用命令输出证明完成，而不是凭印象宣布。
- `writing-plans`：多步骤改动先写计划。
- `test-driven-development`：先写失败测试，再写实现。
