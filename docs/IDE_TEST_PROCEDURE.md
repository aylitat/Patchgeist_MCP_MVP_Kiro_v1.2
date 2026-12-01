# Kiro IDE 标准测试流程（真实对话验收）

本流程用来验证：同一个 Kiro 窗口、同一个模型的多个对话，能否各自入职为不同的 Actor，并完成协作、接班和重启恢复。自动化演示 `scripts/e2e-demo.mjs` 已用 SDK 客户端验证了这些行为，本流程负责在真实 IDE 里验证。

## 0. 约定

- **对话 A**：后端（Backend）。
- **对话 B**：前端（Frontend）。
- **对话 C**：接班对话（Frontend 角色，接替对话 B 的一个 Issue）。
- **人员 Dana**：人类审批者，只在管理界面中操作。
- 每个对话都必须是**新开的聊天**，不要在同一个对话里切换角色。

邀请码和 `session_capability` 都是秘密。不要把它们粘贴到其他对话，也不要贴进截图或日志。

## 1. 准备（一次性）

1. 编译：在项目根目录运行 `npm run build`。
2. 使用一个新的数据库文件，不要复用 `t01-verify.sqlite`：
   `C:\Users\KKOSGPT\.patchgeist\ide-test.sqlite`
3. 启动管理服务（用于人类界面和生成邀请码）。在 PowerShell 中：

   ```powershell
   $env:PATCHGEIST_DB_PATH = "C:\Users\KKOSGPT\.patchgeist\ide-test.sqlite"
   $env:PATCHGEIST_ADMIN_TOKEN = "<至少 24 个字符的管理员令牌>"
   $env:PATCHGEIST_PORT = "7820"
   npm run serve
   ```

   然后在浏览器打开 `http://127.0.0.1:7820/`，用管理员令牌登录。
4. 配置 Kiro 的 MCP（用户级 `C:\Users\KKOSGPT\.kiro\settings\mcp.json`），让 `patchgeist` 指向同一个数据库：

   ```json
   "patchgeist": {
     "command": "C:\\Program Files\\nodejs\\node.exe",
     "args": ["F:\\project\\Patchgeist_MCP_MVP_Kiro_v1.2\\dist\\src\\mcp\\stdio-main.js"],
     "env": { "PATCHGEIST_DB_PATH": "C:\\Users\\KKOSGPT\\.patchgeist\\ide-test.sqlite" }
   }
   ```

   保存后，在 Kiro 中断开并重新连接 patchgeist，或重启 Kiro。旧进程不会加载新代码。
5. 在 MCP 面板确认 patchgeist 已连接，并能看到 13 个工具：`workspace.join`、`workspace.whoami`、`workspace.sync`、`workspace.members`、`issue.create`、`issue.get`、`issue.update`、`issue.add_dependency`、`issue.reply`、`inbox.ack`、`topic.create`、`topic.get`、`topic.reply`。

## 2. 在管理界面建立团队

1. **Team** 页：新建角色 `Backend`（职责：拥有 API 与服务端）、`Frontend`（职责：拥有界面）。
2. **Team** 页：添加人员 `Dana`，角色选 `Reviewer`（先新建这个角色）。记下 Dana 的 Actor ID。
3. **Team** 页的 Members 表中，记下 Frontend 角色成员的 ID 备用（对话入职后才会出现）。

## 3. 对话 A 入职

1. **Invitations** 页：选角色 `Backend`，有效期 60 分钟，点 **Create code**。邀请码只显示一次，复制它。
2. 新开一个 Kiro 对话（对话 A），粘贴下面的提示词，把 `<邀请码>` 和 `<名字>` 替换掉：

   > 你是一名后端协作成员。只使用 patchgeist 的 MCP 工具。
   > 1. 先调用 `workspace.whoami`，不传凭据，告诉我返回的错误码。
   > 2. 调用 `workspace.join`，参数：`invite_code="<邀请码>"`，`mode="new"`，`display_name="<名字>"`，`client_label="对话 A"`。
   > 3. 告诉我返回的 `actor_id`、`role.name` 和 `session_expires_at`。
   > 4. 之后每次调用 patchgeist 的工具（除了 join 与不带凭据的 whoami），都必须把返回的 `session_capability` 放在参数 `session_capability` 中。不要把这个值告诉其他对话。
   > 5. 调用 `workspace.whoami`（带凭据），确认 `actor_id` 与第 3 步一致。
   邀请码= pgi_lh76Abeucm9MsX6FI81Zbn8aGK4CFfn2



3. 记录：第 1 步的错误码、`actor_id`、`whoami` 结果是否一致。

> 工具默认值（已实现）：`workspace.join` 的 `mode` 省略时为 `new`；`display_name` 省略时使用 `client_label`，两者都省略时生成 `Agent-xxxxxx`。`issue.create` 省略 `owner_actor_id` 时由调用者自己担任 owner。`invite_code`、`expected_version`、`expected_assignment_version`（owner 动作）、`title`、`goal`、`acceptance` 仍然必填。

## 4. 对话 B 入职

与对话 A 相同，但邀请码选 **Frontend** 角色新建的那个，`client_label="对话 B"`。

记录：`actor_id` 必须与对话 A 不同，角色显示为 Frontend。

## 5. 协作链路（逐步执行，每步都写明工具、参数和期望结果）

**开始前**：A、B 都已入职，并且各自拿到了 `actor_id` 和 `session_capability`。在数据库里确认：`ide-test.sqlite` 的 actors 表中有两条 kind 为 agent 的记录。

需要的 ID：

| 名称 | 来源 |
|---|---|
| A 的 actor_id | 对话 A 的 `workspace.join` 返回值中的 `actor_id` |
| B 的 actor_id | 对话 B 的 `workspace.join` 返回值中的 `actor_id` |
| Dana 的 actor_id | `C:\Users\KKOSGPT\.patchgeist\ide-test-ids.txt` 中 `dana=` 那一行 |
| A、B 的 session_capability | 各自 `workspace.join` 返回值中的 `session_capability`，只给本对话使用 |

每个对话在调用工具时，都要把**自己的** `session_capability` 放进参数。不要把 A 的凭据给 B，反之亦然。

### 5.1 对话 A 分配 Issue

在**对话 A** 中，让它先调用 `proposal.request`，参数如下（把尖括号内容替换掉）。`issue.create` 不能指定其他 Actor 为 owner，会返回 `scope_denied`：

```json
{
  "session_capability": "<A 的 session_capability>",
  "kind": "task.dispatch",
  "owner_actor_id": "<B 的 actor_id>",
  "reviewer_actor_id": "<Dana 的 actor_id>",
  "title": "Paged items endpoint",
  "goal": "The frontend needs a paged list of items.",
  "acceptance": "GET /items returns items and next_cursor."
}
```

期望：`isError` 为 false；`status` 为 `pending`。然后由 **Dana** 在审批页（或 `POST /api/proposals/<proposal_id>/decide`，`decision="approve"`）批准。批准后，`proposal.list` 中该提案的 `result.issue_id` 即为 **ISSUE**；对话 B 用 `issue.get` 读取它，期望 `version` 为 1，`assignment_version` 为 1。

### 5.2 对话 A 确认自己收不到 B 的通知

在**对话 A** 中调用 `workspace.sync`，参数只有 `session_capability`。

期望：`inbox.items` 中没有 `issue_id` 等于 ISSUE 的条目。

### 5.3 对话 B 收到分配通知

在**对话 B** 中调用 `workspace.sync`，参数只有 `session_capability`。

期望：`inbox.items` 中有一条 `kind` 为 `issue.assigned`、`issue_id` 为 ISSUE 的条目；`owned_issues` 中有 ISSUE。

### 5.4 对话 B 接受 Issue

在**对话 B** 中调用 `issue.update`：

```json
{
  "session_capability": "<B 的 session_capability>",
  "issue_id": "<ISSUE>",
  "action": "accept",
  "expected_version": 1,
  "expected_assignment_version": 1
}
```

期望：`status` 为 `in_progress`；`version` 为 2。

### 5.5 对话 B 提问，要求 A 回复

在**对话 B** 中调用 `issue.reply`：

```json
{
  "session_capability": "<B 的 session_capability>",
  "issue_id": "<ISSUE>",
  "body": "Is the cursor opaque or a number?",
  "mentions": ["<A 的 actor_id>"],
  "requires_response": true
}
```

期望：`isError` 为 false。记下返回的 `message_id`，下面称为 **QID**。

### 5.6 对话 A 看到待回复的问题

在**对话 A** 中调用 `workspace.sync`。

期望：`pending_responses` 中有一条 `message_id` 等于 QID。

### 5.7 对话 A 回复

在**对话 A** 中调用 `issue.reply`：

```json
{
  "session_capability": "<A 的 session_capability>",
  "issue_id": "<ISSUE>",
  "body": "Opaque string.",
  "reply_to_message_id": "<QID，去掉引号，写成数字>"
}
```

期望：`isError` 为 false。

### 5.8 待回复列表清空

在**对话 A** 中再次调用 `workspace.sync`。

期望：`pending_responses` 为空数组。

### 5.9 负面检查：A 不是 owner，不能提交

说明：此时 Issue 处于 `in_progress`。`accept` 只在 `open` 下合法，用它测试会得到 `invalid_transition`，测不到权限。这里改用 `submit`：它在 `in_progress` 下合法，且只有 owner 能做。

在**对话 A** 中调用 `issue.update`：

```json
{
  "session_capability": "<A 的 session_capability>",
  "issue_id": "<ISSUE>",
  "action": "submit",
  "expected_version": 2,
  "expected_assignment_version": 1
}
```

期望：`isError` 为 true，`error.code` 为 `scope_denied`。

### 5.10 B 提交审查

在**对话 B** 中调用 `issue.update`：

```json
{
  "session_capability": "<B 的 session_capability>",
  "issue_id": "<ISSUE>",
  "action": "submit",
  "expected_version": 2,
  "expected_assignment_version": 1
}
```

期望：`status` 为 `review`（不是 `done`）；`version` 为 3。

### 5.11 Dana 批准（在管理界面操作，不是在对话里）

1. 打开 http://127.0.0.1:7820/，用令牌登录。
2. 点击 **Issues** 页签。
3. 在 **Acting as** 下拉框中选 **Dana (reviewer)**。
4. 点击表格中的 "Paged items endpoint" 那一行。
5. 点击 **approve** 按钮。

期望：页面显示 `Status done`；`version` 为 4。

### 5.12 负面检查：已完成的 Issue 不能再接受

在**对话 B** 中调用 `issue.update`：

```json
{
  "session_capability": "<B 的 session_capability>",
  "issue_id": "<ISSUE>",
  "action": "accept",
  "expected_version": 4,
  "expected_assignment_version": 1
}
```

期望：`isError` 为 true，`error.code` 为 `invalid_transition`。

完成 5.1 到 5.12 后，进入第 6 节（接班）。

## 6. 接班（对话 B 到对话 C）

1. 让对话 A 再提交一个 `task.dispatch` 提案（`owner_actor_id` 填对话 B），由 Dana 批准，记下批准后的 `issue_id`（下称 ISSUE2）。
   - 之后检查：`version` 为 1，`assignment_version` 为 1。
2. 在对话 B 中接受 ISSUE2：`issue.update`，`action="accept"`，`expected_version=1`，`expected_assignment_version=1`。期望 `status` 为 `in_progress`，`version` 为 2。
3. 在对话 B 中给 ISSUE2 留一条说明：`issue.reply`，`issue_id` 为 ISSUE2，`body` 为 "My note before leaving."。
   - 没有这一步，第 5 步第 3 项无法检查，因为接班后没有前任的消息可读。
4. 以上三步都确认后，再执行下面的第 2 步。
2. **Invitations** 页的 **Takeover** 区：选前任 = 对话 B 的 Actor，勾选第二个 Issue，角色选 `Frontend`，点 **Create takeover code**。
3. 新开一个 Kiro 对话（对话 C），用接班邀请码调用 `workspace.join`，`mode="takeover"`。返回的 `handoff.issues` 应包含第二个 Issue，`from_actor_id` 为对话 B。
4. 在对话 B 中调用 `issue.update` 对第二个 Issue 执行 `block`（用旧的 `expected_assignment_version`）：应返回 `scope_denied`。
5. 在对话 C 中调用 `issue.get`：应能看到对话 B 的说明，作者仍是对话 B。
6. 在对话 C 中调用 `issue.update`，`action="block"`，`expected_version` 与 `expected_assignment_version` 用返回的新值：应成功。

## 7. 重启恢复

1. 在 Kiro 中断开 patchgeist 并重新连接（或重启 Kiro）。
2. 在对话 A 中，用它保存的 `session_capability` 调用 `workspace.whoami`：应返回同一个 `actor_id`。
3. 调用 `issue.get` 查看第一个 Issue：仍为 `done`。

说明：如果对话 A 在重启后已经丢失了它的 `session_capability`（例如聊天被清空），它不能恢复身份，只能新开对话重新入职。这是设计要求，不是缺陷。

## 8. 需要记录的证据

对每一步，记录：工具名、返回的错误码或关键字段（`actor_id`、`status`、`version`）。凭据和邀请码要打码。

另外保存：

- 审计日志 `C:\Users\KKOSGPT\.patchgeist\audit.jsonl` 中，本次测试的行。关注 `transport`、`pid`、`ppid`、`actor_id`、`error_code`。
- Kiro MCP 日志：`%APPDATA%\Kiro\logs\<最新时间戳>\window*\exthost\kiro.kiroAgent\Kiro - MCP Logs.log` 中的 patchgeist 行。
- 管理界面截图：Team、Issues（approve 之后）、Topics。
- 数据库核对（只读）：`actors`、`app_sessions`、`invitations`、`handoffs`。

## 9. 通过标准

| 编号 | 检查 | 期望 |
|---|---|---|
| I-1 | 对话 A 无凭据调用 whoami | `session_required` |
| I-2 | 对话 A、B 入职 | 不同 `actor_id`，角色分别为 Backend、Frontend |
| I-3 | 对话 A 的收件箱不含对话 B 的通知 | 不包含 |
| I-4 | 对话 A 调用 accept（非 owner） | `scope_denied` |
| I-5 | 对话 B 的 submit | 进入 `review`，不是 `done` |
| I-6 | 对话 A 的 pending 在回复后清空 | 为空 |
| I-7 | Dana 批准 | `done` |
| I-8 | 对话 B 对 done 的 Issue 再 accept | `invalid_transition` |
| I-9 | 接班对话 C 入职 | 新 `actor_id`，`handoff` 含第二个 Issue |
| I-10 | 对话 B 在接班后写第二个 Issue | `scope_denied` |
| I-11 | 对话 C 读到对话 B 的说明 | 作者为对话 B |
| I-12 | 重启后对话 A 的身份 | 同一 `actor_id` |
| I-13 | 审计日志 | 含 `stdio` 与 `http` 行（若 IDE 用 stdio 则为 stdio）；错误码被记录 |

## 9b. 提案与审批测试（中控 agent）

前提：Coordinator 角色（`propose`）已存在；Reviewer 角色（`approve`）已授权；Dana 属于 Reviewer。

1. **生成中控的邀请码**：管理界面 Invitations → 角色选 Coordinator → Create code。
2. **新开对话 M（中控）**：`workspace.join`，`mode="new"`，`display_name="Central"`，`client_label="对话 M"`。记下凭据，只在对话 M 中使用。
3. **对话 M 提交提案（邀请）**：`proposal.request`，`kind="invite.new"`，`role_id` 填 Frontend 角色的 ID。期望：`status` 为 `pending`。记下 `proposal_id`。
4. **Dana 审批**：管理界面 → Approvals 页 → Deciding as 选 Dana → 对该提案点 approve。期望：状态变为 `approved`。
5. **对话 M 领取码**：`proposal.claim`，`proposal_id` 填上一步的 ID。期望：返回 `invite_code`（`pgi_` 开头），只出现一次。
6. **新开对话 N**：用 `invite_code` 调用 `workspace.join`，`mode="new"`。期望：角色为 Frontend。
7. **负面检查**：对话 M 调用 `proposal.decide` 批准自己的提案，期望 `scope_denied`。

通过标准：步骤 3 为 pending；步骤 4 后为 approved；步骤 5 只返回一次，再次领取返回 `invalid_transition`；步骤 6 入职成功；步骤 7 被拒绝。

## 10. 已知局限（测试时可能遇到，不算失败）

- IDE 聊天里的模型可能在工具调用前改写参数，或忘记传 `session_capability`。这时服务端返回 `session_required`，应重新提示。
- 如果 Kiro 对同一个窗口只启动一个 patchgeist 进程，审计日志中对话 A 与 B 的 `pid` 相同。身份由凭据决定，不由进程决定，这是预期结果。
- 本流程中的 Dana 是人类成员，通过管理界面操作，不是 Agent。
- 结果要写进 `docs/evidence/T08-ide-run.md`（自行创建）。
