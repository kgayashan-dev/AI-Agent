import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { ChatMessage, Checkpoint, FileDiff, OperatingMode, ProjectSpecification, TaskPlan } from '../types.js';

export interface SessionState {
  id: string;
  title: string;
  workspaceRoot: string;
  createdAt: string;
  updatedAt: string;
  pinned?: boolean;
  archived?: boolean;
  model?: string;
  mode?: OperatingMode;
  messages: ChatMessage[];
  diffs?: FileDiff[];
  artifactIds?: string[];
  compactedSummary?: string;
  activePlan?: TaskPlan;
  activeProjectId?: string;
  activeProjectRoot?: string;
  activeProjectSlug?: string;
  projectSpec?: ProjectSpecification;
  architectureDecisions: string[];
  completedWork: string[];
  outstandingTasks: string[];
}

export interface SessionSummary {
  id: string;
  title: string;
  workspaceRoot: string;
  createdAt: string;
  updatedAt: string;
  pinned: boolean;
  archived: boolean;
  model?: string;
  mode?: OperatingMode;
  messageCount: number;
}

export function generateConversationTitle(prompt: string): string {
  const cleaned = prompt.replace(/\s+/g, ' ').trim();
  if (!cleaned) return 'New Chat';
  if (cleaned.length <= 44) return cleaned;
  const cut = cleaned.slice(0, 44);
  const lastSpace = cut.lastIndexOf(' ');
  return (lastSpace > 20 ? cut.slice(0, lastSpace) : cut) + '…';
}

export class MemoryStore {
  private sessionsDir: string;
  private checkpointsDir: string;

  constructor(dataDir: string) {
    this.sessionsDir = path.join(dataDir, 'sessions');
    this.checkpointsDir = path.join(dataDir, 'checkpoints');
  }

  async init(): Promise<void> {
    await fs.mkdir(this.sessionsDir, { recursive: true });
    await fs.mkdir(this.checkpointsDir, { recursive: true });
  }

  async loadAgentsMd(workspaceRoot: string): Promise<string | null> {
    const candidates = ['AGENTS.md', 'NEXORA.md', '.nexora/instructions.md'];
    for (const rel of candidates) {
      try {
        const content = await fs.readFile(path.join(workspaceRoot, rel), 'utf-8');
        if (content.trim()) return content;
      } catch {
        // continue
      }
    }
    return null;
  }

  async createSession(
    workspaceRoot: string,
    title = 'New Chat',
    options?: { model?: string; mode?: OperatingMode },
  ): Promise<SessionState> {
    await this.init();
    const now = new Date().toISOString();
    const session: SessionState = {
      id: crypto.randomUUID(),
      title,
      workspaceRoot,
      createdAt: now,
      updatedAt: now,
      pinned: false,
      archived: false,
      model: options?.model,
      mode: options?.mode,
      messages: [],
      diffs: [],
      artifactIds: [],
      architectureDecisions: [],
      completedWork: [],
      outstandingTasks: [],
    };
    await this.saveSession(session);
    return session;
  }

  async updateSessionMetadata(
    sessionId: string,
    patch: Partial<Pick<SessionState, 'title' | 'pinned' | 'archived' | 'model' | 'mode'>>,
  ): Promise<SessionState | null> {
    const session = await this.getSession(sessionId);
    if (!session) return null;
    if (patch.title !== undefined) session.title = patch.title.trim() || session.title;
    if (patch.pinned !== undefined) session.pinned = patch.pinned;
    if (patch.archived !== undefined) session.archived = patch.archived;
    if (patch.model !== undefined) session.model = patch.model;
    if (patch.mode !== undefined) session.mode = patch.mode;
    await this.saveSession(session);
    return session;
  }

  async saveSession(session: SessionState): Promise<void> {
    await this.init();
    session.updatedAt = new Date().toISOString();
    for (const m of session.messages) {
      if (!m.id) m.id = `msg_${crypto.randomUUID()}`;
    }
    // Written beside the target and renamed, so a crash cannot leave a half-written conversation.
    const target = path.join(this.sessionsDir, `${path.basename(session.id)}.json`);
    const temp = `${target}.${process.pid}.${crypto.randomUUID().slice(0, 8)}.tmp`;
    await fs.writeFile(temp, JSON.stringify(session, null, 2), 'utf-8');
    await fs.rename(temp, target);
  }

  async getSession(sessionId: string): Promise<SessionState | null> {
    try {
      const raw = await fs.readFile(path.join(this.sessionsDir, `${sessionId}.json`), 'utf-8');
      const s = JSON.parse(raw) as SessionState;
      let changed = false;
      for (const m of s.messages) {
        if (!m.id) {
          m.id = `msg_${crypto.randomUUID()}`;
          changed = true;
        }
      }
      if (changed) await this.saveSession(s);
      return s;
    } catch {
      return null;
    }
  }

  async listSessions(options?: {
    includeArchived?: boolean;
    search?: string;
  }): Promise<SessionSummary[]> {
    await this.init();
    const entries = await fs.readdir(this.sessionsDir);
    const list: SessionSummary[] = [];
    const q = options?.search?.trim().toLowerCase();

    for (const file of entries) {
      if (!file.endsWith('.json')) continue;
      try {
        const raw = await fs.readFile(path.join(this.sessionsDir, file), 'utf-8');
        const s = JSON.parse(raw) as SessionState;
        const archived = Boolean(s.archived);
        if (!options?.includeArchived && archived) continue;
        if (q) {
          const inTitle = s.title.toLowerCase().includes(q);
          const inMsgs = s.messages.some((m) => m.content.toLowerCase().includes(q));
          if (!inTitle && !inMsgs) continue;
        }
        list.push({
          id: s.id,
          title: s.title,
          workspaceRoot: s.workspaceRoot,
          createdAt: s.createdAt,
          updatedAt: s.updatedAt,
          pinned: Boolean(s.pinned),
          archived,
          model: s.model,
          mode: s.mode,
          messageCount: s.messages.length,
        });
      } catch {
        // skip corrupt file
      }
    }
    return list.sort((a, b) => {
      if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
      return b.updatedAt.localeCompare(a.updatedAt);
    });
  }

  async deleteSession(sessionId: string): Promise<boolean> {
    try {
      await fs.unlink(path.join(this.sessionsDir, `${sessionId}.json`));
      return true;
    } catch {
      return false;
    }
  }

  async editMessage(
    sessionId: string,
    messageId: string,
    newContent: string,
    truncateAfter = false,
  ): Promise<SessionState | null> {
    const session = await this.getSession(sessionId);
    if (!session) return null;
    const idx = session.messages.findIndex((m) => m.id === messageId);
    if (idx === -1) return null;
    session.messages[idx] = { ...session.messages[idx], content: newContent };
    if (truncateAfter) {
      session.messages = session.messages.slice(0, idx + 1);
    }
    await this.saveSession(session);
    return session;
  }

  async deleteMessage(
    sessionId: string,
    messageId: string,
    scope: 'only' | 'pair' | 'from_here' = 'only',
  ): Promise<SessionState | null> {
    const session = await this.getSession(sessionId);
    if (!session) return null;
    const idx = session.messages.findIndex((m) => m.id === messageId);
    if (idx === -1) return null;

    const target = session.messages[idx];

    if (scope === 'from_here') {
      session.messages = session.messages.slice(0, idx);
    } else if (scope === 'pair') {
      if (target.role === 'user') {
        let end = idx + 1;
        while (end < session.messages.length && session.messages[end].role !== 'user') {
          end++;
        }
        session.messages.splice(idx, end - idx);
      } else {
        // Assistant message: remove it and any immediately following tool results tied to its toolCalls
        const callIds = new Set((target.toolCalls || []).map((t) => t.id));
        session.messages = session.messages.filter(
          (m, i) => i !== idx && !(m.role === 'tool' && m.toolCallId && callIds.has(m.toolCallId)),
        );
      }
    } else {
      // 'only': remove target and any orphaned tool results if target had toolCalls
      const callIds = new Set((target.toolCalls || []).map((t) => t.id));
      session.messages = session.messages.filter(
        (m, i) => i !== idx && !(m.role === 'tool' && m.toolCallId && callIds.has(m.toolCallId)),
      );
    }

    await this.saveSession(session);
    return session;
  }

  async branchSession(sessionId: string, messageId: string): Promise<SessionState | null> {
    const orig = await this.getSession(sessionId);
    if (!orig) return null;
    const idx = orig.messages.findIndex((m) => m.id === messageId);
    if (idx === -1) return null;

    const now = new Date().toISOString();
    const branched: SessionState = {
      id: crypto.randomUUID(),
      title: `${orig.title} (Branch)`,
      workspaceRoot: orig.workspaceRoot,
      createdAt: now,
      updatedAt: now,
      pinned: false,
      archived: false,
      model: orig.model,
      mode: orig.mode,
      messages: orig.messages.slice(0, idx + 1).map((m) => ({
        ...m,
        id: `msg_${crypto.randomUUID()}`,
      })),
      diffs: [],
      artifactIds: [],
      compactedSummary: orig.compactedSummary,
      architectureDecisions: [...orig.architectureDecisions],
      completedWork: [],
      outstandingTasks: [],
    };

    await this.saveSession(branched);
    return branched;
  }

  /**
   * What the model sees of a conversation: recent messages in full, older ones as a short digest.
   * The stored conversation is never shortened.
   */
  contextWindow(session: SessionState, maxMessages = 24, maxChars = 24_000): { messages: ChatMessage[]; summary?: string } {
    const all = session.messages;
    let start = Math.max(0, all.length - maxMessages);
    let size = 0;
    for (let i = all.length - 1; i >= start; i--) {
      size += all[i].content.length;
      if (size > maxChars && i < all.length - 1) {
        start = i + 1;
        break;
      }
    }
    // A window must not open with a tool result whose call was cut off.
    while (start < all.length - 1 && all[start].role === 'tool') start++;
    const digest = all
      .slice(0, start)
      .filter((m) => m.role === 'user' || (m.role === 'assistant' && m.content.trim()))
      .slice(-15)
      .map((m) => `[${m.role}]: ${m.content.slice(0, 220).replace(/\n+/g, ' ')}`);
    const summary = [session.compactedSummary, ...digest].filter(Boolean).join('\n');
    return { messages: all.slice(start), summary: summary || undefined };
  }

  async createCheckpoint(
    sessionId: string,
    label: string,
    filePaths: string[],
  ): Promise<Checkpoint> {
    await this.init();
    const files: Checkpoint['files'] = [];
    for (const filePath of filePaths) {
      try {
        const content = await fs.readFile(filePath, 'utf-8');
        files.push({ path: filePath, existed: true, content });
      } catch {
        files.push({ path: filePath, existed: false, content: null });
      }
    }
    const checkpoint: Checkpoint = {
      id: crypto.randomUUID(),
      sessionId,
      timestamp: new Date().toISOString(),
      label,
      files,
    };
    await fs.writeFile(
      path.join(this.checkpointsDir, `${checkpoint.id}.json`),
      JSON.stringify(checkpoint, null, 2),
      'utf-8',
    );
    return checkpoint;
  }

  async restoreCheckpoint(checkpointId: string): Promise<string[]> {
    const raw = await fs.readFile(path.join(this.checkpointsDir, `${checkpointId}.json`), 'utf-8');
    const cp = JSON.parse(raw) as Checkpoint;
    const restored: string[] = [];
    for (const f of cp.files) {
      if (f.existed && f.content !== null) {
        await fs.mkdir(path.dirname(f.path), { recursive: true });
        await fs.writeFile(f.path, f.content, 'utf-8');
      } else {
        await fs.unlink(f.path).catch(() => {});
      }
      restored.push(f.path);
    }
    return restored;
  }

  async listCheckpoints(sessionId?: string): Promise<Checkpoint[]> {
    await this.init();
    const entries = await fs.readdir(this.checkpointsDir);
    const list: Checkpoint[] = [];
    for (const file of entries) {
      if (!file.endsWith('.json')) continue;
      try {
        const raw = await fs.readFile(path.join(this.checkpointsDir, file), 'utf-8');
        const cp = JSON.parse(raw) as Checkpoint;
        if (!sessionId || cp.sessionId === sessionId) list.push(cp);
      } catch {
        // skip
      }
    }
    return list.sort((a, b) => b.timestamp.localeCompare(a.timestamp));
  }
}
