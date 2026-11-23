# T04 验收证据：Issue 状态机与可靠 Inbox

日期：2026-11-16。命令：`npm test`，64 项通过（T01 19、T02 16、T03 8、T04 21）。

## 已实现（服务层，未暴露为 MCP 工具，MCP 暴露在 T06）

- 状态：open、in_progress、blocked、review、done、cancelled。done 与 cancelled 为终态。
- 动作与权限：
  - accept、block、unblock、submit：仅当前 owner，并检查 assignment_version（经 assertExecutionRight）。
  - approve、reject：审批人，即 reviewer；未设 reviewer 时为创建者。owner 不能审批自己的 Issue。submit 只进入 review，不直接 done。
  - cancel：仅创建者。
- 每次写操作都带 expectedVersion，版本不符返回 version_conflict，且不产生事件或 inbox 行。
- 依赖：`blocks` 关系。accept 前，所有上游必须为 done。approve 之后，若下游已无未完成的上游，下游 owner 收到 dependency_satisfied 通知。
- 环检测：添加依赖前沿边做可达性检查，闭环返回 dependency_cycle；自依赖返回 invalid_input。
- 幂等：带 idempotencyKey 的 createIssue、transition、addDependency。相同键加相同载荷返回已存结果，不重复执行；键相同但载荷不同返回 idempotency_conflict；键按 Actor 隔离。
- Inbox：
  - syncActor：返回当前 owner 的活跃 Issue，以及未 ACK 的 inbox 项（按 id 游标分页）。读取不 ACK。
  - ackInbox：只能 ACK 本人的项，批量为全有或全无。ACK 不改变 Issue 状态。

## 测试覆盖（test/t04-issues.test.ts）

| 要求 | 结果 |
|---|---|
| 创建时通知 owner，不通知创建者 | 通过 |
| 非 active 或跨项目的 owner 被拒绝 | 通过 |
| 只有 owner 能 accept，创建者不能 | 通过 |
| 版本冲突、执行版本过期或缺失 | 通过 |
| 完整路径 open→in_progress→review→done，审批人正确，owner 不能自审 | 通过 |
| 无 reviewer 时由创建者审批；reject 退回 in_progress | 通过 |
| 非法迁移与终态 | 通过 |
| block、unblock；只有创建者能 cancel | 通过 |
| 依赖阻塞 accept；上游完成后通知下游 owner | 通过 |
| 环检测与自依赖 | 通过 |
| 非创建者、非 owner 不能添加依赖 | 通过 |
| 幂等：相同键返回同一 Issue，���荷不同则冲突，键按 Actor 隔离，重放不重复执行 | 通过 |
| ACK 之前不消失，读取不 ACK，ACK 不等于接受，二次 ACK 无副作用 | 通过 |
| 不能 ACK 他人的项，批量失败时整批回滚 | 通过 |
| 同步分页无重复、无遗漏（25 条，每页 10 条） | 通过 |
| 数据库重新打开后 Issue、Inbox、幂等记录保留 | 通过 |
| 禁用 Actor 与跨项目访问被拒绝 | 通过 |
| 被拒绝的迁移完全回滚（无事件、无 inbox） | 通过 |
| 接班后前任被拒绝，新 owner 需使用新版本 | 通过 |

## 变异测试

去掉 `issue-service` 中的 owner 执行权检查后，5 个用例失败。还原后编译产物与源码一致，测试全部通过。这说明 owner 检查确实有测试覆盖。

## 未完成

- reply-to 属于消息，留给 T05。
- 所有操作目前由调用方传入已验证的 actorId。MCP 工具（T06）必须先用 resolveCapability 解析身份，才能调用这些服务。
- `issue.get` 目前允许同项目内任何活跃 Actor 读取。设计中的"授权跨 Actor 只读"的更细粒度规则尚未实现。
