# MVP 验收场景（必须给 Kiro）

## A. 同 IDE + 同模型的独立员工

1. 在 Web UI 创建角色 Frontend 和 Backend，各生成只用一次的短期入职邀请。
2. 同一个 IDE 打开独立聊天窗口 A/B，两个对话**使用同一模型**且连接相同的 Patchgeist MCP Server。
3. A 与 B 分别调用 `workspace.join`；返回不同 `actor_id`、`app_session_id`，对应不同 role，并可 `whoami` 检查。
4. A 创建 Issue 指派 B；B 主动 `sync` 后看到任务；A 不会看到 B 的私人 Inbox 项。
5. B 回复 API 契约并提交，A 验收，事件和结果在人类 Web UI 可查。
6. 强制错误测试：A 用自身凭据尝试以 B 的身份变更其专属 Issue，必须失败。

## B. 新对话接班

1. B 被断开或人类要求换人；Web 选择 B 当前负责的 Issue #201，生成限 Issue #201 的 takeover 邀请。
2. 打开新的聊天 C；`join(takeover)` 应**创建新 Actor C**，而不是改写 B 的历史身份。
3. #201 的 `owner_actor_id` 变成 C，`assignment_version` 自增；C 的 `sync` 得到精简交接包。
4. B 试图使用原 Owner 权限和旧分派版本 `submit`，必须返回 `stale_assignment` 或 `scope_denied`；C 可以正常提交。
5. Web UI 可以看到 B → C 交接事件，且 B 的先前消息仍归 B。

## C. 离线可靠性

B 不在线时，A 可以成功投递 Issue 与 @Mention，服务端重启后 B 能读取，Inbox 读取不 ACK，ACK 不等于回答，重复调用带相同幂等键不产生重复业务事件。

## D. 安全与范围

邀请码过期/重复使用、会话令牌撤销/过期、越权限 Role、声明伪造 actor_id、错误 issue version、跨项目数据访问、Topic 无授权读取均被拒绝，日志不包含任何 invite secret/session capability。

## E. 人类 UI

人类能够管理 Role、发放受限邀请、查看 Actor 的角色/任务/最近同步、查看 Topic / Issue / Inbox，审批接班、提交与验收，重启后数据完整。

## F. 验收证据

Kiro 提交自动化测试命令、真实 MCP 客户端工具调用日志（脱敏）、后台数据库变更记录与截图。没有逐聊天绑定功能的宿主需记录模式 B 的兼容性与安全限制，不能用两次同一个对话的调用冒充两个对话。
