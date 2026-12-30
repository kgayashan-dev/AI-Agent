import http from 'node:http';
import fsSync from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {
  AgentOrchestrator,
  analyzeHardware,
  ApprovalDecision,
  ApprovalRequest,
  ArtifactCategory,
  ArtifactManager,
  createAndVerifyZip,
  evaluateModelCompatibility,
  ExecutionBroker,
  FileDiff,
  generateConversationTitle,
  listZipEntries,
  loadConfig,
  MemoryStore,
  MODEL_CATALOG,
  ModelRegistry,
  OllamaProvider,
  OperatingMode,
  PermissionManager,
  registerBrowserTools,
  registerBuiltinTools,
  RepositoryIndexer,
  runBenchmarkSuite,
  runSinhalaBenchmarkSuite,
  saveConfig,
  validatePath,
} from '@nexora/core';

async function readJsonBody(req: http.IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(chunk as Buffer);
  const raw = Buffer.concat(chunks).toString('utf-8');
  return raw ? (JSON.parse(raw) as Record<string, unknown>) : {};
}

function sendJson(res: http.ServerResponse, status: number, data: unknown): void {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET,POST,PUT,PATCH,DELETE,OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
  });
  res.end(JSON.stringify(data));
}

export async function startNexoraServer(port = 4242, initialWorkspace = process.cwd()): Promise<http.Server> {
  let config = await loadConfig();
  const permissions = new PermissionManager(config.dataDir);
  await permissions.init();
  const memory = new MemoryStore(config.dataDir);
  await memory.init();
  const artifacts = new ArtifactManager(config.dataDir);
  await artifacts.init();
  const models = new ModelRegistry(config);

  let workspaceRoot = path.resolve(initialWorkspace);
  let indexer = new RepositoryIndexer(workspaceRoot);
  const pendingApprovals = new Map<string, (decision: ApprovalDecision) => void>();
  const activeRuns = new Map<string, { abort: AbortController; orchestrator: AgentOrchestrator }>();

  const makeBroker = (onDiff?: (d: unknown) => void) => {
    const broker = new ExecutionBroker(permissions, memory, onDiff);
    registerBuiltinTools(broker, indexer, artifacts);
    registerBrowserTools(broker);
    return broker;
  };

  const server = http.createServer(async (req, res) => {
    if (req.method === 'OPTIONS') {
      res.writeHead(204, {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Methods': 'GET,POST,PUT,PATCH,DELETE,OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type',
      });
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
        config = { ...config, ...body, cloudProvidersEnabled: false };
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

        res.writeHead(200, {
          'Content-Type': 'text/event-stream',
          'Cache-Control': 'no-cache',
          Connection: 'keep-alive',
          'Access-Control-Allow-Origin': '*',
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

      if (req.method === 'GET' && pathname === '/api/v1/workspace/tree') {
        const entries = await fs.readdir(workspaceRoot, { withFileTypes: true });
        const items = entries
          .filter((e) => e.name !== '.git' && e.name !== 'node_modules')
          .map((e) => ({ name: e.name, isDir: e.isDirectory() }))
          .sort((a, b) => Number(b.isDir) - Number(a.isDir) || a.name.localeCompare(b.name));
        return sendJson(res, 200, { workspaceRoot, items });
      }

      if (req.method === 'GET' && pathname === '/api/v1/workspace/file') {
        const rel = url.searchParams.get('path') || '';
        const check = await validatePath(rel, workspaceRoot);
        if (!check.allowed) return sendJson(res, 403, { error: check.reason });
        const content = await fs.readFile(check.resolvedPath, 'utf-8');
        return sendJson(res, 200, { path: rel, content });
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
        const requestedModel = body.model ? String(body.model) : 'auto';
        const model = requestedModel === 'auto' ? config.defaultModel : requestedModel;
        const backend = (body.backend as typeof config.defaultBackend) || config.defaultBackend;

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

        res.writeHead(200, {
          'Content-Type': 'text/event-stream; charset=utf-8',
          'Cache-Control': 'no-cache',
          Connection: 'keep-alive',
          'Access-Control-Allow-Origin': '*',
        });

        const sendEvent = (event: unknown) => {
          res.write(`data: ${JSON.stringify(event)}\n\n`);
        };

        const broker = makeBroker((diff) => {
          if (!session!.diffs) session!.diffs = [];
          session!.diffs.unshift(diff as FileDiff);
          sendEvent({ type: 'diff', payload: diff, timestamp: new Date().toISOString() });
        });
        const orchestrator = new AgentOrchestrator(config, models, broker, memory, indexer);
        const abort = new AbortController();
        activeRuns.set(session.id, { abort, orchestrator });

        sendEvent({ type: 'status', payload: { sessionId: session.id }, timestamp: new Date().toISOString() });

        await orchestrator.run({
          session,
          userPrompt: prompt,
          mode,
          manualModel: requestedModel,
          settings: {
            model,
            backend,
            contextWindow: 32768,
            temperature: 0.2,
            maxTokens: 4096,
            threads: os.cpus().length,
            gpuLayers: -1,
            stream: true,
            promptCaching: true,
          },
          requestApproval: async (reqData) => {
            const fullReq: ApprovalRequest = {
              ...reqData,
              id: `apr_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
              timestamp: new Date().toISOString(),
            };
            sendEvent({ type: 'approval_required', payload: fullReq, timestamp: fullReq.timestamp });
            return new Promise<ApprovalDecision>((resolve) => {
              pendingApprovals.set(fullReq.id, resolve);
            });
          },
          onEvent: (ev) => sendEvent(ev),
          signal: abort.signal,
        });

        activeRuns.delete(session.id);
        res.end();
        return;
      }

      if (req.method === 'POST' && pathname === '/api/v1/agent/approve') {
        const body = await readJsonBody(req);
        const id = String(body.id || '');
        const decision = body.decision as ApprovalDecision;
        const resolver = pendingApprovals.get(id);
        if (!resolver) return sendJson(res, 404, { error: 'Approval request not found or expired' });
        pendingApprovals.delete(id);
        resolver(decision);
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
        const sourceDir = String(body.sourceDir || '.');
        const outputFilename = String(body.outputFilename || `nexora-export-${Date.now()}.zip`);
        const outputDir = String(body.outputDir || '.nexora-exports');
        const conversationId = String(body.conversationId || 'manual');
        const zipRes = await createAndVerifyZip({
          sourceDir,
          outputFilename,
          outputDir,
          workspaceRoot,
          includedFiles: Array.isArray(body.includedFiles) ? body.includedFiles.map(String) : undefined,
          excludedFiles: Array.isArray(body.excludedFiles) ? body.excludedFiles.map(String) : undefined,
          compressionLevel: typeof body.compressionLevel === 'number' ? body.compressionLevel : 6,
        });
        if (!zipRes.ok) {
          return sendJson(res, 400, { error: zipRes.error || 'Archive verification failed', zipRes });
        }
        const art = await artifacts.registerArtifact({
          filePath: zipRes.outputPath,
          sourceDir: path.resolve(workspaceRoot, sourceDir),
          conversationId,
          workspaceRoot,
          fileSize: zipRes.fileSize,
          verificationStatus: 'verified',
          sha256: zipRes.sha256,
          fileCount: zipRes.fileCount,
          entriesPreview: zipRes.entries,
          description: body.description ? String(body.description) : `Verified ZIP archive (${zipRes.fileCount} files)`,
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
          'Access-Control-Allow-Origin': '*',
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
      return sendJson(res, 500, { error: (err as Error).message });
    }
  });

  await new Promise<void>((resolve) => {
    server.listen(port, '127.0.0.1', () => resolve());
  });

  return server;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const port = Number(process.env.NEXORA_PORT || 4242);
  startNexoraServer(port, process.cwd()).then(() => {
    console.log(`NEXORA AI ENGINEER server listening on http://127.0.0.1:${port}`);
  });
}
