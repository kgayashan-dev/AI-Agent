import type { ArtifactItem } from './components/ArtifactCard.js';

export type TaskStatus =
  | 'draft' | 'awaiting_clarification' | 'planned' | 'implementing' | 'testing' | 'correcting' | 'packaging'
  | 'completed' | 'incomplete' | 'failed' | 'cancelled';

export interface ChatItem {
  id?: string;
  role: 'user' | 'assistant' | 'tool' | 'artifact';
  content: string;
  toolName?: string;
  artifact?: ArtifactItem;
  taskStatus?: TaskStatus;
  isError?: boolean;
}

export interface StoredMessage {
  id: string;
  role: string;
  content?: string;
  name?: string;
  timestamp: string;
  taskExecutionId?: string;
  taskStatus?: TaskStatus;
}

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
    if (m.content || m.role === 'user') {
      items.push({ id: m.id, role: m.role === 'tool' || m.role === 'user' ? m.role : 'assistant', content: m.content ?? '', toolName: m.name, taskStatus: m.taskStatus });
    }
    items.push(...(after.get(i) ?? []).map(card));
  });
  return items;
}

interface AgentEvent {
  type: string;
  payload?: any;
}

const isDraftReply = (m: ChatItem | undefined) => m?.role === 'assistant' && !m.id;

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
    case 'tool_start':
      return [...withoutEmpty, { role: 'tool', toolName: ev.payload.name, content: ev.payload.label || `Running ${ev.payload.name}` }];
    case 'tool_result': {
      const { name, result } = ev.payload;
      const line = result.ok ? `✓ ${name}: ${String(result.output).slice(0, 400)}` : `✗ ${name}: ${result.error}`;
      return [...withoutEmpty, { role: 'tool', toolName: name, content: line }];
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
