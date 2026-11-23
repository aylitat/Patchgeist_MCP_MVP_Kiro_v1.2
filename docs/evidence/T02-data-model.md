# T02 验收证据：数据模型与迁移

日期：2026-11-16。命令：`npm test`，35 项通过（T01 19 项 + T02 16 项）。

## 迁移

- 版本 1：身份核心（projects、roles、actors、app_sessions、invitations、events），不改动。
- 版本 2：`work-model`。
  - roles 增加 `permissions`（JSON 数组，默认 `[]`）。
  - invitations 重建，增加 `takeover` 模式、`issue_scope`、`from_actor_id`、`created_by_actor_id`，并用 CHECK 要求 takeover 必须带范围与前任。
  - 新表：channels、topics、issues、issue_relations、messages、handoffs、inbox、idempotency_keys。
  - 索引：issues(project_id,status)、issues(owner_actor_id,status)、messages(topic_id,id)、messages(issue_id,id)、inbox(recipient_actor_id,acked_at,id)、events(project_id,id)。

## 测试覆盖（test/t02-schema.test.ts）

| 要求 | 用例 | 结果 |
|---|---|---|
| WAL、外键、版本号 | opens a file database in WAL mode ... | 通过 |
| 外键 | owner 不是 actor 时拒绝 | 通过 |
| CHECK：状态、版本、自依赖 | 非法 status、version=0、issue 依赖自身 | 通过 |
| 消息目标互斥 | 既无 topic 也无 issue、两者都有，均拒绝；只指定 topic 时通过 | 通过 |
| takeover 约束 | 缺少范围或前任时拒绝 | 通过 |
| handoff 版本递增 | 版本跳变时拒绝 | 通过 |
| 唯一键 | inbox (recipient, event) 重复拒绝；channel 名在项目内唯一 | 通过 |
| 版本冲突 | 过期版本返回 version_conflict，数据不变 | 通过 |
| 白名单 | 更新 project_id 或非版本表被拒绝 | 通过 |
| 事务 | 中途失败后无残留行 | 通过 |
| 分页 | 25 条加中途新增 1 条，按 keyset 翻页后每条恰好出现一次 | 通过 |
| 参数校验 | limit、cursor 越界或格式错误被拒绝 | 通过 |
| 升级 | 版本 1 数据库升级后，actor、已用邀请、join 记录保留 | 通过 |
| 幂等 | 对最新库重复打开不再执行迁移 | 通过 |

## 未在 T02 实现（留给后续任务）

- Issue 状态机与依赖环检测（T04）。数据库只保证自依赖被拒绝，环检测要在服务层做。
- takeover 的实际事务流程（T03）。
- 所有读写 API（T03 至 T05）。
