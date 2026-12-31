import {
  ApprovalRequest,
  FileDiff,
  ToolCall,
  ToolDefinition,
  ToolExecutionContext,
  ToolResult,
} from '../types.js';
import { PermissionManager } from '../security/permissions.js';
import { inspectCommand, validatePath } from '../security/sandbox.js';
import { redactSecrets, wrapUntrustedContent } from '../security/redactor.js';
import { MemoryStore } from '../memory/store.js';

export type ToolHandler = (
  args: Record<string, unknown>,
  ctx: ToolExecutionContext,
) => Promise<{
  result: ToolResult;
  diffs?: FileDiff[];
  untrustedSource?: string;
}>;

interface RegisteredTool {
  definition: ToolDefinition;
  handler: ToolHandler;
  extractPaths?: (args: Record<string, unknown>) => string[];
  describeAction?: (args: Record<string, unknown>) => {
    operation: string;
    commandOrAction: string;
    reason: string;
    expectedChanges: string;
    securityImplications: string;
    reversible: boolean;
  };
}

export class ExecutionBroker {
  private tools = new Map<string, RegisteredTool>();

  constructor(
    private readonly permissions: PermissionManager,
    private readonly memory?: MemoryStore,
    private readonly onDiff?: (diff: FileDiff) => void,
  ) {}

  register(tool: RegisteredTool): void {
    this.tools.set(tool.definition.name, tool);
  }

  listDefinitions(): ToolDefinition[] {
    return Array.from(this.tools.values()).map((t) => t.definition);
  }

  getDefinitionsForMode(mode: ToolExecutionContext['mode']): ToolDefinition[] {
    if (mode === 'chat') return [];
    return this.listDefinitions().filter((t) => {
      if (mode === 'ask' || mode === 'plan' || mode === 'review') {
        return !t.mutating;
      }
      return true;
    });
  }

  async execute(call: ToolCall, ctx: ToolExecutionContext): Promise<ToolResult> {
    const start = Date.now();
    const registered = this.tools.get(call.name);
    if (!registered) {
      return {
        ok: false,
        output: '',
        error: `Unknown tool: ${call.name}`,
        durationMs: Date.now() - start,
      };
    }

    const def = registered.definition;

    // 1. Mode enforcement (independent of LLM)
    if (ctx.mode === 'chat') {
      return {
        ok: false,
        output: '',
        error: `Tool "${def.name}" is disabled in CHAT mode.`,
        durationMs: Date.now() - start,
      };
    }
    if ((ctx.mode === 'ask' || ctx.mode === 'plan' || ctx.mode === 'review') && def.mutating) {
      await this.permissions.logAutoDecision(
        ctx.sessionId,
        def.name,
        JSON.stringify(call.arguments),
        [],
        'blocked_by_sandbox',
        `Mutating tool "${def.name}" is blocked in ${ctx.mode.toUpperCase()} mode`,
      );
      return {
        ok: false,
        output: '',
        error: `Tool "${def.name}" is not permitted in ${ctx.mode.toUpperCase()} mode.`,
        durationMs: Date.now() - start,
      };
    }

    // 2. Offline network enforcement
    if (ctx.offlineMode && def.networkAccess) {
      return {
        ok: false,
        output: '',
        error: `Tool "${def.name}" requires network access, which is disabled in offline mode.`,
        durationMs: Date.now() - start,
      };
    }

    // 3. Validate all filesystem paths
    const rawPaths = registered.extractPaths ? registered.extractPaths(call.arguments) : [];
    const resolvedPaths: string[] = [];
    let allInsideWorkspace = true;
    let anyProtected = false;
    let pathReason = '';

    for (const p of rawPaths) {
      const check = await validatePath(p, ctx.workspaceRoot);
      resolvedPaths.push(check.resolvedPath);
      if (!check.insideWorkspace) {
        allInsideWorkspace = false;
        pathReason = check.reason || 'Outside workspace';
      }
      if (check.isProtected) {
        anyProtected = true;
        pathReason = check.reason || 'Protected path';
      }
    }

    // 4. Validate shell commands if run_command
    let cmdRequiresApproval = false;
    let cmdReason = '';
    if (def.name === 'run_command' && typeof call.arguments.command === 'string') {
      const cmdCheck = inspectCommand(call.arguments.command, ctx.profile, ctx.workspaceRoot);
      if (!cmdCheck.allowed) {
        await this.permissions.logAutoDecision(
          ctx.sessionId,
          def.name,
          call.arguments.command,
          resolvedPaths,
          'blocked_by_sandbox',
          cmdCheck.reason || 'Blocked by sandbox',
        );
        return {
          ok: false,
          output: '',
          error: `Sandbox blocked command: ${cmdCheck.reason}`,
          durationMs: Date.now() - start,
        };
      }
      cmdRequiresApproval = cmdCheck.requiresApproval;
      cmdReason = cmdCheck.reason || '';
    }

    // 5. Permission / Approval check
    const desc = registered.describeAction
      ? registered.describeAction(call.arguments)
      : {
          operation: def.name,
          commandOrAction: JSON.stringify(call.arguments),
          reason: `Execute ${def.name}`,
          expectedChanges: def.mutating ? 'Modifies workspace files or state' : 'Read-only inspection',
          securityImplications: allInsideWorkspace ? 'Scoped to workspace' : 'Accesses outside workspace',
          reversible: !def.mutating || def.name === 'write_file' || def.name === 'edit_file',
        };

    const autoAllowed =
      !anyProtected &&
      !cmdRequiresApproval &&
      !def.requiresApprovalByDefault &&
      this.permissions.shouldAutoAllow(
        ctx.mode,
        ctx.profile,
        def.mutating,
        allInsideWorkspace,
        Boolean(def.networkAccess),
      );

    // A path outside the workspace is approved case by case: the label alone does not identify it.
    const remembered = allInsideWorkspace && !anyProtected && this.permissions.isRemembered(def.name, desc.commandOrAction);
    let userApproved = remembered;
    if (!autoAllowed && !remembered) {
      const req: ApprovalRequest = {
        id: `apr_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
        timestamp: new Date().toISOString(),
        operation: desc.operation,
        toolName: def.name,
        commandOrAction: desc.commandOrAction,
        affectedPaths: resolvedPaths.length > 0 ? resolvedPaths : [ctx.workspaceRoot],
        workingDirectory: ctx.workspaceRoot,
        reason: [desc.reason, pathReason, cmdReason].filter(Boolean).join(' — '),
        expectedChanges: desc.expectedChanges,
        networkAccess: Boolean(def.networkAccess),
        securityImplications: anyProtected
          ? `HIGH: Targets protected path (${pathReason})`
          : desc.securityImplications,
        reversible: desc.reversible,
        category: def.category,
      };

      const decision = await ctx.requestApproval(req);
      await this.permissions.recordDecision(ctx.sessionId, req, decision);

      if (decision.scope === 'deny' || decision.scope === 'cancel_task') {
        return {
          ok: false,
          output: '',
          error:
            decision.scope === 'cancel_task'
              ? 'Task cancelled by user during approval.'
              : `Operation denied by user: ${decision.reason || req.operation}`,
          durationMs: Date.now() - start,
        };
      }
      userApproved = true;
    } else {
      await this.permissions.logAutoDecision(
        ctx.sessionId,
        def.name,
        desc.commandOrAction,
        resolvedPaths,
        'auto_allowed',
        autoAllowed ? 'Allowed by workspace policy' : 'Matched remembered approval',
      );
    }

    // 6. Create checkpoint before mutating files
    if (def.mutating && this.memory && resolvedPaths.length > 0) {
      await this.memory
        .createCheckpoint(ctx.sessionId, `${def.name}: ${resolvedPaths[0]}`, resolvedPaths)
        .catch(() => {});
    }

    if (ctx.signal?.aborted) return { ok: false, output: '', error: 'Task cancelled.', durationMs: Date.now() - start };

    // 7. Execute tool with timeout. The signal lets a handler stop work that is no longer wanted.
    const stop = new AbortController();
    const forward = () => stop.abort();
    ctx.signal?.addEventListener('abort', forward, { once: true });
    let timer: NodeJS.Timeout | undefined;
    try {
      const timeoutMs = def.timeoutMs ?? 60_000;
      const execPromise = registered.handler(call.arguments, { ...ctx, userApproved, signal: stop.signal });
      const outcome = await Promise.race([
        execPromise,
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => {
            reject(new Error(`Tool "${def.name}" timed out after ${timeoutMs}ms`));
            stop.abort();
          }, timeoutMs);
        }),
      ]);

      if (outcome.diffs) {
        for (const diff of outcome.diffs) {
          this.onDiff?.(diff);
        }
      }

      const rawOutput = redactSecrets(outcome.result.output);
      const safeOutput = outcome.untrustedSource
        ? wrapUntrustedContent(outcome.untrustedSource, rawOutput)
        : rawOutput;

      return {
        ...outcome.result,
        output: safeOutput,
        durationMs: Date.now() - start,
      };
    } catch (err) {
      return {
        ok: false,
        output: '',
        error: redactSecrets((err as Error).message),
        durationMs: Date.now() - start,
      };
    } finally {
      clearTimeout(timer);
      ctx.signal?.removeEventListener('abort', forward);
    }
  }
}
