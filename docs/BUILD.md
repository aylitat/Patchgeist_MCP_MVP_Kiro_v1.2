# Building Patchgeist

This document describes how to build each output of the project: the service, the admin UI, the read-only public demo, and the release package. Commands are for a shell in the repository root. Windows PowerShell and Linux or macOS shells use the same commands.

## Prerequisites

- Node.js 24 or later (the service uses the built-in `node:sqlite` module). Check with `node -v`.
- npm, which comes with Node.js.
- Git, if you build from a clone.

## 1. Install dependencies

```
npm ci
npm ci --prefix web
```

The root `package.json` holds the service's dependencies. The admin UI's dependencies (Echo UI, Base UI, GSAP, and the UI's own React and Vite) are in `web/package.json`, so both installs are needed. Building the UI without `npm ci --prefix web` fails with `Rolldown failed to resolve import "echo-ui-core/check"`.

Use `npm ci`, not `npm install`, so the build uses the committed lock files exactly (`package-lock.json` at the root and `web/package-lock.json`). `web/echo-lock.json` records the Echo UI components that were copied into `web/src/components/echo/`; it is read by the Echo CLI and is not an npm lock file.

## 2. Build outputs

| Command | Output | What it is |
|---|---|---|
| `npm run build` | `dist/` | The service, compiled from TypeScript (`src/`, plus tests in `dist/test/`). |
| `npm run build:web` | `dist-web/` | The admin UI, served by the service at `/` when `PATCHGEIST_UI_DIR` points at it (default: `dist-web` next to the package). |
| `npm run build:demo` | `dist-demo/` | The read-only public demo for GitHub Pages. Built with `VITE_DEMO=true` (from `web/.env.demo`). It reads `web/public/demo/snapshot.json` and refuses writes. |

Notes:

- `npm run build:demo` uses the `--mode demo` flag, so it loads `web/.env.demo`. Do not copy the demo build to a server that holds real data; it is not the service.
- For a GitHub Pages project site, the demo must be built with a base path equal to `/<repository name>/`. Set `VITE_BASE` before the build:

  ```
  VITE_BASE=/Patchgeist_MCP_MVP_Kiro_v1.2/ npm run build:demo
  ```

  PowerShell:

  ```
  $env:VITE_BASE = "/Patchgeist_MCP_MVP_Kiro_v1.2/"; npm run build:demo
  ```

  Without `VITE_BASE`, the base is `/`, which is right for a local preview.
- `npm run build:web` (the admin UI for the service) uses base `/` unless `VITE_BASE` is set, so leave `VITE_BASE` unset for it.

## 3. Check the code before building a release

```
npm test
npm run typecheck:web
```

- `npm test` runs `npm run build` and then the Node test runner on `dist/test/*.test.js`. At the time of writing it runs 132 tests, including two property-based tests (`fast-check`).
- `npm run typecheck:web` checks the admin UI source (`web/tsconfig.json`).

## 4. Run the service locally from the source tree

```
npm run build:web
npm run serve
```

`npm run serve` builds the server and starts it with `.env` if the file exists. Set these in `.env` (copy from `.env.example`):

- `PATCHGEIST_DB_PATH`: the SQLite file. It is created if missing.
- `PATCHGEIST_ADMIN_TOKEN`: at least 24 characters. Without it the admin API is disabled.
- `PATCHGEIST_PORT`: default `7820`.

Open `http://127.0.0.1:7820/`. The service listens on loopback only.

For UI development with hot reload:

```
npm run dev
```

This starts Vite on port 5173, and proxies `/api` to a service on port 7820 (start the service first).

## 5. Create the release package (what the release workflow does)

The workflow `.github/workflows/release.yml` builds the package when a tag `v*` is pushed. To build it by hand:

1. `npm ci`
2. `npm test`
3. `npm run build` and `npm run build:web`
4. Create a folder named `patchgeist-<version>` and copy into it: `dist/`, `dist-web/`, `package.json`, `package-lock.json`, `.env.example`, `LICENSE`, `README.md`, and `docs/DEPLOY.md` (renamed to `DEPLOY.md`).
5. Inside that folder run `npm ci --omit=dev`. This gives the package its own production `node_modules`.
6. Archive the folder as `patchgeist-<version>.tar.gz` and `.zip`, and write `SHA256SUMS.txt` with `sha256sum` (Linux) or `Get-FileHash` (PowerShell).

The package runs with `node --env-file-if-exists=.env dist/src/web/serve.js`. See `docs/DEPLOY.md`.

## 6. Build the public demo for GitHub Pages

The workflow `.github/workflows/pages.yml` builds and deploys the demo on every push to `main`. To build it by hand:

```
npm ci
VITE_BASE=/Patchgeist_MCP_MVP_Kiro_v1.2/ npm run build:demo
```

Upload `dist-demo/` to Pages, or open it with any static server to check it. The demo reads `demo/snapshot.json` relative to the base path.

To regenerate the snapshot after the demo data changes:

```
npm run build
node scripts/e2e-demo.mjs
node scripts/export-demo-snapshot.mjs .tmp/t08/demo.sqlite web/public/demo/snapshot.json
```

`scripts/e2e-demo.mjs` runs a scripted, simulated multi-chat session and writes `docs/evidence/T08-e2e-report.md`. Its output is simulated data and must stay labelled as such.

## 7. GitHub setup needed for the workflows

- **Pages**: Settings > Pages > Build and deployment > Source = **GitHub Actions**. Without this, `pages.yml` fails at the configure step.
- **Releases**: push a tag, for example `git tag -a v0.1.0 -m "Patchgeist v0.1.0"` and `git push origin v0.1.0`. The workflow needs `contents: write` (already set in the file).
- Check the result in the repository's Actions tab. Open the failed run and read the first red step.

## Troubleshooting

- **`node:sqlite` not found**: the Node version is older than 24. Upgrade Node.
- **Blank page on Pages, or assets return 404**: the demo was built without `VITE_BASE`, or with the wrong repository name. Rebuild with the correct `VITE_BASE`.
- **`Patchgeist admin` shows a login page on the demo**: the demo was built without `VITE_DEMO=true`. Use `npm run build:demo`, not `build:web`.
- **Admin API returns 503 `admin_disabled`**: `PATCHGEIST_ADMIN_TOKEN` is not set in `.env`.
- **Admin API returns 401**: the token in the browser does not match `PATCHGEIST_ADMIN_TOKEN`. Sign out and enter the token again.
- **`npm audit` reports `cross-spawn`**: `package.json` pins `cross-spawn` to `^7.1.2` through `overrides`. Do not remove that override.
