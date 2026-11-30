# Patchgeist — MCP-first Agent Collaboration MVP v1.2

**状态：已拟定的实施规格（未实现）**  |  **日期：2026-11-12**

> 本版本以用户最近明确的目标为准，**取代 v1.1 Workbench/Runtime 方向**。它只开发可接入任意外部 Agent 的 MCP 协作服务器及人类可查阅的 Web UI；不内置 Agent、模型网关、IDE、Git Worktree、Planner 或主动唤醒服务。

## 一句话

**每个 AI 对话可成为一个独立工作成员；成员在项目角色与权限约束下，通过 Topic / Issue / Inbox 协作，人类从 Web UI 查看和管理真实工作记录。**

## 立即交给 Kiro

阅读 `START_HERE_KIRO.md`，再阅读 `.kiro/steering` 和 `.kiro/specs/patchgeist-mcp-mvp` 的三份文件。不要引用旧 v1.1 的任务序号。

## 核心文件

- `docs/PRODUCT_BASELINE.md`：MVP 与非目标；
- `docs/IDENTITY_AND_HANDOFF.md`：新对话入职、角色绑定、会话隔离与任务接替；
- `docs/MCP_CONTRACT.md`：MCP 工具、Issue/Topic/Inbox 与状态；
- `docs/ACCEPTANCE_SCENARIOS.md`：真正的验收流程；
- `.kiro/specs/patchgeist-mcp-mvp/requirements.md`：可测试需求；
- `.kiro/specs/patchgeist-mcp-mvp/design.md`：服务端技术设计；
- `.kiro/specs/patchgeist-mcp-mvp/tasks.md`：分阶段实施任务。

## 与旧工程关系

以 Relay Python v0.2 的业务语义（单负责人、Inbox、Assignment Version、ACK/验收）作为**设计参考**，并不表示 v1.2 已完成实现。参赛项目应在符合赛事规则的新仓库中由 Kiro 真实开发；如复用既有代码，应按具体规则和许可证披露。保留 Kiro 实际开发记录，禁止把预置模拟数据冒充真实 Agent 协作。

## MVP 结果

独立 AI 对话 A（前端）和 B（后端），**即使使用同一模型及同一 IDE**，也能分别入职并在 Patchgeist 中有独立 Actor；A 能向 B 指派协作 Issue，B 通过 Inbox 读取并交付，A 验收；之后新对话 C 可以带授权接替 B 尚未完成的 Issue，旧会话无法再以旧执行权提交。人类全程可从 Web UI 查看。
