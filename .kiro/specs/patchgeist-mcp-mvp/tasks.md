# Patchgeist MCP-first MVP — Kiro 开发任务 v1.2

**全部未完成**。本清单取代旧 v1.1 T00–T19；无需实现 OpenCode SDK、Magpie、Worktree、Agent Runner、模型用量等能力。每项勾选需提交真实测试证据。

## Wave 0 · 立项与 MCP 能力验证

> 状态（2026-11-16）
> - **T00 部分完成**：仓库、TypeScript/Node 24、`@modelcontextprotocol/server|client` 2.4.0、`node:sqlite` 迁移、`node:test` 脚手架均已建立并可运行 `npm test`。许可证已定为 MIT（`LICENSE` 已添加；依赖均为 MIT、Apache-2.0 或 ISC）。未完成：参赛用 Kiro 开发证明的整理在 `.kiro/dev-log/` 中持续进行。
> - **T01 SDK 层完成，IDE 层部分验证**：17 项真实 SDK 客户端测试通过，证据见 `docs/evidence/T01-identity-spike.md`。IDE 中 chat-A 的入职与 whoami 已通过；chat-B 尚未入职，两个对话是否隔离、宿主是否支持模式 A，仍未验证。

- [ ] **T00 — 合规新仓库/基础工程**：建立符合参赛要求的新 repo，MIT 等拟采用许可证需确认第三方兼容；建立 `.kiro`、Node/TS 或选定技术、SQLite、测试脚手架，保留 Kiro 开发过程。
- [ ] **T01 — MCP 客户端身份隔离 Spike**：验证一个 IDE 中两个对话是否共用 MCP client/transport 与认证配置；使用官方 SDK 做最小 Tool。记录可选强绑定方法和逐 Tool 显式 capability 的兼容方法，不得假设 `MCP-Session-Id` 代表聊天窗口。

## Wave 1 · 模型与业务基础

- [x] **T02 — 数据模型与迁移**（证据：docs/evidence/T02-data-model.md）：Project, Role, Actor, AppSession, Invitation, Handoff, Topic/Channel, Issue, Relation, Message, Inbox, Event, Idempotency；外键、唯一键、WAL、事务、分页、版本冲突测试。
- [ ] **T03 — 入职、角色授权、接班**（依赖 T01/T02；核心已完成，证据 docs/evidence/T03-takeover.md；Web 邀请入口随 T07，workspace.leave 待办）：Web 管理员生成短期一次性邀请码；`join`/`whoami`；Role Profile；会话凭据校验；`takeover` 原子化重派 + 版本递增；安全/并发测试。
- [x] **T04 — Issue 状态机与可靠 Inbox**（依赖 T02；服务层完成，证据 docs/evidence/T04-issues-inbox.md；reply-to 随 T05，MCP 暴露随 T06）：单 Owner、依赖、阻塞、提交/验收、ACK、reply-to、同步游标、幂等、重启恢复。
- [x] **T05 — Topic / 执行沟通**（依赖 T02/T04；服务层完成，证据 docs/evidence/T05-messages.md；MCP 暴露随 T06）：Topic 和 Issue 消息、@mentions、权限、待回复请求，原子投递 Inbox。

## Wave 2 · MCP + Web

- [x] **T06 — 官方 MCP Server**（依赖 T03–T05；13 个工具，证据 docs/evidence/T06-mcp-tools.md；issue.reassign 与 workspace.leave 未做，IDE 实测属 T08）：暴露文档定义的 Tool，按真正经过验证的 Actor 执行；在两个实际 MCP 会话上做独立角色、权限、历史隔离测试。
- [ ] **T07 — 简洁人类 Web UI**（依赖 T03–T05；部分完成，证据 docs/evidence/T07-web-ui.md；Topic 界面、人类独立登录未做）：Role/Actor、新建邀请、Issue/Topic/Inbox、Handoff、审核；无模拟 IDE、无需嵌入聊天窗口。

## Wave 3 · 端到端与参赛

- [ ] **T08 — 端到端真实演示**（依赖 T06/T07；自动化部分完成，报告 docs/evidence/T08-e2e-report.md；Kiro IDE 实测待执行，流程 docs/IDE_TEST_PROCEDURE.md）：同一个 IDE、同一模型的 Frontend/Backend 两对话 → 分别 join → Issue → Inbox → reply → submit → review → takeover → stale reject；服务重启后保留记录，测试报告脱敏。
- [ ] **T09 — 回归/文档/参赛检查**（依赖 T08）：安全审计、依赖许可、可复现实验、Kiro 开发证明、公开 repo/视频/Devpost 规则核对；不得把 Mock 称作 Live E2E。

## 明确暂缓

- Provider 路由、Token 计费、Planner AI、OpenCode Runtime、IDE 插件、Worktree、A2A、CI Merge Train、自动唤醒、移动端。







