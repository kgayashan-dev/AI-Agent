import {
  AgentEvent,
  AgentRole,
  AppConfig,
  ApprovalDecision,
  ApprovalRequest,
  ChatMessage,
  InferenceSettings,
  OperatingMode,
  TaskPlan,
  ToolExecutionContext,
} from '../types.js';
import { ModelRegistry } from '../models/provider.js';
import { buildInferenceSettings } from '../models/profiles.js';
import { routeModelAndProfile } from '../models/router.js';
import { buildSystemPrompt } from './prompts.js';
import { ExecutionBroker } from '../tools/registry.js';
import { MemoryStore, SessionState } from '../memory/store.js';
import { RepositoryIndexer } from '../indexing/indexer.js';

export interface OrchestratorRunOptions {
  session: SessionState;
  userPrompt: string;
  mode: OperatingMode;
  role?: AgentRole;
  settings: InferenceSettings;
  manualModel?: string;
  maxSteps?: number;
  requestApproval: (req: Omit<ApprovalRequest, 'id' | 'timestamp'>) => Promise<ApprovalDecision>;
  onEvent: (event: AgentEvent) => void;
  signal?: AbortSignal;
}

export class AgentOrchestrator {
  private paused = false;
  private resumeResolvers: Array<() => void> = [];

  constructor(
    private readonly config: AppConfig,
    private readonly models: ModelRegistry,
    private readonly broker: ExecutionBroker,
    private readonly memory: MemoryStore,
    private readonly indexer: RepositoryIndexer,
  ) {}

  pause(): void {
    this.paused = true;
  }

  resume(): void {
    this.paused = false;
    while (this.resumeResolvers.length > 0) {
      this.resumeResolvers.shift()?.();
    }
  }

  private async waitIfPaused(signal?: AbortSignal): Promise<void> {
    if (!this.paused) return;
    await new Promise<void>((resolve, reject) => {
      const onAbort = () => reject(new Error('Task aborted while paused'));
      signal?.addEventListener('abort', onAbort, { once: true });
      this.resumeResolvers.push(() => {
        signal?.removeEventListener('abort', onAbort);
        resolve();
      });
    });
  }

  async run(opts: OrchestratorRunOptions): Promise<{ reply: string; plan?: TaskPlan }> {
    const emit = (type: AgentEvent['type'], payload: unknown) => {
      opts.onEvent({ type, payload, timestamp: new Date().toISOString() });
    };

    const role: AgentRole = opts.role ?? 'orchestrator';
    const provider = this.models.getProvider(opts.settings.backend);
    const installed = await provider.listModels().catch(() => []);
    const installedNames = installed.map((m) => m.name);

    const routing = routeModelAndProfile({
      prompt: opts.userPrompt,
      mode: opts.mode,
      config: this.config,
      installedModels: installedNames,
      manualModel: opts.manualModel ?? (this.config.autoModelRouting ? 'auto' : opts.settings.model),
    });

    const effectiveSettings = buildInferenceSettings(
      routing.profile,
      routing.selectedModel,
      opts.settings.backend,
      { threads: opts.settings.threads, gpuLayers: opts.settings.gpuLayers },
    );

    emit('status', {
      phase: 'routing',
      routing,
      message: `${routing.reason}`,
    });

    // Only index workspace & load AGENTS.md for software engineering tasks
    let agentsMd: string | null = null;
    let workspaceContext = '';
    if (routing.isEngineeringTask) {
      emit('status', { phase: 'indexing', message: 'Updating repository index...' });
      const indexStats = await this.indexer.indexWorkspace({ withEmbeddings: false });
      const summary = this.indexer.getSummary();
      agentsMd = await this.memory.loadAgentsMd(opts.session.workspaceRoot);
      workspaceContext = `Workspace: ${opts.session.workspaceRoot} (${indexStats.fileCount} indexed files, languages: ${JSON.stringify(summary.languages)})`;
    }

    const systemPrompt = buildSystemPrompt({
      appName: this.config.appName,
      mode: opts.mode,
      role,
      taskType: routing.taskType,
      detectedLanguage: routing.detectedLanguage,
      agentsMd,
      compactedSummary: opts.session.compactedSummary,
      workspaceContext,
    });

    opts.session.messages.push({
      role: 'user',
      content: opts.userPrompt,
      timestamp: new Date().toISOString(),
    });
    this.memory.compactMessages(opts.session);

    const tools = routing.isEngineeringTask ? this.broker.getDefinitionsForMode(opts.mode) : [];
    const maxSteps = routing.isEngineeringTask ? (opts.maxSteps ?? this.config.maxAgentSteps) : 1;

    const execCtx: ToolExecutionContext = {
      workspaceRoot: opts.session.workspaceRoot,
      sessionId: opts.session.id,
      mode: opts.mode,
      profile: this.config.permissionProfile,
      offlineMode: this.config.offlineMode,
      requestApproval: async (req) => {
        emit('approval_required', req);
        const decision = await opts.requestApproval(req);
        emit('approval_resolved', decision);
        return decision;
      },
    };

    let finalReply = '';
    let cancelled = false;

    for (let step = 1; step <= maxSteps; step++) {
      if (opts.signal?.aborted) {
        emit('status', { phase: 'cancelled', message: 'Task cancelled.' });
        break;
      }
      await this.waitIfPaused(opts.signal);

      if (routing.isEngineeringTask) {
        emit('status', { phase: 'thinking', step, maxSteps, message: `Step ${step}/${maxSteps}: Reasoning...` });
      }

      const conversation: ChatMessage[] = [
        { role: 'system', content: systemPrompt },
        ...opts.session.messages,
      ];

      let assistantText = '';
      const toolCalls: NonNullable<ChatMessage['toolCalls']> = [];

      for await (const chunk of provider.chatStream(conversation, tools, effectiveSettings, opts.signal)) {
        if (chunk.type === 'text' && chunk.text) {
          assistantText += chunk.text;
          emit('token', { text: chunk.text });
        } else if (chunk.type === 'thinking' && chunk.text) {
          emit('thinking', { text: chunk.text });
        } else if (chunk.type === 'tool_call' && chunk.toolCall) {
          toolCalls.push(chunk.toolCall);
        } else if (chunk.type === 'error') {
          emit('error', { message: chunk.error });
          throw new Error(chunk.error || 'Model inference error');
        } else if (chunk.type === 'done' && chunk.usage) {
          emit('status', { phase: 'usage', usage: chunk.usage });
        }
      }

      opts.session.messages.push({
        role: 'assistant',
        content: assistantText,
        toolCalls: toolCalls.length > 0 ? toolCalls : undefined,
        timestamp: new Date().toISOString(),
      });

      if (toolCalls.length === 0) {
        finalReply = assistantText;
        break;
      }

      for (const tc of toolCalls) {
        if (opts.signal?.aborted) break;
        await this.waitIfPaused(opts.signal);

        emit('tool_start', { id: tc.id, name: tc.name, arguments: tc.arguments });
        const result = await this.broker.execute(tc, execCtx);
        emit('tool_result', { id: tc.id, name: tc.name, result });

        const maybeArtifact = result.data as { id?: string } | undefined;
        if (result.ok && maybeArtifact?.id?.startsWith('art_')) {
          if (!opts.session.artifactIds) opts.session.artifactIds = [];
          opts.session.artifactIds.push(maybeArtifact.id);
          emit('artifact', maybeArtifact);
        }

        if (result.error?.includes('Task cancelled by user')) {
          cancelled = true;
        }

        opts.session.messages.push({
          role: 'tool',
          toolCallId: tc.id,
          name: tc.name,
          content: result.ok ? result.output : `ERROR: ${result.error}\n${result.output}`,
          timestamp: new Date().toISOString(),
        });
      }

      await this.memory.saveSession(opts.session);
      if (cancelled) break;
    }

    // Optional Auto Export ZIP for completed engineering tasks (never for ordinary chat)
    const createdZipAlready = opts.session.messages.some(
      (m) => m.role === 'tool' && m.name === 'create_zip_artifact',
    );
    const modifiedFiles = opts.session.messages.some(
      (m) => m.role === 'tool' && (m.name === 'write_file' || m.name === 'edit_file'),
    );
    if (
      !cancelled &&
      this.config.autoExportZip &&
      routing.isEngineeringTask &&
      (opts.mode === 'agent' || opts.mode === 'autonomous') &&
      modifiedFiles &&
      !createdZipAlready
    ) {
      const zipCall = {
        id: `auto_zip_${Date.now()}`,
        name: 'create_zip_artifact',
        arguments: {
          sourceDir: '.',
          outputFilename: `nexora-export-${opts.session.id.slice(0, 8)}.zip`,
          conversationId: opts.session.id,
          description: 'Auto-exported project ZIP archive',
        },
      };
      emit('tool_start', zipCall);
      const zipRes = await this.broker.execute(zipCall, execCtx);
      emit('tool_result', { id: zipCall.id, name: zipCall.name, result: zipRes });
      const maybeArtifact = zipRes.data as { id?: string } | undefined;
      if (zipRes.ok && maybeArtifact?.id?.startsWith('art_')) {
        if (!opts.session.artifactIds) opts.session.artifactIds = [];
        opts.session.artifactIds.push(maybeArtifact.id);
        emit('artifact', maybeArtifact);
      }
    }

    await this.memory.saveSession(opts.session);
    emit('complete', { reply: finalReply, model: effectiveSettings.model, profile: effectiveSettings.profile });
    return { reply: finalReply };
  }
}
