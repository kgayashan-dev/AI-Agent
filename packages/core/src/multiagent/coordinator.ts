import crypto from 'node:crypto';
import path from 'node:path';
import os from 'node:os';
import fs from 'node:fs/promises';
import {
  AgentEvent,
  AgentInstance,
  AgentMessage,
  AgentRole,
  AppConfig,
  ApprovalDecision,
  ApprovalRequest,
  ArtifactMetadata,
  ChatMessage,
  DagTaskNode,
  OrchestrationStrategy,
  ProjectRecord,
  ToolCall,
  ToolExecutionContext,
} from '../types.js';
import { ModelRegistry } from '../models/provider.js';
import { buildInferenceSettings } from '../models/profiles.js';
import { isToolCapableModel } from '../models/router.js';
import { ROLE_INSTRUCTIONS } from '../agent/prompts.js';
import { parseStructuredActions } from '../agent/actionParser.js';
import { ExecutionBroker } from '../tools/registry.js';
import { registerBuiltinTools } from '../tools/builtin.js';
import { PermissionManager } from '../security/permissions.js';
import { ArtifactManager } from '../artifacts/manager.js';
import { ProjectRegistry } from '../agent/projects.js';
import { mergeProjectSpecification } from '../agent/spec.js';
import { detectIncompleteImplementations } from '../agent/requirements.js';
import { syntaxProblems } from '../agent/toolLoop.js';
import { DagScheduler, FileOwnershipManager } from './scheduler.js';
import { ResourceInferenceQueue } from './resourceQueue.js';

export function shouldUseMultiAgent(prompt: string, strategy: OrchestrationStrategy): boolean {
  if (strategy === 'single') return false;
  if (strategy === 'multi') return true;
  // Several agents share one local model, so they are slower, not faster. Only an explicit wish counts.
  return /\b(multi-?agent|(?:multiple|several|specialist)\s+(?:specialist\s+)?agents|team\s+of\s+agents)\b/i.test(prompt);
}

export function buildDefaultDagForPrompt(prompt: string, model: string): DagTaskNode[] {
  const lower = prompt.toLowerCase();
  const isEcommerce = /\b(e-commerce|ecommerce|store|shop|cart|product)\b/i.test(lower);

  return [
    {
      id: 't_backend',
      title: 'Backend API & Data Layer',
      role: 'backend',
      objective: isEcommerce
        ? 'Create `backend/server.mjs` (using built-in Node `http` module, zero external npm dependencies) with GET `/api/products`, POST `/api/cart`, GET `/api/cart`, and POST `/api/checkout` serving JSON, plus `backend/store.json` with sample products. Write complete files using `write_file`.'
        : 'Implement the backend API/server module inside `backend/` using `write_file`.',
      dependencies: [],
      ownedPaths: ['backend'],
      priority: 2,
      modelOverride: model,
      maxSteps: 6,
    },
    {
      id: 't_frontend',
      title: 'Frontend UI & Client Logic',
      role: 'frontend',
      objective: isEcommerce
        ? 'Create `frontend/index.html`, `frontend/style.css`, and `frontend/app.js` implementing a clean e-commerce storefront with product catalog rendering, category filter, and interactive shopping cart + checkout. Write all 3 files using `write_file`.'
        : 'Implement the frontend UI inside `frontend/` (`index.html`, `style.css`, `app.js`) using `write_file`.',
      dependencies: [],
      ownedPaths: ['frontend'],
      priority: 2,
      modelOverride: model,
      maxSteps: 6,
    },
    {
      id: 't_qa',
      title: 'QA Automated Verification',
      role: 'qa',
      objective:
        'Create `tests/verify.test.mjs` using `node:test` and `node:assert/strict` that verifies `backend/server.mjs`, `frontend/index.html`, `frontend/style.css`, and `frontend/app.js` exist and are valid, and run `node --test tests/verify.test.mjs` via `run_command`.',
      dependencies: ['t_backend', 't_frontend'],
      ownedPaths: ['tests'],
      priority: 1,
      modelOverride: model,
      maxSteps: 6,
    },
  ];
}

export class AgentCoordinator {
  private agents = new Map<string, AgentInstance>();
  private messages: AgentMessage[] = [];
  private abortControllers = new Map<string, AbortController>();
  private ownership = new FileOwnershipManager();
  private queue: ResourceInferenceQueue;

  constructor(
    private readonly config: AppConfig,
    private readonly models: ModelRegistry,
    private readonly permissions: PermissionManager,
    private readonly artifacts?: ArtifactManager,
  ) {
    this.queue = new ResourceInferenceQueue(config.maxConcurrentInferences || 1);
  }

  listAgents(): AgentInstance[] {
    return Array.from(this.agents.values());
  }

  getAgent(id: string): AgentInstance | undefined {
    return this.agents.get(id);
  }

  getMessages(agentId?: string): AgentMessage[] {
    if (!agentId) return [...this.messages];
    return this.messages.filter((m) => m.fromAgentId === agentId || m.toAgentId === agentId);
  }

  getResourceSnapshot() {
    return this.queue.getSnapshot();
  }

  sendAgentMessage(
    fromAgentId: string,
    toAgentId: string,
    type: AgentMessage['type'],
    content: string,
  ): AgentMessage {
    const msg: AgentMessage = {
      id: `amsg_${crypto.randomUUID().slice(0, 8)}`,
      fromAgentId,
      toAgentId,
      type,
      content,
      timestamp: new Date().toISOString(),
    };
    this.messages.push(msg);
    const target = this.agents.get(toAgentId);
    if (target) {
      target.conversationMessages.push({
        id: `msg_${crypto.randomUUID()}`,
        role: 'user',
        content: `[MESSAGE from ${fromAgentId} (${type})]: ${content}`,
        timestamp: msg.timestamp,
      });
    }
    return msg;
  }

  spawnAgent(params: {
    name: string;
    role: AgentRole;
    objective: string;
    ownedPaths: string[];
    dependencies?: string[];
    model?: string;
    maxSteps?: number;
    depth?: number;
  }): AgentInstance {
    if (this.agents.size >= this.config.maxTotalAgents) {
      throw new Error(`Maximum agent limit (${this.config.maxTotalAgents}) reached.`);
    }
    const depth = params.depth ?? 1;
    if (depth > this.config.maxDelegationDepth) {
      throw new Error(`Maximum delegation depth (${this.config.maxDelegationDepth}) exceeded.`);
    }

    const id = `agent_${params.role}_${crypto.randomUUID().slice(0, 6)}`;
    const claim = this.ownership.claimScope(id, params.ownedPaths);
    if (!claim.ok) {
      throw new Error(`File ownership conflict: ${claim.conflict}`);
    }

    const instance: AgentInstance = {
      id,
      name: params.name,
      role: params.role,
      objective: params.objective,
      status: 'queued',
      dependencies: params.dependencies || [],
      ownedPaths: params.ownedPaths,
      model: params.model || this.config.defaultModel,
      maxSteps: params.maxSteps ?? 8,
      depth,
      filesModified: [],
      tokenUsage: { promptTokens: 0, completionTokens: 0 },
      conversationMessages: [],
    };
    this.agents.set(id, instance);
    return instance;
  }

  cancelAgent(agentId: string): boolean {
    const agent = this.agents.get(agentId);
    if (!agent) return false;
    this.abortControllers.get(agentId)?.abort();
    if (agent.status === 'queued' || agent.status === 'running' || agent.status === 'waiting') {
      agent.status = 'cancelled';
      agent.finishedAt = new Date().toISOString();
    }
    this.ownership.releaseAgent(agentId);
    return true;
  }

  registerDelegationTools(broker: ExecutionBroker, currentDepth = 0): void {
    broker.register({
      definition: {
        name: 'spawn_agent',
        description: 'Spawn a specialist sub-agent with its own isolated context and owned file paths.',
        category: 'filesystem',
        mutating: false,
        parameters: {
          type: 'object',
          properties: {
            name: { type: 'string', description: 'Human-readable agent name' },
            role: {
              type: 'string',
              description: 'Specialist role (architect, backend, frontend, database, qa, security, devops, reviewer, documentation)',
            },
            objective: { type: 'string', description: 'Specific task objective' },
            ownedPaths: { type: 'array', items: { type: 'string' }, description: 'Directories/files owned exclusively by this agent' },
            model: { type: 'string', description: 'Optional model override' },
          },
          required: ['name', 'role', 'objective'],
        },
      },
      handler: async (args) => {
        const inst = this.spawnAgent({
          name: String(args.name),
          role: String(args.role) as AgentRole,
          objective: String(args.objective),
          ownedPaths: Array.isArray(args.ownedPaths) ? args.ownedPaths.map(String) : ['.'],
          model: args.model ? String(args.model) : undefined,
          depth: currentDepth + 1,
        });
        return { result: { ok: true, output: `Spawned ${inst.id} (${inst.role})`, data: inst, durationMs: 0 } };
      },
    });

    broker.register({
      definition: {
        name: 'list_agents',
        description: 'List all spawned specialist agents and their current status.',
        category: 'filesystem',
        mutating: false,
        parameters: { type: 'object', properties: {} },
      },
      handler: async () => ({
        result: { ok: true, output: JSON.stringify(this.listAgents(), null, 2), durationMs: 0 },
      }),
    });

    broker.register({
      definition: {
        name: 'get_agent_status',
        description: 'Get status, modified files, and result summary for a specific agent ID.',
        category: 'filesystem',
        mutating: false,
        parameters: {
          type: 'object',
          properties: { agentId: { type: 'string', description: 'Agent ID' } },
          required: ['agentId'],
        },
      },
      handler: async (args) => {
        const a = this.getAgent(String(args.agentId));
        if (!a) return { result: { ok: false, output: '', error: 'Agent not found', durationMs: 0 } };
        return { result: { ok: true, output: JSON.stringify(a, null, 2), data: a, durationMs: 0 } };
      },
    });

    broker.register({
      definition: {
        name: 'send_agent_message',
        description: 'Send a structured message (assignment, interface_contract, finding, summary) to another agent.',
        category: 'filesystem',
        mutating: false,
        parameters: {
          type: 'object',
          properties: {
            fromAgentId: { type: 'string', description: 'Sender ID' },
            toAgentId: { type: 'string', description: 'Recipient Agent ID' },
            type: { type: 'string', description: 'Message type' },
            content: { type: 'string', description: 'Message payload' },
          },
          required: ['toAgentId', 'content'],
        },
      },
      handler: async (args) => {
        const msg = this.sendAgentMessage(
          String(args.fromAgentId || 'orchestrator'),
          String(args.toAgentId),
          (String(args.type || 'summary') as AgentMessage['type']),
          String(args.content),
        );
        return { result: { ok: true, output: `Message ${msg.id} delivered to ${msg.toAgentId}`, data: msg, durationMs: 0 } };
      },
    });

    broker.register({
      definition: {
        name: 'cancel_agent',
        description: 'Cancel a running or queued specialist agent.',
        category: 'filesystem',
        mutating: false,
        parameters: {
          type: 'object',
          properties: { agentId: { type: 'string', description: 'Agent ID' } },
          required: ['agentId'],
        },
      },
      handler: async (args) => {
        const ok = this.cancelAgent(String(args.agentId));
        return { result: { ok, output: ok ? `Cancelled ${args.agentId}` : 'Agent not found', durationMs: 0 } };
      },
    });

    broker.register({
      definition: {
        name: 'collect_agent_result',
        description: 'Collect final summary and modified files from a completed agent.',
        category: 'filesystem',
        mutating: false,
        parameters: {
          type: 'object',
          properties: { agentId: { type: 'string', description: 'Agent ID' } },
          required: ['agentId'],
        },
      },
      handler: async (args) => {
        const a = this.getAgent(String(args.agentId));
        if (!a) return { result: { ok: false, output: '', error: 'Agent not found', durationMs: 0 } };
        return {
          result: {
            ok: a.status === 'completed',
            output: `Status: ${a.status}\nFiles: ${a.filesModified.join(', ')}\nSummary: ${a.resultSummary || a.error || ''}`,
            data: a,
            durationMs: 0,
          },
        };
      },
    });
  }

  async executeAgent(
    agent: AgentInstance,
    options: {
      workspaceRoot: string;
      sessionId: string;
      requestApproval: (req: Omit<ApprovalRequest, 'id' | 'timestamp'>) => Promise<ApprovalDecision>;
      onEvent: (event: AgentEvent) => void;
      signal?: AbortSignal;
    },
  ): Promise<AgentInstance> {
    const emitUpdate = () =>
      options.onEvent({
        type: 'agent_update',
        payload: { ...agent, resourceStats: this.queue.getSnapshot() },
        timestamp: new Date().toISOString(),
      });

    const controller = new AbortController();
    this.abortControllers.set(agent.id, controller);
    if (options.signal) {
      options.signal.addEventListener('abort', () => controller.abort(), { once: true });
    }

    agent.status = 'running';
    agent.startedAt = new Date().toISOString();
    const startMs = Date.now();
    emitUpdate();

    // Scoped ExecutionBroker enforcing ownedPaths!
    const broker = new ExecutionBroker(this.permissions);
    registerBuiltinTools(broker, undefined, this.artifacts);
    const tools = broker.getDefinitionsForMode('agent');
    const provider = this.models.getProvider(this.config.defaultBackend);
    const settings = buildInferenceSettings('coding', agent.model, this.config.defaultBackend, {
      threads: os.cpus().length,
    });
    const useNative = !/^qwen2\.5-coder/i.test(agent.model) && isToolCapableModel(agent.model);

    const sysPrompt = [
      ROLE_INSTRUCTIONS[agent.role],
      `AGENT ID: ${agent.id} | OWNED PATHS: ${agent.ownedPaths.join(', ')}`,
      `WORKSPACE: ${options.workspaceRoot}`,
      `RULES: You may ONLY write files inside your owned paths (${agent.ownedPaths.join(', ')}). Use \`write_file\` (with \`<nexora_action>{"tool":"write_file","arguments":{"path":"...","content":"..."}}</nexora_action>\`) to create real files. Do NOT print code without writing it.`,
    ].join('\n\n');

    if (agent.conversationMessages.length === 0) {
      agent.conversationMessages.push({
        id: `msg_${crypto.randomUUID()}`,
        role: 'user',
        content: agent.objective,
        timestamp: new Date().toISOString(),
      });
    }

    const execCtx: ToolExecutionContext = {
      workspaceRoot: options.workspaceRoot,
      sessionId: `${options.sessionId}:${agent.id}`,
      mode: 'agent',
      profile: this.config.permissionProfile,
      offlineMode: this.config.offlineMode,
      requestApproval: options.requestApproval,
    };

    try {
      for (let step = 1; step <= agent.maxSteps; step++) {
        if (controller.signal.aborted) throw new Error('Agent cancelled');

        await this.queue.acquire(agent.id, 1, controller.signal);
        let assistantText = '';
        const nativeCalls: ToolCall[] = [];

        try {
          const msgs: ChatMessage[] = [
            { role: 'system', content: sysPrompt },
            ...agent.conversationMessages,
          ];
          for await (const chunk of provider.chatStream(
            msgs,
            useNative ? tools : [],
            settings,
            controller.signal,
          )) {
            if (chunk.type === 'text' && chunk.text) assistantText += chunk.text;
            else if (chunk.type === 'tool_call' && chunk.toolCall) nativeCalls.push(chunk.toolCall);
            else if (chunk.type === 'error') throw new Error(chunk.error);
            else if (chunk.type === 'done' && chunk.usage) {
              agent.tokenUsage.promptTokens += chunk.usage.promptTokens || 0;
              agent.tokenUsage.completionTokens += chunk.usage.completionTokens || 0;
            }
          }
        } finally {
          this.queue.release(agent.id);
        }

        const parsed = parseStructuredActions(assistantText, tools);
        const calls = nativeCalls.length > 0 ? nativeCalls : parsed.toolCalls;

        agent.conversationMessages.push({
          id: `msg_${crypto.randomUUID()}`,
          role: 'assistant',
          content: parsed.cleanedText || assistantText,
          toolCalls: calls.length > 0 ? calls : undefined,
          timestamp: new Date().toISOString(),
        });

        if (calls.length === 0) {
          if (agent.filesModified.length === 0 && step < agent.maxSteps) {
            agent.conversationMessages.push({
              id: `msg_${crypto.randomUUID()}`,
              role: 'user',
              content: `You have not written any files yet. Emit <nexora_action>{"tool":"write_file","arguments":{"path":"${agent.ownedPaths[0]}/...","content":"..."}}</nexora_action> now.`,
              timestamp: new Date().toISOString(),
            });
            continue;
          }
          agent.resultSummary = (parsed.cleanedText || assistantText).slice(0, 600);
          break;
        }

        for (const tc of calls) {
          // Enforce file ownership before executing write/edit!
          if ((tc.name === 'write_file' || tc.name === 'edit_file') && typeof tc.arguments.path === 'string') {
            const ownCheck = this.ownership.canWrite(agent.id, tc.arguments.path, agent.ownedPaths);
            if (!ownCheck.allowed) {
              agent.conversationMessages.push({
                id: `msg_${crypto.randomUUID()}`,
                role: 'tool',
                toolCallId: tc.id,
                name: tc.name,
                content: `ERROR: ${ownCheck.reason}`,
                timestamp: new Date().toISOString(),
              });
              continue;
            }
          }

          options.onEvent({
            type: 'tool_start',
            payload: { id: tc.id, name: tc.name, agentId: agent.id, label: `[${agent.role}] ${tc.name} ${tc.arguments.path || tc.arguments.command || ''}` },
            timestamp: new Date().toISOString(),
          });

          const res = await broker.execute(tc, execCtx);
          options.onEvent({
            type: 'tool_result',
            payload: { id: tc.id, name: tc.name, agentId: agent.id, result: res },
            timestamp: new Date().toISOString(),
          });

          if (res.ok && res.filesModified) {
            for (const f of res.filesModified) {
              this.ownership.recordModification(agent.id, f);
              if (!agent.filesModified.includes(f)) agent.filesModified.push(f);
            }
          }

          agent.conversationMessages.push({
            id: `msg_${crypto.randomUUID()}`,
            role: 'tool',
            toolCallId: tc.id,
            name: tc.name,
            content: res.ok ? res.output : `ERROR: ${res.error}\n${res.output}`,
            timestamp: new Date().toISOString(),
          });
        }
        emitUpdate();
      }

      agent.status = 'completed';
    } catch (err) {
      agent.status = controller.signal.aborted ? 'cancelled' : 'failed';
      agent.error = (err as Error).message;
    } finally {
      agent.finishedAt = new Date().toISOString();
      agent.durationMs = Date.now() - startMs;
      this.ownership.releaseAgent(agent.id);
      this.abortControllers.delete(agent.id);
      emitUpdate();
    }

    return agent;
  }

  async runDagWorkflow(options: {
    prompt: string;
    workspaceRoot: string;
    sessionId: string;
    model: string;
    tasks?: DagTaskNode[];
    requestApproval: (req: Omit<ApprovalRequest, 'id' | 'timestamp'>) => Promise<ApprovalDecision>;
    onEvent: (event: AgentEvent) => void;
    signal?: AbortSignal;
  }): Promise<{
    projectDir: string;
    agents: AgentInstance[];
    filesModified: string[];
    project: ProjectRecord;
    artifact?: ArtifactMetadata;
    /** What is still wrong on disk. */
    remaining: string[];
    /** Files are present and well formed. No behaviour has been tested, so this is not "verified". */
    filesComplete: boolean;
  }> {
    // Agents only ever work in a project of their own, never in NEXORA's source or a user's folder.
    const project = await new ProjectRegistry(this.config.outputRootDir).create(mergeProjectSpecification(undefined, options.prompt), options.sessionId);
    const projectDir = project.projectDir;

    const dagTasks = options.tasks || buildDefaultDagForPrompt(options.prompt, options.model);
    const scheduler = new DagScheduler(dagTasks);
    const spawnedByNode = new Map<string, AgentInstance>();

    for (const node of dagTasks) {
      const inst = this.spawnAgent({
        name: node.title,
        role: node.role,
        objective: node.objective,
        ownedPaths: node.ownedPaths,
        dependencies: node.dependencies,
        model: node.modelOverride || options.model,
        maxSteps: node.maxSteps ?? 6,
      });
      spawnedByNode.set(node.id, inst);
      options.onEvent({
        type: 'agent_update',
        payload: { ...inst, resourceStats: this.queue.getSnapshot(), dagProgress: scheduler.getProgress() },
        timestamp: new Date().toISOString(),
      });
    }

    while (scheduler.hasPendingOrRunning()) {
      if (options.signal?.aborted) break;
      const ready = scheduler.getReadyTasks();
      if (ready.length === 0) break;

      await Promise.all(
        ready.map(async (node) => {
          scheduler.markStatus(node.id, 'running');
          const inst = spawnedByNode.get(node.id)!;
          const result = await this.executeAgent(inst, {
            workspaceRoot: projectDir,
            sessionId: options.sessionId,
            requestApproval: options.requestApproval,
            onEvent: options.onEvent,
            signal: options.signal,
          });
          scheduler.markStatus(node.id, result.status);
          this.sendAgentMessage(
            inst.id,
            'orchestrator',
            result.status === 'completed' ? 'summary' : 'error_report',
            result.resultSummary || result.error || `Finished with ${result.status}`,
          );
        }),
      );
    }

    const allAgents = Array.from(spawnedByNode.values());
    const filesModified = Array.from(new Set(allAgents.flatMap((a) => a.filesModified)));
    // An agent saying it is done proves nothing: look at what each one left on disk.
    const remaining: string[] = [];
    for (const agent of allAgents) {
      if (agent.status !== 'completed') remaining.push(`${agent.name}: ${agent.status}${agent.error ? ` (${agent.error})` : ''}`);
      else if (agent.filesModified.length === 0) remaining.push(`${agent.name}: wrote no files`);
    }
    for (const file of filesModified) {
      const body = await fs.readFile(path.resolve(projectDir, file), 'utf-8').catch(() => null);
      if (!body?.trim()) remaining.push(`${file} is missing or empty`);
      else remaining.push(...detectIncompleteImplementations(file, body), ...syntaxProblems(file, body));
    }
    const allCompleted = remaining.length === 0 && filesModified.length > 0;

    let artifact: ArtifactMetadata | undefined;
    // A website is packaged only after its browser test, which happens after this workflow.
    if (allCompleted && project.spec?.kind !== 'website' && /\b(zip|archive|package|export|downloadable)\b/i.test(options.prompt) && this.artifacts) {
      const broker = new ExecutionBroker(this.permissions);
      registerBuiltinTools(broker, undefined, this.artifacts);
      const zipRes = await broker.execute(
        {
          id: `ma_zip_${Date.now()}`,
          name: 'create_zip_artifact',
          arguments: {
            sourceDir: '.',
            outputFilename: `multiagent-${options.sessionId.slice(0, 8)}.zip`,
            conversationId: options.sessionId,
            description: 'Multi-agent project; files checked, behaviour not tested',
          },
        },
        {
          workspaceRoot: projectDir,
          sessionId: options.sessionId,
          mode: 'agent',
          profile: this.config.permissionProfile,
          offlineMode: this.config.offlineMode,
          signal: options.signal,
          requestApproval: options.requestApproval,
        },
      );
      if (zipRes.ok && zipRes.data) {
        const created = zipRes.data as ArtifactMetadata;
        artifact = (await this.artifacts.publish(created.id, { taskExecutionId: `ma_${options.sessionId.slice(0, 8)}`, projectId: project.projectId })) ?? created;
        options.onEvent({ type: 'artifact', payload: artifact, timestamp: new Date().toISOString() });
      }
    }

    return { project, projectDir, agents: allAgents, filesModified, artifact, remaining, filesComplete: allCompleted };
  }
}
