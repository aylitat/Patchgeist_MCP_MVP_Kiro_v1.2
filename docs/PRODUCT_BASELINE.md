# 产品冻结基线 v1.2 — MCP-first 协作系统

## 定位

Patchgeist 是独立的、可自托管的 **MCP 协作中间服务**：外部独立 Agent/聊天对话通过 MCP 在同一项目下进行任务管理、执行沟通、异步交接。人类通过只读与授权可写的轻量 Web UI 查阅和管理。并非 IDE，且没有内置 Agent 推理或执行器。

## 用户故事

- 我在一个 IDE 内打开三个使用相同 Claude 模型的对话，分别让它们担任 Frontend、Backend、Reviewer；它们应是三个不同 Actor，拥有不同的责任、Inbox 与操作历史。
- 我打开新的对话时可以创建新员工，也可以授权它接替离线前任；不能把它误认为先前对话，也不需要复制完整历史聊天。
- Agent A 可向 Agent B 创建 Issue，B 离线也不会丢通知；B 主动同步 Inbox、答复、交付；A 或授权 Reviewer 验收。
- 人类可以在 Web UI 查看成员、角色、话题、Issue、消息、通知、交接记录；可创建、重派、验收，但 Web UI 不运行任何 Agent。

## P0（必须完成）

1. Project、Role（岗位）、Actor（独立工作成员）、AppSession（一次 AI 对话的应用级身份绑定）、Issue、Topic、Message、Inbox、Event、Handoff；不可混淆 Model/Provider、Role、Actor、Session。
2. 对话入职：Web UI 生成角色限定的短时一次性邀请；新对话通过 MCP `workspace.join` 兑换；返回可用工作说明与权限。相同 IDE + 相同模型的两个对话得到不同 Actor。
3. 当 IDE 不能提供逐聊天认证时，使用**每次 Tool 调用都携带并验证**的会话凭据，或要求每个对话单独配置 MCP 身份；共享传输 Session 不能隐式记住“当前 Actor”。
4. 入职 `new` 与接班 `takeover`；接班由人类/授权管理者批准，事务中更新 Issue owner、`assignment_version`、审计与 Inbox；旧 Actor 无法以旧执行权修改任务。
5. 项目内 Topic（工作沟通）、Issue（明确目标与验收的任务）、Inbox（持久待办）及 @mentions / requires_response。Issue 仅一个当前负责人。
6. 增量同步、Inbox 显式 ACK 与请求正式答复分离；幂等、分页、重启恢复与权限控制。
7. 轻量 Web UI：项目/角色/成员、发放入职邀请、话题、Issue 列表/详情、Inbox/事件、审批交接、验收与重派。
8. 使用真实 MCP 客户端验证「同模型两对话→不同角色→创建协作 Issue→回复→提交→验收→新对话接替」全链路；模拟模式必须明确标注。

## 明确不在 MVP

- 自建 IDE、对话窗口管理、Agent Runtime、API 模型 Provider、Magpie Routing Group、Token 费用统计、自动 Planner/AI Router、Git Worktree、文件编译测试、A2A、在线唤醒、自动执行、复杂组织体系、移动端。

这些都是未来可选扩展，不应成为本次 P0 的开发依赖。

## 身份规则

**一个新对话默认产生新 Actor 与新 AppSession。** 断线重连同一对话时，在拥有原会话凭据的前提下可恢复同一绑定；不能依据 Transport Session 或 IDE 名称自动判断。接替旧工作时**是新 Actor 接受旧 Issue**，不是冒用旧 Actor。Role 可以复用，Actor 不可以共用身份。

## 参赛说明

本文件是开发规范，不是已完成应用。新项目仓库、许可证、真实 Kiro 工作记录、发布与视频应根据最新 Kiroween 官方规则独立核验，且披露受许可约束的代码来源。
