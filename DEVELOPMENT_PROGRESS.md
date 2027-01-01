# DEVELOPMENT_PROGRESS.md — NEXORA AI ENGINEER

## Current state (1 January 2027)

Details and root causes: [docs/TECHNICAL_AUDIT.md](docs/TECHNICAL_AUDIT.md). Recorded live runs: [docs/acceptance/2026-12-31](docs/acceptance/2026-12-31/README.md).

| Area | Implemented | Automated tests | Live model | Desktop window |
|---|---|---|---|---|
| Intent, specification, one project per conversation (A, B) | Yes | Yes | Yes | One task |
| Website pipeline: generate, repair, resume (B, C, D, G) | Yes | Yes | Yes | One task |
| Browser tests, including rejection of faulty shops (F) | Yes | Yes | Correct shop only | Through the task above |
| ZIP from verified files, refusal when files are missing (E) | Yes | Yes | Yes | Single-file download shown, not clicked |
| Own pictures in websites | Yes | Yes | Yes, new site only | Add, paste, drop, describe, remove, send |
| Website from a picture of a page | Yes | Yes | Yes, 4 test designs | Choose, read, correct, agree, build |
| Appearance check | Yes | Yes | Reports seen, no correction needed yet | Through the task above |
| Old artifacts not shown under new messages | Yes | Yes | Yes | Yes |
| Restart restores conversation, project and artifacts | Yes | Yes | Yes | Reopened old conversations |
| Scope and approvals (H) | Yes | Yes | Refusals only | Deny, and deny and stop, with a stand-in model |
| Command confinement | macOS only | Yes | No | No |
| Non-website software tasks | Yes | Yes, file level | No finished live run | No |
| Multi-agent mode | Yes, starts only on request | Scheduling only | Not since the recovery | No |
| CLI | Yes | No | One chat reply, `doctor` | - |
| VS Code extension | Yes | Stand-in server only | No | Not run in VS Code |
| Model comparison (P4), repository engineering (P5) | Not started | - | - | - |

Automated tests on the final code: **148 of 148 pass** (core 130, server 8, desktop 10), after a full `npm run build`. The desktop check typed one request into the real Electron window, on a copy of the user's data, and it finished with a tested file and no console errors.

Live runs were made once per scenario with `qwen2.5-coder:7b`. They are not a success rate.

## Desktop window (31 December 2026)

- One sidebar with search, conversations, and the pages for models, checkpoints, benchmarks and settings. One header line. The conversation is in the middle.
- The steps of a task are shown live and fold into one line when it ends. Status and duration are below the reply.
- Mode, model and number of agents are chosen in the text box. Approvals appear above it.
- Changes, files, artifacts and agents share one side panel that is closed at first. Files are those of the conversation's own project, including subfolders.
- A running task keeps its own view, so another conversation can be read meanwhile. Unsent text is kept per conversation.
- Colours are defined once, in `apps/desktop/src/index.css`, for the dark and the light theme.
- Shortcuts: Cmd/Ctrl+N new conversation, +B sidebar, +E files, +K search, Esc stops the task.

## Site design (31 December 2026)

- Every new site starts from NEXORA's own stylesheet (`packages/core/src/agent/site/stylesheet.ts`). Colours, fonts and corners are worked out from the request, and text and controls keep a contrast of at least 4.5 to their background.
- The model builds pages from a fixed set of blocks and adds rules only for classes the base does not cover. In the live runs with `qwen2.5-coder:7b` it needed none.
- A colour change is applied without a model call and also redraws the generated pictures.
- Live runs: business site with two later changes (once), shop (three times), restaurant (twice), tip calculator (once). All passed their browser tests; only the last shop run used the final code. Looking at the pages showed flaws the tests had missed (an invisible button in the closing band, tiny filter buttons, a ragged product grid, olive taken from the name "Olive Court", a cart below the footer). Each has a regression test now.
- Sites made by earlier versions keep their stylesheet until the user asks for a new look. Then they are moved to the present design without a model (added 1 January 2027, after a user's older site showed dark text on navy and maroon pictures). Checked on a copy of that site.
- The same three messages were then run live on the new code, twice. The first run showed a site name above the menu, white gaps beside the sections and a small main heading, all from rules the model added for "modern animations", and "charcoal" was ignored. The second run shows none of these. Its reply warned about a small heading that was only the site name in the header. Each has a regression test.

## Own pictures and appearance check (1 January 2027)

- Pictures are added in the window and placed by their description. Details: [docs/TECHNICAL_AUDIT.md](docs/TECHNICAL_AUDIT.md).
- After the browser tests the look of each page is measured and remarks go into the reply.
- Live runs: one website for a walking tour company, built twice from the real window with four pictures. The first run passed its tests but showed four flaws: the "Tours" page was missing because only known page names were read, the name was cut to "Ridge", one photo appeared twice, and a form touched the section above it. Each is fixed and has a regression test, and the second run shows none of them.
- Not run live: adding pictures to an existing site, and the correction of the look by the model. Both are covered by tests with a stand-in model and the real browser.

## Website from a picture of a page (1 January 2027)

- A picture can be marked as "Design to follow". NEXORA reads it, shows what it understood, takes corrections and builds after the user agrees. Details: [docs/TECHNICAL_AUDIT.md](docs/TECHNICAL_AUDIT.md).
- Live runs with `qwen3.5:9b` and `qwen2.5-coder:7b` on four test designs made for this purpose: a shop, a restaurant, a dark product page and a school page with nine sections (the last one in the real window). Each site had the same sections in the same order and passed the browser tests. Reading a picture took between 18 seconds and about two minutes, building between 20 seconds and about a minute. A later change to the shop (green buttons and a contact page) also passed.
- Faults found in these runs, each with a regression test: the colour of a photo taken for the main colour, prices and figures from the picture replaced by invented ones, subtitles mixed into titles, a correction that was ignored without a word, the menu of the design lost when a page was added, and texts cut in the middle of a sentence.
- Not run: real screenshots of existing websites, and photos of a screen or of a drawing.

## Roadmap

1. **Site design, next steps.** Compare other models that fit in 16 GB with the scenarios in `scripts/acceptance`.
2. **Existing repositories.** Give the tool loop the same evidence standard as websites: detect the project's own test command, run it before and after a change, and report the difference.
3. **Multi-agent mode.** It works only on request, and its results are not behaviour-tested. Keep it off by default until they are.
4. **Desktop tests.** `App.tsx` is split into components now, but only the timeline and diff logic has automated tests. Add tests for the window itself.
5. **VS Code extension.** Test it inside VS Code. So far it has only been run against a stand-in server and a stubbed `vscode` module.
6. **Confinement on Linux and Windows**, then installers (`.dmg`, `.exe`, `.AppImage`).

---

## History before the recovery

Kept as a record. These statements were true of the tests of that time, but the recovery showed that several do not mean what they say:

- **"29 / 29 tests passed"** did not cover the multi-turn failure the user reported.
- **Multi-agent `verified: true`** meant that files existed. Nothing had been run or opened.
- **`node:vm` DOM checks** ran scripts against a stub. They were replaced by real browser tests, and `validator.ts` was removed.
- **"Verified" ZIPs** were intact archives, not necessarily finished projects. One contained only three pictures. Such old archives are now marked as withdrawn (the files are kept).
- **AURORA runs** used prompts that already contained that example shop, so they say little about other requests. The examples have been removed.

### Hardware Target Verified
- **Machine**: Apple M2 Pro (10-core CPU, 16-core Metal 4 GPU, 16 GB Unified Memory, macOS 27.3 arm64)
- **Local Runtimes**: Node.js v22.17.1, Python 3.14.4, .NET 8.0.403, Git 2.15.0, Docker, Ollama 0.40.26
- **Installed Local Models**:
  - `qwen2.5-coder:7b` (4.7 GB, Q4_K_M) — Primary software engineering & tool-calling model
  - `qwen3:8b` (5.2 GB, Q4_K_M) — Reasoning & math model
  - `gemma3:4b` (3.3 GB, Q4_K_M) — Fast multilingual & general chat model
  - `nomic-embed-text:latest` (274 MB) — Local semantic embeddings

### Completed Features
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

### Live Sinhala Benchmark Results (`node packages/cli/dist/index.js eval-sinhala <model>`)

| Model | Grammar | EN→SI Translation | Comprehension | Original Lyrics | Avg Speed | Observed Quality Notes |
|---|---|---|---|---|---|---|
| `qwen2.5-coder:7b` | PASS (si=0.95, rep=0) | PASS (si=0.949, rep=0) | **FAIL** (si=0.948, rep=0) | PASS (si=0.903, rep=0) | ~31 tok/s | Frequent invented/nonsense Sinhala words; failed comprehension question. |
| `qwen3:8b` | PASS (si=0.945, rep=0) | **FAIL** (si=0, empty) | PASS (si=0.958, rep=0) | PASS (si=0.939, rep=0) | ~27 tok/s | Answered comprehension accurately; failed translation due to empty text output; some awkward vocabulary in lyrics. |
| `gemma3:4b` | PASS (si=0.943, rep=0) | **FAIL** (si=0.407, rep=0) | PASS (si=0.878, rep=0) | PASS (si=0.806, rep=0) | ~49 tok/s | Fastest & most coherent Sinhala comprehension/lyrics with zero repetition; translation failed threshold only due to added romanized transliteration; occasional foreign-script token leakage at 4B scale. |

*Note*: With `repeat_penalty` (`1.15–1.22`) enabled in the `general` and `creative` profiles, `repetitionRatio` was `0` across all 12 benchmark runs. For higher-accuracy Sinhala generation on 16 GB RAM, `gemma2:9b` (5.4 GB) or `gemma3:12b` (~8.1 GB) can be pulled from the Models Dashboard.

- [x] **Action-First Agent Orchestration, Verification & Structured Fallback (`packages/core/src/agent/actionParser.ts`, `validator.ts`, `orchestrator.ts`)**:
  - Dual-mode tool execution: native model `tool_calls` + validated `<nexora_action>` structured-action fallback (with malformed JSON recovery and schema validation through `ExecutionBroker`).
  - Explicit `TaskCompletionValidator` verifying physical files on disk, HTML/CSS/JS local references, and verified ZIP archives before allowing task completion.
  - Persistent `TaskPlan` (`session.activePlan`), transparent live progress phases (`Planning`, `Generating file`, `Compressing & verifying`, `Artifact ready`, `Verifying deliverables`), and read-only mode-switch suggestion banner in Desktop UI.

### Live End-to-End Agent Evaluation (`node packages/cli/dist/index.js eval-e2e qwen2.5-coder:7b`)
Prompt: *"Create a functional website using HTML, CSS and JavaScript and package it into a downloadable ZIP file."*
- **Native Ollama `tool_calls` (baseline)**: Timed out at 10 steps (`154s`, `verified: false`) because `qwen2.5-coder:7b` looped on `python -m http.server` and `open` after writing only `script.js`.
- **Validated `<nexora_action>` Structured Protocol (default for `qwen2.5-coder`)**: Completed in **25.7 seconds (`verified: true`)**, physically creating `index.html`, `styles.css`, and `script.js` and packaging them into verified `website.zip` (`1001` bytes, `3` files, `verificationStatus: "verified"`).

### Live Server Acceptance Test (`qwen2.5-coder:7b` via `POST /api/v1/agent/run`)
- **Root Cause Fixed**:
  1. Running Electron instance (`11:27 AM`) was executing stale compiled JS prior to the `actionParser`/`validator` updates.
  2. `actionParser.ts` previously used non-greedy `[\s\S]*?}` regex for JSON blocks, which truncated payloads containing nested `{}` (CSS/JS); replaced with a string-aware balanced-brace JSON scanner (`extractBalancedJsonRanges`).
  3. Added `create_directory` tool, `assistant_clean` event to strip raw tool JSON from chat bubbles while preserving execution cards, HTML DOM-ID/JS cross-checking, and concrete `<nexora_action>` recovery hints on `[VERIFICATION FAILED]`.
- **Acceptance Evidence** (`Create a small functional website in nexora-demo/ with index.html, style.css, script.js, and README.md, and package it into a downloadable ZIP file.`):
  - `verified: true`
  - `filesWritten`: `["nexora-demo/index.html", "nexora-demo/style.css", "nexora-demo/script.js", "nexora-demo/README.md"]`
  - `toolResultsCount`: `6` (persisted in session history)
  - `artifactsCount`: `1` (`website.zip`, `1072` downloadable bytes via `/api/v1/artifacts/:id/download`)
  - `zipEntries` (verified via `yauzl`): `["README.md", "script.js", "index.html", "style.css"]`

- [x] **Isolated Project Workspace & Strict Scope Verification (`packages/core/src/artifacts/workspace.ts`, `zip.ts`, `validator.ts`, `orchestrator.ts`)**:
  - Permanent `~/NEXORA-Workspace/{Projects,Exports,Temporary,Project-Metadata}` layout isolating generated user projects from NEXORA's own source tree.
  - Strict scope verification in `zip.ts` blocking NEXORA source paths (`packages/core/`, `apps/desktop/`), `.zip` recursion, and `node_modules/`.
  - Single-file scope support (`hello.html` without forcing extra CSS/JS) and direct single-file artifact registration.
  - Clean Markdown rendering (`apps/desktop/src/components/MarkdownMessage.tsx`) and expandable execution log cards.

### Acceptance Tests A–D (`qwen2.5-coder:7b` via live `@nexora/server`)
- **Test A (Single self-contained `hello.html` with button)**: `verified: true`, `files: ["hello.html"]` (no extra CSS/JS generated).
- **Test B (3-file website + ZIP)**: `verified: true`, `zipEntries: ["index.html", "script.js", "style.css"]` (3 files only).
- **Test C (Second isolated website + ZIP)**: `verified: true`, `zipEntries: ["index.html", "script.js", "style.css"]` (isolated project, zero cross-contamination).
- **Test D (No NEXORA source leakage)**: `TEST_D_NO_NEXORA_LEAK: true` (zero `packages/`, `apps/`, or `package.json` in any generated ZIP).

- [x] **Multi-Agent Software Engineering Framework (`packages/core/src/multiagent/`, `apps/desktop/src/components/AgentActivityPanel.tsx`)**:
  - `DagScheduler` with cycle detection and dependency-aware wave execution, `FileOwnershipManager` preventing concurrent conflicting file edits, and `ResourceInferenceQueue` (`maxConcurrentInferences: 1` default for 16 GB Apple M2 Pro).
  - `AgentCoordinator` with specialist roles (`architect`, `backend`, `frontend`, `database`, `qa`, `security`, `devops`, `reviewer`, `documentation`), delegation tools (`spawn_agent`, `list_agents`, `get_agent_status`, `send_agent_message`, `cancel_agent`, `collect_agent_result`), `Single` / `Multi-Agent` / `Auto` strategy selector, and collapsible `AgentActivityPanel`.
- [x] **Individual Message Management**: Message IDs, contextual menu (`Copy`, `Edit`, `Regenerate`, `Branch`, `Delete` with `only`/`pair`/`from_here` confirmation modal), and server endpoints.

### Live Multi-Agent E-Commerce E2E Result (`qwen2.5-coder:7b`)
- `verified: true`
- `backend` agent: `backend/store.json`, `backend/server.mjs`
- `frontend` agent: `frontend/index.html`, `frontend/style.css`
- `qa` agent: completed after `backend` and `frontend` DAG dependencies
- `artifact`: `multiagent-f0315ef1.zip` (`zipEntries: ["backend/server.mjs", "backend/store.json", "frontend/index.html", "frontend/style.css"]`, zero NEXORA source leakage).

### Architectural Root Causes Fixed (LUMORA / Workspace Isolation)
1. **Subdirectory Repo Detection (`packages/core/src/artifacts/workspace.ts`)**: `isNexoraOwnRepo()` previously checked only the immediate `dirPath`, returning `false` when Electron launched from `apps/desktop`. Updated to walk up parent directories so any NEXORA subdirectory is isolated into `~/NEXORA-Workspace/Projects/<slug>-<id>/`.
2. **Single Authoritative `ProjectExecutionContext` (`packages/core/src/types.ts`, `orchestrator.ts`)**: All file writes, reads, validation, and ZIP exports bind to `projectCtx.projectRoot`; absolute paths outside `projectCtx.projectRoot` are rejected with a corrective message.
3. **Artifact Isolation & Revalidation (`packages/core/src/artifacts/manager.ts`, `ArtifactCard.tsx`)**: Added `taskExecutionId` and `artifactState` (`current` / `previous` / `invalidated`), plus `revalidateAll()` on server startup to mark legacy 22-byte or NEXORA-source-leaking archives as `invalidated` without deleting user data.
4. **Deterministic ZIP Generation & DOM Verification (`orchestrator.ts`, `validator.ts`, `server/src/index.ts`)**: Added `verifyJsDomInitialization` (via `node:vm` DOM stub), missing `<img>` checks, premature-ZIP guard, sequential `nextMissingFile` recovery, `noProgressCount >= 3` loop breaker, and 15s SSE keepalive heartbeats.

### Live Regression Evidence (`qwen2.5-coder:7b` via `@nexora/server` from `apps/desktop`)
- **Test A (`hello.html`)**: `verified: true`, `files: ["hello.html"]`, `12.5s`
- **Test B (3-file website + ZIP)**: `verified: true`, `entries: ["index.html", "script.js", "style.css"]`, `39.1s`
- **Test D (No NEXORA source leakage)**: `testD_noLeakInDesktop: true` (zero files created in `apps/desktop/`)
- **Test F (LUMORA clothing store + independent `unzip`)**: `verified: true`, `52s`, `artId: art_52398114-667e-4faa-b0e4-08e316b86c50`, `sha256: 7f40839561d3672d0dc3d0853d8e8eaa6a8b54890761039a7388425ee97a1c26`, `extracted: ["index.html", "script.js", "style.css"]`.

- [x] **Requirement Traceability Matrix, Placeholder Detector & Real DOM/Browser QA (`packages/core/src/agent/requirements.ts`, `validator.ts`, `browser/qa.ts`)**:
  - `extractRequirementMatrix()` tracking individual functional/non-functional requirements and 8-tier `VerificationLevel` (`files_created` -> `fully_verified`).
  - `detectIncompleteImplementations()` flagging `TODO`, `FIXME`, `will be added here`, empty `<nav>`/`<footer>`/hero containers, and placeholder-only JS functions.
  - Fixed `validator.ts` DOM mock so `getElementById`/`querySelector` return `null` when selectors are missing from HTML, plus isolated Playwright `runWebsiteBrowserQa()` support.
- [x] **Intelligent Asset Manager & Local Asset Library (`packages/core/src/assets/manager.ts`, `tools.ts`, `imageGen.ts`)**:
  - Persistent `~/NEXORA-Workspace/Asset-Library/` across 12 categories, magic-byte `validateImageFile`, `generate_svg` offline vector generator, `list_local_assets`, `copy_asset`, `download_image`, and modular `ImageGenerationProvider` interface with 16 GB Apple Silicon hardware check.

- [x] **Deliverable Task Scheduler, Dedicated Single-File Generation & Browser QA Gates (`packages/core/src/agent/deliverableScheduler.ts`, `orchestrator.ts`, `browser/qa.ts`)**:
  - `DeliverableScheduler` (`index.html` → `style.css` → `script.js` → SVG assets) with deterministic next-task selection, `buildFocusedFilePrompt()` (passing existing project file paths, `index.html` IDs/classes, or `script.js` expected IDs), and `extractRawCodeFromResponse()` so focused recovery writes raw code without complex JSON tool envelopes.
  - Multi-round validation-and-recovery loop in `AgentOrchestrator` that re-queues missing or defective files while avoiding false-positive re-queues for pending dependencies.
  - Extended `runWebsiteBrowserQa()` with explicit `'passed' | 'failed' | 'not_executed'` status (never reporting `'passed'` when Playwright is unavailable) and interactive e-commerce checks (product cards, category filters, add-to-cart).
  - Strict QA & packaging gate blocking ZIP publication whenever mandatory functional/browser checks fail.

- [x] **Playwright Chromium QA, Independent RTM Verification & Strict Packaging Gates (`packages/core/src/browser/qa.ts`, `agent/validator.ts`, `agent/requirements.ts`, `agent/orchestrator.ts`, `packages/server/src/index.ts`)**:
  - Installed `playwright` in `@nexora/core` and downloaded Chromium (`chromium_headless_shell-1260`), verified available to the production server.
  - Strengthened `detectIncompleteImplementations()` to flag `Add more products here`, `Additional products go here`, and `Implement remaining functionality` placeholders alongside empty containers.
  - Replaced blanket RTM verification in `validateTaskCompletion()` with per-requirement independent verification (`verified | failed | pending | not_executed`) and restricted `fully_verified` strictly to runs where all files, syntax, RTM items, Playwright browser QA, and ZIP manifest checks genuinely pass.
  - Extended `runWebsiteBrowserQa()` with real Chromium interaction assertions (product count, category filtering, Add to Cart counter increase, quantity/remove/checkout checks, console/image/empty-section checks, mobile 390px overflow, and desktop/mobile screenshots) and bounded 2-round Browser QA defect recovery (`script.js`, `style.css`, `index.html`) before ZIP creation.
  - Fixed Node `http.Server` `requestTimeout = 0` and SSE `ERR_HTTP_HEADERS_SENT` error handling in `packages/server/src/index.ts`.

- [x] **Strict E-Commerce Browser QA Assertions & Consistency Gate (`packages/core/src/browser/qa.ts`, `agent/validator.ts`, `agent/orchestrator.ts`, `core.test.ts`)**:
  - **Category Filtering (`qa.ts`)**: Asserts non-empty product category metadata, requires clicking a non-`All` category button to change visible products (`afterFilterCount < beforeCount`), verifies zero unrelated products remain visible, and verifies selecting `All` restores the full catalogue (`restoredCount === beforeCount`); no-op filters fail.
  - **2-Product Cart Math, Quantity & Removal (`qa.ts`)**: Verifies at least 2 distinct products with unique non-null IDs, separate cart entries (`>= 2`), accurate initial sum (`price1 + price2`), quantity `+` total increase, and item removal reducing entries/count/total.
  - **Real Checkout Verification (`qa.ts`)**: Captures `dialog` alerts and DOM feedback (`#checkout-message`, `.order-confirmation`, cart clear), rejecting unimplemented stubs such as `"Checkout functionality is not implemented."`.
  - **Consistent Final Aggregation (`orchestrator.ts`, `validator.ts`)**: Computes `finalReport` + `browserQa` before artifact publication and sets `verified` strictly from `finalReport.complete && browserQa.passed && !rtm.items.some(i => i.status === 'failed')`, preventing `verified: true` with `verificationLevel: 'files_created'` or failed RTM items.

- [x] **Conversational Intent, Persistent `ProjectSpecification`, & Active Project Lifecycle (`packages/core/src/models/router.ts`, `agent/spec.ts`, `memory/store.ts`, `agent/orchestrator.ts`, `agent/validator.ts`)**:
  - **Conversational Intent Classifier (`classifyIntent()` in `router.ts`)**: Distinguishes `greeting`, `general_question`, `technical_explanation`, `requirement_clarification`, `new_project_creation`, `existing_project_modification`, `task_continuation`, `debugging`, `code_review`, and `artifact_export` even in Agent Mode so ordinary questions/greetings never create project directories.
  - **Persistent `ProjectSpecification` & Active Project (`spec.ts`, `store.ts`, `orchestrator.ts`)**: Persists `activeProjectId`, `activeProjectRoot`, `activeProjectSlug`, and `projectSpec` on `SessionState` across turns and restarts, supporting multi-page websites (`index.html`, `about.html`, `services.html`, `contact.html`) and schema-validated model-assisted requirement extraction.
  - **False Completion & Images-Only ZIP Guards (`orchestrator.ts`, `validator.ts`)**: Never initializes `verified = true` for mutating engineering runs, validates JS ID references across all HTML pages, and rejects images-only ZIP archives for requested websites.

### Verification Log
- `npm run build && npm test` (after final edit):
  - Built `@nexora/core`, `@nexora/server`, `@nexora/cli`, and `@nexora/desktop`.
  - `@nexora/core`: **29 / 29 unit tests passed** (`0` failures, `0` skipped), including conversational intent non-project isolation (`Hello.`, `What is an AI model?`, `What does Opus mean?`, `Write a Sinhala song.`, `Explain Node.js.`, `Can you develop a website?`), multi-turn `ProjectSpecification` merge, and images-only ZIP rejection.
- **Live Conversational & Multi-Turn Acceptance Tests (`qwen2.5-coder:7b` via `@nexora/server`)**:
  - **Non-Project Prompts (`task-1201`)**: `Hello.` (`greeting`), `What is an AI model?` (`technical_explanation`), `What does Opus mean?` (`general_question`), `Write a Sinhala song.` (`general_question`), `Explain Node.js.` (`technical_explanation`) all produced `activeProjectRoot: null` and `filesWritten: 0`.
  - **2-Turn Business Website (`task-1201` & `task-1217`)**: Turn 1 (`"Can you develop a website?"`) routed as `requirement_clarification` (`activeProjectRoot: null`, asked for business type/colors/pages); Turn 2 (`"Business website, maroon and white, Home, About, Services and Contact pages, with interactive elements and forms."`) created one isolated project (`~/NEXORA-Workspace/Projects/business-website-maroon-white-1fcce9df`), persisted `projectSpec.requiredPages: ["index.html", "about.html", "services.html", "contact.html"]` + `maroon and white`, generated all 7 files (`index.html`, `about.html`, `services.html`, `contact.html`, `style.css`, `script.js`, `assets/images/hero.svg`), and passed Playwright Browser QA (`browserQaPassed: true`), while the strict `validator.ts` gate flagged `script.js` referencing `#cart-items`/`#total` missing from HTML (`verified: false`, blocking incomplete ZIP publication).
- **Live Strict AURORA Validation (`task-1086`, `qwen2.5-coder:7b`, `335.1s`)**:
  - **Observed Browser QA Assertions**: `productCount: 4` (`expected >= 2`), `filterTested: true`, `cartTested: true` (`cartCountBefore: 0` → `cartCountAfter: 2`), `removeTested: true`, `checkoutTested: true`, `consoleErrors: []`, `brokenImages: []`, `emptySections: []`, `mobileOverflow: false`, `quantityTested: false` (`failures: ["Quantity increment (+) control missing in cart"]`).
  - **Gate Consistency**: Because `quantityTested` failed, the orchestrator accurately set `verified: false`, `verificationLevel: "files_created"`, all RTM items `failed`, and **blocked ZIP publication** (`extracted: []`). Screenshots saved in `~/NEXORA-Workspace/Exports/qa/task_94643b0e/`.
- **AURORA 5-File Acceptance Runs (`qwen2.5-coder:7b` via `@nexora/server` + Playwright Chromium QA + independent `unzip` & extracted-site Browser QA)**:
  - **Run A (`task-1009` Run 2, `166.4s`)**: `verified: true`, `verificationLevel: "fully_verified"`, all 7 RTM items (`REQ-HTML-NAV`, `REQ-HTML-HERO`, `REQ-CSS-STYLE`, `REQ-CAT-FILTER`, `REQ-SHOP-CART`, `REQ-LOCAL-ASSETS`, `REQ-ZIP-EXPORT`) `verified`, Browser QA passed (`productCount: 4`, `filterTested: true`, `cartTested: true`, `removeTested: true`, `checkoutTested: true`, `mobileOverflow: false`, `consoleErrors: []`), `extractedQaPassed: true`. ZIP: `~/NEXORA-Workspace/Projects/run-premium-clothing-e-commerce-79e19cde/.nexora-exports/run-premium-clothing-e-commerce-79e19cde-7cd56c72.zip` (`sha256: ac5c97d2b4de65ab83fb7524f740840b7d24179187b5693e4962c8765d92cc95`), Screenshots: `desktop-1280.png` & `mobile-390.png` in `~/NEXORA-Workspace/Exports/qa/task_7cd56c72/`.
  - **Run B (`task-1009` Run 3, `191.7s`)**: `verified: true`, `verificationLevel: "fully_verified"`, all 7 RTM items `verified`, Browser QA passed (`productCount: 4`, `filterTested: true`, `cartTested: true`, `checkoutTested: true`, `mobileOverflow: false`, `consoleErrors: []`), `extractedQaPassed: true`. ZIP: `~/NEXORA-Workspace/Projects/run-premium-clothing-e-commerce-b90f815a/.nexora-exports/run-premium-clothing-e-commerce-b90f815a-cc07e3e8.zip` (`sha256: 536954dbc6e85f2666b47b409ceb9e25964885e6ddf89a526f42dd5586101d11`), Screenshots: `desktop-1280.png` & `mobile-390.png` in `~/NEXORA-Workspace/Exports/qa/task_cc07e3e8/`.
  - **Run C (`task-1025` Run 3C, `684.4s`)**: `verified: true`, `verificationLevel: "files_created"` (RTM flagged `REQ-CAT-FILTER:failed`, `REQ-SHOP-CART:failed` due to `node:vm` stub warning while Playwright Browser QA passed with `productCount: 4`, `filterTested: true`, `cartTested: true`, `checkoutTested: true`, `mobileOverflow: false`, `consoleErrors: []`, and `extractedQaPassed: true`). ZIP: `~/NEXORA-Workspace/Projects/run-3c-premium-clothing-ddae3d84/.nexora-exports/run-3c-premium-clothing-ddae3d84-cadc9fd4.zip` (`sha256: 90489a8f91f82cd00702bb5144f8ed74364f63b73b915f65429c11629edc4b18`), Screenshots: `desktop-1280.png` & `mobile-390.png` in `~/NEXORA-Workspace/Exports/qa/task_cadc9fd4/`.
- **Server Restart & Artifact Download/Preview Tests**: Verified session persistence across server restarts and live HTTP `POST /api/v1/artifacts/zip`, `GET /api/v1/artifacts/:id/download`, `GET /api/v1/artifacts/:id/preview`, and `DELETE /api/v1/artifacts/:id`.

### Outstanding Tasks
- [ ] Optional: Pull and benchmark `gemma2:9b` (5.4 GB) on 16 GB M2 Pro for even cleaner Sinhala vocabulary without 4B foreign-script token leakage.
- [ ] Add automated Playwright/Electron E2E UI tests for the Desktop app.
- [ ] Package platform installers (`.dmg` / `.exe` / `.AppImage`) via `electron-builder`.
