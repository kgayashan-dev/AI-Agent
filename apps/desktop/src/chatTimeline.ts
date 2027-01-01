import type { ArtifactItem } from './components/ArtifactCard.js';

export type TaskStatus =
  | 'draft' | 'awaiting_clarification' | 'planned' | 'implementing' | 'testing' | 'correcting' | 'packaging'
  | 'completed' | 'incomplete' | 'failed' | 'cancelled';

export type StepKind = 'edit' | 'read' | 'run' | 'test' | 'fix' | 'package' | 'other';

export interface ChatItem {
  id?: string;
  role: 'user' | 'assistant' | 'tool' | 'artifact';
  content: string;
  /** Pictures the user added to this message. */
  pictures?: Array<{ id: string; description: string; role?: 'design' }>;
  toolName?: string;
  /** Tool steps only. */
  step?: { kind: StepKind; target?: string; callId?: string; state: 'running' | 'done' | 'failed'; detail?: string };
  artifact?: ArtifactItem;
  taskStatus?: TaskStatus;
  isError?: boolean;
  /** How long the task behind this reply took. */
  seconds?: number;
}

export interface StoredMessage {
  id: string;
  role: string;
  content?: string;
  pictures?: Array<{ id: string; description: string; role?: 'design' }>;
  name?: string;
  timestamp: string;
  taskExecutionId?: string;
  taskStatus?: TaskStatus;
}

const kindOf = (tool = ''): StepKind =>
  /^(?:write|edit|delete|move|rename|apply|generate_svg|copy_asset|download_image)/.test(tool) ? 'edit'
    : /zip|package/.test(tool) ? 'package'
      : /^(?:read|list|search|find|grep|get|inspect)/.test(tool) ? 'read'
        : /command|terminal|shell|^run/.test(tool) ? 'run'
          : /browser|test/.test(tool) ? 'test' : 'other';

/**
 * Puts each artifact below the reply of the task that made it. Appending them all to the end made an
 * old ZIP look like the result of whatever was asked last.
 */
export function restoreTimeline(messages: StoredMessage[], artifacts: ArtifactItem[]): ChatItem[] {
  const after = new Map<number, ArtifactItem[]>();
  for (const art of [...artifacts].sort((a, b) => a.createdAt.localeCompare(b.createdAt))) {
    let index = art.taskExecutionId ? messages.findIndex((m) => m.role === 'assistant' && m.taskExecutionId === art.taskExecutionId) : -1;
    if (index < 0) {
      // Older artifacts have no task: they belong to the turn during which they were created.
      const next = messages.findIndex((m) => m.role === 'user' && m.timestamp > art.createdAt);
      index = next < 0 ? messages.length - 1 : next - 1;
    }
    after.set(index, [...(after.get(index) ?? []), art]);
  }
  const card = (artifact: ArtifactItem): ChatItem => ({ role: 'artifact', content: '', artifact });
  const items = (after.get(-1) ?? []).map(card);
  messages.forEach((m, i) => {
    if (m.role === 'tool' && m.content) {
      const [first, ...rest] = m.content.split('\n');
      const failed = /^(?:✗|error\b|failed\b)/i.test(first);
      items.push({
        id: m.id, role: 'tool', content: first, toolName: m.name,
        step: { kind: kindOf(m.name), target: first.match(/[\w./-]+\.\w{1,6}\b/)?.[0], state: failed ? 'failed' : 'done', detail: rest.join('\n') || undefined },
      });
    } else if (m.content || m.role === 'user') {
      items.push({ id: m.id, role: m.role === 'user' ? 'user' : 'assistant', content: m.content ?? '', taskStatus: m.taskStatus, ...(m.pictures?.length ? { pictures: m.pictures } : {}) });
    }
    items.push(...(after.get(i) ?? []).map(card));
  });
  return items;
}

const isStep = (m: ChatItem) => m.role === 'tool';

/** Splits a conversation into turns. Each one after the first starts with the user's message. */
function toTurns(items: ChatItem[]): ChatItem[][] {
  const turns: ChatItem[][] = [[]];
  for (const m of items) {
    if (m.role === 'user') turns.push([]);
    turns[turns.length - 1].push(m);
  }
  return turns;
}

/** The server stores replies, not every step, so the steps seen in this window are kept when a finished task is reloaded. */
export function keepSteps(restored: ChatItem[], live: ChatItem[], seconds?: number): ChatItem[] {
  const seen = toTurns(live);
  const turns = toTurns(restored);
  return turns.flatMap((turn, i) => {
    // The message just sent has no id in the window yet.
    const latest = i === turns.length - 1;
    const match = seen.find((t) => t[0]?.role === 'user' && t[0].id !== undefined && t[0].id === turn[0]?.id)
      ?? (latest && seen[seen.length - 1][0]?.content === turn[0]?.content ? seen[seen.length - 1] : undefined);
    if (turn[0]?.role !== 'user' || !match) return turn;
    const steps = match.filter(isStep).map((m) => (m.step?.state === 'running' ? { ...m, step: { ...m.step, state: 'done' as const } } : m));
    const time = latest ? seconds : match.findLast((m) => m.role === 'assistant')?.seconds;
    const rest = turn.slice(1).filter((m) => !isStep(m));
    const reply = rest.map((m) => m.role).lastIndexOf('assistant');
    return [turn[0], ...(steps.length > 0 ? steps : turn.filter(isStep)), ...rest.map((m, n) => (n === reply && time !== undefined ? { ...m, seconds: time } : m))];
  });
}

export type Block = { type: 'item'; item: ChatItem; index: number } | { type: 'steps'; items: ChatItem[]; index: number };

/** Consecutive steps become one block, which the window shows as a single line. */
export function toBlocks(items: ChatItem[]): Block[] {
  const blocks: Block[] = [];
  items.forEach((item, index) => {
    const last = blocks[blocks.length - 1];
    if (item.role !== 'tool') blocks.push({ type: 'item', item, index });
    else if (last?.type === 'steps') last.items.push(item);
    else blocks.push({ type: 'steps', items: [item], index });
  });
  return blocks;
}

export function summariseSteps(items: ChatItem[]): string {
  // A denied or failed write changed nothing. A command or a test did run, whatever its result.
  const of = (kind: StepKind) => items.filter((m) => m.step?.kind === kind && (m.step.state !== 'failed' || kind === 'run' || kind === 'test'));
  const files = (kind: StepKind) => new Set(of(kind).map((m) => m.step?.target ?? m.content)).size;
  const n = (count: number, one: string, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;
  const times = (count: number) => (count === 1 ? 'once' : count === 2 ? 'twice' : `${count} times`);
  const parts = [
    files('edit') > 0 && `edited ${n(files('edit'), 'file')}`,
    files('read') > 0 && `read ${n(files('read'), 'item')}`,
    of('run').length > 0 && `ran ${n(of('run').length, 'command')}`,
    of('test').length > 0 && `tested ${times(of('test').length)}`,
    of('fix').length > 0 && `made ${n(of('fix').length, 'correction')}`,
    of('package').length > 0 && 'packaged the download',
  ].filter((p): p is string => Boolean(p));
  const text = parts.length > 0 ? parts.join(', ') : n(items.length, 'step');
  return text[0].toUpperCase() + text.slice(1);
}

interface AgentEvent {
  type: string;
  payload?: any;
}

const isDraftReply = (m: ChatItem | undefined) => m?.role === 'assistant' && !m.id;
/** Status messages that are steps in their own right. The others only describe what a tool line will show. */
const STATUS_STEPS: Record<string, StepKind> = { testing: 'test', correcting: 'fix', planning: 'other' };

/** Applies one server event to the visible conversation. */
export function applyEvent(items: ChatItem[], ev: AgentEvent): ChatItem[] {
  const last = items[items.length - 1];
  const withoutEmpty = isDraftReply(last) && !last!.content.trim() ? items.slice(0, -1) : items;
  const replaceLast = (change: Partial<ChatItem>): ChatItem[] => [...items.slice(0, -1), { ...last!, ...change }];
  switch (ev.type) {
    case 'token': {
      const text = String(ev.payload?.text ?? '');
      return isDraftReply(last) ? replaceLast({ content: last!.content + text }) : [...items, { role: 'assistant', content: text }];
    }
    case 'assistant_clean':
      return isDraftReply(last) ? replaceLast({ content: String(ev.payload?.text ?? '').trim() }) : items;
    case 'status': {
      const kind = STATUS_STEPS[ev.payload?.phase];
      if (!kind || !ev.payload.message) return items;
      return [...withoutEmpty, { role: 'tool', content: String(ev.payload.message), step: { kind, state: 'done' } }];
    }
    case 'tool_start': {
      const { id, name, label, arguments: args } = ev.payload;
      const target = args?.path ?? args?.command;
      return [...withoutEmpty, { role: 'tool', toolName: name, content: label || `Running ${name}`, step: { kind: kindOf(name), target: target && String(target), callId: id, state: 'running' } }];
    }
    case 'tool_result': {
      const { id, name, result } = ev.payload;
      const detail = String((result.ok ? result.output : result.error) ?? '').slice(0, 2000);
      const state = result.ok ? ('done' as const) : ('failed' as const);
      const index = items.findLastIndex((m) => m.step?.state === 'running' && (id ? m.step.callId === id : m.toolName === name));
      if (index >= 0) return items.map((m, i) => (i === index ? { ...m, step: { ...m.step!, state, detail } } : m));
      return [...withoutEmpty, { role: 'tool', toolName: name, content: name, step: { kind: kindOf(name), state, detail } }];
    }
    case 'artifact':
      return [...withoutEmpty, { role: 'artifact', content: '', artifact: ev.payload }];
    case 'complete': {
      const index = items.map((m) => m.role).lastIndexOf('assistant');
      if (index < 0) return items;
      return items.map((m, i) => (i === index ? { ...m, content: m.content || String(ev.payload?.reply ?? ''), taskStatus: ev.payload?.taskStatus } : m));
    }
    case 'error':
      return [...withoutEmpty, { role: 'assistant', content: String(ev.payload?.message ?? 'Unknown error'), isError: true }];
    default:
      return items;
  }
}
