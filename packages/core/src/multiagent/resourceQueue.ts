import os from 'node:os';

export interface ResourceSnapshot {
  totalRamGB: number;
  freeRamGB: number;
  cpuLoad1m: number;
  activeInferences: number;
  queuedInferences: number;
  maxConcurrentInferences: number;
}

interface Waiter {
  agentId: string;
  priority: number;
  resolve: () => void;
  reject: (err: Error) => void;
}

export class ResourceInferenceQueue {
  private active = new Set<string>();
  private waiters: Waiter[] = [];
  private maxConcurrent: number;

  constructor(maxConcurrent = 1) {
    this.maxConcurrent = Math.max(1, maxConcurrent);
  }

  setMaxConcurrent(n: number): void {
    this.maxConcurrent = Math.max(1, n);
    this.drain();
  }

  getSnapshot(): ResourceSnapshot {
    return {
      totalRamGB: Math.round((os.totalmem() / 1024 ** 3) * 10) / 10,
      freeRamGB: Math.round((os.freemem() / 1024 ** 3) * 10) / 10,
      cpuLoad1m: Math.round(os.loadavg()[0] * 100) / 100,
      activeInferences: this.active.size,
      queuedInferences: this.waiters.length,
      maxConcurrentInferences: this.maxConcurrent,
    };
  }

  async acquire(agentId: string, priority = 0, signal?: AbortSignal): Promise<void> {
    if (signal?.aborted) throw new Error(`Inference acquisition aborted for ${agentId}`);
    if (this.active.size < this.maxConcurrent) {
      this.active.add(agentId);
      return;
    }

    await new Promise<void>((resolve, reject) => {
      const onAbort = () => {
        this.waiters = this.waiters.filter((w) => w.agentId !== agentId);
        reject(new Error(`Inference wait cancelled for ${agentId}`));
      };
      signal?.addEventListener('abort', onAbort, { once: true });
      this.waiters.push({
        agentId,
        priority,
        resolve: () => {
          signal?.removeEventListener('abort', onAbort);
          resolve();
        },
        reject: (err) => {
          signal?.removeEventListener('abort', onAbort);
          reject(err);
        },
      });
      this.waiters.sort((a, b) => b.priority - a.priority);
    });
  }

  release(agentId: string): void {
    this.active.delete(agentId);
    this.drain();
  }

  private drain(): void {
    while (this.active.size < this.maxConcurrent && this.waiters.length > 0) {
      const next = this.waiters.shift()!;
      this.active.add(next.agentId);
      next.resolve();
    }
  }
}
