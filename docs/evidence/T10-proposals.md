# T10 验收证据：提案与审批

日期：2026-11-24。命令：`npm test`，121 项通过。

## 已实现

- 数据库第 3 版：`proposals` 表。没有过期字段；状态 pending、approved、rejected、executed、claimed；审批人不能是提案人（数据库 CHECK 与服务层双重约束）。
- 角色权限：`propose`、`approve`，存于 `roles.permissions`，每次操作从数据库读取。非法权限名被拒绝。
- 提案类型：`invite.new`、`invite.takeover`（同时覆盖交接管理）、`task.dispatch`。
- 邀请码交付：审批时不创建、不返回码；提案人 `proposal.claim` 时创建并返回一次。数据库中的提案行与结果都不含码（测试直接检查整张表的内容）。
- 派发：审批时创建 Issue，创建者为提案人；owner 必须是本项目的活跃 agent；reviewer 可以是本项目的活跃成员。
- MCP 工具：`proposal.request`、`proposal.decide`、`proposal.claim`、`proposal.list`。
- 管理 API：`GET /api/proposals?actorId=…`、`POST /api/proposals/:id/decide`；`POST /api/roles` 可带 `permissions`。
- 事件与通知：每次提交、审批、拒绝、领取都写事件，并通知提案人收件箱。

## 测试覆盖

| 要求 | 结果 |
|---|---|
| 无 `propose` 权限的成员不能提交 | 通过 |
| 审批后提案人领取码一次，码可入职 | 通过 |
| 数据库中不存在邀请码 | 通过 |
| 只有提案人能领取，且须先审批 | 通过 |
| 无 `approve` 权限不能审批；提案人即使有 `approve` 也不能审批自己的 | 通过 |
| 拒绝后附原因，不能领取，也不能再审批 | 通过 |
| 提案表无过期字段 | 通过 |
| 派发在审批时创建 Issue，创建者为提案人；人类 owner、其他项目的 owner 被拒绝 | 通过 |
| 接班提案：审批后领取接班码，新 owner 可操作，前任被拒绝 | 通过 |
| 接班提案的 Issue 不属于前任时被拒绝 | 通过 |
| 审批人看到全部提案，其他人只看到自己的 | 通过 |
| 审批结果通知提案人收件箱 | 通过 |
| MCP 路径：agent 提交，管理 API 审批，agent 用 MCP 领取，新成员入职 | 通过 |
| 管理 API：agent 不能以自己的身份审批（403） | 通过 |
| MCP 路径：无审批权限的 `proposal.decide` 返回 scope_denied | 通过 |

## 设计决定（需要你确认的部分）

1. `invite.takeover` 同时用于交接管理。前任的执行权仍由接班时的 owner 检查收回，提案本身不改变 Issue 状态。
2. `issue.create` 对成员仍然开放，跨人指定 owner 不需要审批。如果要求所有派发都走提案，需要收紧这一条。

## 界面（增补）

- 审批页：列出提案，选择审批人（需 approve 权限的人类成员），批准或拒绝，可填写原因。不能审批自己提交的提案。
- 团队页：新建角色时可勾选 propose、approve 权限；角色列表显示权限。
- 浏览器端到端检查通过（scripts/ui-e2e.mjs），未覆盖审批页；审批页的操作由管理 API 测试覆盖。

## 未完成

- 提案没有过期，也没有提醒机制（按规则不需要）。
- 普通成员的 issue.create 仍可跨人指定 owner，未经审批（待你确认）。
