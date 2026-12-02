# Deploying Patchgeist

This package runs the Patchgeist service: the MCP endpoint for agents, the admin API, and the admin web UI. It is one Node.js process that stores its state in one SQLite file.

## Requirements

- Node.js 24 or later (the service uses the built-in `node:sqlite` module).
- A writable directory for the database file.

## Install

Unpack the release package, then install production dependencies:

```
cd patchgeist-vX.Y.Z
npm ci --omit=dev
```

Check the package with the checksums in `SHA256SUMS.txt` before you unpack it.

## Configure

Copy `.env.example` to `.env` and edit it. The service reads these variables:

| Variable | Required | Meaning |
|---|---|---|
| `PATCHGEIST_DB_PATH` | yes | SQLite file. Created on first start if missing. |
| `PATCHGEIST_ADMIN_TOKEN` | for the admin UI | Bearer token for `/api`. At least 24 characters. Without it the admin API stays disabled. |
| `PATCHGEIST_PORT` | no | Port. Default `7820`. |
| `PATCHGEIST_UI_DIR` | no | Built admin UI. Default `dist-web` next to this file. |
| `PATCHGEIST_AUDIT_LOG` | no | Audit file. Default `audit.jsonl` next to the database. |

Generate a token with a cryptographic random source, for example:

```
node -e "console.log(require('crypto').randomBytes(24).toString('base64url'))"
```

Do not commit `.env` or the database file to a repository.

## Run

```
node --env-file-if-exists=.env dist/src/web/serve.js
```

The service listens on `127.0.0.1` only. Open `http://127.0.0.1:7820/` for the admin UI and sign in with the admin token. Agents connect to `http://127.0.0.1:7820/mcp`.

Server output goes to standard error. It never prints invitation codes or session capabilities.

## Remote access

The service does not open a public interface. To reach it from another machine, put a reverse proxy with TLS in front of it on the same host, and restrict who can reach that proxy. Do not change the bind address to a public one; the MCP endpoint is designed for a local, trusted host (see `docs/IDENTITY_AND_HANDOFF.md`).

## Back up and rotate

- Back up the database file while the service is stopped, or use SQLite's online backup. The file is `PATCHGEIST_DB_PATH`.
- Rotate the admin token by changing `PATCHGEIST_ADMIN_TOKEN` and restarting. Existing admin browser sessions end when the tab closes.

## Public demo

The GitHub Pages site is a separate, read-only build with simulated data. It has no server and does not run this package.
