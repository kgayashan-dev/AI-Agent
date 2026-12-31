import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { ProjectRecord, ProjectSpecification, TaskRecord } from '../types.js';
import { createIsolatedProject, ensureWorkspaceLayout, isNexoraOwnRepo } from '../artifacts/workspace.js';
import type { SessionState } from '../memory/store.js';

/**
 * Durable record of every generated project: specification, task history, files and artifacts.
 * It outlives conversations, so a project can be reopened and changed from a new chat.
 */
export class ProjectRegistry {
  constructor(private readonly outputRootDir: string) {}

  private file(projectId: string): string {
    return path.join(path.resolve(this.outputRootDir), 'Project-Metadata', `${path.basename(projectId)}.json`);
  }

  async load(projectId: string): Promise<ProjectRecord | null> {
    try {
      return JSON.parse(await fs.readFile(this.file(projectId), 'utf-8')) as ProjectRecord;
    } catch {
      return null;
    }
  }

  private pending: Promise<void> = Promise.resolve();

  /** Saves run one after another, so an earlier state can never overwrite a later one. */
  save(record: ProjectRecord): Promise<void> {
    record.updatedAt = new Date().toISOString();
    const body = JSON.stringify(record, null, 2);
    const target = this.file(record.projectId);
    const write = async () => {
      await ensureWorkspaceLayout(this.outputRootDir);
      const temp = `${target}.${crypto.randomUUID().slice(0, 8)}.tmp`;
      await fs.writeFile(temp, body, 'utf-8');
      await fs.rename(temp, target);
    };
    const result = this.pending.then(write);
    this.pending = result.catch(() => {});
    return result;
  }

  async findByDirectory(dir: string): Promise<ProjectRecord | null> {
    const metaDir = path.join(path.resolve(this.outputRootDir), 'Project-Metadata');
    const real = await fs.realpath(dir).catch(() => path.resolve(dir));
    for (const f of await fs.readdir(metaDir).catch(() => [] as string[])) {
      if (!f.endsWith('.json')) continue;
      const rec = await this.load(f.slice(0, -5));
      if (rec && (await fs.realpath(rec.projectDir).catch(() => path.resolve(rec.projectDir))) === real) return rec;
    }
    return null;
  }

  async create(spec: ProjectSpecification, conversationId: string): Promise<ProjectRecord> {
    const label = [spec.projectName, spec.purpose, spec.kind === 'website' ? 'website' : ''].filter(Boolean).join(' ');
    const base = await createIsolatedProject(this.outputRootDir, spec.projectName || spec.purpose ? label : spec.objective);
    const record: ProjectRecord = { ...base, objective: spec.objective, conversationIds: [conversationId], spec: { ...spec, projectId: base.projectId, conversationId }, tasks: [], fileManifest: [] };
    await this.save(record);
    return record;
  }

  async recordTask(record: ProjectRecord, task: TaskRecord): Promise<void> {
    const tasks = record.tasks ?? [];
    const i = tasks.findIndex((t) => t.taskExecutionId === task.taskExecutionId);
    if (i >= 0) tasks[i] = task;
    else tasks.push(task);
    record.tasks = tasks.slice(-50);
    await this.save(record);
  }
}

/** Points a conversation at a project. The session keeps a copy so the UI can show it at once. */
export function attachProject(session: SessionState, record: ProjectRecord): void {
  session.activeProjectId = record.projectId;
  session.activeProjectRoot = record.projectDir;
  session.activeProjectSlug = record.slug;
  session.projectSpec = record.spec;
  if (!record.conversationIds?.includes(session.id)) record.conversationIds = [...(record.conversationIds ?? []), session.id];
}

/**
 * Resolves the project a conversation works on: the one it already owns, or the generated project
 * whose folder the user opened. A project deleted from disk is not silently recreated.
 */
export async function resolveActiveProject(
  session: SessionState,
  registry: ProjectRegistry,
): Promise<{ record: ProjectRecord | null; openRepository: boolean; ownRepository: boolean }> {
  const ownRepository = await isNexoraOwnRepo(session.workspaceRoot);
  const exists = async (dir?: string) => Boolean(dir && (await fs.stat(dir).catch(() => null))?.isDirectory());
  if (session.activeProjectId && (await exists(session.activeProjectRoot))) {
    const stored = await registry.load(session.activeProjectId);
    const record: ProjectRecord = stored ?? {
      projectId: session.activeProjectId,
      slug: session.activeProjectSlug ?? path.basename(session.activeProjectRoot!),
      projectDir: session.activeProjectRoot!,
      exportsDir: path.join(session.activeProjectRoot!, '.nexora-exports'),
      createdAt: session.createdAt,
      objective: session.projectSpec?.objective ?? session.title,
    };
    record.spec ??= session.projectSpec;
    return { record, openRepository: false, ownRepository };
  }
  if (session.activeProjectId) {
    session.activeProjectId = undefined;
    session.activeProjectRoot = undefined;
    session.activeProjectSlug = undefined;
    session.projectSpec = undefined;
  }
  const opened = await registry.findByDirectory(session.workspaceRoot);
  if (opened) return { record: opened, openRepository: false, ownRepository };
  return { record: null, openRepository: !ownRepository, ownRepository };
}
