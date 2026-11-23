# T01 验收证据：MCP 身份隔离 Spike

记录日期：2026-11-16。命令：`npm test`（先编译，再以 `node --test` 运行真实 SDK 客户端测试）。

## 1. 结论

| 问题 | 结论 | 证据等级 |
|---|---|---|
| 官方 SDK 的 Tool 注册、Schema 校验、结构化结果能否工作 | 能。`workspace.join` 与 `workspace.whoami` 通过真实 Client 调用。 | 已由自动化测试验证 |
| 两个独立 MCP 客户端能否各自入职并获得不同 Actor | 能。HTTP 用两个 Client 各自入职（同一角色）；stdio 用两个服务进程共享一个 SQLite 文件。 | 已由自动化测试验证 |
| 同一连接上的第二次 join 能否覆盖第一个身份 | 不能。服务端没有连接级"当前 Actor"，无凭据调用返回 `session_required`。 | 已由自动化测试验证 |
| 重放或并发使用同一邀请码 | 只有一次成功。BEGIN IMMEDIATE + compare-and-set 保证唯一。 | 已测试；变异测试见第 4 节 |
| 重连与重启后能否恢复同一 Actor，且不新建 | 能。凭据哈希查回原 Actor；进程重启后 SQLite 数据仍在。 | 已由自动化测试验证 |
| 伪造 `actor_id` 或 `role_id` 参数 | 被 Schema 拒绝（`.strict()`）。 | 已由自动化测试验证 |
| 与宿主聊天窗口的真实对应关系（同一 IDE 两个对话是否共用 MCP 进程） | **部分验证。** 一个 IDE 对话（chat-A）已完成入职与 whoami；第二个对话（chat-B）尚未入职，两个对话的隔离结果还没有。见第 8 节。 | 部分验证 |

## 2. 所用技术

- 语言与运行时：TypeScript 6.0.3，Node.js 24.18.0。
- MCP SDK：`@modelcontextprotocol/server@2.4.0` 与 `@modelcontextprotocol/client@2.4.0`（v2 稳定线，SDK 声明实现 2026-07-28 规范）。v1 的 `@modelcontextprotocol/sdk` 1.32.2 也可用，但 v2 的无状态模型更符合"不依赖传输会话识别身份"的设计，因此选 v2。
- 校验：zod 4.6.7（SDK 的 `inputSchema` 来源）。
- 存储：Node 内置 `node:sqlite`（DatabaseSync），无原生编译依赖。WAL、外键、busy_timeout 5 秒。迁移使用 `PRAGMA user_version` 的顺序编号迁移。注意：`node:sqlite` 在 Node 文档中仍标为实验性 API，T09 需复核稳定性。
- 测试：`node:test` + SDK 真实 Client，不使用 Mock 或内存伪造的 MCP 连接。

## 3. 实测行为（SDK 与传输）

来源：`docs/evidence/t01-http-observations.json`，由测试运行时生成。

- 协商协议版本：`2025-11-25`（SDK 默认客户端版本）。
- 服务端 `initialize` 返回 HTTP 200，**不返回 `mcp-session-id` 头**。SDK v2 默认对每个请求新建一个 server 实例，不保存每连接状态。因此不能把 `MCP-Session-Id` 当作聊天身份。
- `tools/list` 返回 `workspace.join`、`workspace.whoami`，两者的 `inputSchema.additionalProperties` 均为 `false`。
- SDK 的 `inputSchema` 校验失败时返回 `isError: true` 的工具结果，且 handler 不执行。

## 4. 测试明细与变异测试

- `npm test`：17 项全部通过（HTTP 13 项、stdio 4 项），耗时约 1.5 秒。
- 变异测试：临时注释掉邀请的 `used_at IS NULL` 检查与 CAS 检查后，测试 `redeems an invitation exactly once when several chats race with the same code` 失败；还原后重新编译并全部通过。这证明该测试能检出重复消费。

## 5. 未验证项（必须在 IDE 中手工确认）

本环境只能用 SDK 客户端模拟"两个独立 MCP 客户端"，无法证明 Kiro IDE 中两个聊天的实际行为。以下事项标为未验证：

1. Kiro IDE 是否为同一工作区的每个聊天各启动一个 MCP 子进程，还是多个聊天共用一个进程。
2. Kiro IDE 的 MCP 配置能否为不同聊天设置不同的 HTTP Header（即模式 A 强绑定）。当前大概率不能，需在 IDE 中确认。
3. 模式 B（`session_capability` 放在工具参数）在 IDE 中能否被 Agent 正确传入。

手工验证步骤（未执行，需用户在 IDE 中完成）：
1. 在 `npm run build` 之后，把 MCP 配置指向 `node <项目>/dist/src/mcp/stdio-main.js`，并设置环境变量 `PATCHGEIST_DB_PATH`。（本次未修改 `.kiro/settings/mcp.json`，因为规范要求只在用户要求时配置 MCP。）
2. 在 Kiro IDE 中打开两个新对话，各自读取一次性邀请码并调用 `workspace.join`。
3. 记录两个对话返回的 `actor_id` 是否不同，以及 `whoami` 是否只返回各自的身份。
4. 把结果、脱敏后的工具调用日志和数据库中的 `actors`、`app_sessions` 变化记录在本文件之后。

## 6. 安全边界（模式 B 的已知限制）

- `session_capability` 放在工具参数中，凭据会进入 Agent 上下文。同一 IDE 中能读到另一个对话上下文的代理，可以复制该凭据并冒用其身份。这是 `IDENTITY_AND_HANDOFF.md` 所述的本地可信场景折中，不是强隔离。
- 持有凭据即等于拥有该 Actor。`whoami` 对拿着 B 凭据的 A 连接，会返回 B。这符合能力模型，但意味着凭据不得出现在日志、UI 或消息中。
- 日志测试只能证明 stdio 进程的 stderr 中没有邀请码与凭据；服务端当前不记录任何请求体。
- 会话默认 24 小时有效，尚无续期与轮换机制。
- 每次调用都会更新 `last_seen_at`，这是一次写操作。该值不代表在线状态。

## 7. 本次未实现（留给后续任务）

接班（takeover）、Issue、Topic、Inbox、Web UI、`workspace.sync` 等均不在 T01 范围内。

## 8. IDE 实测记录（2026-11-16，由测试人员提供，未附原始日志）

以下内容来自两位测试人员在 Kiro IDE 中的操作报告。它们不是服务端日志，我无法独立复核。原始工具调用日志还需补充。

### agent1（chat-A，角色 Backend）

| 步骤 | 结果 |
|---|---|
| 1. 无凭据调用 whoami | 返回 `session_required`，isError 为真，message "This tool requires a session capability." |
| 2. join（使用 chat-A 邀请码） | 成功 |
| join 返回的 actor_id | 2c279fe3-ff9a-4efc-9296-48edd27b0dda |
| join 返回的 role | Backend |
| 4. whoami（使用 session_capability） | 返回相同 actor_id，display_name 为 "chat-A" |
| 两个 actor_id 是否一致 | 是 |
| project_id / app_session_id | c2221832-f02f-4729-835f-b21697378adc / 2a3dd167-4ead-4dc7-8949-2750c95b7836 |
| session_expires_at | 2026-11-17T15:15:55.202Z |
| 邀请码与 session_capability 是否出现在输出中 | 否 |
| 能否看到 MCP 调用来源或进程信息 | 否。返回结果中没有客户端或进程标识 |

观察：join 的返回值不含 display_name，而 whoami 含有。这两个工具的返回字段不完全一致，后续可以统一。

### agent2（应为 chat-B）

agent2 收到的是标注为 chat-B 的邀请码，但它被指派的任务是 chat-A 的流程。它停在第 2 步，没有使用该邀请码入职。它只完成了第 1 步：无凭据 whoami 返回 `session_required`，isError 为真。这一行为是正确的，不应为了完成任务而借用其他对话的邀请码。

### 结论

- 无凭据调用被拒绝、单个对话的入职与 whoami 一致，这两点已在 IDE 中观察到。
- 两个 IDE 对话是否得到不同 Actor，目前**还没有结论**，因为 agent2 未完成入职。
- 无法从结果判断两个对话是否共用同一个 MCP 进程。服务端现在不记录请求来源，需要在 IDE 配置中另行确认。
- chat-A 的邀请码已被消费，不能再次使用。

### 待完成

1. 确认 agent2 对应的是 chat-B 还是 chat-A。若为 chat-B，使用未消费的 chat-B 邀请码 join，并与 agent1 的 actor_id 对比。
2. 补充 MCP 调用的原始日志（脱敏后）。
3. 确认 IDE 为每个对话启动的是同一个进程还是各自独立的进程。

### 8.1 日志核对（2026-11-16，我自行只读查询）

- Kiro MCP 日志：`%APPDATA%\Kiro\logs\20261116T215308\window{1,2}\exthost\kiro.kiroAgent\Kiro - MCP Logs.log`
- MCP 配置：`C:\Users\KKOSGPT\.kiro\settings\mcp.json` 中的 `patchgeist` 条目（stdio，`PATCHGEIST_DB_PATH` 指向 `C:\Users\KKOSGPT\.patchgeist\t01-verify.sqlite`）。
- 两个窗口在 23:10:31 各启动了一个 `stdio-main.js` 进程（PID 28828 与 39924），父进程不同，因此两个窗口没有共用同一服务进程。是否同一窗口内的每个聊天各自启动进程，尚未验证。
- window2 日志记录了 4 次 `callTool.ok`（23:15:45 至 23:16:22）。数据库中 chat-A 的 join 时间为 23:15:55，actor_id 与 agent1 报告一致，因此 window2 对应 agent1。
- window1 日志没有任何 `callTool` 记录。agent2 报告的第 1 步 whoami 在日志中找不到，无法确认该调用已发生。
- 数据库中只有一个 IDE 入职记录（chat-A）。chat-B 的邀请码仍未使用。另有一个 23:06 的 `smoke` Actor，来源不明。
- Kiro 日志只记录 `callTool.ok`，不含工具名、参数或会话信息。服务端目前也不记录请求，因此无法从日志中审计每次调用的 Actor。

### 8.2 审计日志（已实现，待 IDE 复测）

- 每次工具调用写入一行 JSON，文件默认为数据库同目录下的 `audit.jsonl`（本次复测为 `C:\Users\KKOSGPT\.patchgeist\audit.jsonl`），可用 `PATCHGEIST_AUDIT_LOG` 覆盖。
- 字段：`ts`、`pid`、`ppid`、`transport`（stdio 或 http）、`tool`、`outcome`、`error_code`、`actor_id`、`app_session_id`。`ppid` 可用于对应 Kiro 的窗口进程。
- 不记录：邀请码、会话凭据、工具参数、display_name。
- 无效 Bearer 被拒绝时记录 `tool: http.auth`。
- 测试：`test/t01-audit.test.ts` 覆盖 HTTP 与 stdio，验证 actor_id、pid 区分，以及文件中不含邀请码与凭据。`npm test` 共 19 项通过。

复测步骤：
1. 在 Kiro 中重新连接 patchgeist MCP 服务，或重启 Kiro，以加载新编译的 `dist`。旧进程仍在运行旧代码，不会写审计记录。
2. 每个对话各自：无凭据调用 whoami；用本对话自己的未使用邀请码调用 join；用返回的 session_capability 调用 whoami。
3. 复测完成后，我会读取 `audit.jsonl`、Kiro 的 MCP 日志和数据库，核对三者是否一致。

### 8.3 复测结果（2026-11-16，审计日志、数据库与 MCP 日志交叉核对）

| 项目 | agent2 | agent1 |
|---|---|---|
| 无凭据 whoami | session_required（审计 15:35:26 有记录） | session_required（审计 15:35:23 有记录） |
| join 返回 actor_id | 31893051-4cb1-4481-9819-c56e61e62d14（审计 15:35:33、数据库 15:35:33.795Z 一致） | 361c4ec1-839c-4f1b-b529-f1b18fcd1ea5（审计 15:35:45、数据库 15:35:45.914Z 一致） |
| app_session_id | e8aef630-35dc-437a-842c-fac804b50fb7 | 1c7becde-2b83-4b9e-9de7-7766901edc75 |
| role | Backend | Backend |
| 同一 actor_id 的 whoami | 一致（审计 15:35:43） | 一致（审计 15:35:51） |
| 进程 | pid 32628，ppid 39180 | pid 32628，ppid 39180 |

核对结论：
- 两个对话都经由同一个 MCP 服务进程（pid 32628）。窗口 1 的 patchgeist 连接在 23:10 后没有任何调用记录，它仍是旧进程 28828，且没有审计功能。
- 两个 Actor 的 ID 与报告一致，两个 AppSession 也不同。身份隔离在 IDE 中成立。
- 两个 Actor 的 display_name 与 client_label 都是 "chat-A"。身份由 actor_id 区分，但名称重复，Web UI 中会难以分辨。
- 两个 Actor 的角色都是 Backend。验收场景 A 要求 A 与 B 分属不同角色，这一点尚未在 IDE 中测试。
- 数据库中已使用的邀请码共 4 个：smoke、chat-A 以及两个新对话。邀请码与标签的对应关系数据库不记录，需由测试人员确认 agent2 实际使用的是哪一个。

仍未验证：
- 不同角色（Frontend 与 Backend）在 IDE 中的区分。
- 窗口 1 中的独立进程与审计。
- IDE 中的重连与跨对话冒用凭据。
- 模式 A（逐对话 Header）。
