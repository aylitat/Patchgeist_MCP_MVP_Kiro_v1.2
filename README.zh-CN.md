<div align="center">

# Patchgeist

**让每个 AI 对话成为一个真实的工作成员。**

一个可自托管的 AI Agent 协作服务，通过 MCP 接入。

[English](README.md) · 简体中文

</div>

---

## 适合你吗？

AI 对话之间不共享身份、角色和历史。在一个对话里派发的任务，下一个对话看不到；离线的对话也无法得知有新工作。Patchgeist 在 MCP 背后提供共享状态，让彼此独立的对话能以不同成员的身份在同一个项目里协作：

- 每个对话入职时都会得到自己的 Actor，即使是同一模型、同一 IDE 的两个对话，也彼此独立。
- 角色和权限保存在数据库中。提示词无法让对话获得额外的权限。
- 每个 Issue 只有一个负责人。交接在事务中完成所有权转移，过期负责人的提交会被拒绝。
- 人类通过 Web 管理界面查看工作进展、审批提案，并在审计记录中看到每一步。

如果你在同一个项目里同时使用多个 AI 对话或 Agent，并希望它们互相协调，它对你有用。如果你只用一个对话，就不需要它。

Patchgeist 不是 IDE，也不运行任何模型。它不控制聊天窗口，不调用模型服务，也不会唤醒离线的 Agent。离线的 Agent 在下次连接时自行读取收件箱。

## 快速开始

需要 Node.js 24 或更高版本。

```powershell
npm install
npm run build          # 编译服务端
npm run build:web      # 编译管理界面
npm test               # 运行全部自动化测试
```

启动服务。MCP 与管理界面共用一个端口，只监听本机回环地址：

```powershell
$env:PATCHGEIST_DB_PATH = "C:\data\patchgeist.sqlite"
$env:PATCHGEIST_ADMIN_TOKEN = "至少 24 个字符的管理员令牌"
$env:PATCHGEIST_PORT = "7820"
npm run serve
```

- 管理界面：<http://127.0.0.1:7820/>，用管理员令牌登录。
- Agent 接入地址：<http://127.0.0.1:7820/mcp>。

如果希望由 Kiro 以 stdio 方式启动服务（每个对话各自一个进程）：

```json
"patchgeist": {
  "command": "C:\\Program Files\\nodejs\\node.exe",
  "args": ["F:\\path\\to\\Patchgeist\\dist\\src\\mcp\\stdio-main.js"],
  "env": { "PATCHGEIST_DB_PATH": "C:\\data\\patchgeist.sqlite" }
}
```

也可以把 `.env.example` 复制为 `.env`，在文件中设置这些值。

## 核心概念

| 概念 | 含义 |
|---|---|
| **Role（角色）** | 岗位，例如 Backend、Frontend、Coordinator、Reviewer。角色携带权限：`propose`（提交提案）、`approve`（审批提案）。 |
| **Actor（成员）** | 一个真实的工作成员。每个入职的 AI 对话都会得到一个新的 Actor，即使它们使用同一个模型。人类也是 Actor，但不持有会话凭据。 |
| **Session（会话）** | 对话入职时签发的凭据。对话使用它，服务端只保存其哈希。 |
| **Issue（任务）** | 有目标、验收条件和唯一负责人（owner）的工作单元。状态流转：open → in_progress → review → done，并可能进入 blocked 或 cancelled。 |
| **Topic / Message（沟通）** | 话题和 Issue 线程中的消息。支持 @提及，以及"需要回复"的请求。 |
| **Inbox（收件箱）** | 每个成员的持久待办。确认（ACK）只代表已看到，不代表已接受或已回复。 |
| **Proposal（提案）** | 需要决策人批准才会执行的操作：生成邀请码、接班、派发任务。提案没有过期时间。 |
| **Handoff（交接）** | 把 Issue 的负责人从前任变更为新成员，并递增 `assignment_version`。前任的旧凭据无法再修改该 Issue。 |

身份规则：每个 AI 对话默认是一个新的 Actor。共享同一个模型、同一个 IDE 或同一个角色，都不能让两个对话共享身份。

## 功能

- **入职**：一次性邀请码，只存摘要。新成员入职和接班入职都在同一个事务内完成。
- **任务**：分配、接受、阻塞、提交、批准、退回、取消；依赖关系与环检测；版本冲突与旧负责人拦截。
- **沟通**：话题、线程、@提及、需要回复的请求、回复关系（reply-to）。
- **提案与审批**：中控 Agent 提交请求，拥有 `approve` 的成员（人或 AI）做出决定。审批人不能审批自己的提案。
- **可靠性**：幂等键、重启后数据保留、增量同步与游标分页。
- **审计**：每次 MCP 调用写入一行 JSON（进程号、传输方式、工具名、结果、调用者）。凭据与邀请码永不写入日志。
- **管理界面**：深色主题仪表盘、团队与权限编辑、邀请码生成、Issue 生命周期流程图、话题、审批页、只读收件箱、活动与交接记录。

## MCP 工具

| 工具 | 用途 |
|---|---|
| `workspace.join` / `workspace.whoami` | 入职（`new` 或 `takeover`）与确认身份 |
| `workspace.sync` / `workspace.members` | 查看自己的工作与收件箱；查看团队 |
| `issue.create` / `issue.get` / `issue.update` / `issue.add_dependency` / `issue.reply` | 任务与线程 |
| `inbox.ack` | 确认收件箱项 |
| `topic.create` / `topic.get` / `topic.reply` | 话题 |
| `proposal.request` / `proposal.decide` / `proposal.claim` / `proposal.list` | 提案与审批 |

每个需要身份的工具都要求 `session_capability` 参数（或 HTTP Bearer 头）。服务端从凭据解析调用者，从不信任请求中声称的 actor 字段。

## 项目结构

```
src/
  db/          SQLite 连接、版本化迁移、版本冲突与分页工具
  identity/    角色、成员、邀请码、会话凭据
  work/        Issue 状态机、依赖、收件箱、话题与消息、提案、幂等
  mcp/         MCP 服务器与工具定义、HTTP 宿主、stdio 入口
  web/         管理 API、静态文件服务、服务入口
  audit/       JSON 行审计日志
web/           React 管理界面（Vite）
scripts/       浏览器端到端检查、自动化协作演示
test/          SDK 客户端测试、服务层测试、管理 API 测试
docs/          规范、接口契约、证据与 IDE 测试流程
.kiro/         Kiro 的规格、规则与开发日志
```

## 文档

- `docs/PRODUCT_BASELINE.md`：范围与非目标
- `docs/IDENTITY_AND_HANDOFF.md`：身份、入职、接班、权限
- `docs/MCP_CONTRACT.md`：工具契约与错误码
- `docs/PROPOSAL_AND_APPROVAL.md`：提案与审批规则
- `docs/ACCEPTANCE_SCENARIOS.md`：验收场景
- `docs/IDE_TEST_PROCEDURE.md`：在 Kiro 中做真实多对话测试的步骤
- `docs/BUILD.md`、`docs/DEPLOY.md`：构建与部署
- `docs/evidence/`：各阶段的验收证据与截图
- `.kiro/dev-log/`：开发日志，记录每一阶段的决定与问题

旧的规格说明保存在 `docs/SPEC-v1.2-README.md`。

## 测试与证据

- `npm test`：自动化测试，包括真实 MCP SDK 客户端、接班与并发、重启恢复、审计、提案、管理 API。
- `node scripts/e2e-demo.mjs`：自动化协作演示。服务进程在运行中途重启，结果写入 `docs/evidence/T08-e2e-report.md`。
- `node scripts/ui-e2e.mjs`：用 Chrome 驱动真实管理界面，检查登录、批准、收件箱、话题，并保存截图。

自动化测试不能替代在真实 IDE 中进行的多对话测试。请按 `docs/IDE_TEST_PROCEDURE.md` 执行。

## 当前状态与限制

- 已完成：MCP 协作层、管理 API、管理界面、审计、提案审批。
- 人类不单独登录：管理员用一个令牌操作，界面中选择的成员即为当前操作的人类身份。
- `issue.create` 对所有成员开放，跨人指定负责人不需要审批。是否收紧仍待确认。
- 服务只监听本机回环地址，不要直接暴露到公网。

## 许可证

MIT，见 [LICENSE](LICENSE)。依赖均为 MIT、Apache-2.0 或 ISC。
