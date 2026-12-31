#!/usr/bin/env node
import readline from 'node:readline/promises';
import os from 'node:os';
import { stdin as input, stdout as output } from 'node:process';
import {
  AgentOrchestrator,
  analyzeHardware,
  ApprovalDecision,
  ArtifactManager,
  AssetManager,
  buildInferenceSettings,
  evaluateModelCompatibility,
  ExecutionBroker,
  loadConfig,
  MemoryStore,
  MODEL_CATALOG,
  ModelRegistry,
  OllamaProvider,
  OperatingMode,
  PermissionManager,
  recommendBestModel,
  registerAssetTools,
  registerBrowserTools,
  registerBuiltinTools,
  RepositoryIndexer,
  runBenchmarkSuite,
  runSinhalaBenchmarkSuite,
  saveConfig,
} from '@nexora/core';

async function promptApproval(rl: readline.Interface, req: {
  operation: string;
  commandOrAction: string;
  affectedPaths: string[];
  reason: string;
  securityImplications: string;
  reversible: boolean;
}): Promise<ApprovalDecision> {
  console.log('\n┌──────────────────────────────────────────────────────┐');
  console.log('│ APPROVAL REQUIRED                                    │');
  console.log('└──────────────────────────────────────────────────────┘');
  console.log(`Operation:   ${req.operation}`);
  console.log(`Action:      ${req.commandOrAction}`);
  console.log(`Paths:       ${req.affectedPaths.join(', ')}`);
  console.log(`Reason:      ${req.reason}`);
  console.log(`Security:    ${req.securityImplications}`);
  console.log(`Reversible:  ${req.reversible ? 'Yes' : 'No'}`);
  const ans = (await rl.question('Approve? [1] Allow once  [2] Allow session  [3] Remember  [4] Deny  [5] Cancel: ')).trim();
  if (ans === '1' || ans.toLowerCase() === 'y') return { scope: 'allow_once', decidedBy: 'user' };
  if (ans === '2') return { scope: 'allow_session', decidedBy: 'user' };
  if (ans === '3') return { scope: 'allow_remember', decidedBy: 'user' };
  if (ans === '5') return { scope: 'cancel_task', decidedBy: 'user' };
  return { scope: 'deny', decidedBy: 'user', reason: 'Denied in CLI' };
}

async function runDoctor() {
  const config = await loadConfig();
  const hw = await analyzeHardware(process.cwd());
  const best = recommendBestModel(hw);
  console.log(`\n=== ${config.appName} — Hardware & Environment Check ===`);
  console.log(`OS:         ${hw.osVersion} (${hw.arch})`);
  console.log(`CPU:        ${hw.cpuModel} (${hw.cpuCores} cores)`);
  console.log(`Memory:     ${hw.totalRamGB} GB RAM (${hw.freeRamGB} GB free)`);
  console.log(`GPU:        ${hw.gpu.name} [${hw.gpu.acceleration.join(', ')}]`);
  console.log(`Disk Free:  ${hw.diskFreeGB} GB`);
  console.log(`Network:    ${hw.online ? 'Online' : 'Offline'}`);
  console.log(`Ollama:     ${hw.ollamaRunning ? 'Running' : 'Not running'} (Models: ${hw.installedOllamaModels.join(', ') || 'none'})`);
  console.log(`Runtimes:   Node=${hw.runtimes.node || 'no'} | Python=${hw.runtimes.python || 'no'} | .NET=${hw.runtimes.dotnet || 'no'} | Git=${hw.runtimes.git || 'no'}`);
  console.log(`Recommended Model: ${best.id} (${best.fileSizeGB} GB, ${best.quantization})\n`);
}

async function runSetup() {
  const config = await loadConfig();
  const hw = await analyzeHardware(process.cwd());
  const best = recommendBestModel(hw);
  console.log(`\n=== ${config.appName} Setup Wizard ===`);
  console.log(`Detected Tier: ${hw.recommendedTier.toUpperCase()} (${hw.totalRamGB} GB RAM, ${hw.gpu.name})`);
  console.log(`Recommended coding model: ${best.id} (${best.fileSizeGB} GB)`);

  if (!hw.ollamaRunning) {
    console.log('Warning: Ollama server is not reachable at http://127.0.0.1:11434. Start Ollama first.');
    return;
  }

  const rl = readline.createInterface({ input, output });
  if (!hw.installedOllamaModels.includes(best.id)) {
    const ans = await rl.question(`Download ${best.id} (${best.fileSizeGB} GB) via Ollama now? [y/N]: `);
    if (ans.trim().toLowerCase() === 'y') {
      const ollama = new OllamaProvider();
      await ollama.pullModel(best.id, (status, completed, total) => {
        const pct = total ? ` (${Math.round(((completed || 0) / total) * 100)}%)` : '';
        process.stdout.write(`\r${status}${pct}   `);
      });
      console.log('\nModel download complete.');
    }
  } else {
    console.log(`Model ${best.id} is already installed locally.`);
  }
  rl.close();
  if (!(await analyzeHardware(process.cwd())).installedOllamaModels.includes(best.id)) {
    console.log('Nothing was changed: the default model stays as it was because the recommended one is not installed.');
    return;
  }
  config.defaultModel = best.id;
  await saveConfig(config);
  console.log('Setup saved. Nexora is ready for 100% offline operation.');
}

/** Returns the conversation id, so that a chat can go on in the same conversation. */
async function runAgentCommand(mode: OperatingMode, promptText: string, sessionId?: string, shared?: readline.Interface): Promise<string> {
  const config = await loadConfig();
  const permissions = new PermissionManager(config.dataDir);
  await permissions.init();
  const memory = new MemoryStore(config.dataDir);
  await memory.init();
  const artifacts = new ArtifactManager(config.dataDir);
  await artifacts.init();
  const models = new ModelRegistry(config);
  const indexer = new RepositoryIndexer(process.cwd());
  const broker = new ExecutionBroker(permissions, memory, (diff) => {
    console.log(`\n[DIFF ${diff.action.toUpperCase()}] ${diff.path}`);
  });
  registerBuiltinTools(broker, indexer, artifacts);
  registerAssetTools(broker, new AssetManager(config.outputRootDir));
  registerBrowserTools(broker);

  const orchestrator = new AgentOrchestrator(config, models, broker, memory, indexer, artifacts);
  const session = (sessionId ? await memory.getSession(sessionId) : null) ?? (await memory.createSession(process.cwd(), promptText.slice(0, 48)));
  const rl = shared ?? readline.createInterface({ input, output });
  // Ctrl+C cancels the task and leaves a resumable record; pressed again it ends the program.
  const abort = new AbortController();
  const onInterrupt = () => abort.abort();
  rl.once('SIGINT', onInterrupt);
  process.once('SIGINT', onInterrupt);

  await orchestrator.run({
    session,
    userPrompt: promptText,
    mode,
    settings: buildInferenceSettings('coding', config.defaultModel, config.defaultBackend),
    signal: abort.signal,
    requestApproval: (req) => promptApproval(rl, req),
    onEvent: (ev) => {
      if (ev.type === 'token') process.stdout.write((ev.payload as { text: string }).text);
      else if (ev.type === 'tool_start') {
        const p = ev.payload as { name: string };
        console.log(`\n[TOOL] ${p.name}...`);
      } else if (ev.type === 'tool_result') {
        const p = ev.payload as { name: string; result: { ok: boolean; error?: string } };
        console.log(`[RESULT] ${p.name}: ${p.result.ok ? 'OK' : `FAIL (${p.result.error})`}`);
      } else if (ev.type === 'error') {
        console.error(`\n[ERROR] ${(ev.payload as { message: string }).message}`);
      }
    },
  });

  rl.removeListener('SIGINT', onInterrupt);
  process.removeListener('SIGINT', onInterrupt);
  if (!shared) rl.close();
  console.log('\n');
  return session.id;
}

async function main() {
  const [, , cmd, ...rest] = process.argv;

  if (!cmd || cmd === 'help' || cmd === '--help') {
    console.log(`
NEXORA AI ENGINEER CLI

Usage:
  nexora doctor                 Inspect hardware, runtimes, and offline readiness
  nexora setup                  Run interactive setup & model download wizard
  nexora models                 List catalog models & hardware compatibility
  nexora chat                   Start interactive offline coding chat
  nexora agent "<task>"         Run autonomous agent mode on current project
  nexora plan "<task>"          Generate structured implementation plan
  nexora review                 Review current project for bugs & security issues
  nexora eval [model]           Run local coding model benchmark suite
  nexora eval-sinhala [model]   Run Sinhala grammar, translation & lyrics benchmark
  nexora eval-e2e [model]       Run real end-to-end website + ZIP agent evaluation
`);
    return;
  }

  if (cmd === 'doctor') return runDoctor();
  if (cmd === 'setup') return runSetup();

  if (cmd === 'models') {
    const hw = await analyzeHardware(process.cwd());
    for (const m of MODEL_CATALOG) {
      const c = evaluateModelCompatibility(m, hw);
      const installed = hw.installedOllamaModels.includes(m.id) ? '[INSTALLED]' : '';
      console.log(`${m.id.padEnd(22)} ${m.fileSizeGB}GB  ${c.level.toUpperCase().padEnd(12)} ${installed} ${c.warning || ''}`);
    }
    return;
  }

  if (cmd === 'agent') return runAgentCommand('agent', rest.join(' ') || 'Inspect this project and summarize its status.');
  if (cmd === 'plan') return runAgentCommand('plan', rest.join(' ') || 'Analyze this repository and propose an implementation plan.');
  if (cmd === 'review') return runAgentCommand('review', rest.join(' ') || 'Review the current codebase for security, transaction safety, and bugs.');

  if (cmd === 'eval') {
    const config = await loadConfig();
    const models = new ModelRegistry(config);
    const model = rest[0] || config.defaultModel;
    console.log(`Running benchmark suite on ${model}...`);
    const results = await runBenchmarkSuite(models, {
      model,
      backend: config.defaultBackend,
      contextWindow: 16384,
      temperature: 0.1,
      maxTokens: 1024,
      threads: os.cpus().length,
      gpuLayers: -1,
      stream: true,
      promptCaching: true,
    });
    for (const r of results) {
      console.log(`${r.passed ? 'PASS' : 'FAIL'} | ${r.taskName} | ${r.latencyMs}ms | ${r.tokensPerSecond ?? '-'} tok/s | ${r.notes}`);
    }
    return;
  }

  if (cmd === 'eval-sinhala') {
    const config = await loadConfig();
    const models = new ModelRegistry(config);
    const model = rest[0] || config.defaultModel;
    console.log(`Running Sinhala multilingual benchmark suite on ${model}...`);
    const results = await runSinhalaBenchmarkSuite(models, model, config.defaultBackend);
    for (const r of results) {
      console.log(
        `${r.passed ? 'PASS' : 'FAIL'} | ${r.taskName} | si=${r.sinhalaRatio} | rep=${r.repetitionRatio} | ${r.latencyMs}ms | ${r.tokensPerSecond ?? '-'} tok/s`,
      );
      console.log(`  Sample: ${r.sampleOutput.replace(/\n+/g, ' ').slice(0, 140)}`);
    }
    return;
  }

  if (cmd === 'eval-e2e') {
    const fs = await import('node:fs/promises');
    const path = await import('node:path');
    const loaded = await loadConfig();
    const model = rest.find((a) => !a.startsWith('--')) || loaded.defaultModel;
    const retain = rest.includes('--retain');
    const tmp = retain
      ? path.join(loaded.outputRootDir, 'Projects', `e2e-website-${Date.now()}`)
      : await fs.mkdtemp(path.join(os.tmpdir(), 'nexora-e2e-'));
    await fs.mkdir(tmp, { recursive: true });
    const config = { ...loaded, outputRootDir: tmp };
    const permissions = new PermissionManager(path.join(tmp, '.nexora'));
    await permissions.init();
    const memory = new MemoryStore(path.join(tmp, '.nexora'));
    await memory.init();
    const artifacts = new ArtifactManager(path.join(tmp, '.nexora'));
    await artifacts.init();
    const models = new ModelRegistry(config);
    const indexer = new RepositoryIndexer(tmp);
    const broker = new ExecutionBroker(permissions, memory);
    registerBuiltinTools(broker, indexer, artifacts);
    registerAssetTools(broker, new AssetManager(path.join(tmp, '.nexora')));

    const orchestrator = new AgentOrchestrator(config, models, broker, memory, indexer, artifacts);
    const session = await memory.createSession(tmp, 'E2E Website + ZIP');
    const start = Date.now();
    const res = await orchestrator.run({
      session,
      userPrompt: 'Create a functional business website in navy and white using HTML, CSS and JavaScript and package it into a downloadable ZIP file.',
      mode: 'agent',
      manualModel: model,
      settings: buildInferenceSettings('coding', model, config.defaultBackend),
      // Nobody is there to judge a request, so anything outside the project is refused.
      requestApproval: async () => ({ scope: 'deny', decidedBy: 'policy' }),
      onEvent: (ev) => {
        if (ev.type === 'status' && (ev.payload as { message?: string }).message) {
          console.log(`[STATUS] ${(ev.payload as { message: string }).message}`);
        } else if (ev.type === 'tool_start') {
          console.log(`[TOOL] ${(ev.payload as { name: string }).name}`);
        }
      },
    });
    console.log('\n=== E2E RESULT ===');
    console.log(JSON.stringify({
      model,
      durationMs: Date.now() - start,
      taskStatus: res.taskStatus,
      verified: res.verified,
      filesWritten: res.filesWritten,
      artifactsCreated: res.artifactsCreated.map((a) => ({
        filename: a.filename,
        fileSize: a.fileSize,
        fileCount: a.fileCount,
        verificationStatus: a.verificationStatus,
      })),
    }, null, 2));
    if (retain) {
      console.log(`Retained test workspace at: ${tmp}`);
    } else {
      await fs.rm(tmp, { recursive: true, force: true });
    }
    return;
  }

  if (cmd === 'chat') {
    const rl = readline.createInterface({ input, output });
    console.log('NEXORA AI ENGINEER — General & Multilingual Chat (type "exit" to quit)');
    let sessionId: string | undefined;
    while (true) {
      const line = await rl.question('\nYou> ');
      if (line.trim().toLowerCase() === 'exit') break;
      if (!line.trim()) continue;
      sessionId = await runAgentCommand('chat', line, sessionId, rl);
    }
    rl.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
