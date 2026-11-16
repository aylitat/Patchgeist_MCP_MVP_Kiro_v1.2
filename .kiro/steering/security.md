---
inclusion: always
---
# 身份与权限安全不变量

每个业务 MCP 调用必须由服务端获得已验证的 Actor；不能信任输入中的 actor_id、role、client_name、model_name。多聊天可共用 MCP transport，绝不能有按连接共享的 mutable `current_actor`。

入职邀请必须为短时、一次性、有作用域（项目、角色、允许模式和授权转交的 Issue）；数据库存安全摘要；成功消费与 Actor/AppSession 创建同事务。

允许两种集成：有独立每聊天认证时使用强绑定；否则需逐 Tool 显式验证高熵会话 capability。后者是本地可信模式的兼容性折中，不能宣称能防止共享宿主中的恶意会话；不得输出到日志、UI 或业务消息。

Handoff 必须在事务中重新指派 Owner 并增加 `assignment_version`；过期 Owner 提交应拒绝。所有权限以数据库 Role/Actor 状态判断，模型 Prompt 不是授权机制。敏感操作拒绝优于隐式降级。
