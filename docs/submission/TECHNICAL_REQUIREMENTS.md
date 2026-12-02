# Technical requirements: how Patchgeist meets them

This file answers the Kiroween 2026 requirements (project must use Kiro; new project only; disclose any existing code, templates, or starter kits). Every statement is checked against the repository. Dates are from the git history.

## 1. Use of Kiro: what each Kiro product or feature did

| Kiro product or feature | Used? | Role in this project |
|---|---|---|
| **Kiro IDE** | Yes | The development environment for the whole project. Every task (T00 to T09, the admin UI, the submission materials) was carried out in the IDE, with the model selected there. |
| **Kiro CLI** | No | Not used. |
| **Kiro Web** | No | Not used. |
| **Kiro Crew** | No | Not used. |
| **Custom agents** | No | None were created. |
| **Agent hooks** | Yes, one | `.kiro/hooks/typecheck-web-on-save.kiro.hook` runs `npm run typecheck:web` when an admin UI source file is saved. Its format follows Kiro's hook configuration; it still needs to be confirmed in the Hooks panel. |
| **Specs** | Yes | `.kiro/specs/patchgeist-mcp-mvp/` holds `requirements.md` (numbered, testable criteria), `design.md`, and `tasks.md` (waves T00 to T09). Each task points to an evidence file in `docs/evidence/`. |
| **Steering** | Yes, two documents | `.kiro/steering/product.md` fixes the scope to the MCP-first service. `.kiro/steering/security.md` fixes the identity rules: the server takes the actor from a verified session, and ownership is checked in the database. |
| **MCP** | Yes | The service is an MCP server (`src/mcp/`). The tests and the scripted demo connect with the official MCP TypeScript SDK client over stdio and Streamable HTTP. The Kiro IDE connection was checked for chat A (join and `whoami`, recorded in `docs/evidence/T01-identity-spike.md`). A two-chat IDE test is still to be run. |
| **Property-based testing (PBT)** | Yes | `test/t12-properties.test.ts` uses `fast-check` on the ownership gate (`assertExecutionRight`). Generated callers and assignment versions are checked against a model. |
| **Powers** | No | None were used. |

## 2. Project is new

- The first commit is `5600067`, dated 2026-11-16. The submission period starts on 2026-10-30.
- There is no migrated code. "v1.1" is only a document version label in the earlier design notes; it is not code that was carried over.

## 3. Disclosure of existing code, templates, and starter kits

**No project template or starter kit was used.** The Vite and React configuration was written by hand.

Third-party material in the repository, listed in full:

| Material | Where | Licence | How it is used |
|---|---|---|---|
| Echo UI components (copied by the Echo CLI, version 0.3.x) | `web/src/components/echo/` | MIT (`echo-ui-core`) | UI components for the admin UI. Copied into the repository, then edited where the admin UI needed it (for example, `echo-theme.css`). |
| Echo UI packages | `web/package.json` | MIT (`echo-ui-core`, `echo-ui-cli`) | Build-time and runtime dependencies. |
| oil-ui skill (design guidance) | `.kiro/skills/oil-ui-main/` | MIT, copyright 2026 oil-oil, with its `LICENSE` | Loaded as a Kiro skill during the admin UI design work. It is not part of the service. |
| GSAP | `web/package.json` | GSAP Standard "no charge" licence | Animation library in the admin UI. The licence allows this use; it does not allow use in a competing visual animation builder. |
| Framework and library dependencies | `package.json`, `web/package.json` | MIT, Apache-2.0 | React, Vite, the MCP TypeScript SDK (v2), Base UI, Zod, TypeScript, fast-check. |

Original work, not from any source above:

- The Halloween decorative SVGs in `web/src/assets/halloween/` (pumpkin, ghost, bat, moon, web corner) were drawn for this project. No stock or screenshot images were cut or reused.
- All service code (`src/`), tests (`test/`), scripts (`scripts/`), and documentation (`docs/`) were written for this project during the submission period.

## 4. Open-source licence

The repository has an MIT licence file (`LICENSE`). The About section should show it (check on GitHub).
