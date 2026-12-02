# How Kiro was used to build Patchgeist

This write-up describes what was built with Kiro, what each Kiro feature did, and what was not used. The development record is in the repository: `.kiro/specs/`, `.kiro/steering/`, `.kiro/hooks/`, and `.kiro/dev-log/`.

## Tools

- **Kiro IDE** was the development environment for the whole project, with the model selected in the IDE. Every task was run inside the IDE, with the specs as input and the dev-log as output.
- **Kiro CLI, Kiro Web and Kiro Crew were not used.**

## Spec-driven development

The project began from a written specification, not from prompts.

- `.kiro/specs/patchgeist-mcp-mvp/requirements.md` states the requirements as numbered, testable criteria (for example R02.4: an old owner who keeps writing with an old assignment version is refused).
- `design.md` states the data model and the rules that the tests check.
- `tasks.md` lists the work in waves (T00 to T09). Each task names its evidence file under `docs/evidence/`.

The spec-driven approach mattered because the most important rules are about refusal: stale owners, predecessors after a takeover, and proposals that must not create issues before approval. Each one is a numbered requirement with a test. Vibe coding would have produced the happy path first and left these cases untested.

## Steering

Two steering documents shape every session:

- `.kiro/steering/product.md` fixes the scope to the v1.2 MCP-first collaboration service and forbids returning to an earlier design that ran models and worktrees.
- `.kiro/steering/security.md` fixes the identity rules: the server takes the actor from a verified session, never from input fields such as `actor_id` or `role`, and ownership is checked in the database.

Steering made the difference when the work moved between the server and the admin UI: the same identity rules applied to the UI as to the API.

## Agent hooks

- `.kiro/hooks/typecheck-web-on-save.kiro.hook` runs the admin UI typecheck when a UI source file is saved, so a type error appears during editing rather than at the end of a task.

This hook was added late in the project. The others in the workflow were manual.

## MCP

The service is an MCP server. The Kiro IDE connects to it as an MCP client, and the automated tests use the official MCP TypeScript SDK client over stdio and Streamable HTTP. The end-to-end run (`scripts/e2e-demo.mjs`, report in `docs/evidence/T08-e2e-report.md`) starts one stdio chat and two HTTP chats against the same server, then restarts the server in the middle.

Kiro's own MCP support is what made the service testable with real clients rather than mocks. The tests do not fake a tool result; each check reads state back from the service.

## Property-based testing

`test/t12-properties.test.ts` uses `fast-check` on the ownership gate (`assertExecutionRight`). Generated callers and assignment versions are checked against a model: a caller is granted only if they are the current owner at the current version, and an unknown issue is never granted. These checks run 300 generated cases on every test run.

PBT found no defect in this run. It is included because the gate is the rule most worth checking across inputs that no one wrote by hand.

## Not used

- Custom agents: none were created.
- Kiro powers: none were used.
- Hooks beyond the one listed: none.

## Limits

- A manual test with two real Kiro IDE chats (`docs/IDE_TEST_PROCEDURE.md`) is the step that proves the join-and-collaborate flow in the IDE itself. Its result is recorded only when it has been run.
- The public demo is a read-only build with simulated data, not the live service.
