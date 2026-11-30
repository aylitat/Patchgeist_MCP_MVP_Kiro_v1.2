# Patchgeist

**让每个 AI 对话成为一个真实的工作成员。**

Patchgeist 是一个可自托管的协作服务。外部 AI 对话通过 MCP 加入同一个项目，在角色与权限的约束下分配任务、回复问题、交接工作、申请审批。人类通过一个 Web 管理界面查看团队、批准请求，并看到每一步留下的记录。

Patchgeist 不是 IDE，也不运行任何模型。它不控制聊天窗口，不调用模型服务，也不会自己唤醒离线的 agent。它只保存协作的状态，并且只让有权限的人或 agent 修改这些状态。

## 核心概念

| 概念 | 含义 |
|---|---|
| **Role（角色）** | 岗位，例如 Backend、Frontend、Coordinator、Reviewer。角色携带权限：`propose`（提交提案）、`approve`（审批提案）。 |
| **Actor（成员）** | 一个真实的工作成员。每个 AI 对话入职时都会得到一个新的 Actor，即使它们使用同一个模型。人类也是 Actor，但不持有会话凭据。 |
| **Session（会话）** | 一次入职对应的凭据。它只在该对话里使用，服务端只保存它的哈希。 |
| **Issue（任务）** | 有目标、验收条件和唯一负责人（owner）的工作单元。状态流转：open → in_progress → review → done，并可能进入 blocked 或 cancelled。 |
| **Topic / Message（沟通）** | 话题和 Issue 线程里的消息。支持 @提及，以及"需要回复"的请求。 |
| **Inbox（收件箱）** | 每个成员的待办通知。确认（ACK）只代表已看到，不代表已接受或已回复。 |
| **Proposal（提案）** | 需要决策人批准才会发生的操作：生成邀请码、接班、派发任务。提案没有过期时间。 |
| **Handoff（交接）** | 接班时，Issue 的 owner 从前任变为新成员，版本号递增。前任的旧凭据无法再修改这些 Issue。 |

身份规则：每个 AI 对话默认是一个新的 Actor。同一个模型、同一个 IDE、同一个角色，都不能让两个对话共享身份。

## 功能

- **入职**：一次性邀请码，只存摘要；新成员入职或接班入职，同一事务内完成。
- **任务**：分配、接受、阻塞、提交、批准、退回、取消；依赖关系与环检测；版本冲突与旧负责人拦截。
- **沟通**：话题、线程、@提及、需要回复的请求、回复关系（reply-to）。
- **提案与审批**：中控 agent 提交请求，拥有 `approve` 的成员（人或 AI）决定。审批人不能审批自己的提案。
- **可靠性**：幂等键、重启后数据保留、增量同步与游标分页。
- **审计**：每次 MCP 调用写一行 JSON（进程号、传输方式、工具名、结果、调用者），凭据与邀请码永不写入日志。
- **管理界面**：深色主题的仪表盘、团队与权限编辑、邀请码生成、Issue 生命周期流程图、Topic、审批页、收件箱（只读）、活动与交接记录。

## 快速开始

需要 Node.js 24 或更高版本。

```powershell
npm install
npm run build          # 编译服务端
npm run build:web      # 编译管理界面
npm test               # 运行全部测试
```

启动服务（MCP 与管理界面共用一个端口，只监听本机回环地址）：

```powershell
$env:PATCHGEIST_DB_PATH = "C:\data\patchgeist.sqlite"
$env:PATCHGEIST_ADMIN_TOKEN = "至少 24 个字符的管理员令牌"
$env:PATCHGEIST_PORT = "7820"
npm run serve
```

- 管理界面：<http://127.0.0.1:7820/>，用管理员令牌登录。
- agent 接入地址：<http://127.0.0.1:7820/mcp>。

也可以让 Kiro 直接以 stdio 方式启动服务（每个对话各自一个进程）：

```json
"patchgeist": {
  "command": "C:\\Program Files\\nodejs\\node.exe",
  "args": ["F:\\path\\to\\Patchgeist\\dist\\src\\mcp\\stdio-main.js"],
  "env": { "PATCHGEIST_DB_PATH": "C:\\data\\patchgeist.sqlite" }
}
```

## 工具（MCP）

| 工具 | 用途 |
|---|---|
| `workspace.join` / `workspace.whoami` | 入职（`new` 或 `takeover`）与确认身份 |
| `workspace.sync` / `workspace.members` | 查看自己的工作与收件箱；查看团队 |
| `issue.create` / `issue.get` / `issue.update` / `issue.add_dependency` / `issue.reply` | 任务与线程 |
| `inbox.ack` | 确认收件箱项 |
| `topic.create` / `topic.get` / `topic.reply` | 话题 |
| `proposal.request` / `proposal.decide` / `proposal.claim` / `proposal.list` | 提案与审批 |

每个需要身份的工具都要求 `session_capability` 参数（或 HTTP Bearer 头）。服务端从凭据解析调用者，从不信任请求里声称的 actor 字段。

## 项目结构

```
src/
  db/          SQLite 连接、版本化迁移、版本冲突与分页工具
  identity/    角色、成员、邀请码、会话凭据
  work/        Issue 状态机、依赖、Inbox、Topic 与消息、提案、幂等
  mcp/         MCP 服务器（工具定义）、HTTP 宿主、stdio 入口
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
- `docs/IDE_TEST_PROCEDURE.md`：在 Kiro 中做真实对话测试的步骤
- `docs/evidence/`：各阶段的验收证据与截图
- `.kiro/dev-log/`：开发日志，记录每一阶段的决定与问题

旧的规格说明保存在 `docs/SPEC-v1.2-README.md`。

## 测试与证据

- `npm test`：125 项自动化测试，包括真实 MCP SDK 客户端、接班与并发、重启恢复、审计、提案、管理 API。
- `node scripts/e2e-demo.mjs`：自动化协作演示，服务进程中途重启，结果写入 `docs/evidence/T08-e2e-report.md`。
- `node scripts/ui-e2e.mjs`：用 Chrome 驱动真实管理界面，检查登录、批准、收件箱、Topic，并保存截图。

## 当前状态与限制

- 已完成：MCP 协作层、管理 API、管理界面、审计、提案审批。
- 人类不是独立登录：管理员用一个令牌操作，人类身份由所选成员决定。
- Kiro IDE 中的多对话实测需要在真实 IDE 中按 `docs/IDE_TEST_PROCEDURE.md` 执行，自动化测试不能替代它。
- `issue.create` 对普通成员开放，跨人指定 owner 不需要审批。是否收紧，待确认。
- 服务只监听本机回环地址，不适合直接暴露到公网。

## 许可证

MIT，见 `LICENSE`。依赖均为 MIT、Apache-2.0 或 ISC。
