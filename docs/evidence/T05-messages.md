# T05 验收证据：Topic、消息、@mention 与待回复请求

日期：2026-11-16。命令：`npm test`，78 项通过（T01 19、T02 16、T03 8、T04 21、T05 14）。

## 已实现（服务层）

- Topic：可选 channel（同项目内按名称复用），记录 `topic.created` 事件。
- 消息：发布到 topic 或 issue 线程，二者必须且只能指定一个。
- @mention：提及对象必须是本项目的活跃成员，否则整条消息回滚，返回 not_found。单条最多 20 个。
- requires_response：至少要有一个提及对象。被提及者收到 `message.response_requested`，否则为 `message.mention`。
- reply_to：必须指向同一线程的消息。被回复者收到 `message.reply`。
- 同一接收者若同时满足多种通知，只保留优先级最高的一条：response_requested > reply > mention。
- 待回复请求（pendingResponses）：提及了本人、要求回复、且本人尚未回复的消息。只有 reply_to 指向该消息的回复才算答复。
- 同步（syncActor）现在同时返回 pendingResponses。读取不会改变任何状态。
- 幂等：postMessage、createTopic 支持 idempotencyKey，逻辑与 Issue 相同，已抽成共享模块 `src/work/idempotency.ts`。

## 测试覆盖（test/t05-messages.test.ts）

| 要求 | 结果 |
|---|---|
| 同名 channel 复用；topic 事件写入 | 通过 |
| 线程分页 25 条，每页 10 条，无遗漏无重复，作者保留 | 通过 |
| 提及只通知被提及者，不通知作者 | 通过 |
| requires_response 进入待回复列表；只有回复才清除 | 通过 |
| 回复通知原作者 | 通过 |
| ACK 通知不等于答复，请求仍保持待回复 | 通过 |
| requires_response 无提及、提及项目外成员被拒绝，且不留下记录 | 通过 |
| 多个提及中有一个无效，整条消息回滚 | 通过 |
| reply_to 指向其他线程被拒绝 | 通过 |
| topic 与 issue 必须且只能指定一个 | 通过 |
| issue 线程可读；其他项目读取返回 not_found | 通过 |
| 禁用 Actor 不能发言 | 通过 |
| 同一接收者多种通知只保留一条，取优先级最高的类型 | 通过 |
| 相同幂等键重放返回同一消息；不同内容冲突 | 通过 |
| 重新打开数据库后消息与待回复请求保留 | 通过 |

## 变异测试

去掉待回复查询中的"已回复则排除"判断后，6 项测试失败。还原后编译产物与源码一致，测试全部通过。

## 未完成与限制

- 权限：MVP 中任何活跃成员都能读写 topic 与 issue 线程。设计中更细的可见性规则未实现。
- 服务层仍假设调用方已验证身份。MCP 工具暴露在 T06。
- reply-to 已完成，T04 中留下的这一项现已闭合。
