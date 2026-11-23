# RangeDesk

**多模型协同安全演练桌面平台 · 0.4.1**

基于 Electron 与 Node.js 的个人项目，面向本地靶场和明确授权的安全测试场景，将对话、模型规划、受控工具执行、规则审查与证据追踪整合到桌面工作台。

## 功能

- **对话式工作台**：咨询与任务模式、多会话本地保存、角色区分及可折叠决策摘要；决策摘要不代表模型内部思维链。
- **双角色协作**：独立配置规划模型与执行模型，适配 OpenAI 兼容和 Anthropic 协议；模型输出经过结构化校验，只能选择已注册动作。
- **权限与规则**：全局规则叠加项目授权，动作派发前检查目标范围与预算，支持规则变更审批、版本回退和强制暂停。
- **持续任务**：阶段里程碑、历史结果及指令队列；重启恢复记录但不自动恢复执行。
- **证据与审批**：区分模型建议和工具回执，记录验收证据、审批及清理状态，不以模型自述作为成功依据。

## 技术栈

Electron、Node.js、原生 JavaScript / HTML / CSS、Electron IPC、Node.js Test Runner、Playwright。

## 本地运行

主要开发与桌面验证环境为 Windows x64。请使用支持 `node --test` 的现代 Node.js LTS 与 npm。

```sh
git clone https://github.com/Everettzhou/RangeDesk.git
cd RangeDesk
npm install
npm test
npm start
```

Windows 打包与界面测试：

```sh
npm run build
npm run test:ui
```

构建输出：`release/RangeDesk-0.4.1-win-x64/RangeDesk.exe`。不同系统的打包兼容性尚未完成验证。

在应用内配置供应商地址、模型名称与 API 密钥。不要把密钥写入源码、提交记录、截图或 Issue；密钥不随本仓库分发。界面测试使用本地测试夹具或模拟供应商，不需要真实模型密钥。

## 模块导航

| 模块 | 主要文件 |
| --- | --- |
| 桌面入口与进程通信 | `main.cjs`、`preload.cjs` |
| 工作台与导航 | `index.html`、`renderer.js`、`navigation.js`、`style.css` |
| 对话与模型配置 | `chat-*.mjs`、`chat-ui.js`、`profiles.mjs`、`role-config-ui.js` |
| 规划与执行 | `planner.mjs`、`execution-agent.mjs`、`tool-executor.mjs` |
| 项目权限与全局规则 | `project-policy.mjs`、`projects.mjs`、`rule-suggestion.mjs` |
| 阶段、队列与受控调度 | `campaign-*.mjs`、`scheduler.mjs` |
| 本地靶场与网络验证 | `lab.mjs`、`public-network.mjs`、`web-workflow.mjs` |
| 单元与界面测试 | `*-tests.mjs`、`*-ui-test.mjs` |

## 能力边界

本项目是受控安全演练与验证原型，**不是任意公网自动扫描或通用漏洞利用平台**。

- 本地夹具和模拟响应的测试通过，不代表真实公网漏洞已验证。
- 历史真实联调仅覆盖部分模型调用及精确授权 URL 的只读连通性验证；不证明所有模型、流式通路或攻击路径可用。
- 高影响动作仍需单独审批；超出授权范围的资产不能自动执行。
- 阶段完成不结束项目，后续阶段需要明确派发。
- 清理请求被接受不等同于业务状态已恢复；未验证或失败状态必须保留。

仅在自有环境或获得明确授权的范围内使用，不绕过权限审查，不将本项目用于未授权测试。

## 发布范围

仓库包含运行源码、测试及项目说明，不包含 API 密钥、用户会话、真实测试日志、历史验证档案、依赖目录或桌面安装包。原始本地工程与历史记录保持独立保存。

尚未选定开源许可证；仓库公开不代表自动授予任意再分发许可。第三方依赖遵循其各自许可证。
