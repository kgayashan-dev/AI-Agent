import { ProjectSpecification } from '../types.js';
import { Defect } from './site/checks.js';

export type DeliverableKind = 'html' | 'css' | 'js' | 'svg' | 'other';

export interface DeliverableTask {
  id: string;
  filePath: string;
  kind: DeliverableKind;
  priority: number;
  objective: string;
  dependencies: string[];
  status: 'pending' | 'running' | 'completed' | 'failed';
  attempts: number;
  acceptanceCriteria: string;
  /** Problems the next attempt has to solve. */
  defects: string[];
  verificationResult?: string;
}

const KIND: Record<DeliverableKind, { priority: number; criteria: string }> = {
  html: { priority: 100, criteria: 'Complete HTML document with real content; every local reference resolves.' },
  css: { priority: 90, criteria: 'Responsive stylesheet covering the classes the pages use.' },
  js: { priority: 80, criteria: 'Valid script implementing every required behaviour of these pages.' },
  svg: { priority: 70, criteria: 'Valid offline SVG image.' },
  other: { priority: 50, criteria: 'Complete file without placeholders.' },
};

export function deliverableKind(file: string): DeliverableKind {
  if (/\.html?$/i.test(file)) return 'html';
  if (/\.css$/i.test(file)) return 'css';
  if (/\.js$/i.test(file)) return 'js';
  if (/\.svg$/i.test(file)) return 'svg';
  return 'other';
}

/**
 * Decides what is generated next. The model is never asked which files are still missing; it only
 * ever receives one file to write. Attempts are bounded per file for the lifetime of the task.
 */
export class DeliverableScheduler {
  private readonly tasks: DeliverableTask[];

  constructor(requiredFiles: string[], objective: string, private readonly maxAttempts = 3) {
    const unique = Array.from(new Set(requiredFiles));
    const pages = unique.filter((f) => deliverableKind(f) === 'html');
    const home = pages.find((p) => /(^|\/)index\.html?$/i.test(p)) ?? pages[0];
    this.tasks = unique
      .map((filePath, i): DeliverableTask => {
        const kind = deliverableKind(filePath);
        return {
          id: `deliv_${i + 1}`,
          filePath,
          kind,
          priority: KIND[kind].priority + (filePath === home ? 5 : 0),
          objective: `Generate ${filePath} for: ${objective}`,
          // Inner pages reuse the home page's shell; styles and scripts are written against all pages.
          dependencies: kind === 'html' ? (filePath === home ? [] : [home]) : kind === 'css' || kind === 'js' ? pages : [],
          status: 'pending',
          attempts: 0,
          acceptanceCriteria: KIND[kind].criteria,
          defects: [],
        };
      })
      .sort((a, b) => b.priority - a.priority);
  }

  syncCompletedFiles(files: string[]): void {
    const have = new Set(files.map((f) => f.toLowerCase()));
    for (const t of this.tasks) {
      const name = t.filePath.toLowerCase();
      if (have.has(name) || [...have].some((f) => f.endsWith(`/${name}`))) t.status = 'completed';
    }
  }

  getNextPendingTask(): DeliverableTask | undefined {
    return this.tasks.find((t) => t.status === 'pending' && t.dependencies.every((d) => this.get(d)?.status !== 'pending' && this.get(d)?.status !== 'running'));
  }

  get(file: string): DeliverableTask | undefined {
    return this.tasks.find((t) => t.filePath === file);
  }

  getAllTasks(): DeliverableTask[] {
    return [...this.tasks];
  }

  /** Queues files whose defects are new or still fixable. Returns the files actually queued. */
  requeue(defects: Defect[]): string[] {
    const queued: string[] = [];
    for (const task of this.tasks) {
      const own = defects.filter((d) => d.file === task.filePath).map((d) => d.message);
      if (own.length === 0) continue;
      if (task.attempts >= this.maxAttempts) {
        task.status = 'failed';
        task.verificationResult = own.join('; ');
        continue;
      }
      task.status = 'pending';
      task.defects = Array.from(new Set(own));
      queued.push(task.filePath);
    }
    return queued;
  }

  progress(): { done: number; total: number } {
    return { done: this.tasks.filter((t) => t.status === 'completed').length, total: this.tasks.length };
  }
}

export interface ExtractedCode {
  code: string;
  /** The text stops before the code does, so it must not be written to disk. */
  incomplete: boolean;
}

const LANGUAGE: Record<string, RegExp> = {
  '.html': /^html?$/i,
  '.css': /^css$/i,
  '.js': /^(?:js|javascript|mjs)$/i,
};

/** Takes the file's code out of a model reply, whether or not it was fenced or finished. */
export function extractCode(text: string, ext: string, truncated = false): ExtractedCode {
  const reply = text.replace(/<think>[\s\S]*?<\/think>/gi, '').trim();
  const fences = Array.from(reply.matchAll(/^[ \t]*```([\w+-]*)[^\n]*\n([\s\S]*?)(?:^[ \t]*```[ \t]*$|$(?![\s\S]))/gm)).map((m) => ({
    lang: m[1],
    code: m[2],
    closed: /```[ \t]*$/.test(m[0].trimEnd()),
  }));
  if (fences.length > 0) {
    const typed = fences.filter((f) => LANGUAGE[ext]?.test(f.lang));
    const best = (typed.length > 0 ? typed : fences).reduce((a, b) => (b.code.length > a.code.length ? b : a));
    return { code: best.code.trim(), incomplete: truncated && !best.closed };
  }
  let code = reply;
  if (ext === '.html') {
    const start = code.search(/<!doctype|<html|<main|<section|<div/i);
    if (start > 0) code = code.slice(start);
    const end = code.search(/<\/html>/i);
    if (end >= 0) code = code.slice(0, end + 7);
  }
  return { code: code.trim(), incomplete: truncated };
}

export function extractRawCodeFromResponse(text: string, expectedExt: string): string {
  return extractCode(text, expectedExt).code;
}

export function schedulerFor(spec: ProjectSpecification): DeliverableScheduler {
  return new DeliverableScheduler(spec.requiredFiles, spec.objective);
}
