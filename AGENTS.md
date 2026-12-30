# AGENTS.md — NEXORA AI ENGINEER

## Project Overview
**NEXORA AI ENGINEER** is a locally hosted, offline-first autonomous AI software engineering platform built as a TypeScript/Node.js monorepo with an Electron + React + Tailwind desktop application, a shared `@nexora/core` engine, a local HTTP+SSE server (`@nexora/server`), and a CLI (`@nexora/cli`).

## Monorepo Architecture
- `packages/core`: Hardware & environment analyzer, unified model provider (`Ollama`, `llama.cpp`, `MLX`, `LM Studio`, `vLLM`), model catalog & resumable downloader, security sandbox & secret redactor, permission manager & audit log, repository indexer & hybrid search, persistent memory & checkpoints, execution broker & built-in tools, MCP client, Playwright browser controller, and evaluation suite.
- `packages/server`: Local HTTP + SSE server bound strictly to `127.0.0.1:4242` for Desktop UI and IDE extensions.
- `packages/cli`: `nexora` CLI (`doctor`, `setup`, `models`, `chat`, `agent`, `plan`, `review`, `eval`).
- `apps/desktop`: Electron + React + Vite + Tailwind CSS desktop application.
- `integrations/vscode`: VS Code extension bridging to `127.0.0.1:4242`.

## Development & Security Standards
1. **Offline-First & No Silent Exfiltration**: `offlineMode: true` and `cloudProvidersEnabled: false` by default. `assertLocalEndpointAllowed` must block any non-localhost inference endpoint unless explicitly overridden.
2. **Independent Execution Broker**: All model tool calls must pass through `ExecutionBroker` (`packages/core/src/tools/registry.ts`), which enforces operating-mode restrictions (`ask`, `plan`, `review` are strictly read-only), path/symlink validation (`validatePath`), command inspection (`inspectCommand`), and user approval (`PermissionManager`).
3. **Untrusted Content Isolation**: File contents, terminal logs, browser output, and MCP responses must be redacted (`redactSecrets`) and wrapped in `<untrusted_data>` before entering model context.
4. **Verification Discipline**: Never claim a build or test passed without running it after the final edit and observing the output.
5. **SQL Server / Database Safety**: Enterprise T-SQL stored procedures must use `SET XACT_ABORT ON`, `BEGIN TRY / BEGIN CATCH`, `@@TRANCOUNT` ownership checks, savepoints for nested transactions, and parameterized queries (`sp_executesql`).

## Build & Test Commands
- Install dependencies: `npm install`
- Build all workspaces: `npm run build`
- Run unit tests: `npm test`
- Run hardware & environment check: `node packages/cli/dist/index.js doctor`
- Run local model benchmark: `node packages/cli/dist/index.js eval qwen2.5-coder:7b`
- Start local server: `npm run server`
- Start desktop app: `npm --workspace=@nexora/desktop run start`
