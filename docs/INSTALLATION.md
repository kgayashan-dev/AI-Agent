# NEXORA AI ENGINEER — Installation & Offline Operation Guide

## Prerequisites
- **Node.js** `>= 20.0.0`
- **Ollama** (recommended local runtime) or `llama.cpp` / `LM Studio` / `MLX` / `vLLM`
- **Git**

## Quick Start

```bash
# 1. Install dependencies & build all packages
npm install
npm run build

# 2. Check hardware & recommended local model
node packages/cli/dist/index.js doctor

# 3. Run interactive setup & model download wizard (while online)
node packages/cli/dist/index.js setup

# 4. Run offline CLI commands
node packages/cli/dist/index.js chat
node packages/cli/dist/index.js plan "Add a user authentication module"
node packages/cli/dist/index.js agent "Create unit tests for the order service"
node packages/cli/dist/index.js review

# 5. Start Local Server + Desktop UI
npm run server
# In another terminal:
npm --workspace=@nexora/desktop run start
```

## Offline Guarantee
- Strict offline mode is enabled by default (`offlineMode: true`, `cloudProvidersEnabled: false`).
- `assertLocalEndpointAllowed` blocks any non-localhost inference endpoint.
- All sessions, checkpoints, permission rules, and audit logs are stored locally in `~/.nexora/`.

## IDE Integration
- **VS Code**: Load `integrations/vscode` via `code --extensionDevelopmentPath=./integrations/vscode` while `npm run server` is running.
- **JetBrains Rider / DataGrip**: Configure External Tools pointing to `node /path/to/packages/cli/dist/index.js agent "$Prompt$"` with working directory `$ProjectFileDir$`.
