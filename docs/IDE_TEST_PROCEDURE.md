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

3. 记录：第 1 步的错误码、`actor_id`、`whoami` 结果是否一致。

## 4. 对话 B 入职

与对话 A 相同，但邀请码选 **Frontend** 角色新建的那个，`client_label="对话 B"`。

记录：`actor_id` 必须与对话 A 不同，角色显示为 Frontend。

## 5. 协作链路

在对话 A 中（提示词里加一句：“请用上面的凭据”）：

1. 调用 `issue.create`，`owner_actor_id` 填对话 B 的 `actor_id`，`reviewer_actor_id` 填 Dana 的 ID，`title`、`goal`、`acceptance` 自拟，`idempotency_key="ide-issue-1"`。
2. 调用 `workspace.sync`（对话 A）：确认对话 A 的收件箱里**看不到**这个 Issue 的通知。

在对话 B 中：

3. 调用 `workspace.sync`：应看到 `issue.assigned` 通知，并且 `owned_issues` 中有这个 Issue。
4. 调用 `issue.update`，`action="accept"`，`expected_version=1`，`expected_assignment_version=1`。
5. 调用 `issue.reply`，`body` 为一个问题，`mentions` 填对话 A 的 `actor_id`，`requires_response=true`。
6. 调用 `issue.update`，`action="submit"`，`expected_version=2`，`expected_assignment_version=1`。Issue 应进入 `review`，不是 `done`。

在对话 A 中：

7. 调用 `workspace.sync`：`pending_responses` 中应有对话 B 的问题。
8. 调用 `issue.reply`，`reply_to_message_id` 填问题的 `message_id`，回答问题。
9. 再调用 `workspace.sync`：待回复列表应为空。
10. 调用 `issue.update`，`action="accept"`（负面检查）：应返回 `scope_denied`，因为对话 A 不是 owner。

在管理界面：

11. **Issues** 页：Acting as 选 Dana，选中该 Issue，点 **approve**。状态变为 `done`。
12. 在对话 B 中再调用 `issue.update`，`action="accept"`（已完成的 Issue）：应返回 `invalid_transition`。

## 6. 接班（对话 B 到对话 C）

1. 让对话 A 再创建第二个 Issue（`owner_actor_id` 填对话 B）。然后在对话 B 中接受它（`accept`），并用 `issue.reply` 留一条说明。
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

## 10. 已知局限（测试时可能遇到，不算失败）

- IDE 聊天里的模型可能在工具调用前改写参数，或忘记传 `session_capability`。这时服务端返回 `session_required`，应重新提示。
- 如果 Kiro 对同一个窗口只启动一个 patchgeist 进程，审计日志中对话 A 与 B 的 `pid` 相同。身份由凭据决定，不由进程决定，这是预期结果。
- 本流程中的 Dana 是人类成员，通过管理界面操作，不是 Agent。
- 结果要写进 `docs/evidence/T08-ide-run.md`（自行创建）。
