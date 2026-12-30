# NEXORA AI ENGINEER

**NEXORA AI ENGINEER** is a locally hosted, offline-first autonomous AI software engineering platform built with TypeScript, Node.js, Electron, React, and Tailwind CSS.

## Key Capabilities
- **100% Local & Offline-First**: Runs against local inference backends (`Ollama`, `llama.cpp`, `MLX`, `LM Studio`, `vLLM`) with strict localhost enforcement (`offlineMode: true`, `cloudProvidersEnabled: false`).
- **Intelligent Model Routing & Dynamic Profiles**: Automatically selects the best local model and inference parameters (`temperature`, `top_p`, `top_k`, `repeat_penalty`, `num_ctx`) for coding, reasoning, general chat, creative writing, and multilingual/Sinhala tasks, with manual override persistence.
- **Operating Modes**: `CHAT`, `ASK`, `PLAN`, `AGENT`, `AUTONOMOUS`, and `REVIEW`.
- **Collapsible Conversation History & Persistence**: Searchable, date/project-grouped, pinnable, archivable conversations with auto-generated titles and full message/diff/artifact restoration across restarts.
- **Verified Local Artifacts & ZIP Export**: `create_zip_artifact` tool using `archiver` + `yauzl` with SHA-256 checksums, exclusion of `node_modules`/`.git`/`.env`/keys/model weights, interactive chat artifact cards, native Electron Save As / Reveal in Finder, and a dedicated collapsible Artifacts panel.
- **Security Sandbox & Execution Broker**: Path/symlink escape prevention, command inspection, secret redaction, `<untrusted_data>` isolation, graphical approval popups, checkpoints/undo, and a searchable audit log.

## Quick Start

```bash
# Install dependencies & build all packages
npm install
npm run build

# Run unit tests
npm test

# Inspect hardware & runtimes
node packages/cli/dist/index.js doctor

# Start Desktop Application (includes local server on 127.0.0.1:4242)
npm --workspace=@nexora/desktop run start
```
