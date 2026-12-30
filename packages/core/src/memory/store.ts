import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { ChatMessage, Checkpoint, FileDiff, OperatingMode, TaskPlan } from '../types.js';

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
    await fs.writeFile(
      path.join(this.sessionsDir, `${session.id}.json`),
      JSON.stringify(session, null, 2),
      'utf-8',
    );
  }

  async getSession(sessionId: string): Promise<SessionState | null> {
    try {
      const raw = await fs.readFile(path.join(this.sessionsDir, `${sessionId}.json`), 'utf-8');
      return JSON.parse(raw) as SessionState;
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

  /**
   * Compacts older conversation turns while preserving system instructions,
   * architectural decisions, and the most recent messages.
   */
  compactMessages(session: SessionState, maxMessages = 24): void {
    if (session.messages.length <= maxMessages) return;
    const head = session.messages.slice(0, session.messages.length - maxMessages);
    const tail = session.messages.slice(-maxMessages);
    const summaryLines = head
      .filter((m) => m.role === 'user' || (m.role === 'assistant' && m.content.trim()))
      .map((m) => `[${m.role}]: ${m.content.slice(0, 220).replace(/\n+/g, ' ')}`);

    session.compactedSummary = [
      session.compactedSummary || '',
      `--- Compacted ${head.length} earlier messages ---`,
      ...summaryLines.slice(-15),
    ]
      .filter(Boolean)
      .join('\n');

    session.messages = tail;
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
