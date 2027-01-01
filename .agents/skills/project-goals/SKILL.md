---
name: project-goals
description: 说明 RangeDesk 整体和各主要子系统如何衡量成功，包括已测得的当前值和待所有者确认的目标草案。在评估改动是否让项目更接近目标、比较方案对指标的影响、或准备宣布完成时使用。与目标无关的局部问答可以跳过。
---

# 项目目标

成功标准必须能复查。下面的「当前值」只填写这次实际测到的结果；没测的写「待测」。目标值都是草案，等所有者确认后才能当成承诺。

测量环境：Linux x64，Node.js v24.24.0。`README.md` 写明主要开发与桌面验证环境是 Windows x64，因此 Windows 上的同一指标目前是待测。

下面「当前值」里，清理后的通过数来自清理 PR https://github.com/Everettzhou/RangeDesk/pull/2。该 PR 合并前，`main` 上的 `npm test` 仍是 488 项中 487 通过、1 失败。

评估一次改动时，报告相关指标的前后值。不要用未测量的数字填空。

## 整体

- **指标：** `npm test` 的失败数。
- **当前值：** 清理分支上 488 / 488 通过。合并前的 `main` 是 487 通过、1 失败。
- **目标草案：** 在所有者的 Windows x64 环境中失败数为 0。Linux 上同样保持 0 失败，待所有者确认。

- **指标：** 源码界面测试通过数。命令是 `npm run test:ui:all`，不含 `--packaged`。
- **当前值：** 26 / 26 通过。`npm run test:ui` 与 `npm run test:campaign-ui` 也通过。
- **目标草案：** 保持 26 / 26。若新增面板，同步增加对应 UI 测试并保持全过。

## 本地靶场与任务引擎

- **指标：** `tests.mjs` 与 `workflow-tests.mjs` 是否通过。它们覆盖回环靶场、越权目标拦截、审批和历史落盘。
- **当前值：** 清理分支上这两个文件通过，完整 `npm test` 也通过。
- **目标草案：** 这两个文件保持全过，并且公网或非登记工具在请求发出前被拒绝。

## 授权、规则与审批

- **指标：** `public-authorization-tests.mjs`、`campaign-authorization-tests.mjs`、`project-tests.mjs`、`global-rollback-tests.mjs` 是否通过。
- **当前值：** 这四个文件在本次 `npm test` 中通过。
- **目标草案：** 保持全过。任何放宽范围的改动都要先有所有者确认的新目标，不能只改测试。

## 公网只读与网络诊断

- **指标：** `public-network-tests.mjs`、`web-tests.mjs`、`public-criteria-tests.mjs`、`public-chat-tests.mjs`、`public-review-tests.mjs` 是否通过。
- **当前值：** 上述文件在本次 `npm test` 中通过。真实公网联调待测；`scripts/manual/public-live-smoke.mjs` 这次没有运行。
- **目标草案：** 夹具测试保持全过。真实联调只在所有者指定的授权 URL 上进行，并且单独记录，不计入夹具通过率。

## 自适应活动

- **指标：** `campaign-*-tests.mjs` 是否通过，以及 `npm run test:campaign-ui` 是否通过。
- **当前值：** 列入 `npm test` 的 campaign 单元测试通过；`npm run test:campaign-ui` 通过。
- **目标草案：** 保持全过。漏洞确认仍只统计独立读回证据，不把「流程跑完」算作确认。

## 对话与模型接入

- **指标：** `chat-tests.mjs`、`chat-task-tests.mjs`、`model-tests.mjs`、`model-diagnostics-tests.mjs` 是否通过。
- **当前值：** 上述文件在本次 `npm test` 中通过。真实供应商调用待测。
- **目标草案：** 模拟供应商测试保持全过。真实密钥不进入仓库；真实联调结果单独记录。

## 桌面启动与打包

- **指标：** `npm run test:startup` 的退出码；Windows 上 `npm run build` 是否产出 `release/RangeDesk-0.4.1-win-x64/RangeDesk.exe`。
- **当前值：** Linux 上 `npm run test:startup` 退出码 0。Linux 上 `npm run build` 失败，因为运行时没有 `electron.exe`。Windows 打包待测。`npm start` 在 Linux 上能拉起 Electron 进程。
- **目标草案：** Windows x64 上构建成功，并且 `node ui-test.mjs --packaged` 通过。Linux 打包是否要支持，待所有者确认。

## 使用方式

1. 先指出这次改动对应上面哪一条指标。
2. 能便宜测量的，测量并写下当前值。
3. 不能测量的，写「待测」，不要估计。
4. 若结果与目标草案冲突，停下来报告，不要自行改目标。
