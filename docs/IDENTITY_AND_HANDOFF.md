# 会话即员工：角色、身份、入职与交接协议 v1.2

## 1. 四层身份

- **Provider/Model**：外部 AI 能力描述（可选元数据，不用于授权）。
- **Role**：项目里的岗位模板，规定职责、可处理的 Issue 类别、默认展示资料和操作权限；如 `backend`, `frontend`, `reviewer`。
- **Actor**：一个真实存在的协作成员记录（`actor_id`），其本人负责 Issue、发送消息、拥有 Inbox、留下不可篡改的操作历史。即使同一模型/IDE/角色，不同 AI 对话也应成为不同 Actor。
- **AppSession**：某次外部聊天对话主动加入 Patchgeist 的应用级登记（`app_session_id`），对应一个 Actor；不能混用 MCP transport session。重连原对话必须凭有效凭据恢复，而不是创建重复成员。

**人类 Actor** 不需 AppSession；通过 Web 登录以自身身份使用同一 Core 服务。

## 2. 通道隔离现实约束

MCP `MCP-Session-Id` 属于传输会话标识；一个 IDE 可能在多个聊天窗口间共享 MCP 连接和客户端配置，因此服务端无法可靠地自动检测新聊天或区分会话。不能把 `initialize`、同一 WebSocket/TCP 连接、客户端字符串或模型名当作新员工的唯一证据。

推荐实现两个模式：

- **模式 A / 强绑定（优先）**：如果 MCP 宿主支持独立的每对话身份/凭据，使用每个 Actor/AppSession 独立的 HTTP Bearer 授权或独立安全配置；每次请求由认证层得到唯一 Actor。官方 HTTP MCP 认证推荐标准 OAuth 方式；MVP 的本地临时令牌是自有简化实现，不能宣称完整 OAuth 兼容。
- **模式 B / 显式能力令牌（兼容）**：同一 IDE 所有对话共享基础 MCP 客户端身份时，由 `workspace.join` 兑换高熵、短时 AppSession capability，**每个业务 Tool 请求显式带上** `session_capability`，服务端查哈希、有效期、角色作用域、撤销状态后确定 Actor，绝不以所传 `actor_id` 决定操作人。该令牌出现在 Agent 工具上下文中，因此是一种本地可信用户场景的折中，并非针对恶意同宿主对话的强隔离；不得写入日志、UI、Issue 消息或复制给其他对话。若需强安全保证，应要求宿主提供每对话独立认证。

**不允许**在共享 MCP 连接上使用 `workspace.set_current_actor('backend')` 这种全局变量。若业务工具在无能力令牌、且无逐聊天受信凭据时收到操作，应拒绝，而非沿用最近一次绑定。

## 3. 正常加入（new）

1. 人类在 Web UI 创建 Role（如 Frontend）、设置权限和角色说明，并生成一次性、短有效期的入职邀请（绑定 project、role、allowed_mode=`new`，可选初始 Issue；邀请串仅在创建时显示，数据库保存安全摘要）。
2. 人类新开 IDE 聊天，粘贴简短入职指令及邀请代码，Agent 调用 `workspace.join({invite_code,mode:'new',display_name,client_label})`。
3. 服务端原子地消费邀请、创建 Actor + AppSession，并返回 `actor_id`, `app_session_id`, `role_profile`, `scope`，以及在模式 B 中的 `session_capability`。
4. Agent 用 `workspace.whoami` 检查身份，调用 `workspace.sync` 获得 Inbox / 任务。Agent 不应假称系统指令已被 IDE 原生注入；Role Profile 是 MCP 工具返回的协作说明，是否遵守仍取决于外部 Agent。

新对话必须显式入职；在没有 IDE 扩展或启动 Hook 时，MCP Server 无法自行监听“创建新聊天”事件。后续可提供复制入职提示词按钮及 IDE hook 适配器，但本 MVP 不做 IDE 插件。

## 4. 继承（takeover）

1. 人类在 Web UI 选择前任 Actor、需要接替的 Issue 列表、目标 Role 和原因，生成受限接班邀请。新 Agent 不可以随意自选接替别人的任务。
2. 新对话调用 `workspace.join(mode:'takeover', invite_code)`，仍**创建新 Actor**；在事务中将指定 Issue 的 owner_id 指向新 Actor，`assignment_version += 1`，写入 Handoff/Event，原子投递新旧 Actor 的 Inbox；前任 Actor 的历史及消息不改写。
3. 新 Agent 获取一个最小交接包：`issue_id`, 目标、验收条件、当前状态、未解决请求、重要文档引用、消息/事件游标、来源 Actor、`assignment_version`。需要细节时再 `issue.get(mode:'context'|'history')`；不复制旧 IDE 的整个聊天上下文。
4. 旧 AppSession 可以保留只读历史权限以便审计，但其旧的 Owner 写操作与旧 `assignment_version` 的提交会被拒绝。对于多 Issue 接班，仅改变选定范围。
5. 如果接班和前任提交并发发生，必须通过 SQLite 事务 + 版本校验决定唯一顺序。旧负责人不可以在已接班后追加有效交付。

## 4.1 权限与审批（补充）

- 角色携带权限列表 `propose`、`approve`，存于 `roles.permissions`，每次操作从数据库读取。
- agent 不能直接生成邀请码或接班码，只能通过提案（`proposal.request`）请求，由拥有 `approve` 的 Actor（人或 AI）审批，且不能审批自己的提案。
- 审批通过后，邀请码在提案人领取时才创建，并且只返回一次。细节见 `docs/PROPOSAL_AND_APPROVAL.md`。

## 5. 角色调整与安全

- Actor 的 Role 不应由自身任意修改；由人类或授权管理员审批后更改，记录事件并更新有效权限。Role 更改不应隐式更改 Issue owner。
- 同一个 Role 允许多个 Actor 并存；同一个 Actor 在同一个项目只有一个主 Role（MVP），跨项目另行绑定。
- 业务权限由服务器强制验证；Role Profile 的提示词不是安全边界。
- 提供 `workspace.leave` / 撤销入职，以停用 capability 和 AppSession；保留业务历史与交接责任。
- 仅以 `last_seen_at` 表示最近同步时间，不可将它等同真实在线状态。

## 6. 关键反例（必须通过测试）

- 一个 IDE 的两个对话共用基础 MCP 配置：分别用一次性邀请入职，拿到不同 Actor；A 的 `workspace.sync` 不能收到 B 的私人 Inbox，且不可通过声明 `actor_id=B` 假冒 B 更新 Issue。
- B 断线重连并使用原凭据可恢复同一 AppSession，不产生重复 Actor；新开的 C 不得自动复用 B 的身份。
- 新 C 接替 B 的任务后，B 提交旧版本被拒绝，C 使用新 `assignment_version` 提交成功。
- 被撤销、过期或其他角色的邀请码不能重复消费；不同 code 的作用域不能提升权限。
- 没有每聊天安全凭据的宿主，系统应显示“逻辑隔离，无法提供强安全保证”，不能宣传已完成密码学意义的隔离。
