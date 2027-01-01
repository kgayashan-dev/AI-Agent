import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import os from 'node:os';
import {
  AgentEvent, AgentRole, AppConfig, ApprovalDecision, ApprovalRequest, ArtifactMetadata, ChatMessage, ConversationIntent, InferenceSettings, OperatingMode,
  PlanStep, ProjectRecord, ProjectSpecification, TaskPlan, TaskRecord, TaskStatus, ToolCall, ToolExecutionContext,
} from '../types.js';
import { ModelProvider, ModelRegistry } from '../models/provider.js';
import { buildInferenceSettings } from '../models/profiles.js';
import { routeModelAndProfile, RoutingDecision } from '../models/router.js';
import { ArtifactManager } from '../artifacts/manager.js';
import { ExecutionBroker } from '../tools/registry.js';
import { MemoryStore, SessionState } from '../memory/store.js';
import { RepositoryIndexer } from '../indexing/indexer.js';
import { BrowserQaReport, runWebsiteBrowserQa } from '../browser/qa.js';
import { buildSystemPrompt } from './prompts.js';
import {
  buildIntentPrompt, CONVERSATIONAL_INTENTS, decideIntent, IntentContext, IntentDecision, parseModelIntent, wantsNewProject, worthAskingModel,
} from './intent.js';
import { applyDefaults, buildClarificationReply, buildSpecContextSummary, isSpecificationReady, mergeProjectSpecification } from './spec.js';
import { attachProject, ProjectRegistry, resolveActiveProject } from './projects.js';
import { evaluateRequirements, RequirementMatrix } from './requirements.js';
import { buildSiteReply, buildSoftwareReply } from './report.js';
import { listProjectFiles } from './site/checks.js';
import { correctDesign, describeDesign, findSeeingModel, followDesign, readDesign } from './site/design.js';
import { measurePicture } from '../browser/picture.js';
import { addPictures } from './site/pictures.js';
import { SitePipeline } from './site/pipeline.js';
import { runToolLoop } from './toolLoop.js';

export interface OrchestratorRunOptions {
  session: SessionState;
  userPrompt: string;
  mode: OperatingMode;
  role?: AgentRole;
  settings: InferenceSettings;
  manualModel?: string;
  /** Pictures the user added to this message, already in the local library. */
  pictures?: Array<{ id: string; source: string; description: string; role?: 'design' }>;
  maxSteps?: number;
  requestApproval: (req: Omit<ApprovalRequest, 'id' | 'timestamp'>) => Promise<ApprovalDecision>;
  onEvent: (event: AgentEvent) => void;
  signal?: AbortSignal;
}

export interface OrchestratorResult {
  reply: string;
  intent: ConversationIntent;
  plan?: TaskPlan;
  /** Present only for development tasks. Conversation is neither verified nor unverified. */
  verified?: boolean;
  taskStatus?: TaskStatus;
  filesWritten: string[];
  artifactsCreated: ArtifactMetadata[];
  requirementMatrix?: RequirementMatrix;
}

/** What one request produced; the orchestrator turns it into events, history and a result. */
interface Outcome {
  reply: string;
  /** Already streamed to the client token by token. */
  streamed?: boolean;
  taskStatus?: TaskStatus;
  verified?: boolean;
  filesWritten?: string[];
  artifacts?: ArtifactMetadata[];
  matrix?: RequirementMatrix;
  browserQa?: BrowserQaReport;
  remaining?: string[];
  taskExecutionId?: string;
}

interface RunContext {
  opts: OrchestratorRunOptions;
  session: SessionState;
  provider: ModelProvider;
  settings: InferenceSettings;
  routing: RoutingDecision;
  intent: ConversationIntent;
  project: ProjectRecord | null;
  openRepository: boolean;
  ownRepository: boolean;
  mutating: boolean;
  emit: (type: AgentEvent['type'], payload: unknown) => void;
}

const UNFINISHED: ReadonlySet<TaskStatus> = new Set(['planned', 'implementing', 'testing', 'correcting', 'packaging', 'incomplete', 'failed', 'cancelled']);
const isAbort = (err: unknown) => (err as Error)?.name === 'AbortError' || /\babort/i.test((err as Error)?.message ?? '');

/** "What is in this photo?" wants an answer; "Can you use these?" wants work. */
const asksAboutPicture = (prompt: string) => /\?\s*$/.test(prompt) && !/\b(?:can|could|would|will)\s+(?:you|we)\b/i.test(prompt);

/** A place on this computer that the user names as the target, when it lies outside the allowed folders. */
function outsideTarget(prompt: string, roots: string[]): string | undefined {
  const named = prompt.match(/\b(?:to|in|into|at|under|inside|as)\s+["'`]?((?:\/(?:Users|home|tmp|private|etc|var|opt|usr|bin|root|Volumes|Library|Applications|System)\/|~\/|[A-Za-z]:\\)[^\s"'`]*)/)?.[1]?.replace(/[.,;:]+$/, '');
  if (!named) return undefined;
  const full = path.resolve(named.replace(/^~(?=\/)/, os.homedir()));
  return roots.some((r) => full === path.resolve(r) || full.startsWith(path.resolve(r) + path.sep)) ? undefined : named;
}

export class AgentOrchestrator {
  private paused = false;
  private resumeResolvers: Array<() => void> = [];
  private readonly projects: ProjectRegistry;

  constructor(
    private readonly config: AppConfig,
    private readonly models: ModelRegistry,
    private readonly broker: ExecutionBroker,
    private readonly memory: MemoryStore,
    private readonly indexer: RepositoryIndexer,
    private readonly artifacts?: ArtifactManager,
    /** Replaceable in tests that must not start Chromium. */
    private readonly browserQa: typeof runWebsiteBrowserQa = runWebsiteBrowserQa,
  ) {
    this.projects = new ProjectRegistry(config.outputRootDir);
  }

  pause(): void {
    this.paused = true;
  }

  resume(): void {
    this.paused = false;
    while (this.resumeResolvers.length > 0) this.resumeResolvers.shift()?.();
  }

  private async waitIfPaused(signal?: AbortSignal): Promise<void> {
    if (!this.paused) return;
    await new Promise<void>((resolve, reject) => {
      const onAbort = () => reject(new DOMException('Task cancelled', 'AbortError'));
      signal?.addEventListener('abort', onAbort, { once: true });
      this.resumeResolvers.push(() => {
        signal?.removeEventListener('abort', onAbort);
        resolve();
      });
    });
  }

  async run(opts: OrchestratorRunOptions): Promise<OrchestratorResult> {
    const emit = (type: AgentEvent['type'], payload: unknown) => opts.onEvent({ type, payload, timestamp: new Date().toISOString() });
    const { session } = opts;
    // Saved first, so the request survives a crash or a cancelled run.
    session.messages.push({ id: `msg_${crypto.randomUUID()}`, role: 'user', content: opts.userPrompt, timestamp: new Date().toISOString(),
      ...(opts.pictures?.length ? { pictures: opts.pictures.map(({ id, description, role }) => ({ id, description, ...(role ? { role } : {}) })) } : {}) });
    await this.memory.saveSession(session);

    const ctx = await this.prepare(opts, emit);
    let outcome: Outcome;
    try {
      outcome = await this.dispatch(ctx);
    } catch (err) {
      if (!isAbort(err) && !opts.signal?.aborted) {
        await this.memory.saveSession(session);
        throw err;
      }
      emit('status', { phase: 'cancelled', message: 'Cancelled' });
      outcome = { reply: 'Cancelled before I finished answering.', taskStatus: 'cancelled' };
    }

    if (!outcome.streamed) emit('token', { text: outcome.reply });
    session.messages.push({
      id: `msg_${crypto.randomUUID()}`,
      role: 'assistant',
      content: outcome.reply,
      timestamp: new Date().toISOString(),
      taskExecutionId: outcome.taskExecutionId,
      taskStatus: outcome.taskStatus,
    });
    for (const art of outcome.artifacts ?? []) {
      session.artifactIds = Array.from(new Set([...(session.artifactIds ?? []), art.id]));
      emit('status', { phase: 'artifact_ready', message: `Artifact ready: ${art.filename}` });
      emit('artifact', art);
    }
    await this.memory.saveSession(session);
    emit('complete', {
      reply: outcome.reply,
      intent: ctx.intent,
      model: ctx.settings.model,
      profile: ctx.settings.profile,
      verified: outcome.verified,
      taskStatus: outcome.taskStatus,
      taskExecutionId: outcome.taskExecutionId,
      remaining: outcome.remaining ?? [],
      verificationLevel: outcome.matrix?.verificationLevel,
      requirementMatrix: outcome.matrix,
      projectSpec: session.projectSpec,
      activeProjectId: session.activeProjectId,
      activeProjectRoot: session.activeProjectRoot,
      browserQa: outcome.browserQa,
      filesWritten: outcome.filesWritten ?? [],
      artifactsCreated: (outcome.artifacts ?? []).map((a) => a.id),
    });
    return {
      reply: outcome.reply,
      intent: ctx.intent,
      plan: outcome.taskExecutionId ? session.activePlan : undefined,
      verified: outcome.verified,
      taskStatus: outcome.taskStatus,
      filesWritten: outcome.filesWritten ?? [],
      artifactsCreated: outcome.artifacts ?? [],
      requirementMatrix: outcome.matrix,
    };
  }

  // ---- deciding what the message is -----------------------------------------------------------

  private async prepare(opts: OrchestratorRunOptions, emit: RunContext['emit']): Promise<RunContext> {
    const { session, userPrompt } = opts;
    const provider = this.models.getProvider(opts.settings.backend);
    const installed = await provider.listModels().catch(() => []);
    const installedModels = installed.filter((m) => !m.remote || (this.config.cloudProvidersEnabled && !this.config.offlineMode)).map((m) => m.name);
    const { record, openRepository, ownRepository } = await resolveActiveProject(session, this.projects);
    const lastTask = record?.tasks?.at(-1);
    const intentCtx: IntentContext = {
      hasActiveProject: Boolean(record),
      gatheringRequirements: Boolean(session.projectSpec && !session.projectSpec.projectId),
      confirmingDesign: Boolean(session.projectSpec?.design && !session.projectSpec.projectId),
      hasUnfinishedTask: Boolean(lastTask && UNFINISHED.has(lastTask.status)),
      hasOpenRepository: openRepository,
    };
    const route = (intent: ConversationIntent) =>
      routeModelAndProfile({
        prompt: userPrompt,
        mode: opts.mode,
        config: this.config,
        installedModels,
        manualModel: opts.manualModel ?? (this.config.autoModelRouting ? 'auto' : opts.settings.model),
        intent,
      });

    let decision = decideIntent(userPrompt, intentCtx);
    if (opts.pictures?.some((p) => p.role === 'design')) decision = { intent: 'new_project_creation', confidence: 'high', reason: 'shows a design to follow' };
    else if (opts.pictures?.length && (CONVERSATIONAL_INTENTS.has(decision.intent) || worthAskingModel(userPrompt, decision)) && !asksAboutPicture(userPrompt)) {
      // "Here are the photos" is work when there is a website to put them on.
      if (record?.spec?.kind === 'website') decision = { intent: 'existing_project_modification', confidence: 'high', reason: 'adds pictures to the active website' };
      else if (intentCtx.gatheringRequirements) decision = { intent: 'requirement_clarification', confidence: 'high', reason: 'adds pictures to the planned website' };
    } else if (worthAskingModel(userPrompt, decision)) decision = await this.breakTie(decision, intentCtx, provider, route(decision.intent).selectedModel, opts);
    const routing = route(decision.intent);
    const settings: InferenceSettings = {
      ...buildInferenceSettings(routing.profile, routing.selectedModel, opts.settings.backend, { threads: opts.settings.threads, gpuLayers: opts.settings.gpuLayers }),
      // Hidden reasoning can use up the whole output budget before any code appears.
      ...(routing.isEngineeringTask ? { think: false } : {}),
    };
    emit('status', { phase: 'routing', routing, message: `${routing.reason} (${decision.reason})` });
    return {
      opts, session, provider, settings, routing, intent: decision.intent, project: record, openRepository, ownRepository, emit,
      mutating: opts.mode === 'agent' || opts.mode === 'autonomous',
    };
  }

  /** Used only when the rules are unsure; limited to labels that are harmless in this situation. */
  private async breakTie(decision: IntentDecision, ctx: IntentContext, provider: ModelProvider, model: string, opts: OrchestratorRunOptions): Promise<IntentDecision> {
    try {
      const signal = AbortSignal.any([AbortSignal.timeout(30_000), ...(opts.signal ? [opts.signal] : [])]);
      const settings = buildInferenceSettings('general', model, opts.settings.backend, { temperature: 0, maxTokens: 60, think: false });
      let raw = '';
      for await (const chunk of provider.chatStream([{ role: 'user', content: buildIntentPrompt(opts.userPrompt, ctx, opts.session.messages.slice(0, -1), opts.session.projectSpec) }], [], settings, signal)) {
        if (chunk.type === 'text') raw += chunk.text ?? '';
      }
      const intent = parseModelIntent(raw, ctx);
      return intent ? { intent, confidence: 'high', reason: 'model tie-break' } : decision;
    } catch {
      return decision;
    }
  }

  private async dispatch(ctx: RunContext): Promise<Outcome> {
    const { intent, session, project } = ctx;
    if (ctx.opts.pictures?.some((p) => p.role === 'design')) return this.readDesignPicture(ctx);
    const buildsSite = intent === 'new_project_creation' || intent === 'requirement_clarification' || (project?.spec?.kind === 'website' && !CONVERSATIONAL_INTENTS.has(intent));
    if (ctx.opts.pictures?.length && !buildsSite) {
      return { reply: 'I can put your pictures on a website, but I cannot look at them or use them for anything else yet. Describe the website you want and add them again, and I will use them there. To have a website built like a picture, choose “Design to follow” for it.' };
    }
    if (CONVERSATIONAL_INTENTS.has(intent) || ctx.opts.mode === 'chat') {
      if (ctx.opts.mode === 'chat' && !CONVERSATIONAL_INTENTS.has(intent)) this.suggestAgentMode(ctx);
      return this.converse(ctx);
    }
    if (intent === 'requirement_clarification' || intent === 'new_project_creation') {
      const outside = outsideTarget(ctx.opts.userPrompt, [this.config.outputRootDir, project?.projectDir, ctx.openRepository ? session.workspaceRoot : undefined].filter((r) => r !== undefined));
      if (outside) return { reply: `I have not written anything. \`${outside}\` is outside the project folders I work in. To work there, open that folder as a project first. Or leave the location out, and I will create the file in a new project folder.` };
      return this.gatherOrBuild(ctx);
    }
    if (intent === 'code_review') return project || ctx.openRepository ? this.readOnlyTask(ctx) : this.converse(ctx);
    if (!project && !ctx.openRepository) {
      return ctx.ownRepository
        ? { reply: 'There is no project open in this conversation. The current folder is NEXORA’s own source code, which I do not modify from here. Open the project you mean with the folder button, or describe a new one and I will create it separately.' }
        : this.converse(ctx);
    }
    if (!ctx.mutating) {
      this.suggestAgentMode(ctx);
      return this.readOnlyTask(ctx);
    }
    if (intent === 'artifact_export') return this.exportProject(ctx);
    if (intent === 'task_continuation') return this.continueTask(ctx);
    if (project?.spec?.kind === 'website') return this.changeWebsite(ctx, project, ctx.opts.userPrompt);
    return this.softwareTask(ctx, project, project ? this.mergeInto(project, ctx.opts.userPrompt, session) : undefined);
  }

  private suggestAgentMode(ctx: RunContext): void {
    ctx.emit('status', {
      phase: 'mode_suggestion',
      suggestedMode: 'agent',
      message: `${ctx.opts.mode.toUpperCase()} mode does not change files. Switch to AGENT mode to have this built.`,
    });
  }

  // ---- conversation ---------------------------------------------------------------------------

  private async converse(ctx: RunContext, extra = ''): Promise<Outcome> {
    const window = this.memory.contextWindow(ctx.session);
    const system = [
      buildSystemPrompt({
        appName: this.config.appName,
        mode: ctx.opts.mode === 'plan' || ctx.opts.mode === 'ask' ? ctx.opts.mode : 'chat',
        role: ctx.opts.role ?? 'orchestrator',
        taskType: ctx.routing.taskType,
        detectedLanguage: ctx.routing.detectedLanguage,
        compactedSummary: window.summary,
      }),
      ctx.project?.spec ? `Background: this conversation has a project ("${ctx.project.spec.objective.slice(0, 200)}"). The latest message is not a request to change it. Do not claim that anything was built, changed or verified.` : '',
      extra,
    ].filter(Boolean).join('\n\n');
    const reply = await this.stream(ctx, [{ role: 'system', content: system }, ...window.messages.map(({ role, content }) => ({ role, content }))]);
    return { reply, streamed: true };
  }

  private async stream(ctx: RunContext, messages: ChatMessage[]): Promise<string> {
    let text = '';
    for await (const chunk of ctx.provider.chatStream(messages, [], ctx.settings, ctx.opts.signal)) {
      if (chunk.type === 'text' && chunk.text) {
        text += chunk.text;
        ctx.emit('token', { text: chunk.text });
      } else if (chunk.type === 'thinking' && chunk.text) ctx.emit('thinking', { text: chunk.text });
      else if (chunk.type === 'error') {
        ctx.emit('error', { message: chunk.error });
        throw new Error(chunk.error || 'Model inference error');
      } else if (chunk.type === 'done' && chunk.usage) ctx.emit('status', { phase: 'usage', usage: chunk.usage });
    }
    return text;
  }

  // ---- a design to follow ---------------------------------------------------------------------

  /** Reads the picture and shows what was understood. Nothing is built before the user agrees. */
  private async readDesignPicture(ctx: RunContext): Promise<Outcome> {
    const { session, opts, provider } = ctx;
    const [picture, ...more] = opts.pictures!.filter((p) => p.role === 'design');
    const installed = (await provider.listModels().catch(() => [])).filter((m) => !m.remote).map((m) => m.name);
    const model = await findSeeingModel(provider, installed, opts.manualModel);
    if (!model) {
      return { reply: 'I cannot read your design yet: none of the models installed on this computer can look at pictures. `qwen3.5:9b` (about 8 GB) works well for this, and `gemma3:4b` is smaller but less exact. After installing one of them, send the picture again. You can also describe the page in words, and I will build it from that.' };
    }
    ctx.emit('status', { phase: 'planning', message: `Reading your design with ${model}. This can take a minute or two` });
    const measured = await measurePicture(picture.source);
    const settings = buildInferenceSettings('coding', model, opts.settings.backend, { temperature: 0, contextWindow: 8192, maxTokens: 2500, think: false, threads: opts.settings.threads, gpuLayers: opts.settings.gpuLayers });
    const design = await readDesign(provider, settings, measured, opts.signal);
    if (!design) return { reply: 'I could not find a page design in this picture. A screenshot or a mock-up of one whole page works best. If the picture belongs on the website itself, send it again as a picture for the site.' };

    // A design starts a project of its own. One that is open stays on disk as it is.
    const gathering = session.projectSpec && !session.projectSpec.projectId && session.projectSpec.kind === 'website' ? session.projectSpec : undefined;
    const draft = mergeProjectSpecification(gathering && { ...gathering, design: undefined, colors: [] }, opts.userPrompt, undefined, 'website');
    followDesign(draft, design, opts.userPrompt);
    draft.conversationId = session.id;
    addPictures(draft, opts.pictures!.filter((p) => p.role !== 'design'));
    draft.clarificationRounds++;
    draft.implementationState = 'awaiting_clarification';
    this.keepDraft(session, draft);
    return {
      reply: [
        describeDesign(draft),
        more.length > 0 ? 'I follow one design at a time, so I used only the first picture.' : '',
        ctx.project ? 'This will be a new project. The one you had open stays as it is.' : '',
      ].filter(Boolean).join('\n\n'),
      taskStatus: 'awaiting_clarification',
    };
  }

  // ---- requirements ---------------------------------------------------------------------------

  private async gatherOrBuild(ctx: RunContext): Promise<Outcome> {
    const { session, opts } = ctx;
    const gathering = session.projectSpec && !session.projectSpec.projectId ? session.projectSpec : undefined;
    const restart = wantsNewProject(opts.userPrompt) && ctx.intent === 'new_project_creation';
    let draft = mergeProjectSpecification(restart ? undefined : gathering, opts.userPrompt);
    draft.conversationId = session.id;
    addPictures(draft, opts.pictures ?? []);
    const corrected = draft.design && !restart ? correctDesign(draft, opts.userPrompt) : undefined;

    // "Yes, but ..." with a part that was not understood is not a go-ahead yet.
    if (!isSpecificationReady(draft, opts.userPrompt) || corrected?.missed.length) {
      draft.clarificationRounds++;
      draft.implementationState = 'awaiting_clarification';
      this.keepDraft(session, draft);
      if (draft.design) return { reply: describeDesign(draft, corrected), taskStatus: 'awaiting_clarification' };
      if (ctx.routing.detectedLanguage !== 'english') {
        return {
          ...(await this.converse(ctx, `The user wants a website. Known so far: ${buildSpecContextSummary(draft)}\nIn the user's own language, briefly confirm that you can build it and ask only for what is missing: ${draft.outstandingClarifications.join(', ') || 'features'}. Say they can also ask you to go ahead with sensible defaults. Do not write code.`)),
          taskStatus: 'awaiting_clarification',
        };
      }
      return { reply: buildClarificationReply(draft), taskStatus: 'awaiting_clarification' };
    }

    if (!ctx.mutating) {
      this.keepDraft(session, draft);
      this.suggestAgentMode(ctx);
      return this.converse(ctx, `Requirements so far:\n${buildSpecContextSummary(draft)}\nNothing can be created in this mode. ${opts.mode === 'plan' ? 'Give an implementation plan for these requirements.' : 'Answer the message'} and mention that switching to Agent mode and saying "go ahead" starts the build.`);
    }

    draft = applyDefaults(draft);
    // An earlier project stays on disk with its own record; the conversation moves to the new one.
    const record = await this.projects.create(draft, session.id);
    attachProject(session, record);
    ctx.project = record;
    await this.memory.saveSession(session);
    ctx.emit('status', { phase: 'planning', message: `Created project ${record.slug}` });
    return draft.kind === 'website' ? this.websiteTask(ctx, record) : this.softwareTask(ctx, record, record.spec);
  }

  private keepDraft(session: SessionState, draft: ProjectSpecification): void {
    session.projectSpec = draft;
    session.activeProjectId = undefined;
    session.activeProjectRoot = undefined;
    session.activeProjectSlug = undefined;
  }

  private mergeInto(project: ProjectRecord, prompt: string, session: SessionState): ProjectSpecification | undefined {
    if (!project.spec) return undefined;
    project.spec = mergeProjectSpecification(project.spec, prompt, project.projectId);
    attachProject(session, project);
    return project.spec;
  }

  // ---- development tasks ----------------------------------------------------------------------

  private async changeWebsite(ctx: RunContext, project: ProjectRecord, request: string): Promise<Outcome> {
    const previousSpec = structuredClone(project.spec!);
    this.mergeInto(project, request, ctx.session);
    addPictures(project.spec!, ctx.opts.pictures ?? [], await listProjectFiles(project.projectDir));
    return this.websiteTask(ctx, project, { request, previousSpec });
  }

  private async continueTask(ctx: RunContext): Promise<Outcome> {
    const { project } = ctx;
    const last = project?.tasks?.at(-1);
    if (!project || !last || !UNFINISHED.has(last.status)) {
      return { reply: project ? 'Nothing is unfinished in this project. Tell me what you would like to change.' : 'There is no unfinished task to continue here.' };
    }
    ctx.emit('status', { phase: 'planning', message: 'Resuming the unfinished task' });
    if (project.spec?.kind !== 'website') return this.softwareTask(ctx, project, project.spec, last.prompt);
    attachProject(ctx.session, project);
    const wasChange = last.intent === 'existing_project_modification' || last.intent === 'debugging';
    if (!wasChange) return this.websiteTask(ctx, project, undefined, last.prompt);
    const applied = project.spec.statements.at(-1) === last.prompt;
    if (!applied) return this.changeWebsite(ctx, project, last.prompt);
    return this.websiteTask(ctx, project, { request: last.prompt, previousSpec: { ...project.spec, pictures: undefined } }, last.prompt);
  }

  private async beginTask(ctx: RunContext, project: ProjectRecord | null, steps: string[], prompt = ctx.opts.userPrompt) {
    const task: TaskRecord = {
      taskExecutionId: `task_${crypto.randomUUID().slice(0, 8)}`,
      conversationId: ctx.session.id,
      prompt,
      intent: ctx.intent === 'task_continuation' ? (project?.tasks?.at(-1)?.intent ?? ctx.intent) : ctx.intent,
      model: ctx.settings.model,
      status: 'planned',
      startedAt: new Date().toISOString(),
      filesWritten: [],
      remaining: [],
      artifactIds: [],
    };
    const plan: TaskPlan = {
      id: `plan_${task.taskExecutionId.slice(5)}`,
      objective: project?.spec?.objective ?? prompt,
      architecture: project?.spec?.techStack.join(', ') || 'Existing project',
      dependencies: [],
      databaseConsiderations: '',
      risks: [],
      testingStrategy: project?.spec?.requiredTests.join('; ') || 'Files checked on disk; project commands as run',
      steps: steps.map((title, i): PlanStep => ({ id: `s${i + 1}`, title, description: '', status: i === 0 ? 'in_progress' : 'pending' })),
      approved: true,
      createdAt: task.startedAt,
    };
    ctx.session.activePlan = plan;
    ctx.emit('plan', plan);
    const step = (index: number, status: PlanStep['status'] = 'in_progress') => {
      plan.steps.forEach((s, i) => {
        if (i < index && s.status !== 'failed') s.status = 'done';
        else if (i === index) s.status = status;
        else if (i > index) s.status = 'pending';
      });
      ctx.emit('plan', plan);
    };
    const save = async (status: TaskStatus) => {
      task.status = status;
      if (project?.spec) project.spec.implementationState = status;
      if (project) await this.projects.recordTask(project, task);
      await this.memory.saveSession(ctx.session);
    };
    await save('planned');
    return { task, plan, step, save };
  }

  private toolContext(ctx: RunContext, root: string, mode: OperatingMode = ctx.opts.mode): ToolExecutionContext {
    return {
      workspaceRoot: root,
      sessionId: ctx.session.id,
      mode,
      profile: this.config.permissionProfile,
      offlineMode: this.config.offlineMode,
      signal: ctx.opts.signal,
      requestApproval: async (req) => {
        const decision = await ctx.opts.requestApproval(req);
        ctx.emit('approval_resolved', decision);
        return decision;
      },
    };
  }

  private async websiteTask(ctx: RunContext, project: ProjectRecord, change?: { request: string; previousSpec: ProjectSpecification }, prompt?: string): Promise<Outcome> {
    const spec = project.spec!;
    const { task, plan, step, save } = await this.beginTask(ctx, project, [change ? 'Change the affected files' : 'Create the project files', 'Test every page and feature in a browser', 'Package and verify the download'], prompt ?? change?.request);
    const pipeline = this.sitePipeline(ctx, project, task, (status) => {
      task.status = status;
      step(status === 'testing' ? 1 : status === 'correcting' ? 1 : 0);
      void this.projects.recordTask(project, task).catch(() => {});
    }, change);

    let result;
    try {
      result = await pipeline.run();
    } catch (err) {
      // Whatever reached the disk stays there; the record is what makes it resumable.
      const cancelled = isAbort(err) || ctx.opts.signal?.aborted;
      task.remaining = [cancelled ? 'Cancelled by the user' : (err as Error).message];
      task.finishedAt = new Date().toISOString();
      await save(cancelled ? 'cancelled' : 'failed');
      plan.steps.forEach((s) => (s.status = s.status === 'done' ? 'done' : 'skipped'));
      ctx.emit('plan', plan);
      if (!cancelled) throw err;
      ctx.emit('status', { phase: 'cancelled', message: 'Cancelled' });
      return { reply: `Cancelled. The files written so far are kept in \`${project.projectDir}\`. Say **continue** to pick up from there.`, taskStatus: 'cancelled', verified: false, remaining: task.remaining, taskExecutionId: task.taskExecutionId };
    }

    let artifact: ArtifactMetadata | undefined;
    let packagingError: string | undefined;
    if (result.verified) {
      step(2);
      task.status = 'packaging';
      const packed = await this.package(ctx, project, task);
      artifact = packed.artifact;
      packagingError = packed.error;
    }
    const matrix = evaluateRequirements(spec, {
      defects: result.defects,
      filesPresent: new Set(await listProjectFiles(project.projectDir)),
      browserQa: result.browserQa,
      zip: result.verified ? { ok: !packagingError, detail: packagingError ?? `${artifact?.filename ?? 'Archive'}: contents match the project files` } : null,
    });
    const verified = result.verified && !packagingError;
    const status: TaskStatus = verified ? 'completed' : 'incomplete';
    const reply = buildSiteReply({ spec, result, matrix, artifact, packagingError, projectDir: project.projectDir, change: change?.request });
    if (result.restored && change) {
      project.spec = change.previousSpec;
      attachProject(ctx.session, project);
    }
    // From here on the site is the user's to change, also away from the design.
    if (verified && !change && spec.design) spec.design.built = true;
    project.fileManifest = await listProjectFiles(project.projectDir);
    if (verified) project.lastVerifiedAt = new Date().toISOString();
    Object.assign(task, {
      finishedAt: new Date().toISOString(),
      filesWritten: result.filesWritten,
      verificationLevel: matrix.verificationLevel,
      remaining: verified ? [] : [...result.defects.map((d) => d.message), ...(packagingError ? [packagingError] : []), ...(result.browserQa && !result.browserQa.available ? [result.browserQa.notes] : [])],
      artifactIds: artifact ? [artifact.id] : [],
    });
    step(verified ? 3 : result.verified ? 2 : 1, verified ? 'done' : 'failed');
    await save(status);
    if (!verified) ctx.emit('status', { phase: 'incomplete', message: `Not finished: ${task.remaining[0] ?? 'verification did not pass'}` });
    return { reply, taskStatus: status, verified, filesWritten: result.filesWritten, artifacts: artifact ? [artifact] : [], matrix, browserQa: result.browserQa, remaining: task.remaining, taskExecutionId: task.taskExecutionId };
  }

  private sitePipeline(ctx: RunContext, project: ProjectRecord, task: TaskRecord, onTaskStatus: (s: TaskStatus) => void, change?: { request: string; previousSpec: ProjectSpecification }): SitePipeline {
    return new SitePipeline({
      spec: project.spec!,
      previousSpec: change?.previousSpec,
      change: change?.request,
      root: project.projectDir,
      provider: ctx.provider,
      settings: ctx.settings,
      broker: this.broker,
      toolContext: this.toolContext(ctx, project.projectDir),
      screenshotDir: path.join(project.projectDir, '.nexora-exports', 'qa', task.taskExecutionId),
      signal: ctx.opts.signal,
      browserQa: this.browserQa,
      onStatus: (phase, message) => ctx.emit('status', { phase, message }),
      onTaskStatus,
      onTool: (event, call, label, result) =>
        event === 'start'
          ? ctx.emit('tool_start', { id: call.id, name: call.name, label, arguments: { ...call.arguments, content: undefined } })
          : ctx.emit('tool_result', { id: call.id, name: call.name, result }),
    });
  }

  /** Creates the download from the project folder alone, compares it with the source, then publishes. */
  private async package(ctx: RunContext, project: ProjectRecord, task: TaskRecord): Promise<{ artifact?: ArtifactMetadata; error?: string }> {
    const root = project.projectDir;
    const spec = project.spec;
    const outDir = path.join('.nexora-exports', task.taskExecutionId);
    if (!this.artifacts) return {};
    const files = await listProjectFiles(root);
    const base = project.slug.replace(/-[0-9a-f]{8}$/i, '') || 'project';

    if (spec?.singleFile && !spec.wantsZip && !this.config.autoExportZip) {
      const file = spec.requiredFiles[0];
      const target = path.join(root, outDir, path.basename(file));
      await fs.mkdir(path.dirname(target), { recursive: true });
      // A copy, so that a later change to the project cannot alter what was delivered now.
      await fs.copyFile(path.join(root, file), target);
      const body = await fs.readFile(target);
      const art = await this.artifacts.registerArtifact({
        filePath: target, sourceDir: root, conversationId: ctx.session.id, workspaceRoot: root, projectId: project.projectId, taskExecutionId: task.taskExecutionId, fileSize: body.length,
        sha256: crypto.createHash('sha256').update(body).digest('hex'), fileCount: 1, artifactState: 'pending', description: `${path.basename(file)}, browser tested`,
      });
      return { artifact: (await this.artifacts.publish(art.id, { taskExecutionId: task.taskExecutionId, projectId: project.projectId })) ?? undefined };
    }

    const version = (await this.artifacts.listArtifacts()).filter((a) => a.projectId === project.projectId && a.category === 'zip').length + 1;
    const call: ToolCall = {
      id: `zip_${task.taskExecutionId}`,
      name: 'create_zip_artifact',
      arguments: { sourceDir: '.', outputDir: outDir, outputFilename: `${base}-v${version}.zip`, exactFiles: files, requiredFiles: spec?.requiredFiles ?? [], conversationId: ctx.session.id, description: `Complete project, ${files.length} files` },
    };
    ctx.emit('status', { phase: 'compressing', message: `Packaging ${call.arguments.outputFilename}` });
    ctx.emit('tool_start', { id: call.id, name: call.name, arguments: call.arguments, label: `Packaging ${call.arguments.outputFilename}` });
    const result = await this.broker.execute(call, this.toolContext(ctx, root, 'agent'));
    ctx.emit('tool_result', { id: call.id, name: call.name, result });
    const created = result.data as ArtifactMetadata | undefined;
    if (!result.ok || !created?.id) return { error: result.error ?? 'The archive could not be created' };
    const artifact = await this.artifacts.publish(created.id, { taskExecutionId: task.taskExecutionId, projectId: project.projectId });
    return artifact ? { artifact } : { error: 'The archive could not be registered' };
  }

  private async exportProject(ctx: RunContext): Promise<Outcome> {
    const { project } = ctx;
    if (!project) {
      return { reply: 'I package projects that NEXORA created. For another folder, use Export ZIP in the Artifacts panel, where you can choose exactly what to include.' };
    }
    if (project.spec) project.spec.wantsZip = true;
    attachProject(ctx.session, project);
    if (project.spec?.kind !== 'website') {
      const { task, step, save } = await this.beginTask(ctx, project, ['Package and verify the download']);
      const packed = await this.package(ctx, project, task);
      Object.assign(task, { finishedAt: new Date().toISOString(), remaining: packed.error ? [packed.error] : [], artifactIds: packed.artifact ? [packed.artifact.id] : [] });
      step(packed.error ? 0 : 1, packed.error ? 'failed' : 'done');
      await save(packed.error ? 'incomplete' : 'completed');
      return {
        reply: packed.artifact ? `Packaged **${packed.artifact.filename}** (${packed.artifact.fileCount} files). The archive matches the project folder. I did not test the project itself.` : `No download was created: ${packed.error}`,
        taskStatus: packed.error ? 'incomplete' : 'completed', verified: !packed.error, artifacts: packed.artifact ? [packed.artifact] : [], remaining: task.remaining, taskExecutionId: task.taskExecutionId,
      };
    }

    // The files may have changed since the last test, so an export is always preceded by one.
    const { task, step, save } = await this.beginTask(ctx, project, ['Test the project in a browser', 'Package and verify the download']);
    const result = await this.sitePipeline(ctx, project, task, () => {}).verifyOnly();
    let packed: { artifact?: ArtifactMetadata; error?: string } = {};
    if (result.verified) {
      step(1);
      packed = await this.package(ctx, project, task);
    }
    const verified = result.verified && !packed.error;
    const matrix = evaluateRequirements(project.spec, {
      defects: result.defects, filesPresent: new Set(await listProjectFiles(project.projectDir)), browserQa: result.browserQa,
      zip: result.verified ? { ok: !packed.error, detail: packed.error ?? 'Contents match the project files' } : null,
    });
    const remaining = [...result.defects.map((d) => d.message), ...(packed.error ? [packed.error] : []), ...(result.browserQa && !result.browserQa.available ? [result.browserQa.notes] : [])];
    Object.assign(task, { finishedAt: new Date().toISOString(), remaining, artifactIds: packed.artifact ? [packed.artifact.id] : [], verificationLevel: matrix.verificationLevel });
    step(verified ? 2 : result.verified ? 1 : 0, verified ? 'done' : 'failed');
    await save(verified ? 'completed' : 'incomplete');
    const reply = verified
      ? `**${packed.artifact!.filename}** is ready (${packed.artifact!.fileCount} files). I tested the project again first and compared the archive with the project folder.`
      : `I did not create a download, because the project does not pass its checks:\n\n${remaining.slice(0, 8).map((r) => `- ${r}`).join('\n')}\n\nSay **continue** and I will repair it.`;
    return { reply, taskStatus: verified ? 'completed' : 'incomplete', verified, artifacts: packed.artifact ? [packed.artifact] : [], matrix, browserQa: result.browserQa, remaining, taskExecutionId: task.taskExecutionId };
  }

  private async engineeringPrompt(ctx: RunContext, root: string, spec: ProjectSpecification | undefined, mode: OperatingMode, summary?: string): Promise<string> {
    const repository = !ctx.project;
    let context = `Project folder: ${root}`;
    if (repository) {
      ctx.emit('status', { phase: 'planning', message: 'Reading the repository' });
      const stats = await this.indexer.indexWorkspace({ withEmbeddings: false });
      context += ` (${stats.fileCount} files, languages: ${JSON.stringify(this.indexer.getSummary().languages)})`;
    } else {
      const files = await listProjectFiles(root);
      context += files.length > 0 ? `\nExisting files: ${files.slice(0, 80).join(', ')}` : ' (empty)';
    }
    return [
      buildSystemPrompt({
        appName: this.config.appName, mode, role: ctx.opts.role ?? 'orchestrator', taskType: 'coding', detectedLanguage: ctx.routing.detectedLanguage,
        agentsMd: repository ? await this.memory.loadAgentsMd(root) : null, compactedSummary: summary, workspaceContext: context,
      }),
      spec ? `PROJECT SPECIFICATION\n${buildSpecContextSummary(spec)}` : '',
    ].filter(Boolean).join('\n\n');
  }

  private async readOnlyTask(ctx: RunContext): Promise<Outcome> {
    const root = ctx.project?.projectDir ?? ctx.session.workspaceRoot;
    // Reviews read, whatever mode the conversation is in.
    const mode: OperatingMode = ctx.mutating ? 'review' : ctx.opts.mode;
    const window = this.memory.contextWindow(ctx.session);
    const result = await runToolLoop({
      provider: ctx.provider, settings: ctx.settings, tools: this.broker.getDefinitionsForMode(mode), broker: this.broker,
      systemPrompt: await this.engineeringPrompt(ctx, root, ctx.project?.spec, mode, window.summary),
      history: window.messages, toolContext: this.toolContext(ctx, root, mode), maxSteps: Math.min(ctx.opts.maxSteps ?? this.config.maxAgentSteps, 12),
      signal: ctx.opts.signal, emit: ctx.emit, waitIfPaused: () => this.waitIfPaused(ctx.opts.signal), requiredFiles: [], expectsFiles: false,
      record: async (m) => void ctx.session.messages.push(m),
    });
    return { reply: result.text || 'I could not produce an answer within the step limit.', streamed: Boolean(result.text) };
  }

  private async softwareTask(ctx: RunContext, project: ProjectRecord | null, spec: ProjectSpecification | undefined, resumePrompt?: string): Promise<Outcome> {
    const root = project?.projectDir ?? ctx.session.workspaceRoot;
    const { task, plan, step, save } = await this.beginTask(ctx, project, ['Implement the change', 'Check the files on disk', ...(spec?.wantsZip ? ['Package and verify the download'] : [])], resumePrompt);
    await save('implementing');
    const window = this.memory.contextWindow(ctx.session);
    let result;
    try {
      result = await runToolLoop({
        provider: ctx.provider, settings: ctx.settings, broker: this.broker,
        // Packaging is done by the application once the files have passed their checks.
        tools: this.broker.getDefinitionsForMode(ctx.opts.mode).filter((t) => t.name !== 'create_zip_artifact'),
        systemPrompt: await this.engineeringPrompt(ctx, root, spec, ctx.opts.mode, window.summary),
        history: resumePrompt ? [...window.messages, { role: 'user', content: `Continue this unfinished task: ${resumePrompt}` }] : window.messages,
        toolContext: this.toolContext(ctx, root), maxSteps: ctx.opts.maxSteps ?? this.config.maxAgentSteps, signal: ctx.opts.signal, emit: ctx.emit,
        waitIfPaused: () => this.waitIfPaused(ctx.opts.signal), requiredFiles: spec?.requiredFiles ?? [], expectsFiles: true,
        record: async (m) => {
          ctx.session.messages.push(m);
          await this.memory.saveSession(ctx.session);
        },
      });
    } catch (err) {
      const cancelled = isAbort(err) || ctx.opts.signal?.aborted;
      task.remaining = [cancelled ? 'Cancelled by the user' : (err as Error).message];
      task.finishedAt = new Date().toISOString();
      await save(cancelled ? 'cancelled' : 'failed');
      if (!cancelled) throw err;
      ctx.emit('status', { phase: 'cancelled', message: 'Cancelled' });
      return { reply: `Cancelled. Changes made so far are kept in \`${root}\`.`, taskStatus: 'cancelled', verified: false, remaining: task.remaining, taskExecutionId: task.taskExecutionId };
    }

    step(1);
    const failing = result.commands.filter((c) => c.current && !c.ok);
    const acceptable = result.outstanding.length === 0 && failing.length === 0 && result.stoppedBecause === 'finished';
    let packed: { artifact?: ArtifactMetadata; error?: string } = {};
    if (acceptable && project && (spec?.wantsZip || this.config.autoExportZip)) {
      if (plan.steps.length > 2) step(2);
      packed = await this.package(ctx, project, task);
    }
    const status: TaskStatus = acceptable && !packed.error ? 'completed' : 'incomplete';
    const files = new Set(await listProjectFiles(root));
    const matrix = spec
      ? evaluateRequirements(spec, { defects: result.outstanding.map((m) => ({ file: spec.requiredFiles.find((f) => m.includes(f)) ?? spec.requiredFiles[0] ?? '', code: 'incomplete' as const, message: m })), filesPresent: files })
      : undefined;
    // Only a build or test that ran after the last edit counts as verification of behaviour.
    const checked = result.commands.some((c) => c.current && c.ok && /\b(test|build|check|lint|tsc|pytest|vet|clippy|run|node|python3?)\b/.test(c.command));
    if (project) project.fileManifest = [...files];
    Object.assign(task, {
      finishedAt: new Date().toISOString(), filesWritten: result.filesWritten, remaining: [...result.outstanding, ...failing.map((c) => `Command failed: ${c.command}`), ...(packed.error ? [packed.error] : [])],
      artifactIds: packed.artifact ? [packed.artifact.id] : [], verificationLevel: checked ? 'functional_tests_passed' : 'structure_validated',
    });
    step(status === 'completed' ? plan.steps.length : packed.error ? 2 : 1, status === 'completed' ? 'done' : 'failed');
    await save(status);
    if (status === 'incomplete') ctx.emit('status', { phase: 'incomplete', message: `Not finished: ${task.remaining[0] ?? 'step limit reached'}` });
    const reply = buildSoftwareReply({ result, status: status as 'completed' | 'incomplete', artifact: packed.artifact, packagingError: packed.error, projectDir: root });
    ctx.emit('assistant_clean', { text: '', rawText: '' });
    return { reply, taskStatus: status, verified: status === 'completed' && checked, filesWritten: result.filesWritten, artifacts: packed.artifact ? [packed.artifact] : [], matrix, remaining: task.remaining, taskExecutionId: task.taskExecutionId };
  }
}
