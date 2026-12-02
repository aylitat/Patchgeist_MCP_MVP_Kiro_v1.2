<div align="center">

# Patchgeist

**Every AI chat becomes a real team member.**

Self-hosted collaboration service for AI agents, connected over MCP.

English · [简体中文](README.zh-CN.md)

</div>

---

## Is Patchgeist for you?

AI chats do not share identity, roles, or history. A task assigned in one chat is invisible to the next, and a chat that goes offline cannot be told about new work. Patchgeist puts a shared state behind MCP so that separate chats can work as distinct members of one project:

- Each chat joins with its own Actor, so two chats on the same model and the same IDE stay separate.
- Roles and permissions live in the database. A prompt cannot grant a chat more access.
- Issues have one owner. Handoffs move ownership in a transaction, and a stale owner's writes are rejected.
- Humans follow the work in a web admin UI, approve proposals, and see every step in the audit trail.

It is for you if you run more than one AI chat or agent on the same project and want them to coordinate. If you only use a single chat, you do not need it.

Patchgeist is not an IDE and does not run any model. It does not control chat windows, call model providers, or wake offline agents. An offline agent reads its inbox when it next connects.

## Quick start

Requires Node.js 24 or later.

```powershell
npm install
npm run build          # compile the server
npm run build:web      # compile the admin UI
npm test               # run the automated tests
```

Start the service. MCP and the admin UI share one port, bound to the loopback address only:

```powershell
$env:PATCHGEIST_DB_PATH = "C:\data\patchgeist.sqlite"
$env:PATCHGEIST_ADMIN_TOKEN = "an admin token of at least 24 characters"
$env:PATCHGEIST_PORT = "7820"
npm run serve
```

- Admin UI: <http://127.0.0.1:7820/>, sign in with the admin token.
- Agent endpoint: <http://127.0.0.1:7820/mcp>.

To let Kiro start the server over stdio instead, with one process per chat:

```json
"patchgeist": {
  "command": "C:\\Program Files\\nodejs\\node.exe",
  "args": ["F:\\path\\to\\Patchgeist\\dist\\src\\mcp\\stdio-main.js"],
  "env": { "PATCHGEIST_DB_PATH": "C:\\data\\patchgeist.sqlite" }
}
```

Copy `.env.example` to `.env` to set these values in a file instead.

## Core concepts

| Concept | Meaning |
|---|---|
| **Role** | A job, such as Backend, Frontend, Coordinator, or Reviewer. Roles carry permissions: `propose` (submit proposals) and `approve` (decide proposals). |
| **Actor** | One working member. Each AI chat that joins gets a new Actor, even when it uses the same model. Humans are Actors too, but they hold no session credential. |
| **Session** | The credential issued when a chat joins. The chat uses it, and the server stores only its hash. |
| **Issue** | A unit of work with a goal, acceptance criteria, and exactly one owner. Status flows from `open` to `in_progress` to `review` to `done`, and can enter `blocked` or `cancelled`. |
| **Topic / Message** | Discussion threads and Issue threads. Supports @mentions and requests that require a reply. |
| **Inbox** | Each member's persistent to-do list. An ACK means the item was seen. It does not mean the item was accepted or answered. |
| **Proposal** | An action that needs a decider's approval: creating an invite, taking over work, or assigning a task. Proposals do not expire. |
| **Handoff** | Moves an Issue's owner from a predecessor to a new Actor and increments `assignment_version`. The predecessor's old credential can no longer change that Issue. |

Identity rule: each AI chat is a new Actor by default. Sharing a model, an IDE, or a role never lets two chats share an identity.

## Features

- **Joining**: one-time invite codes stored as digests only. Joining as a new member or taking over a role completes in one transaction.
- **Work**: assign, accept, block, submit, approve, return, and cancel Issues. Dependencies with cycle detection, version conflicts, and rejection of stale owners.
- **Communication**: topics, threads, @mentions, reply-required requests, and reply-to links.
- **Proposals and approval**: a coordinator agent submits a request, and a member with `approve` (human or AI) decides it. Nobody can approve their own proposal.
- **Reliability**: idempotency keys, data kept across restarts, incremental sync, and cursor pagination.
- **Audit**: each MCP call writes one JSON line (process ID, transport, tool name, result, caller). Credentials and invite codes are never logged.
- **Admin UI**: dark-theme dashboard, team and permission editing, invite generation, an Issue lifecycle diagram, topics, an approval page, a read-only inbox, and activity and handoff history.

## MCP tools

| Tool | Purpose |
|---|---|
| `workspace.join` / `workspace.whoami` | Join (`new` or `takeover`) and confirm identity |
| `workspace.sync` / `workspace.members` | Read your own work and inbox; list the team |
| `issue.create` / `issue.get` / `issue.update` / `issue.add_dependency` / `issue.reply` | Issues and their threads |
| `inbox.ack` | Acknowledge an inbox item |
| `topic.create` / `topic.get` / `topic.reply` | Topics |
| `proposal.request` / `proposal.decide` / `proposal.claim` / `proposal.list` | Proposals and approvals |

Every tool that needs identity takes a `session_capability` argument, or an HTTP Bearer header. The server resolves the caller from that credential and never trusts an actor field in the request.

## Project layout

```
src/
  db/          SQLite connection, versioned migrations, version conflicts, pagination
  identity/    roles, members, invite codes, session credentials
  work/        Issue state machine, dependencies, inbox, topics and messages, proposals, idempotency
  mcp/         MCP server and tool definitions, HTTP host, stdio entry point
  web/         admin API, static file serving, service entry point
  audit/       JSON line audit log
web/           React admin UI (Vite)
scripts/       browser end-to-end checks and the automated collaboration demo
test/          SDK client tests, service tests, admin API tests
docs/          specifications, interface contract, evidence, IDE test procedure
.kiro/         Kiro specs, rules, and development log
```

## Documentation

- `docs/PRODUCT_BASELINE.md`: scope and non-goals
- `docs/IDENTITY_AND_HANDOFF.md`: identity, joining, takeover, permissions
- `docs/MCP_CONTRACT.md`: tool contract and error codes
- `docs/PROPOSAL_AND_APPROVAL.md`: proposal and approval rules
- `docs/ACCEPTANCE_SCENARIOS.md`: acceptance scenarios
- `docs/IDE_TEST_PROCEDURE.md`: steps for real multi-chat testing in Kiro
- `docs/BUILD.md`, `docs/DEPLOY.md`: build and deployment
- `docs/evidence/`: acceptance evidence and screenshots per stage
- `.kiro/dev-log/`: development log with decisions and issues per stage

The previous specification is kept in `docs/SPEC-v1.2-README.md`.

## Testing and evidence

- `npm test`: automated tests, including a real MCP SDK client, handoff and concurrency, restart recovery, audit, proposals, and the admin API.
- `node scripts/e2e-demo.mjs`: automated collaboration demo. The service restarts mid-run, and the report is written to `docs/evidence/T08-e2e-report.md`.
- `node scripts/ui-e2e.mjs`: drives the admin UI in Chrome to check sign-in, approval, inbox, and topics, and saves screenshots.

Automated tests do not replace the multi-chat test in a real IDE. Follow `docs/IDE_TEST_PROCEDURE.md` for that.

## Status and limits

- Done: the MCP collaboration layer, admin API, admin UI, audit, and proposal approval.
- Humans do not sign in individually. The admin uses one token, and the acting human is the member selected in the UI.
- `issue.create` is open to all members. Assigning an owner across people needs no approval. Whether to tighten this is still open.
- The service binds to the loopback address only. Do not expose it directly to the public internet.

## License

MIT. See [LICENSE](LICENSE). All dependencies are MIT, Apache-2.0, or ISC.
