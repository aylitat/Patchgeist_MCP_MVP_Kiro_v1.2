# T06 验收证据：官方 MCP Server 工具面

日期：2026-11-16。命令：`npm test`，83 项通过（T01 19、T02 16、T03 8、T04 21、T05 14、T06 5）。

## 工具（13 个，全部 `additionalProperties: false`）

| 工具 | 作用 | 来源 |
|---|---|---|
| workspace.join | 一次性邀请入职，mode new 或 takeover；takeover 返回 handoff | 契约 |
| workspace.whoami | 解析本次调用的 Actor | 契约 |
| workspace.sync | 活跃 Issue、未 ACK 的 inbox（游标分页）、待回复请求；读取不 ACK | 契约 |
| workspace.members | 本项目的 Actor、角色、last_seen（不是在线状态） | 契约 |
| issue.create | 创建 Issue，owner 必须是本项目活跃 Actor；支持 idempotency_key | 契约 |
| issue.get | 读取 Issue、未完成的依赖，以及线程的一页消息 | 契约（thread 为扩展） |
| issue.update | accept、block、unblock、submit、approve、reject、cancel | 契约 |
| issue.add_dependency | 声明 blocks 依赖，拒绝环 | 契约未列出，属于扩展 |
| issue.reply | 在 Issue 线程发消息，支持 @mention、requires_response、reply_to | 契约 |
| inbox.ack | 只确认已读，不等于接受或答复 | 契约 |
| topic.create | 创建 Topic（可选 channel） | 契约 |
| topic.get | 读取 Topic 消息的一页 | 契约 |
| topic.reply | 在 Topic 中发消息 | 契约 |

每个工具都先通过 `resolveCapability` 解析调用方，只把解析得到的 actor_id 传给服务层。调用方在参数中提供的 actor 字段会被 schema 拒绝。

## 测试（test/t06-mcp-collaboration.test.ts）

每个对话使用各自独立的真实 MCP SDK 客户端、独立 HTTP 连接，并且只持有自己的 session_capability。

| 场景 | 结果 |
|---|---|
| 所有工具都已暴露，且 schema 为 strict | 通过 |
| 同模型双对话：创建、幂等重放、通知、owner 才能 accept、提问、回复、提交、批准，每条消息保留作者 | 通过 |
| 创建者看不到 owner 的 inbox；成员列表包含两人 | 通过 |
| 错误：version_conflict、额外 actor_id 字段被拒绝、无凭据返回 session_required、未知凭据返回 unauthorized | 通过 |
| 接班经 MCP 完成：前任被拒绝，新 owner 可操作，前任的历史消息仍归前任 | 通过 |
| Topic：创建、分页、@mention 与待回复请求、项目外读取返回 not_found | 通过 |

## 变更说明

- 服务构造改为 `createServices(db)`，HTTP 宿主与 stdio 入口共用，不再直接依赖 IdentityService。
- 原有 HTTP 测试的工具列表断言已更新为完整工具集。

## 未完成与限制

- `issue.reassign` 没有实现。owner 的变更只通过接班完成。
- 真实 Kiro IDE 中两个对话使用这些新工具的验证尚未进行。T08 的端到端演示负责这一部分。
- Topic 与 Issue 线程的读取权限目前是项目成员即可。
- workspace.leave 仍未实现。
