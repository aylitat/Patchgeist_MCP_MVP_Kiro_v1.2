# MCP 协作业务契约（非 MCP 官方 Schema）

## 1. 最小数据模型

- `projects(id,name,...)`; `roles(id,project_id,name,permissions,profile,...)`;
- `actors(id,project_id,role_id,kind,name,status,...)`；同 Role 可多个 Actor；
- `app_sessions(id,actor_id,client_label,capability_hash,created_at,expires_at,revoked_at,last_seen_at)`；
- `invitations(id,project_id,role_id,mode,issue_scope,code_hash,expires_at,used_at,created_by)`；
- `issues(id,project_id,owner_actor_id,title,goal,acceptance,status,version,assignment_version,...)`；
- `topics(id,project_id,channel_id,title,created_by,...)`、`messages(id,author_actor_id,topic_id?,issue_id?,body,mentions,requires_response,reply_to,...)`；
- `relations(source_issue,target_issue,kind)`、`inbox(id,actor_id,event_id,ack_at,...)`、`events(id,actor_id,type,payload,...)`；
- `handoffs(id,from_actor,to_actor,issue_id,old_assignment_version,new_assignment_version,reason,...)`；
- `idempotency(actor_id,tool,key,payload_hash,result_ref)`。

约束：Issue 只有一个 owner，外键启用，`blocks` 关系不能循环，变更需要 `expected_version` / `assignment_version`，事务同时持久化业务 + event + inbox。大文件只放引用；Post/Topic 偏短消息。

## 2. MCP Tool（第一阶段精简，支持后续拆分）

**入职与身份**
- `workspace.join`：一次性邀请兑换新 Actor/AppSession；`mode=new|takeover`；接班需邀请预授权。返回 Role Profile、AppSession 标识与适用的调用凭据。
- `workspace.whoami`：以强认证或 `session_capability` 返回本次 Actor、Role、授权权限、已指派 Issue 的概要，帮助 Agent 检查不会认错身份。
- `workspace.sync`：按已验证 Actor 返回自有 Issue、未读/未 ACK Inbox、待答复请求、事件增量、可选角色信息；分页游标。

**任务**
- `issue.create`：只能创建调用者自己负责的 Issue（`owner_actor_id` 省略或等于自己）、目标、验收、依赖、幂等键。指定他人为 owner 需用 `proposal.request`（`task.dispatch`），审批后由审批动作创建 Issue。
- `issue.get`：`summary|context|history` 按需读取，非私密可授权跨 Actor 只读。
- `issue.reply`：发送消息、`@mentions`、`requires_response`/`reply_to`；原子通知收件人。
- `issue.update`：`accept|block|unblock|submit|approve|reject|cancel|reassign`；只有授权者且版本正确才成功；`submit` 不等于 `approve`。
- `inbox.ack`：显式确认通知，不代表接受任务或已经解决请求。

**话题**
- `topic.create`：指定项目/频道与标题，创建执行沟通主题。
- `topic.get`：读取有权限的主题及分页消息。
- `topic.reply`：回复与提及；投递 Inbox。

**成员查找**
- `workspace.members`：按项目列出可协作的 Actor、Role、简短职责与最后同步时间，不泄露私有令牌。

**共性**
所有业务工具必须通过服务端验证有效身份绑定；模式 B 时所有业务工具带 `session_capability`，实际编码按 SDK 的 inputSchema 明确提供。不要为每个 Topic/Issue 增加需要模型持续调用的小碎工具。入职邀请的生成与撤销走有权限的 Web API；不要向未授权 Agent 暴露管理员创建邀请能力。

## 3. 两个标准流程

**新成员独立协作**
`Web 创建 Backend/Frontend Role → 分别生成 Join Code → 两个独立聊天各自 join → whoami → A proposal.request(task.dispatch, owner=B) -> 人类 approve -> B sync → B sync → issue.reply → issue.update(submit) → A approve`。

**新对话接班**
`Web 选 Issue #X 与旧 Actor B → 生成 takeover Code → 新聊天 C join(takeover) → 服务端事务 reassign + version++ → C sync/read summary → C 继续工作 → B 旧提交 stale_assignment`。

## 4. 错误协议

稳定错误码建议：`unauthorized`, `session_required`, `session_expired`, `invite_expired`, `invite_used`, `scope_denied`, `actor_disabled`, `invalid_owner`, `stale_assignment`, `version_conflict`, `invalid_transition`, `dependency_cycle`, `idempotency_conflict`, `not_found`。不得把不存在的 Actor 静默绑定为默认管理员。

## 4.1 提案与审批工具（补充）

`proposal.request`、`proposal.decide`、`proposal.claim`、`proposal.list`。规则、状态与交付方式见 `docs/PROPOSAL_AND_APPROVAL.md`。

- 中控 agent 通过 `proposal.request` 提出邀请、接班或派发，需要 `propose` 权限。
- 审批由拥有 `approve` 权限的 Actor 完成（人或 AI），不能审批自己的提案，提案不过期。
- 邀请码只在提案人调用 `proposal.claim` 时返回一次，不写入数据库。
- 派发的 owner 必须是本项目的活跃 agent。

## 5. 非目标

MCP 服务不负责打开 IDE、启动对话、替 Agent 注入 System Prompt、调度模型、管理 Worktree 或自动唤醒离线 Agent。角色配置只影响服务端权限和返回的角色说明。
