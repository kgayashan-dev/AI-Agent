# AGENTS.md — NEXORA AI ENGINEER

## Project Overview
**NEXORA AI ENGINEER** is a locally hosted, offline-first autonomous AI software engineering platform built as a TypeScript/Node.js monorepo with an Electron + React + Tailwind desktop application, a shared `@nexora/core` engine, a local HTTP+SSE server (`@nexora/server`), and a CLI (`@nexora/cli`).

## Monorepo Architecture
- `packages/core`: Hardware & environment analyzer, unified model provider (`Ollama`, `llama.cpp`, `MLX`, `LM Studio`, `vLLM`), model catalog & resumable downloader, security sandbox & secret redactor, permission manager & audit log, repository indexer & hybrid search, persistent memory & checkpoints, execution broker & built-in tools, MCP client, Playwright browser controller, and evaluation suite.
- `packages/server`: Local HTTP + SSE server bound strictly to `127.0.0.1:4242` for Desktop UI and IDE extensions. `src/access.ts` decides who may call it (Host check, per-launch token for browser requests).
- `packages/cli`: `nexora` CLI (`doctor`, `setup`, `models`, `chat`, `agent`, `plan`, `review`, `eval`).
- `apps/desktop`: Electron + React + Vite + Tailwind CSS desktop application. `src/App.tsx` holds the state, `src/components` the parts, `src/chatTimeline.ts` and `src/diff.ts` the tested logic. Use the colour names from `src/index.css`, never fixed colours, so both themes work.
- `integrations/vscode`: VS Code extension bridging to `127.0.0.1:4242`.

## Execution Pipeline (`packages/core/src`)
One message goes through these parts in order. `docs/TECHNICAL_AUDIT.md` explains why.
1. `agent/intent.ts`: what the message is. Rules first; a model may only break ties and can never start a project.
2. `agent/spec.ts`: merges the message into the `ProjectSpecification`, the single source for files, prompts and checks.
3. `agent/projects.ts`: one folder and one record per project.
4. `agent/site/`: websites. `contract.ts` (shared ids and reference code), `stylesheet.ts` (design settings and base styles of every new site; the model only adds rules), `generate.ts` (prompts), `normalize.ts` (mechanical fixes), `pictures.ts` (the user's own pictures: matched by description, copied only when a page shows them), `design.ts` (a picture of a page to follow: read by a local model that can see, corrected by the user) and `designPage.ts` (builds that page; the model writes only the texts), `redesign.ts` (moves older sites to the present design by rule, without a model), `checks.ts` (static checks), `pipeline.ts` (one file per step, at most 3 attempts, restore on failure).
5. `browser/qa.ts`: behaviour in real Chromium. `browser/picture.ts`: exact colours of a design picture. `browser/appearance.ts`: measured remarks about the look, which never decide whether a site passes. `agent/requirements.ts`: evidence per requirement.
6. `artifacts/`: ZIP from the verified files only. `agent/report.ts`: the final reply, written by the application.
7. `agent/toolLoop.ts`: work that is not a website.

Rules that must not be weakened:
- The model never decides that a task is complete, never packages a ZIP and never writes the final status.
- A check that did not run is `not_executed`, never passed. Generated code runs only in the QA browser; `node:vm` may compile it for syntax errors but not run it.
- Prompts contain no example product, brand or file name that a small model could copy into another project.
- A defect found in a live run gets a regression test before the fix counts as done.

## Development & Security Standards
1. **Offline-First & No Silent Exfiltration**: `offlineMode: true` and `cloudProvidersEnabled: false` by default. `assertLocalEndpointAllowed` must block any non-localhost inference endpoint unless explicitly overridden.
2. **Independent Execution Broker**: All model tool calls must pass through `ExecutionBroker` (`packages/core/src/tools/registry.ts`), which enforces operating-mode restrictions (`ask`, `plan`, `review` are strictly read-only), path/symlink validation (`validatePath`), command inspection (`inspectCommand`), and user approval (`PermissionManager`). Commands that run without asking are confined by `security/commandSandbox.ts`; where that is unavailable, project code needs approval.
3. **Untrusted Content Isolation**: File contents, terminal logs, browser output, and MCP responses must be redacted (`redactSecrets`) and wrapped in `<untrusted_data>` before entering model context.
4. **Verification Discipline**: Never claim a build or test passed without running it after the final edit and observing the output.
5. **SQL Server / Database Safety**: Enterprise T-SQL stored procedures must use `SET XACT_ABORT ON`, `BEGIN TRY / BEGIN CATCH`, `@@TRANCOUNT` ownership checks, savepoints for nested transactions, and parameterized queries (`sp_executesql`).

## Build & Test Commands
- Install dependencies: `npm install`
- Build all workspaces: `npm run build`
- Run unit and integration tests: `npm test` (needs Chromium: `npx playwright install chromium`)
- Run a live acceptance scenario against a running server: `node scripts/acceptance/run-scenario.mjs scripts/acceptance/scenarios/<name>.json <out.json> --port <port>`
- Check the real desktop window: `node scripts/acceptance/desktop-check.mjs <outDir>` with `NEXORA_DATA_DIR` and `NEXORA_WORKSPACE_DIR` pointing at a copy
- Run hardware & environment check: `node packages/cli/dist/index.js doctor`
- Run local model benchmark: `node packages/cli/dist/index.js eval qwen2.5-coder:7b`
- Start local server: `npm run server`
- Start desktop app: `npm --workspace=@nexora/desktop run start`
