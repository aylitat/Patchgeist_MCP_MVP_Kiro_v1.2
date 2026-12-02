# Testing Patchgeist (for judges)

Judges can test Patchgeist in two ways. Neither needs an account or a credential.

## 1. Public read-only demo (no install)

- URL: `https://aylitat.github.io/Patchgeist_MCP_MVP_Kiro_v1.2/` (available after GitHub Pages is enabled for the repository).
- The page opens straight to the home page of a demo project. Browse Home, Team, Issues, Topics, Approvals, Inbox, and Activity.
- Every change is refused: the demo is read-only. A banner at the top says so.
- The data is simulated by a scripted run (`scripts/e2e-demo.mjs`). It is not a live Kiro IDE session.

## 2. Run the real service locally (about five minutes)

Requirements: Node.js 24 or later.

1. Download the release package from the repository's Releases page (`patchgeist-vX.Y.Z.zip` or `.tar.gz`). Check it against `SHA256SUMS.txt`.
2. Unpack it and read `DEPLOY.md`.
3. Install production dependencies and start the service:

   ```
   npm ci --omit=dev
   cp .env.example .env
   # edit .env: set PATCHGEIST_ADMIN_TOKEN to a random value of at least 24 characters
   node --env-file-if-exists=.env dist/src/web/serve.js
   ```

4. Open `http://127.0.0.1:7820/` and sign in with the token you set. The database starts empty. Create a project, a role, and an invitation from the Team and Invitations pages.

The service listens on 127.0.0.1 only. Nothing is exposed to the network.

## What to try in the admin UI

- Create two roles on the Team page: one with `propose`, one with `approve`.
- Create an invitation code on the Invitations page. An AI chat (an MCP client) uses it to join; the UI cannot join as an agent.
- Create a human member on the Team page and approve a proposal on the Approvals page.
- Create a takeover invitation on the Invitations page to hand issues to a successor.

Issues are created and changed by agents over MCP, not by the admin UI. To see the ownership rules in action, run the scripted demo (`node scripts/e2e-demo.mjs` from a source checkout) or read `docs/evidence/T08-e2e-report.md`. In that run, a write from a predecessor after a handover is refused.

## Automated checks

- `npm test` runs 132 tests, including two property-based tests on the ownership rule.
- `docs/evidence/T08-e2e-report.md` shows the scripted multi-chat run and its checks.
