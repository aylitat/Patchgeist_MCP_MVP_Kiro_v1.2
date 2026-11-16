# Patchgeist MCP-first MVP — Requirements v1.2

所有 R01–R08 为 **MUST**。执行由外部 AI/IDE 控制，本项目只提供 MCP 与人类 Web UI。所有功能未开发，需 Kiro 实施和验收。

## R01 项目、Role、Actor、AppSession

- R01.1 WHEN 管理员建立项目/角色，THE SYSTEM SHALL 保存角色职责与服务端操作权限。
- R01.2 WHEN 使用两个新 IDE 对话（相同模型及客户端），THE SYSTEM SHALL 通过显式加入分别创建不同 `actor_id` 和 `app_session_id`。
- R01.3 WHEN 同一 Role 被多个对话使用，THE SYSTEM SHALL 保持不同 Actor 的 Inbox/消息身份/任务责任相互独立。
- R01.4 WHEN 业务工具接收调用，THE SYSTEM SHALL 验证对应的 Actor 会话授权，而非以 `actor_id`、模型名、IDE 名或 MCP Transport Session 推断身份。
- R01.5 WHEN 外部 IDE 不能提供逐聊天鉴权，THE SYSTEM SHALL 支持受限的每次请求显式 session capability 方案，清楚标示安全限制。

## R02 入职与接班

- R02.1 WHEN 人类生成邀请，THE SYSTEM SHALL 将其绑定 project/role/mode/有效期/可接替 Issue 范围，并防止重复使用。
- R02.2 WHEN 新对话调用 `workspace.join(new)`，THE SYSTEM SHALL 原子创建 Actor/AppSession，并返回 Role Profile 与必要初始上下文。
- R02.3 WHEN 新对话通过授权 `takeover` 邀请加入，THE SYSTEM SHALL 创建新 Actor、仅对授权的 Issue 原子地更改 Owner、增加 assignment_version，并记录 Handoff 与通知。
- R02.4 WHEN 旧负责人使用旧 assignment_version 继续提交/修改，THE SYSTEM SHALL 拒绝，并保留旧消息的原作者记录。
- R02.5 WHEN 同一对话凭有效会话凭据重连，THE SYSTEM SHALL 恢复同一 Actor，不重复创建；无法凭证时不得推断自动恢复。

## R03 Topic 与执行沟通

- R03.1 WHEN 有权限的成员创建 Topic，THE SYSTEM SHALL 保存主题、作者、项目/频道及消息。
- R03.2 WHEN 回复带 @Mention 或工作请求，THE SYSTEM SHALL 以被认证 Actor 为作者，向正确收件人 Inbox 原子投递。
- R03.3 WHEN 读取 Topic，THE SYSTEM SHALL 支持权限、分页和可追溯事件；Topic 不承担自动执行模型的职责。

## R04 Issue 工作契约

- R04.1 WHEN 创建 Issue，THE SYSTEM SHALL 保存 title、goal、单个 owner Actor、验收条件、来源和依赖。
- R04.2 WHEN Issue Owner 被重派，THE SYSTEM SHALL 增加 assignment_version 并按事务通知前后责任人。
- R04.3 WHEN Issue 被提交为 READY，THE SYSTEM SHALL 进入 Review 而不是直接 Done。
- R04.4 WHEN 合法 Reviewer/请求方批准 Issue，THE SYSTEM SHALL 使其 Done 并解除满足条件的下游依赖。
- R04.5 WHEN 依赖环、越权变更或并发版本冲突出现，THE SYSTEM SHALL 明确拒绝。

## R05 Inbox、持久化与幂等

- R05.1 WHEN Agent `workspace.sync`，THE SYSTEM SHALL 返回属于该 Actor 的 Issue、Inbox 和增量事件；读取不标记 ACK。
- R05.2 WHEN `inbox.ack`，THE SYSTEM SHALL 仅确认通知，不代表答复/验收。
- R05.3 WHEN 服务端重启，THE SYSTEM SHALL 保留 Issue、消息、Inbox、Handoff、Actor 与游标。
- R05.4 WHEN 同一幂等键重试同一业务命令，THE SYSTEM SHALL 返回同一效果；不同载荷应冲突报错。

## R06 MCP

- R06.1 WHEN 客户端连接，THE SYSTEM SHALL 按实际 MCP SDK 公开可发现的工具及正确 Schema；必须在真实 MCP 客户端完成调用测试。
- R06.2 WHEN 业务工具调用缺少可信身份，THE SYSTEM SHALL 拒绝而不是使用默认 Actor。
- R06.3 WHEN 未被分配 Actor 查询他人私有 Inbox/操作任务，THE SYSTEM SHALL 拒绝。

## R07 人类 Web UI

- R07.1 WHEN 人类访问 Web UI，THE SYSTEM SHALL 查看项目、Role、Actor、Topic、Issue、Inbox、交接、验收及事件。
- R07.2 WHEN 授权管理员发起邀请或接班，THE SYSTEM SHALL 仅创建受限的邀请并记录审计，不能直接启动外部 IDE。
- R07.3 WHEN 人类创建/修改/验收 Issue，THE SYSTEM SHALL 与 MCP 共用一套 Core 校验服务。

## R08 演示与参赛

- R08.1 WHEN 运行 E2E，THE SYSTEM SHALL 证明同模型同 IDE 两对话独立入职、协作、离线恢复、交接与旧 Owner 拒绝。
- R08.2 WHEN 演示使用模拟数据，THE SYSTEM SHALL 明显标注，不得称其是真实多 Agent 测试。
- R08.3 WHEN 提交参赛材料，THE TEAM SHALL 实际使用 Kiro 开发并保留可复现的测试与来源许可记录；按最新赛事规则核对具体要求。
