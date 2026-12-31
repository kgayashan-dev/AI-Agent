import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import {
  ApprovalDecision,
  ApprovalRequest,
  AuditLogEntry,
  OperatingMode,
  PermissionProfile,
} from '../types.js';

export class PermissionManager {
  private sessionApprovals = new Set<string>();
  private rememberedApprovals = new Set<string>();
  private auditLog: AuditLogEntry[] = [];
  private auditFilePath: string;
  private rulesFilePath: string;

  constructor(dataDir: string) {
    this.auditFilePath = path.join(dataDir, 'permission-audit.jsonl');
    this.rulesFilePath = path.join(dataDir, 'permission-rules.json');
  }

  async init(): Promise<void> {
    await fs.mkdir(path.dirname(this.auditFilePath), { recursive: true });
    try {
      const raw = await fs.readFile(this.rulesFilePath, 'utf-8');
      const parsed = JSON.parse(raw) as { remembered?: string[] };
      for (const item of parsed.remembered || []) {
        this.rememberedApprovals.add(item);
      }
    } catch {
      // no saved rules yet
    }
  }

  private makeKey(toolName: string, action: string): string {
    return `${toolName}::${action}`;
  }

  isRemembered(toolName: string, action: string): boolean {
    const exact = this.makeKey(toolName, action);
    if (this.sessionApprovals.has(exact) || this.rememberedApprovals.has(exact)) return true;
    // "npm test" also covers "npm test -- --watch=false", never "npm test && something else".
    for (const pattern of [...this.sessionApprovals, ...this.rememberedApprovals]) {
      if (exact.startsWith(pattern + ' ') && !/[;&|`$<>\n\\]/.test(exact.slice(pattern.length))) return true;
    }
    return false;
  }

  async recordDecision(
    sessionId: string,
    req: ApprovalRequest,
    decision: ApprovalDecision,
  ): Promise<void> {
    const key = decision.rememberPattern
      ? this.makeKey(req.toolName, decision.rememberPattern)
      : this.makeKey(req.toolName, req.commandOrAction);

    if (decision.scope === 'allow_session') {
      this.sessionApprovals.add(key);
    } else if (decision.scope === 'allow_remember') {
      this.rememberedApprovals.add(key);
      await this.saveRememberedRules();
    }

    await this.appendAudit({
      id: crypto.randomUUID(),
      timestamp: new Date().toISOString(),
      sessionId,
      toolName: req.toolName,
      action: req.commandOrAction,
      affectedPaths: req.affectedPaths,
      decision: decision.scope,
      decidedBy: decision.decidedBy,
      reason: decision.reason || req.reason,
    });
  }

  async logAutoDecision(
    sessionId: string,
    toolName: string,
    action: string,
    affectedPaths: string[],
    decision: 'auto_allowed' | 'blocked_by_sandbox',
    reason: string,
  ): Promise<void> {
    await this.appendAudit({
      id: crypto.randomUUID(),
      timestamp: new Date().toISOString(),
      sessionId,
      toolName,
      action,
      affectedPaths,
      decision,
      decidedBy: decision === 'blocked_by_sandbox' ? 'sandbox' : 'policy',
      reason,
    });
  }

  async revokeAll(): Promise<void> {
    this.sessionApprovals.clear();
    this.rememberedApprovals.clear();
    await this.saveRememberedRules();
  }

  async revokePattern(pattern: string): Promise<void> {
    this.sessionApprovals.delete(pattern);
    this.rememberedApprovals.delete(pattern);
    await this.saveRememberedRules();
  }

  listRemembered(): string[] {
    return Array.from(this.rememberedApprovals);
  }

  async queryAuditLog(filter?: { toolName?: string; search?: string; limit?: number }): Promise<AuditLogEntry[]> {
    let entries = this.auditLog;
    if (entries.length === 0) {
      try {
        const raw = await fs.readFile(this.auditFilePath, 'utf-8');
        entries = raw
          .split('\n')
          .filter(Boolean)
          .map((line) => JSON.parse(line) as AuditLogEntry);
        this.auditLog = entries;
      } catch {
        entries = [];
      }
    }

    let result = entries;
    if (filter?.toolName) {
      result = result.filter((e) => e.toolName === filter.toolName);
    }
    if (filter?.search) {
      const q = filter.search.toLowerCase();
      result = result.filter(
        (e) =>
          e.action.toLowerCase().includes(q) ||
          e.reason.toLowerCase().includes(q) ||
          e.affectedPaths.some((p) => p.toLowerCase().includes(q)),
      );
    }
    const limit = filter?.limit ?? 100;
    return result.slice(-limit).reverse();
  }

  shouldAutoAllow(
    mode: OperatingMode,
    profile: PermissionProfile,
    mutating: boolean,
    insideWorkspace: boolean,
    networkAccess: boolean,
  ): boolean {
    if (mode === 'ask' || mode === 'plan' || mode === 'review') {
      return !mutating && insideWorkspace && !networkAccess;
    }
    if (profile === 'read-only') {
      return !mutating && insideWorkspace && !networkAccess;
    }
    if (profile === 'workspace-rw') {
      return insideWorkspace && !networkAccess;
    }
    if (profile === 'workspace-rw-network') {
      return insideWorkspace;
    }
    return false;
  }

  private async appendAudit(entry: AuditLogEntry): Promise<void> {
    this.auditLog.push(entry);
    await fs.mkdir(path.dirname(this.auditFilePath), { recursive: true });
    await fs.appendFile(this.auditFilePath, JSON.stringify(entry) + '\n', 'utf-8');
  }

  private async saveRememberedRules(): Promise<void> {
    await fs.mkdir(path.dirname(this.rulesFilePath), { recursive: true });
    await fs.writeFile(
      this.rulesFilePath,
      JSON.stringify({ remembered: Array.from(this.rememberedApprovals) }, null, 2),
      'utf-8',
    );
  }
}
