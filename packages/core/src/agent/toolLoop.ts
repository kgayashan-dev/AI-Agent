import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { AgentEvent, ChatMessage, InferenceSettings, ToolCall, ToolDefinition, ToolExecutionContext } from '../types.js';
import type { ModelProvider } from '../models/provider.js';
import { isToolCapableModel } from '../models/router.js';
import type { ExecutionBroker } from '../tools/registry.js';
import { parseStructuredActions, validateNativeToolCall } from './actionParser.js';
import { detectIncompleteImplementations } from './requirements.js';
import { checkJsSyntax } from './site/checks.js';

export interface CommandRecord {
  command: string;
  ok: boolean;
  /** No file was changed after this command ran, so its result still describes the final code. */
  current: boolean;
}

export interface ToolLoopResult {
  text: string;
  filesWritten: string[];
  commands: CommandRecord[];
  /** Outstanding problems found by the application on disk. Empty when the work is acceptable. */
  outstanding: string[];
  stoppedBecause: 'finished' | 'no_progress' | 'step_limit';
}

export interface ToolLoopOptions {
  provider: ModelProvider;
  settings: InferenceSettings;
  systemPrompt: string;
  history: ChatMessage[];
  tools: ToolDefinition[];
  broker: ExecutionBroker;
  toolContext: ToolExecutionContext;
  maxSteps: number;
  signal?: AbortSignal;
  emit: (type: AgentEvent['type'], payload: unknown) => void;
  waitIfPaused: () => Promise<void>;
  /** Assistant and tool messages worth keeping in the conversation. */
  record: (message: ChatMessage) => Promise<void>;
  /** Files that must exist when the work is done; empty when the request names none. */
  requiredFiles: string[];
  expectsFiles: boolean;
}

const message = (role: ChatMessage['role'], content: string, extra: Partial<ChatMessage> = {}): ChatMessage => ({
  id: `msg_${crypto.randomUUID()}`,
  role,
  content,
  timestamp: new Date().toISOString(),
  ...extra,
});

/** General engineering loop. The model proposes tool calls; disk contents decide whether it is done. */
export async function runToolLoop(o: ToolLoopOptions): Promise<ToolLoopResult> {
  const working = [...o.history];
  const written = new Set<string>();
  const commands: CommandRecord[] = [];
  // qwen2.5-coder follows the text protocol more reliably than its native tool template.
  const native = o.tools.length > 0 && !/^qwen2\.5-coder/i.test(o.settings.model) && isToolCapableModel(o.settings.model);
  let text = '';
  let lastProblem = '';
  let repeats = 0;
  const finish = async (stoppedBecause: ToolLoopResult['stoppedBecause']): Promise<ToolLoopResult> => ({
    text, filesWritten: [...written], commands, outstanding: await outstandingWork(o, written), stoppedBecause,
  });

  for (let step = 1; step <= o.maxSteps; step++) {
    if (o.signal?.aborted) throw new DOMException('Task cancelled', 'AbortError');
    await o.waitIfPaused();
    o.emit('status', { phase: 'thinking', step, maxSteps: o.maxSteps, message: `Working (step ${step} of at most ${o.maxSteps})` });

    let raw = '';
    const nativeCalls: ToolCall[] = [];
    let truncated = false;
    for await (const chunk of o.provider.chatStream([{ role: 'system', content: o.systemPrompt }, ...working], native ? o.tools : [], o.settings, o.signal)) {
      if (chunk.type === 'text' && chunk.text) {
        raw += chunk.text;
        o.emit('token', { text: chunk.text });
      } else if (chunk.type === 'thinking' && chunk.text) o.emit('thinking', { text: chunk.text });
      else if (chunk.type === 'tool_call' && chunk.toolCall) nativeCalls.push(chunk.toolCall);
      else if (chunk.type === 'error') throw new Error(chunk.error || 'Model inference error');
      else if (chunk.type === 'done') truncated = Boolean(chunk.truncated);
    }
    const parsed = parseStructuredActions(raw, o.tools);
    const calls = nativeCalls.length > 0 ? nativeCalls : parsed.toolCalls;
    text = parsed.toolCalls.length > 0 || parsed.malformedErrors.length > 0 ? parsed.cleanedText : raw.trim();
    // The next step or the final reply replaces whatever streamed so far.
    if (calls.length > 0 || parsed.malformedErrors.length > 0) o.emit('assistant_clean', { text, rawText: raw });
    const reply = message('assistant', text, calls.length > 0 ? { toolCalls: calls } : {});
    working.push(reply);

    if (calls.length === 0) {
      const outstanding = await outstandingWork(o, written);
      const problem = parsed.malformedErrors.length > 0
        ? `Your tool call was not valid: ${parsed.malformedErrors.join('; ')}${truncated ? ' (the reply was cut off; write a smaller file or split it)' : ''}`
        : outstanding.join('; ');
      if (!problem) return finish('finished');
      repeats = problem === lastProblem ? repeats + 1 : 0;
      lastProblem = problem;
      if (repeats >= 2) return finish('no_progress');
      if (step === o.maxSteps) break;
      o.emit('status', { phase: 'correcting', message: `Not finished: ${problem.slice(0, 200)}` });
      // Kept out of the stored conversation: the user never wrote this.
      working.push(message('user', `The application checked the project folder. Still to do: ${problem}\nContinue with a tool call: <nexora_action>{"tool":"write_file","arguments":{"path":"...","content":"..."}}</nexora_action>`));
      continue;
    }

    await o.record(reply);
    for (const call of calls) {
      if (o.signal?.aborted) throw new DOMException('Task cancelled', 'AbortError');
      await o.waitIfPaused();
      const invalid = validateNativeToolCall(call, o.tools);
      const label = `${call.name} ${String(call.arguments.path ?? call.arguments.command ?? '')}`.trim();
      if (!invalid) {
        o.emit('status', { phase: 'generating', message: label });
        o.emit('tool_start', { id: call.id, name: call.name, arguments: call.arguments, label });
      }
      const result = invalid ? { ok: false, output: '', error: invalid, durationMs: 0 } : await o.broker.execute(call, o.toolContext);
      if (!invalid) o.emit('tool_result', { id: call.id, name: call.name, result });
      if (/cancelled by user/i.test(result.error ?? '')) throw new DOMException('Task cancelled', 'AbortError');
      if (result.ok && 'filesModified' in result && result.filesModified) {
        for (const f of result.filesModified) written.add(f);
        commands.forEach((c) => (c.current = false));
      }
      if (call.name === 'run_command') commands.push({ command: String(call.arguments.command), ok: result.ok, current: true });
      const entry = message('tool', result.ok ? result.output : `ERROR: ${result.error}\n${result.output}`, { toolCallId: call.id, name: call.name });
      working.push(entry);
      await o.record(entry);
    }
  }
  return finish('step_limit');
}

async function outstandingWork(o: ToolLoopOptions, written: ReadonlySet<string>): Promise<string[]> {
  if (!o.expectsFiles) return [];
  const out: string[] = [];
  if (written.size === 0) out.push('No file has been created or changed yet');
  const root = o.toolContext.workspaceRoot;
  for (const file of new Set([...o.requiredFiles, ...written])) {
    const body = await fs.readFile(path.join(root, file), 'utf-8').catch(() => null);
    if (body === null) {
      // A written file may have been deleted again on purpose; a requested one may not be absent.
      if (o.requiredFiles.includes(file)) out.push(`"${file}" does not exist`);
      continue;
    }
    if (!body.trim()) out.push(`"${file}" is empty`);
    out.push(...detectIncompleteImplementations(file, body), ...syntaxProblems(file, body));
  }
  return out;
}

export function syntaxProblems(file: string, body: string): string[] {
  if (/\.json$/i.test(file)) {
    try {
      JSON.parse(body);
    } catch (err) {
      return [`${file} is not valid JSON: ${(err as Error).message}`];
    }
  }
  // vm.Script compiles classic scripts only; modules are checked by the project's own build.
  if (/\.c?js$/i.test(file) && !/^\s*(?:import|export)\b/m.test(body)) {
    const err = checkJsSyntax(body, file);
    if (err) return [err];
  }
  return [];
}
