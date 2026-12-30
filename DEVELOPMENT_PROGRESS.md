# DEVELOPMENT_PROGRESS.md — NEXORA AI ENGINEER

## Hardware Target Verified
- **Machine**: Apple M2 Pro (10-core CPU, 16-core Metal 4 GPU, 16 GB Unified Memory, macOS 27.3 arm64)
- **Local Runtimes**: Node.js v22.17.1, Python 3.14.4, .NET 8.0.403, Git 2.15.0, Docker, Ollama 0.40.26
- **Installed Local Models**:
  - `qwen2.5-coder:7b` (4.7 GB, Q4_K_M) — Primary software engineering & tool-calling model
  - `qwen3:8b` (5.2 GB, Q4_K_M) — Reasoning & math model
  - `gemma3:4b` (3.3 GB, Q4_K_M) — Fast multilingual & general chat model
  - `nomic-embed-text:latest` (274 MB) — Local semantic embeddings

## Completed Features
- [x] **Monorepo & Build System**: npm workspaces (`@nexora/core`, `@nexora/server`, `@nexora/cli`, `@nexora/desktop`) built in dependency order with TypeScript `5.7.2` and Vite `6.4.6`.
- [x] **Hardware & Environment Analyzer**: Cross-platform OS, CPU, RAM, GPU/Metal/CUDA/ROCm, disk, runtime, and Ollama detection.
- [x] **Intelligent Model Routing (`packages/core/src/models/router.ts`)**: Automatically classifies task type (`coding`, `general_chat`, `math_reasoning`, `multilingual`, `translation`, `creative_writing`) and language (including Sinhala Unicode `[\u0D80-\u0DFF]` without ASCII `\b` boundary bugs) and selects the best installed model while supporting manual override.
- [x] **Dynamic Inference Profiles (`packages/core/src/models/profiles.ts`)**: Task-specific `temperature`, `top_p`, `top_k`, `repeat_penalty`, `contextWindow`, `maxTokens`, and `reasoningEffort` passed to Ollama and OpenAI-compatible backends.
- [x] **Dynamic System Prompts & General Chat Mode (`packages/core/src/agent/prompts.ts`)**: Added `chat` mode alongside `ask`, `plan`, `agent`, `autonomous`, and `review`. Chat/creative/translation prompts omit `AGENTS.md`, repository indexing, and tool definitions.
- [x] **Model Selection Persistence Fix (`apps/desktop/src/App.tsx`)**: Removed unconditional `setSelectedModel(cRes.defaultModel)` reset inside `refreshAll()`, persisting manual/`auto` selection in `localStorage` and per-session metadata.
- [x] **Collapsible Conversation History Sidebar (`apps/desktop/src/components/ConversationSidebar.tsx`)**: Smooth open/close animation, drag-resizable width (`220px–420px`), `localStorage` persistence of visibility/width, prominent `New Chat` button, search, Date/Project grouping, Archive toggle, Pin/Rename/Archive/Delete context menu, keyboard shortcuts (`Cmd/Ctrl+B`, `Cmd/Ctrl+N`, `Cmd/Ctrl+E`), and independent Project Explorer toggle.
- [x] **Full Session Persistence (`packages/core/src/memory/store.ts`, `packages/server/src/index.ts`)**: Independently persists session ID, auto-generated title, messages, selected model, operating mode, workspace directory, diffs, pinned/archived flags, and timestamps; restores full conversation state across server/app restarts.
- [x] **Sinhala Unicode & Evaluation Suite (`packages/core/src/eval/multilingual.ts`)**: UTF-8 `charset=utf-8` headers on JSON/SSE, Sinhala font stack (`Noto Sans Sinhala`, `Sinhala Sangam MN`), and automated Sinhala grammar, translation, comprehension, lyrics, and repetition-ratio benchmarks.
- [x] **Artifact Management & Verified ZIP Export (`packages/core/src/artifacts/`, `apps/desktop/src/components/ArtifactCard.tsx`, `ArtifactsPanel.tsx`)**: `ArtifactManager` with versioning and missing-file detection, `create_zip_artifact` tool using `archiver` (`ZipArchive`) + `yauzl` integrity verification & SHA-256 checksums, default exclusion of `node_modules`/`.git`/`.env`/keys/model weights, interactive chat artifact cards, native Electron Save As / Reveal in Finder / Open Source IPC, collapsible Artifacts panel, and optional `autoExportZip` setting.
- [x] **Security Sandbox, Permission Manager, Checkpoints, MCP & Browser**: Path/symlink validation, secret redaction, `<untrusted_data>` wrapping, approval modal, audit log, checkpoints, stdio MCP client, and Playwright inspector.

## Live Sinhala Benchmark Results (`node packages/cli/dist/index.js eval-sinhala <model>`)

| Model | Grammar | EN→SI Translation | Comprehension | Original Lyrics | Avg Speed | Observed Quality Notes |
|---|---|---|---|---|---|---|
| `qwen2.5-coder:7b` | PASS (si=0.95, rep=0) | PASS (si=0.949, rep=0) | **FAIL** (si=0.948, rep=0) | PASS (si=0.903, rep=0) | ~31 tok/s | Frequent invented/nonsense Sinhala words; failed comprehension question. |
| `qwen3:8b` | PASS (si=0.945, rep=0) | **FAIL** (si=0, empty) | PASS (si=0.958, rep=0) | PASS (si=0.939, rep=0) | ~27 tok/s | Answered comprehension accurately; failed translation due to empty text output; some awkward vocabulary in lyrics. |
| `gemma3:4b` | PASS (si=0.943, rep=0) | **FAIL** (si=0.407, rep=0) | PASS (si=0.878, rep=0) | PASS (si=0.806, rep=0) | ~49 tok/s | Fastest & most coherent Sinhala comprehension/lyrics with zero repetition; translation failed threshold only due to added romanized transliteration; occasional foreign-script token leakage at 4B scale. |

*Note*: With `repeat_penalty` (`1.15–1.22`) enabled in the `general` and `creative` profiles, `repetitionRatio` was `0` across all 12 benchmark runs. For higher-accuracy Sinhala generation on 16 GB RAM, `gemma2:9b` (5.4 GB) or `gemma3:12b` (~8.1 GB) can be pulled from the Models Dashboard.

## Verification Log
- `npm run build`: Passed across `@nexora/core`, `@nexora/server`, `@nexora/cli`, and `@nexora/desktop`.
- `npm test`: **16 / 16 unit tests passed** in `@nexora/core` (artifact/ZIP creation, integrity/SHA-256 verification, exclusions, sensitive file protection, workspace boundary enforcement, versioning, missing-file handling, sandbox, permissions, checkpoints, indexing, model compatibility, routing, profiles, prompts, Sinhala metrics, and conversation persistence).
- **Server Restart & Artifact Download/Preview Tests**: Verified session persistence across server restarts and live HTTP `POST /api/v1/artifacts/zip`, `GET /api/v1/artifacts/:id/download`, `GET /api/v1/artifacts/:id/preview`, and `DELETE /api/v1/artifacts/:id`.

## Outstanding Tasks
- [ ] Optional: Pull and benchmark `gemma2:9b` (5.4 GB) on 16 GB M2 Pro for even cleaner Sinhala vocabulary without 4B foreign-script token leakage.
- [ ] Add automated Playwright/Electron E2E UI tests for the Desktop app.
- [ ] Package platform installers (`.dmg` / `.exe` / `.AppImage`) via `electron-builder`.
