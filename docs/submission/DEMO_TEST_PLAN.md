# Demo test plan

This plan tests the two things judges and the video will use: the public read-only demo (GitHub Pages) and the release package (the real service). Record the date, the version, and the result of every step in `docs/evidence/DEMO-TEST-RESULTS.md` (create it when you run the plan).

## Before you start

- Repository: `https://github.com/aylitat/Patchgeist_MCP_MVP_Kiro_v1.2`, tag `v0.1.1` or later.
- Public demo URL: `https://aylitat.github.io/Patchgeist_MCP_MVP_Kiro_v1.2/`. At the time of writing it returns HTTP 404, so Pages has not deployed yet. Check the Actions tab first (`Public demo (GitHub Pages)` workflow). Do not run this plan against the demo until the URL loads.
- Release package: `patchgeist-v0.1.1.zip` (or `.tar.gz`) and `SHA256SUMS.txt` from the Releases page.

## A. Public demo (read-only)

| # | Step | Expected result |
|---|---|---|
| A1 | Open the demo URL in a clean browser profile. | The page loads with no console errors. The yellow banner reads "Public demo, read-only ... simulated by a scripted run". |
| A2 | Home page. | Project "T08 demo", 3 agents and 1 person, 2 issues. Five stat cards, each with one footer button. The status bar and the quick actions are visible. |
| A3 | Click each stat-card button (Open members, Open issues, Review approvals, Open activity, Open topics). | Each opens the matching page. No error banner. |
| A4 | Team page. | Roles list with permissions. Forms are visible. |
| A5 | Issues page. | Two rows (title, status, owner, version). Clicking a row selects it and shows the detail pane. |
| A6 | Topics, Approvals, Inbox, Invitations, Activity pages. | Each page renders its data from the snapshot. An empty list shows the empty state, not an error. |
| A7 | Switch language to 中文 and back. | Labels change. The banner also changes. |
| A8 | Try a write: Create project, or Create role. | The request is refused with the message "This public demo is read-only...". Nothing changes on reload. |
| A9 | Sign out, then sign in with any token of 16 or more characters. | The demo accepts it. It does not check the token. |
| A10 | Open a view that is not in the snapshot (for example a topic link from another project). | An error appears: "This view is not part of the demo snapshot." This is expected; record whether any normal page reaches it. |

## B. Release package (real service)

| # | Step | Expected result |
|---|---|---|
| B1 | Download the package and run `sha256sum -c SHA256SUMS.txt` (Linux) or compare `Get-FileHash` (PowerShell). | Both checksums match. |
| B2 | Unpack. Run `npm ci --omit=dev`. | Installs without errors. |
| B3 | Copy `.env.example` to `.env`. Set `PATCHGEIST_ADMIN_TOKEN` to a random value of at least 24 characters. Start: `node --env-file-if-exists=.env dist/src/web/serve.js`. | Server starts and prints `Patchgeist listening on http://127.0.0.1:7820`. |
| B4 | `Invoke-WebRequest http://127.0.0.1:7820/api/projects` without a token. | HTTP 401. |
| B5 | The same request with `Authorization: Bearer <token>`. | HTTP 200 with `{"projects":[]}` on an empty database. |
| B6 | Open `http://127.0.0.1:7820/`. Sign in with the token. | The UI loads. The empty state says to create a project. |
| B7 | Create a project. Create a role with `propose`, and a role with `approve`. | Each appears in the lists. |
| B8 | Create a human member with the approver role. Create an invitation code. | The code is shown once. The Invitations page shows it as pending. |
| B9 | Join an agent with the code, using `scripts/e2e-demo.mjs` or an MCP client. | The new member appears on the Team page. |
| B10 | Stop the server (Ctrl+C), start it again. | The project, roles, and members are still there. |
| B11 | Check `audit.jsonl` and the server output for the invitation code and the session capability. | Neither appears. |

## C. Automated checks (from a source checkout)

| # | Command | Expected result |
|---|---|---|
| C1 | `npm ci && npm ci --prefix web` | Both succeed. |
| C2 | `npm test` | 132 tests pass, 0 fail. |
| C3 | `node scripts/e2e-demo.mjs` | All checks print PASS. The report is written to `docs/evidence/T08-e2e-report.md`. |
| C4 | `node web/node_modules/echo-ui-cli/index.js check --url http://127.0.0.1:7820/` (service running) | "No problems on the page" for the login page. |

## Evidence to keep

- Screenshots of A2, A5, A8 and B6, B7, B9 (store under `docs/evidence/`).
- The output of C2 and C3.
- The checksums in B1.
- The date, the commit, and the tag used.

## Known issues to check before recording

- A10: the snapshot includes only the first page of events (`limit=50`). If the simulated run has more events, the "Load more" control on Activity will show the error from A10.
- The Kiro hook (`.kiro/hooks/typecheck-web-on-save.kiro.hook`) has not been confirmed in the Kiro Hooks panel. Confirm it before you describe it in the write-up.
