import path from 'node:path';
import { AgentExecutionStatus, DagTaskNode } from '../types.js';

export class DagScheduler {
  private nodes = new Map<string, DagTaskNode>();
  private status = new Map<string, AgentExecutionStatus>();

  constructor(tasks: DagTaskNode[]) {
    for (const t of tasks) {
      if (this.nodes.has(t.id)) {
        throw new Error(`Duplicate DAG task ID: ${t.id}`);
      }
      this.nodes.set(t.id, t);
      this.status.set(t.id, 'queued');
    }
    this.validateAcyclic();
  }

  private validateAcyclic(): void {
    const visiting = new Set<string>();
    const visited = new Set<string>();

    const dfs = (id: string) => {
      if (visiting.has(id)) {
        throw new Error(`Circular dependency detected in task DAG involving "${id}"`);
      }
      if (visited.has(id)) return;
      visiting.add(id);
      const node = this.nodes.get(id);
      if (!node) throw new Error(`Unknown DAG task "${id}"`);
      for (const dep of node.dependencies) {
        if (!this.nodes.has(dep)) {
          throw new Error(`Task "${id}" depends on unknown task "${dep}"`);
        }
        dfs(dep);
      }
      visiting.delete(id);
      visited.add(id);
    };

    for (const id of this.nodes.keys()) {
      dfs(id);
    }
  }

  getReadyTasks(): DagTaskNode[] {
    const ready: DagTaskNode[] = [];
    for (const [id, node] of this.nodes.entries()) {
      if (this.status.get(id) !== 'queued') continue;
      const depsDone = node.dependencies.every((d) => this.status.get(d) === 'completed');
      if (depsDone) ready.push(node);
    }
    return ready.sort((a, b) => (b.priority ?? 0) - (a.priority ?? 0));
  }

  markStatus(id: string, next: AgentExecutionStatus): void {
    if (this.nodes.has(id)) this.status.set(id, next);
  }

  getStatus(id: string): AgentExecutionStatus | undefined {
    return this.status.get(id);
  }

  hasPendingOrRunning(): boolean {
    for (const s of this.status.values()) {
      if (s === 'queued' || s === 'running' || s === 'waiting') return true;
    }
    return false;
  }

  getProgress(): { completed: number; total: number; failed: number } {
    let completed = 0;
    let failed = 0;
    for (const s of this.status.values()) {
      if (s === 'completed') completed++;
      if (s === 'failed' || s === 'cancelled') failed++;
    }
    return { completed, total: this.nodes.size, failed };
  }
}

export class FileOwnershipManager {
  // Maps normalized relative path/prefix -> owner agentId
  private claims = new Map<string, string>();
  private modifiedBy = new Map<string, Set<string>>();

  claimScope(agentId: string, ownedPaths: string[]): { ok: boolean; conflict?: string } {
    const normalized = ownedPaths.map((p) => p.replace(/\\/g, '/').replace(/^\.\//, '').replace(/\/$/, ''));
    for (const p of normalized) {
      for (const [claimedPath, owner] of this.claims.entries()) {
        if (owner === agentId) continue;
        if (
          p === claimedPath ||
          p === '.' ||
          claimedPath === '.' ||
          p.startsWith(claimedPath + '/') ||
          claimedPath.startsWith(p + '/')
        ) {
          return {
            ok: false,
            conflict: `Path "${p}" conflicts with scope "${claimedPath}" owned by ${owner}`,
          };
        }
      }
    }
    for (const p of normalized) {
      this.claims.set(p, agentId);
    }
    return { ok: true };
  }

  canWrite(agentId: string, relPath: string, ownedPaths: string[]): { allowed: boolean; reason?: string } {
    if (ownedPaths.length === 0) return { allowed: true };
    const norm = relPath.replace(/\\/g, '/').replace(/^\.\//, '');
    const inOwnScope = ownedPaths.some((scope) => {
      const s = scope.replace(/\\/g, '/').replace(/^\.\//, '').replace(/\/$/, '');
      return s === '.' || norm === s || norm.startsWith(s + '/');
    });
    if (!inOwnScope) {
      return {
        allowed: false,
        reason: `Agent ${agentId} cannot modify "${norm}" outside its owned scope [${ownedPaths.join(', ')}]`,
      };
    }
    const existingOwner = this.claims.get(norm);
    if (existingOwner && existingOwner !== agentId) {
      return {
        allowed: false,
        reason: `File "${norm}" is currently owned by ${existingOwner}`,
      };
    }
    return { allowed: true };
  }

  recordModification(agentId: string, relPath: string): void {
    const norm = path.normalize(relPath).replace(/\\/g, '/');
    if (!this.modifiedBy.has(agentId)) this.modifiedBy.set(agentId, new Set());
    this.modifiedBy.get(agentId)!.add(norm);
  }

  releaseAgent(agentId: string): void {
    for (const [p, owner] of this.claims.entries()) {
      if (owner === agentId) this.claims.delete(p);
    }
  }

  getModifiedFiles(agentId: string): string[] {
    return Array.from(this.modifiedBy.get(agentId) || []);
  }
}
