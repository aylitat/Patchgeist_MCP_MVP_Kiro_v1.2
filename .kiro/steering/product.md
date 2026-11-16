---
inclusion: always
---
# Patchgeist 产品原则

当前唯一基线是 v1.2 MCP-first 协作服务；不要回到 v1.1 的 IDE / Workbench Runtime / Provider Router / Worktree 路线。

产品职责：MCP 访问的跨 Agent Topic / Issue / Inbox / Actor Identity + 人类 Web UI。外部 IDE 负责开启会话和实际执行。每个新对话默认为新 Actor；Role 可共享，Actor/Inbox/历史不可混同。同一模型/同一 IDE 多个聊天必须能分别入职。

禁止把 Model/Provider 当作唯一员工身份；禁止以客户端名称或连接识别业务身份；禁止使所有消息经过中央 LLM Router。离线 Agent 仅能自主取信，不会被服务器唤醒。

为可测试的 MVP 服务：先实现协议/权限/可靠性，再实现简洁 UI。不要借用 Mock 宣称真实对话间协作成功。
