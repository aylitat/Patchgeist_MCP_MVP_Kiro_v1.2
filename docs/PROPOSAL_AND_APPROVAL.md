# 提案与审批（v1.2 补充规范）

中控 agent 需要生成邀请码、派发任务、管理交接，但这些操作必须经过决策人审批。本文件定义这一机制。

## 1. 基本规则

- **提案人**：拥有 `propose` 权限的 Actor（通常是中控 agent）。
- **审批人**：拥有 `approve` 权限的 Actor。可以是人类，也可以是 AI，通常是人。
- **不能审批自己的提案**：服务端强制执行，即使该 Actor 同时拥有两种权限。
- **提案没有过期时间**：一经提交，在被审批或拒绝前一直有效。
- **派发只能分给本项目的 Actor**：owner 必须是本项目的活跃 agent；reviewer 可以是本项目的任何活跃成员（人或 agent）。
- 提案本身不改变任何状态，直到审批通过并（对邀请类）被提案人领取。
- 所有提案、审批、领取都写入事件与审计记录。

## 2. 权限

权限存放在 `roles.permissions`（JSON 数组）。当前允许的值只有两个：

| 权限 | 含义 |
|---|---|
| `propose` | 可以提交提案 |
| `approve` | 可以审批或拒绝提案 |

权限在每次操作时从数据库读取，不信任请求中的任何字段。角色的权限由人类设定：创建角色时（管理 API `POST /api/roles` 的 `permissions`），或之后用 `PATCH /api/roles/:id` 整体替换。每次修改都写入事件 `role.permissions_changed`，记录修改前后的值。agent 不能修改权限。

## 3. 提案类型

| kind | 提案人提供 | 审批后执行 |
|---|---|---|
| `invite.new` | `role_id`，可选 `ttl_minutes` | 提案人领取时创建新成员邀请码 |
| `invite.takeover` | `role_id`，`from_actor_id`，`issue_ids`，可选 `ttl_minutes` | 提案人领取时创建接班邀请码（范围仅限 `issue_ids`，且这些 Issue 必须仍由前任持有） |
| `task.dispatch` | `owner_actor_id`，`title`，`goal`，`acceptance`，可选 `reviewer_actor_id` | 审批时立即创建 Issue，创建者为提案人 |

**交接管理**由 `invite.takeover` 覆盖：提案人（通常是中控）提出交接，审批人批准，提案人领取接班码，接班方用它入职。前任的执行权在接班时由服务端收回（见 IDENTITY_AND_HANDOFF.md 第 4 节）。

## 4. 状态

```
pending ──approve──> approved ──claim (requester)──> claimed        （invite.*）
pending ──approve──> executed                                       （task.dispatch）
pending ──reject───> rejected
```

- `approved` 的邀请类提案只授权创建邀请，不产生可用的码。
- 每个提案只能被领取一次；被拒绝或未审批的提案不能领取。

## 5. 邀请码的交付

审批通过后，邀请码**不会**返回给审批人，也不会写入数据库。提案人调用 `proposal.claim` 时，服务端才创建邀请并把码返回给提案人，之后该码不能再次读取。

原因：AI 审批人会在自己的上下文里看到返回值，邀请码一旦出现在那里就等于泄露。

## 6. 工具

| 工具 | 调用者 | 作用 |
|---|---|---|
| `proposal.request` | 需要 `propose` | 提交提案 |
| `proposal.decide` | 需要 `approve` | 审批或拒绝 |
| `proposal.claim` | 提案人 | 领取已审批邀请类提案的码（只返回一次） |
| `proposal.list` | 任何成员 | 审批人看到项目内全部提案；其他人只看到自己的 |

管理界面的等价接口：`GET /api/proposals?actorId=…` 与 `POST /api/proposals/:id/decide`。

## 7. 与直接操作的关系

- 邀请码的**直接生成**仍只能由人类在管理界面完成。`proposal.request` 是 agent 唯一的生成途径，并且需要审批。
- `issue.create` 只能建立调用者自己负责的 Issue。指定其他 Actor 为 owner 会被拒绝（`scope_denied`），必须先用 `task.dispatch` 提案，经审批后才创建。服务层强制此规则，不仅是 MCP 工具描述。

## 8. 审计

每个审批、拒绝、领取都写入事件表（`proposal.approved`、`proposal.rejected`、`proposal.claimed`），并通知提案人的收件箱。MCP 工具调用同时写入审计日志，被拒绝的调用记录调用者的 `actor_id`。
