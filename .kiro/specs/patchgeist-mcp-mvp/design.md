# Patchgeist MCP-first — Technical Design v1.2

## 架构

```mermaid
flowchart TB
  A[IDE Chat A - Backend] --> M[MCP Server]
  B[IDE Chat B - Frontend] --> M
  C[IDE Chat C - Successor] --> M
  H[Human Browser UI] --> API[HTTP API]
  M --> AUTH[Identity + Role Authorization]
  API --> AUTH
  AUTH --> CORE[Core: Topic Issue Inbox Handoff]
  CORE --> DB[(SQLite)]
```

唯一后端 Core 存储成员身份、角色、话题、任务与通知；不含 LLM、Runtime Manager、Worktree 或 Provider 调度器。

## 目录建议

- `apps/server`: TS/Node 或项目选定的简洁后端；MCP 官方 SDK + HTTP API，共用 Domain Services；
- `apps/web`: 简洁 React 或等价 Web 页面；
- `packages/core`: 领域实体、状态机、RBAC、幂等；
- `packages/db`: SQLite schema/migrations/repositories；
- `tests`: 契约、权限、E2E 测试。

技术选型为建议，Kiro 可以先做真实运行能力 Spike 再定稿；禁止为了 IDE/多模型执行功能扩大范围。

## 身份契约

`Model != Role != Actor != AppSession != MCP Transport Session`。

- `Role(project_id, name, permissions, profile)`：岗位模板。
- `Actor(id, project_id, role_id, kind=human|agent, name, active)`：具体成员。
- `AppSession(id, actor_id, capability_hash, expires_at, revoked_at, last_seen_at)`：外部独立对话主动登记的身份绑定。
- `Invitation(id, project_id, role_id, mode, issue_scope, code_hash, used_at, expires_at)`：一次性授权。

在强绑定客户端使用 per-session authenticated principal；在共享 MCP 通道兼容模式中**每个 Tool 均显式验证 session capability**。不要使用全局共享 current_actor。基于真实客户端验证两种模式。

## Join 伪算法

```text
workspace.join(invite_code, mode, display_name):
  verify code hash + expiry + one-time + mode + project/role/issue scope
  transaction:
    consume invitation (compare-and-swap; exactly once)
    create actor and app_session
    if mode == takeover:
       for each authorized issue:
          verify owner and assignment version
          owner := new actor
          assignment_version += 1
          append handoff/event/inboxes
    append audit event
  return role_profile, actor/app_session IDs, initial summary,
         capability in explicit-capability mode
```

当邀请代码已消耗但事务回滚，状态也必须回滚；服务端下发高熵令牌，仅保存摘要。断线重连用有效会话凭据查回绑定，不能调用 `join` 自动复用旧 Actor。新对话应主动申请新邀请码。

## Issue & Inbox

`Issue(owner_actor_id, assignment_version, version, goal, acceptance, status)`；`Message` 具有明确作者、目的对象、可选 `requires_response`/`reply_to`；`Inbox` 与 `Event` 独立游标。提交变 Review，批准才 Done。责任人变更旧 assignment_version 操作失败；所有写操作按乐观版本检查，关联事件 Inbox 与业务修改同一事务。

## MCP 与 Web

MCP Tool：`workspace.join`,`workspace.whoami`,`workspace.sync`,`workspace.members`,`topic.create`,`topic.get`,`topic.reply`,`issue.create`,`issue.get`,`issue.reply`,`issue.update`,`inbox.ack`。每个 Tool 验证身份（除兑换已授权一次性邀请的 join）；业务参数不能接受用户声称的 author/actor 来替代真实登录主体。Web API 用人类身份授权并调用相同的核心领域函数。

## 测试边界

- 每个用户对话各一次 Join；Actor 不相等、AppSession 不相等；同模型/IDE 不影响身份。
- 强制交叉使用他人 `actor_id`、未授权 capability、跨项目；必须拒绝。
- Handoff 被抢占时必须完整回滚；旧 Owner 的提交失败。
- 主动同步无副作用，断线和服务重启不丢 Inbox，ACK 不是业务答复。
- 不保证所有 IDE 可以自动发现新对话；在不支持逐聊天凭据的 IDE 上 UI 需显示兼容绑定模式。

## 安全说明

完整 HTTP OAuth 兼容若超出 MVP 可以分阶段做，但此时不要宣称符合完整 MCP OAuth 规范。开发服务器仅在本地绑定时可使用自有能力令牌模式；公开部署需额外审计 HTTPS、认证及 CSRF、速率限制、会话撤销等要求。
