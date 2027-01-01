import crypto from 'node:crypto';
import http from 'node:http';
import fsSync from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { AccessPolicy, checkAccess } from './access.js';
import {
  AgentCoordinator,
  AgentOrchestrator,
  analyzeHardware,
  ApprovalDecision,
  ApprovalRequest,
  ArtifactCategory,
  ArtifactManager,
  attachProject,
  buildInferenceSettings,
  AssetCategory,
  AssetManager,
  AppConfig,
  createAndVerifyZip,
  decideIntent,
  evaluateModelCompatibility,
  ExecutionBroker,
  FileDiff,
  generateConversationTitle,
  isRemoteModelName,
  listZipEntries,
  loadConfig,
  MemoryStore,
  MODEL_CATALOG,
  ModelRegistry,
  OllamaProvider,
  OperatingMode,
  OrchestrationStrategy,
  PermissionManager,
  ProjectRegistry,
  registerAssetTools,
  registerBrowserTools,
  registerBuiltinTools,
  RepositoryIndexer,
  runBenchmarkSuite,
  runSinhalaBenchmarkSuite,
  saveConfig,
  shouldUseMultiAgent,
  TaskStatus,
  validatePath,
} from '@nexora/core';

async function readJsonBody(req: http.IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(chunk as Buffer);
  const raw = Buffer.concat(chunks).toString('utf-8');
  return raw ? (JSON.parse(raw) as Record<string, unknown>) : {};
}

/** Reads a request body, and refuses it as soon as it is larger than allowed. */
async function readBytes(req: http.IncomingMessage, limit: number): Promise<Buffer | null> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += (chunk as Buffer).length;
    if (size > limit) return null;
    chunks.push(chunk as Buffer);
  }
  return Buffer.concat(chunks);
}

const MAX_PICTURE_BYTES = 10 * 1024 * 1024;
const MAX_PICTURES = 20;

function sendJson(res: http.ServerResponse, status: number, data: unknown): void {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(data));
}

/** Settings the user can change in the app. Paths of internal data and cloud access are not among them. */
const EDITABLE_CONFIG = ['appName', 'outputRootDir', 'permissionProfile', 'offlineMode', 'autoExportZip', 'autoModelRouting', 'defaultModel', 'taskModels', 'orchestrationStrategy', 'maxAgentSteps'] as const satisfies ReadonlyArray<keyof AppConfig>;

function editableConfig(body: Record<string, unknown>, current: AppConfig): Partial<AppConfig> {
  const out: Record<string, unknown> = {};
  for (const key of EDITABLE_CONFIG) {
    const next = body[key];
    if (next !== undefined && typeof next === typeof current[key] && next !== '') out[key] = next;
  }
  return out as Partial<AppConfig>;
}

export async function startNexoraServer(port = 4242, initialWorkspace = process.cwd(), access: AccessPolicy = {}): Promise<http.Server> {
  let config = await loadConfig();
  const permissions = new PermissionManager(config.dataDir);
  await permissions.init();
  const memory = new MemoryStore(config.dataDir);
  await memory.init();
  const artifacts = new ArtifactManager(config.dataDir);
  await artifacts.init();
  await artifacts.revalidateAll();
  const assetLibrary = new AssetManager(config.outputRootDir);
  await assetLibrary.init();
  const models = new ModelRegistry(config);

  let workspaceRoot = path.resolve(initialWorkspace);
  let indexer = new RepositoryIndexer(workspaceRoot);
  const pendingApprovals = new Map<string, (decision: ApprovalDecision) => void>();
  const activeRuns = new Map<string, { abort: AbortController; orchestrator: AgentOrchestrator }>();
  let coordinator = new AgentCoordinator(config, models, permissions, artifacts);

  const makeBroker = (onDiff?: (d: unknown) => void) => {
    const broker = new ExecutionBroker(permissions, memory, onDiff);
    registerBuiltinTools(broker, indexer, artifacts);
    registerAssetTools(broker, assetLibrary);
    registerBrowserTools(broker);
    return broker;
  };

  const server = http.createServer(async (req, res) => {
    const allowed = checkAccess(req, access);
    if (!allowed.ok) return sendJson(res, 403, { error: allowed.reason });
    if (allowed.allowOrigin) {
      res.setHeader('Access-Control-Allow-Origin', allowed.allowOrigin);
      res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PUT,PATCH,DELETE,OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
      res.setHeader('Vary', 'Origin');
    }
    if (req.method === 'OPTIONS') {
      res.writeHead(204);
      res.end();
      return;
    }

    const url = new URL(req.url || '/', `http://127.0.0.1:${port}`);
    const pathname = url.pathname;

    try {
      if (req.method === 'GET' && pathname === '/api/v1/health') {
        return sendJson(res, 200, {
          ok: true,
          appName: config.appName,
          version: config.version,
          workspaceRoot,
          offlineMode: config.offlineMode,
          systemStats: {
            cpuLoad: os.loadavg()[0],
            totalMemGB: Math.round((os.totalmem() / 1024 ** 3) * 10) / 10,
            freeMemGB: Math.round((os.freemem() / 1024 ** 3) * 10) / 10,
          },
        });
      }

      if (req.method === 'GET' && pathname === '/api/v1/hardware') {
        const hw = await analyzeHardware(workspaceRoot);
        return sendJson(res, 200, hw);
      }

      if (req.method === 'GET' && pathname === '/api/v1/config') {
        return sendJson(res, 200, config);
      }

      if (req.method === 'PUT' && pathname === '/api/v1/config') {
        const body = await readJsonBody(req);
        config = { ...config, ...editableConfig(body, config), cloudProvidersEnabled: false };
        await saveConfig(config);
        return sendJson(res, 200, config);
      }

      if (req.method === 'GET' && pathname === '/api/v1/models') {
        const hw = await analyzeHardware(workspaceRoot);
        const backends = await models.detectAvailableBackends();
        const catalog = MODEL_CATALOG.map((m) => ({
          ...m,
          compatibility: evaluateModelCompatibility(m, hw),
          installed: hw.installedOllamaModels.includes(m.id),
        }));
        return sendJson(res, 200, { catalog, backends });
      }

      if (req.method === 'POST' && pathname === '/api/v1/models/pull') {
        const body = await readJsonBody(req);
        const modelName = String(body.model || '');
        if (!modelName) return sendJson(res, 400, { error: 'model is required' });
        if (isRemoteModelName(modelName)) return sendJson(res, 400, { error: `${modelName} runs on a remote server and is not available offline` });

        res.writeHead(200, {
          'Content-Type': 'text/event-stream',
          'Cache-Control': 'no-cache',
          Connection: 'keep-alive',
        });

        const ollama = models.getProvider('ollama') as OllamaProvider;
        await ollama.pullModel(modelName, (status, completed, total) => {
          res.write(`data: ${JSON.stringify({ status, completed, total })}\n\n`);
        });
        res.write(`data: ${JSON.stringify({ status: 'completed' })}\n\n`);
        res.end();
        return;
      }

      if (req.method === 'DELETE' && pathname.startsWith('/api/v1/models/')) {
        const modelName = decodeURIComponent(pathname.replace('/api/v1/models/', ''));
        const ollama = models.getProvider('ollama') as OllamaProvider;
        await ollama.deleteModel(modelName);
        return sendJson(res, 200, { deleted: modelName });
      }

      if (req.method === 'POST' && pathname === '/api/v1/workspace/select') {
        const body = await readJsonBody(req);
        const nextRoot = path.resolve(String(body.path || workspaceRoot));
        await fs.access(nextRoot);
        workspaceRoot = nextRoot;
        indexer = new RepositoryIndexer(workspaceRoot);
        const stats = await indexer.indexWorkspace();
        return sendJson(res, 200, { workspaceRoot, ...stats });
      }

      // A conversation with its own project shows that project; otherwise the opened folder.
      const browseRoot = async (): Promise<string> => {
        const id = url.searchParams.get('sessionId');
        const root = id ? (await memory.getSession(id))?.activeProjectRoot : undefined;
        return root && (await fs.stat(root).then((s) => s.isDirectory(), () => false)) ? root : workspaceRoot;
      };

      if (req.method === 'GET' && pathname === '/api/v1/workspace/tree') {
        const root = await browseRoot();
        const check = await validatePath(url.searchParams.get('path') || '.', root);
        if (!check.allowed) return sendJson(res, 403, { error: check.reason });
        const entries = await fs.readdir(check.resolvedPath, { withFileTypes: true }).catch(() => null);
        if (!entries) return sendJson(res, 404, { error: 'This folder does not exist.' });
        const items = entries
          .filter((e) => !['.git', 'node_modules', '.nexora-exports', '.DS_Store'].includes(e.name))
          .map((e) => ({ name: e.name, isDir: e.isDirectory() }))
          .sort((a, b) => Number(b.isDir) - Number(a.isDir) || a.name.localeCompare(b.name));
        return sendJson(res, 200, { workspaceRoot: root, items });
      }

      if (req.method === 'GET' && pathname === '/api/v1/workspace/file') {
        const rel = url.searchParams.get('path') || '';
        const check = await validatePath(rel, await browseRoot());
        if (!check.allowed) return sendJson(res, 403, { error: check.reason });
        const stat = await fs.stat(check.resolvedPath).catch(() => null);
        if (!stat?.isFile()) return sendJson(res, 404, { error: 'This file does not exist.' });
        if (stat.size > 1024 * 1024) return sendJson(res, 413, { error: 'This file is too large to show here.', fullPath: check.resolvedPath });
        const body = await fs.readFile(check.resolvedPath);
        if (body.includes(0)) return sendJson(res, 415, { error: 'This is not a text file.', fullPath: check.resolvedPath });
        return sendJson(res, 200, { path: rel, content: body.toString('utf-8'), fullPath: check.resolvedPath });
      }

      if (req.method === 'GET' && pathname === '/api/v1/sessions') {
        const includeArchived = url.searchParams.get('includeArchived') === 'true';
        const search = url.searchParams.get('search') || undefined;
        const list = await memory.listSessions({ includeArchived, search });
        return sendJson(res, 200, list);
      }

      if (req.method === 'POST' && pathname === '/api/v1/sessions') {
        const body = await readJsonBody(req);
        const session = await memory.createSession(
          workspaceRoot,
          String(body.title || 'New Chat'),
          {
            model: body.model ? String(body.model) : undefined,
            mode: body.mode as OperatingMode | undefined,
          },
        );
        return sendJson(res, 201, session);
      }

      if (req.method === 'PATCH' && pathname.match(/^\/api\/v1\/sessions\/[^/]+\/messages\/[^/]+$/)) {
        const parts = pathname.split('/');
        const sessionId = parts[4];
        const msgId = parts[6];
        const body = await readJsonBody(req);
        const updated = await memory.editMessage(
          sessionId,
          msgId,
          String(body.content || ''),
          Boolean(body.truncateAfter),
        );
        if (!updated) return sendJson(res, 404, { error: 'Session or message not found' });
        return sendJson(res, 200, updated);
      }

      if (req.method === 'DELETE' && pathname.match(/^\/api\/v1\/sessions\/[^/]+\/messages\/[^/]+$/)) {
        const parts = pathname.split('/');
        const sessionId = parts[4];
        const msgId = parts[6];
        const scope = (url.searchParams.get('scope') as 'only' | 'pair' | 'from_here') || 'only';
        const updated = await memory.deleteMessage(sessionId, msgId, scope);
        if (!updated) return sendJson(res, 404, { error: 'Session or message not found' });
        return sendJson(res, 200, updated);
      }

      if (req.method === 'POST' && pathname.match(/^\/api\/v1\/sessions\/[^/]+\/branch$/)) {
        const sessionId = pathname.split('/')[4];
        const body = await readJsonBody(req);
        const branched = await memory.branchSession(sessionId, String(body.messageId || ''));
        if (!branched) return sendJson(res, 404, { error: 'Session or message not found' });
        return sendJson(res, 201, branched);
      }

      if (req.method === 'PATCH' && pathname.startsWith('/api/v1/sessions/')) {
        const id = pathname.replace('/api/v1/sessions/', '');
        const body = await readJsonBody(req);
        const updated = await memory.updateSessionMetadata(id, {
          title: body.title !== undefined ? String(body.title) : undefined,
          pinned: body.pinned !== undefined ? Boolean(body.pinned) : undefined,
          archived: body.archived !== undefined ? Boolean(body.archived) : undefined,
          model: body.model !== undefined ? String(body.model) : undefined,
          mode: body.mode !== undefined ? (body.mode as OperatingMode) : undefined,
        });
        if (!updated) return sendJson(res, 404, { error: 'Session not found' });
        return sendJson(res, 200, updated);
      }

      if (req.method === 'GET' && pathname.startsWith('/api/v1/sessions/')) {
        const id = pathname.replace('/api/v1/sessions/', '');
        const session = await memory.getSession(id);
        if (!session) return sendJson(res, 404, { error: 'Session not found' });
        return sendJson(res, 200, session);
      }

      if (req.method === 'DELETE' && pathname.startsWith('/api/v1/sessions/')) {
        const id = pathname.replace('/api/v1/sessions/', '');
        const deleted = await memory.deleteSession(id);
        return sendJson(res, 200, { deleted });
      }

      if (req.method === 'POST' && pathname === '/api/v1/agent/run') {
        const body = await readJsonBody(req);
        const sessionId = String(body.sessionId || '');
        const prompt = String(body.prompt || '');
        const mode = (body.mode as OperatingMode) || 'agent';
        const strategy = (body.orchestrationStrategy as OrchestrationStrategy) || config.orchestrationStrategy || 'auto';
        const requestedModel = body.model ? String(body.model) : 'auto';
        const model = requestedModel === 'auto' ? config.defaultModel : requestedModel;
        const backend = (body.backend as typeof config.defaultBackend) || config.defaultBackend;

        // Only ids of library pictures are accepted, never paths.
        const wanted = (Array.isArray(body.pictures) ? body.pictures : []) as Array<{ id?: unknown; description?: unknown; role?: unknown }>;
        if (wanted.length > MAX_PICTURES) return sendJson(res, 400, { error: `Please add at most ${MAX_PICTURES} pictures to one message` });
        const library = wanted.length > 0 ? await assetLibrary.listLibrary({ category: 'photos' }) : [];
        const pictures = wanted.flatMap(({ id, description, role }) => {
          const entry = library.find((e) => e.id === id);
          return entry ? [{ id: entry.id, source: entry.filePath, description: String(description ?? '').replace(/\s+/g, ' ').trim().slice(0, 160), ...(role === 'design' ? { role: 'design' as const } : {}) }] : [];
        });
        if (pictures.length < wanted.length) return sendJson(res, 400, { error: 'A picture is no longer in the library. Please add it again.' });

        let session = sessionId ? await memory.getSession(sessionId) : null;
        if (!session) {
          session = await memory.createSession(workspaceRoot, generateConversationTitle(prompt), {
            model: requestedModel,
            mode,
          });
        } else {
          if (session.title === 'New Chat' || session.title === 'New Engineering Session') {
            session.title = generateConversationTitle(prompt);
          }
          session.model = requestedModel;
          session.mode = mode;
        }

        if (!prompt.trim()) return sendJson(res, 400, { error: 'prompt is required' });
        // Two runs on one conversation would overwrite each other's files and history.
        if (activeRuns.has(session.id)) return sendJson(res, 409, { error: 'This conversation already has a task running' });

        res.writeHead(200, {
          'Content-Type': 'text/event-stream; charset=utf-8',
          'Cache-Control': 'no-cache',
          Connection: 'keep-alive',
        });

        const sendEvent = (event: unknown) => {
          if (res.writableEnded || res.destroyed) return;
          res.write(`data: ${JSON.stringify(event)}\n\n`);
        };
        const abort = new AbortController();
        // Nobody can answer an approval or read the result once the client has gone.
        res.on('close', () => {
          if (!res.writableFinished) abort.abort();
        });

        const broker = makeBroker((diff) => {
          if (!session!.diffs) session!.diffs = [];
          session!.diffs.unshift(diff as FileDiff);
          sendEvent({ type: 'diff', payload: diff, timestamp: new Date().toISOString() });
        });
        const orchestrator = new AgentOrchestrator(config, models, broker, memory, indexer, artifacts);

        activeRuns.set(session.id, { abort, orchestrator });
        const keepaliveTimer = setInterval(() => {
          if (!res.writableEnded && !res.destroyed) res.write(': keepalive\n\n');
        }, 15_000);
        const now = () => new Date().toISOString();

        const approvalHandler = (reqData: Omit<ApprovalRequest, 'id' | 'timestamp'>) => {
          const fullReq: ApprovalRequest = { ...reqData, id: `apr_${crypto.randomUUID()}`, timestamp: now() };
          return new Promise<ApprovalDecision>((resolve) => {
            const settle = (decision: ApprovalDecision) => {
              pendingApprovals.delete(fullReq.id);
              abort.signal.removeEventListener('abort', onAbort);
              resolve(decision);
            };
            const onAbort = () => settle({ scope: 'cancel_task', decidedBy: 'policy', reason: 'Task cancelled' });
            if (abort.signal.aborted) return onAbort();
            abort.signal.addEventListener('abort', onAbort, { once: true });
            pendingApprovals.set(fullReq.id, settle);
            sendEvent({ type: 'approval_required', payload: fullReq, timestamp: fullReq.timestamp });
          });
        };

        try {
          sendEvent({ type: 'status', payload: { sessionId: session.id }, timestamp: now() });
          const { intent } = decideIntent(prompt, { hasActiveProject: Boolean(session.activeProjectRoot) });
          const multi = (mode === 'agent' || mode === 'autonomous') && intent === 'new_project_creation' && pictures.length === 0 && shouldUseMultiAgent(prompt, strategy);
          if (multi) {
            coordinator = new AgentCoordinator(config, models, permissions, artifacts);
            sendEvent({ type: 'status', payload: { phase: 'planning', message: 'Starting specialist agents' }, timestamp: now() });
            session.messages.push({ id: `msg_${crypto.randomUUID()}`, role: 'user', content: prompt, timestamp: now() });
            await memory.saveSession(session);
            const result = await coordinator.runDagWorkflow({
              prompt, workspaceRoot, sessionId: session.id, model, requestApproval: approvalHandler, onEvent: sendEvent, signal: abort.signal,
            });
            const website = result.project.spec?.kind === 'website';
            const remaining = [...result.remaining, ...(website ? ['Not tested in a browser yet'] : [])];
            const taskStatus: TaskStatus = abort.signal.aborted ? 'cancelled' : remaining.length > 0 ? 'incomplete' : 'completed';
            const reply = [
              taskStatus === 'completed' ? 'The agents have finished. Their files are complete, but nothing was built or run, so the behaviour is untested.' : taskStatus === 'cancelled' ? 'Cancelled.' : 'The agents have stopped, but the project is **not finished**.',
              result.agents.map((a) => `- **${a.name}** (${a.role}): ${a.status}, files: ${a.filesModified.join(', ') || 'none'}`).join('\n'),
              remaining.length > 0 ? `Outstanding:\n${remaining.slice(0, 8).map((r) => `- ${r}`).join('\n')}\n\nSay **continue** and I will repair, test and package it.` : '',
              `Project folder: \`${result.projectDir}\``,
            ].filter(Boolean).join('\n\n');
            const taskExecutionId = `task_${crypto.randomUUID().slice(0, 8)}`;
            await new ProjectRegistry(config.outputRootDir).recordTask(result.project, {
              taskExecutionId, conversationId: session.id, prompt, intent, model, status: taskStatus, startedAt: result.project.createdAt, finishedAt: now(),
              filesWritten: result.filesModified, remaining, artifactIds: result.artifact ? [result.artifact.id] : [],
            });
            attachProject(session, result.project);
            session.messages.push({ id: `msg_${crypto.randomUUID()}`, role: 'assistant', content: reply, timestamp: now(), taskExecutionId, taskStatus });
            if (result.artifact) session.artifactIds = [...(session.artifactIds ?? []), result.artifact.id];
            await memory.saveSession(session);
            sendEvent({ type: 'token', payload: { text: reply }, timestamp: now() });
            sendEvent({
              type: 'complete',
              payload: {
                reply, intent, model, taskStatus, taskExecutionId, remaining, verified: false, projectSpec: session.projectSpec, activeProjectRoot: session.activeProjectRoot,
                filesWritten: result.filesModified, artifactsCreated: result.artifact ? [result.artifact.id] : [],
              },
              timestamp: now(),
            });
          } else {
            await orchestrator.run({
              session,
              userPrompt: prompt,
              pictures,
              mode,
              manualModel: requestedModel,
              settings: buildInferenceSettings('coding', model, backend),
              requestApproval: approvalHandler,
              onEvent: sendEvent,
              signal: abort.signal,
            });
          }
        } finally {
          clearInterval(keepaliveTimer);
          activeRuns.delete(session.id);
        }
        res.end();
        return;
      }

      if (req.method === 'POST' && pathname === '/api/v1/agent/approve') {
        const body = await readJsonBody(req);
        const id = String(body.id || '');
        const decision = body.decision as ApprovalDecision;
        const resolver = pendingApprovals.get(id);
        if (!resolver) return sendJson(res, 404, { error: 'Approval request not found or expired' });
        if (!decision || !['allow_once', 'allow_session', 'allow_remember', 'deny', 'cancel_task'].includes(decision.scope)) return sendJson(res, 400, { error: 'Unknown decision' });
        resolver({ scope: decision.scope, reason: decision.reason, decidedBy: 'user' });
        return sendJson(res, 200, { ok: true });
      }

      if (req.method === 'POST' && pathname === '/api/v1/agent/cancel') {
        const body = await readJsonBody(req);
        const sessionId = String(body.sessionId || '');
        const run = activeRuns.get(sessionId);
        if (run) run.abort.abort();
        return sendJson(res, 200, { cancelled: Boolean(run) });
      }

      if (req.method === 'GET' && pathname === '/api/v1/checkpoints') {
        const sessionId = url.searchParams.get('sessionId') || undefined;
        return sendJson(res, 200, await memory.listCheckpoints(sessionId));
      }

      if (req.method === 'POST' && pathname.startsWith('/api/v1/checkpoints/') && pathname.endsWith('/restore')) {
        const id = pathname.split('/')[4];
        const restored = await memory.restoreCheckpoint(id);
        return sendJson(res, 200, { restored });
      }

      if (req.method === 'GET' && pathname === '/api/v1/permissions/audit') {
        const search = url.searchParams.get('search') || undefined;
        return sendJson(res, 200, await permissions.queryAuditLog({ search, limit: 100 }));
      }

      if (req.method === 'POST' && pathname === '/api/v1/permissions/revoke') {
        await permissions.revokeAll();
        return sendJson(res, 200, { revoked: true });
      }

      if (req.method === 'POST' && pathname === '/api/v1/eval/run') {
        const body = await readJsonBody(req);
        const model = String(body.model || config.defaultModel);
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
        return sendJson(res, 200, results);
      }

      if (req.method === 'POST' && pathname === '/api/v1/eval/sinhala') {
        const body = await readJsonBody(req);
        const model = String(body.model || config.defaultModel);
        const results = await runSinhalaBenchmarkSuite(models, model, config.defaultBackend);
        return sendJson(res, 200, results);
      }

      if (req.method === 'GET' && pathname === '/api/v1/agents') {
        return sendJson(res, 200, {
          agents: coordinator.listAgents(),
          resources: coordinator.getResourceSnapshot(),
          messages: coordinator.getMessages(),
        });
      }

      if (req.method === 'POST' && pathname.match(/^\/api\/v1\/agents\/[^/]+\/cancel$/)) {
        const id = pathname.split('/')[4];
        return sendJson(res, 200, { cancelled: coordinator.cancelAgent(id) });
      }

      if (req.method === 'POST' && pathname.match(/^\/api\/v1\/agents\/[^/]+\/message$/)) {
        const id = pathname.split('/')[4];
        const body = await readJsonBody(req);
        const msg = coordinator.sendAgentMessage('user', id, 'assignment', String(body.content || ''));
        return sendJson(res, 200, msg);
      }

      if (req.method === 'GET' && pathname === '/api/v1/assets') {
        const category = url.searchParams.get('category') as AssetCategory | undefined;
        const query = url.searchParams.get('query') || undefined;
        return sendJson(res, 200, await assetLibrary.listLibrary({ category, query }));
      }

      if (req.method === 'POST' && pathname === '/api/v1/assets/pictures') {
        const bytes = await readBytes(req, MAX_PICTURE_BYTES);
        if (!bytes) return sendJson(res, 413, { error: 'The picture is larger than 10 MB.' });
        try {
          const { id, mimeType, sizeBytes } = await assetLibrary.addPicture(url.searchParams.get('name') ?? '', bytes, url.searchParams.get('description') ?? '');
          return sendJson(res, 201, { id, mimeType, sizeBytes });
        } catch (err) {
          return sendJson(res, 400, { error: (err as Error).message });
        }
      }

      if (req.method === 'POST' && pathname === '/api/v1/assets/import') {
        const body = await readJsonBody(req);
        const imported = await assetLibrary.importLocalAsset({
          sourcePath: String(body.sourcePath || ''),
          category: (body.category as AssetCategory) || 'illustrations',
          tags: Array.isArray(body.tags) ? body.tags.map(String) : undefined,
        });
        return sendJson(res, 201, imported);
      }

      if (req.method === 'GET' && pathname === '/api/v1/artifacts') {
        const conversationId = url.searchParams.get('conversationId') || undefined;
        const search = url.searchParams.get('search') || undefined;
        const category = (url.searchParams.get('category') as ArtifactCategory | 'all') || 'all';
        const sortBy = (url.searchParams.get('sortBy') as 'newest' | 'oldest' | 'name' | 'size') || 'newest';
        const list = await artifacts.listArtifacts({ conversationId, search, category, sortBy });
        return sendJson(res, 200, list);
      }

      if (req.method === 'POST' && pathname === '/api/v1/artifacts/zip') {
        const body = await readJsonBody(req);
        // A NEXORA project is exported from its own folder, anything else only from the open workspace.
        const requested = path.resolve(workspaceRoot, String(body.sourceDir || '.'));
        const project = await new ProjectRegistry(config.outputRootDir).findByDirectory(requested);
        const exportRoot = project?.projectDir ?? workspaceRoot;
        const sourceDir = project ? '.' : String(body.sourceDir || '.');
        const outputFilename = path.basename(String(body.outputFilename || `nexora-export-${Date.now()}.zip`));
        const conversationId = String(body.conversationId || 'manual');
        const zipRes = await createAndVerifyZip({
          sourceDir,
          outputFilename,
          outputDir: path.join('.nexora-exports', `manual-${Date.now()}`),
          workspaceRoot: exportRoot,
          includedFiles: Array.isArray(body.includedFiles) ? body.includedFiles.map(String) : undefined,
          excludedFiles: Array.isArray(body.excludedFiles) ? body.excludedFiles.map(String) : undefined,
          compressionLevel: typeof body.compressionLevel === 'number' ? body.compressionLevel : 6,
        });
        if (!zipRes.ok) {
          return sendJson(res, 400, { error: zipRes.error || 'Archive verification failed', zipRes });
        }
        const art = await artifacts.registerArtifact({
          filePath: zipRes.outputPath,
          sourceDir: requested,
          conversationId,
          projectId: project?.projectId,
          workspaceRoot: exportRoot,
          // Manual exports never replace the tested result of a task.
          artifactState: 'previous',
          fileSize: zipRes.fileSize,
          verificationStatus: 'verified',
          sha256: zipRes.sha256,
          fileCount: zipRes.fileCount,
          entriesPreview: zipRes.entries,
          description: `Manual export of ${zipRes.fileCount} files. The archive is intact; the project itself was not tested.`,
          category: 'zip',
        });
        return sendJson(res, 201, art);
      }

      if (req.method === 'GET' && pathname.startsWith('/api/v1/artifacts/') && pathname.endsWith('/download')) {
        const id = pathname.split('/')[4];
        const art = await artifacts.getArtifact(id);
        if (!art || art.missing) return sendJson(res, 404, { error: 'Artifact file not found on disk' });
        res.writeHead(200, {
          'Content-Type': 'application/octet-stream',
          'Content-Disposition': `attachment; filename="${encodeURIComponent(art.filename)}"`,
          'Content-Length': String(art.fileSize),
        });
        fsSync.createReadStream(art.filePath).pipe(res);
        return;
      }

      if (req.method === 'GET' && pathname.startsWith('/api/v1/artifacts/') && pathname.endsWith('/preview')) {
        const id = pathname.split('/')[4];
        const art = await artifacts.getArtifact(id);
        if (!art || art.missing) return sendJson(res, 404, { error: 'Artifact file not found on disk' });
        if (art.category === 'zip') {
          const entries = await listZipEntries(art.filePath);
          return sendJson(res, 200, { type: 'zip', entries });
        }
        const content = await fs.readFile(art.filePath, 'utf-8').catch(() => '(binary file)');
        return sendJson(res, 200, { type: 'text', content: content.slice(0, 16000) });
      }

      if (req.method === 'DELETE' && pathname.startsWith('/api/v1/artifacts/')) {
        const id = pathname.replace('/api/v1/artifacts/', '');
        const deleteDisk = url.searchParams.get('deleteFile') === 'true';
        const deleted = await artifacts.deleteArtifact(id, deleteDisk);
        return sendJson(res, 200, { deleted });
      }

      return sendJson(res, 404, { error: 'Not found' });
    } catch (err) {
      const msg = (err as Error).message;
      if (res.headersSent) {
        try {
          res.write(`data: ${JSON.stringify({ type: 'error', payload: { message: msg } })}\n\n`);
          res.end();
        } catch {
          // ignore
        }
        return;
      }
      return sendJson(res, 500, { error: msg });
    }
  });

  server.requestTimeout = 0;
  server.headersTimeout = 0;

  await new Promise<void>((resolve) => {
    server.listen(port, '127.0.0.1', () => resolve());
  });

  return server;
}

// Compared as paths: a folder name with a space is percent-encoded in the module URL.
if (process.argv[1] && fsSync.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.NEXORA_PORT || 4242);
  const allowedOrigins = (process.env.NEXORA_ALLOWED_ORIGINS ?? '').split(',').map((o) => o.trim()).filter(Boolean);
  startNexoraServer(port, process.cwd(), { allowedOrigins }).then(() => {
    console.log(`NEXORA AI ENGINEER server listening on http://127.0.0.1:${port}`);
  });
}
