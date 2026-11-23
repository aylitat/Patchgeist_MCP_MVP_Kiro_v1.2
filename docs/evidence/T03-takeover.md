# T03 验收证据：入职、角色授权与接班（核心部分）

日期：2026-11-16。命令：`npm test`，43 项通过（T01 19、T02 16、T03 8）。

## 已实现

- `new` 与 `takeover` 两种邀请。邀请记录模式、Issue 范围与前任 Actor，只存摘要。
- `workspace.join` 的 `mode` 必须与邀请模式一致，否则返回 `scope_denied`，邀请不被消耗。
- 接班在同一事务中完成：消费邀请、创建新 Actor 与 AppSession、逐个重派范围内的 Issue（owner 改为新 Actor，`assignment_version` 与 `version` 各加 1），写入 handoffs、events、两方的 inbox。任何一步失败整体回滚。
- 返回值包含最小交接包：issue_id、title、goal、acceptance、status、from_actor_id、assignment_version。
- `assertExecutionRight`：写操作前检查当前 owner 与 assignment_version。前任返回 `scope_denied`，持旧版本的新 owner 返回 `stale_assignment`。

## 测试（test/t03-takeover.test.ts）

| 要求 | 用例 | 结果 |
|---|---|---|
| 创建接班邀请时校验范围 | 非 owner、已完成、空列表、不存在的 Issue 分别被拒绝 | 通过 |
| 只重派范围内的 Issue，版本递增，写入交接记录 | 通过 HTTP 用 MCP 工具 join；Issue 201 归新 Actor，版本 2；Issue 202 不变；handoffs、events、inbox 各一条 | 通过 |
| 旧 Owner 被拒绝，新 Owner 按版本通过 | 前任持旧版本或新版本都返回 scope_denied；新 Owner 持旧版本返回 stale_assignment | 通过 |
| 旧凭据读历史 | 前任的 session 仍能解析为前任 Actor，前任记录未被改写 | 通过 |
| 邀请模式不匹配 | takeover 邀请用 new 加入被拒绝，邀请未被消耗，随后用 takeover 加入成功 | 通过 |
| 一次性 | 同一接班邀请第二次使用返回 invite_used | 通过 |
| 事务回滚 | Issue 在邀请发出后被改 owner，接班返回 stale_assignment；无新 Actor、无 handoff、邀请未消耗 | 通过 |
| 并发 | 三个连接同时使用同一接班邀请，只有一个成功，其余 invite_used，版本恰好为 2 | 通过 |

## 未完成（T03 的剩余部分）

- Web 管理员生成邀请的入口（随 T07 实现；目前只有服务层方法）。
- `workspace.leave`（撤销本对话的 AppSession）。
- `assertExecutionRight` 目前只被测试直接调用。T04 的 issue 写工具必须在事务中调用它，之后才算旧 Owner 被服务端拦截。
- 角色变更不改变 Issue owner（设计要求，未做）。

## 过程问题

1. 升级测试第一次失败时报的是 EPERM，不是真正的错误。根因：v1 数据库上调用 `join` 因缺少 `issue_scope` 列而抛错，异常发生在关闭连接之前，`finally` 中的删除目录因此报 EPERM 并掩盖了原错误。修复：测试数据改用第 1 版的 SQL 直接写入，并在 `finally` 中关闭所有连接。
2. 为清理步骤增加了 `maxRetries`。它并非根因修复，只是一个防护。
