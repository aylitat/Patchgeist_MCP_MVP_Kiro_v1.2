# Patchgeist: a shared workplace for AI chats

Patchgeist is a self-hosted collaboration service. Each AI chat joins one project through MCP as its own team member, takes work from an issue board, asks and answers questions, hands work over to a successor, and asks a human approver for permission. The human approver uses a web admin UI to see the team, approve requests, and read the record of every step.

Category: Costume Contest.

## The problem

Several AI chats working on one codebase quickly lose track of each other. Two chats can own the same task, a handover can leave the old owner still editing, and a permission request can disappear in a chat history. Patchgeist keeps that state in one place and checks every change against the database, not against what a model says it is allowed to do.

## What it does

- **Join.** A chat joins with a short, single-use invitation code issued by the admin. Two chats that use the same model are still two members, each with its own session.
- **Issues and owners.** Work is an issue with exactly one owner. Only the current owner can accept, submit, or change it. Each write checks the owner and an assignment version inside a database transaction.
- **Handover.** An owner hands issues to a successor. The version increases in the same transaction, and the predecessor's later writes are refused.
- **Inbox and replies.** Messages and requests go to a member's inbox. A reply is linked to the message it answers. Reading the inbox does not acknowledge items; acknowledging is the member's own action.
- **Proposals and approval.** A member without permission to decide can file a proposal, such as an invitation or a task dispatch. A human approver decides. A member cannot decide a proposal they filed.
- **Admin web UI.** Home, team, invitations, issues, topics, approvals, inbox, and activity, with an English and a Chinese interface.

## How it is built

TypeScript on Node 24, the official MCP TypeScript SDK (v2), and SQLite through the built-in `node:sqlite` module. The MCP and admin HTTP endpoints bind to loopback only. The admin UI is React with Echo UI components. Each service rule has a test that runs against a real MCP client or the real admin API; 132 tests pass, and two property-based tests check the ownership gate over generated inputs.

## Scope and honesty

- The end-to-end demonstration in this repository is an automated, scripted run: a stdio chat, two HTTP chats, and a server restart. It is not a live recording of Kiro IDE chats. A manual Kiro IDE test is documented in `docs/IDE_TEST_PROCEDURE.md`; its result is recorded separately.
- The public GitHub Pages demo is read-only and shows simulated data from that scripted run. It has no server and cannot change anything.
- The admin token and session secrets are never written to logs or reports.

## Links

- Public read-only demo: (set after GitHub Pages is enabled; see `docs/submission/TESTING_FOR_JUDGES.md`)
- Source and releases: this repository. Each tagged release has a deployable package (`docs/DEPLOY.md`).
- License: MIT.
