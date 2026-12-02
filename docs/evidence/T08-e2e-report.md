# T08 自动化端到端演示报告

生成时间：2026-12-02T10:28:12.964Z。命令：`node scripts/e2e-demo.mjs`。

## 范围

- 服务端作为子进程运行，中途重启，使用同一个 SQLite 文件。
- 对话 A 通过 stdio 子进程接入，对话 B 与接班对话 C 通过 Streamable HTTP 接入。
- 人类审批与项目设置通过管理 API 完成。
- 每个结果都是回读服务端状态得出，不是模拟的。
- 脱敏：邀请码、会话凭据只在内存中使用，不写入本报告；审计与服务日志已扫描，未发现这些值。

## 结果：全部通过（35/35）

| 阶段 | 检查项 | 结果 | 备注 |
|---|---|---|---|
| setup | admin API creates the project, three roles and a person | 通过 | project f091a823 |
| join | chat A without a capability is refused with session_required | 通过 |  |
| join | chat A and chat B join as different Actors on different roles | 通过 |  |
| join | a used invitation cannot be redeemed again | 通过 |  |
| issue | chat A cannot create an issue owned by chat B directly | 通过 |  |
| issue | chat A files a dispatch proposal for chat B, which is pending | 通过 |  |
| issue | the reviewer approves the dispatch and the issue is created | 通过 |  |
| issue | chat B sees issue 1 as its own, created by chat A at version 1 | 通过 |  |
| inbox | chat B sees the assignment in its inbox | 通过 |  |
| inbox | chat A does not see chat B notices | 通过 |  |
| issue | chat A cannot accept the issue it assigned | 通过 |  |
| issue | chat B, the owner, accepts it | 通过 |  |
| reply | chat B asks chat A to respond, and chat A lists it as pending | 通过 |  |
| reply | chat A answers, and the request is no longer pending | 通过 |  |
| reply | an inbox ACK removes the notice but does not answer anything | 通过 |  |
| review | chat B submits, and the issue goes to review, not done | 通过 |  |
| review | the reviewer approves through the admin API and the issue is done | 通过 |  |
| topic | chat A reads the topic the person opened | 通过 |  |
| takeover | issue 2 was dispatched through a second approved proposal | 通过 |  |
| takeover | chat B works on issue 2 and leaves a note | 通过 |  |
| takeover | chat C joins with a takeover code as a new Actor and receives issue 2 in its handoff | 通过 |  |
| takeover | chat B, the predecessor, is refused on issue 2 | 通过 |  |
| takeover | chat C, the owner now, can act with the new version | 通过 |  |
| takeover | the successor reads chat B note with chat B as its author | 通过 |  |
| restart | the server restarts on the same database with a new process id | 通过 | pid 36592 -> 27460 |
| restart | chat A keeps its identity after the restart | 通过 |  |
| restart | issue 1 is still done with the same version | 通过 |  |
| restart | after the restart, the predecessor still cannot write to issue 2 | 通过 |  |
| restart | the event log has the same entries after the restart | 通过 | 20 events |
| restart | the handoff record is kept | 通过 |  |
| audit | the audit log records both transports | 通过 | stdio, http |
| audit | the audit log has lines from the first and second server processes | 通过 | 3 distinct process ids |
| audit | every refused call is recorded with its error code | 通过 |  |
| audit | a refused call names the caller that made it | 通过 |  |
| privacy | no invitation code or session capability appears in the audit or server logs | 通过 | 6 secrets checked |

## 限制

- 这是自动化的 SDK 客户端演示。它不能证明 Kiro IDE 中两个真实对话的行为，IDE 测试见 `docs/IDE_TEST_PROCEDURE.md`。
- 演示使用单个管理员令牌，人类身份由所选成员决定，不是独立登录。
