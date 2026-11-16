# 交给 Kiro 的执行指令

请开发 **Patchgeist v1.2 MCP-native Agent Collaboration MVP**。首先阅读 `.kiro/steering/*.md`、`docs/PRODUCT_BASELINE.md`、`docs/IDENTITY_AND_HANDOFF.md`、`docs/MCP_CONTRACT.md`、`docs/ACCEPTANCE_SCENARIOS.md`，以及 `.kiro/specs/patchgeist-mcp-mvp/requirements.md`、`design.md`、`tasks.md`。

此 v1.2 是**当前唯一产品范围**，替代 v1.1 的 IDE/Workbench/Runtime/模型路由路线。实现一个后端 MCP + HTTP API + SQLite，以及供人类管理的轻量 Web UI。**不启动模型、不控制外部聊天窗口、不调用 Provider、不管理 Worktree、不做 A2A。**

优先实施第一个难点：一个 IDE 内两个新对话使用同一个模型，分别入职为 Backend 与 Frontend；后端并不能通过模型名、IDE 名、MCP TCP 连接或共享 Transport Session 被识别为前端。必须实现明确的角色授权、Actor 唯一身份、Application Session 绑定。若宿主无法提供逐聊天身份，使用独立的一次性入职码和每次调用均需验证的会话凭据；不得假称 MCP 能感知聊天窗口创建。

按 `tasks.md` 顺序开发：先查明目标 MCP 客户端的身份隔离能力并记录实测，再落数据模型、MCP 工具、前端、人类操作、交接和 E2E。所有 Tool 都必须通过正式 MCP SDK 集成测试；使用两个独立真实 MCP 客户端或两个真实 IDE 对话验收身份区分。每完成任务更新 checkbox 并附测试记录，不能仅凭代码存在勾选。

开始时先报告拟用语言、框架、SQLite 迁移方式、目标 MCP SDK/版本和已验证的客户端行为。没有真实验证的能力标记为未验证，不能借用 Mock 宣称完成。
