import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';

export interface WorkspaceLayout {
  root: string;
  projectsDir: string;
  exportsDir: string;
  tempDir: string;
  metadataDir: string;
}

export interface IsolatedProject {
  projectId: string;
  slug: string;
  projectDir: string;
  exportsDir: string;
  createdAt: string;
  objective: string;
}

export async function ensureWorkspaceLayout(outputRootDir: string): Promise<WorkspaceLayout> {
  const root = path.resolve(outputRootDir);
  const projectsDir = path.join(root, 'Projects');
  const exportsDir = path.join(root, 'Exports');
  const tempDir = path.join(root, 'Temporary');
  const metadataDir = path.join(root, 'Project-Metadata');

  await Promise.all([
    fs.mkdir(projectsDir, { recursive: true }),
    fs.mkdir(exportsDir, { recursive: true }),
    fs.mkdir(tempDir, { recursive: true }),
    fs.mkdir(metadataDir, { recursive: true }),
  ]);

  return { root, projectsDir, exportsDir, tempDir, metadataDir };
}

export async function isNexoraOwnRepo(dirPath: string): Promise<boolean> {
  let current = path.resolve(dirPath);
  for (let i = 0; i < 8; i++) {
    try {
      const marker = path.join(current, 'packages', 'core', 'src', 'agent', 'orchestrator.ts');
      await fs.access(marker);
      return true;
    } catch {
      const parent = path.dirname(current);
      if (parent === current) break;
      current = parent;
    }
  }
  return false;
}

export function slugifyProjectName(prompt: string): string {
  const words = prompt
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, ' ')
    .trim()
    .split(/\s+/)
    .filter((w) => w.length >= 2 && !['create', 'build', 'make', 'with', 'and', 'the', 'for', 'using', 'into', 'file', 'files', 'downloadable', 'zip'].includes(w))
    .slice(0, 4);
  return words.join('-') || 'nexora-project';
}

export async function createIsolatedProject(
  outputRootDir: string,
  objective: string,
): Promise<IsolatedProject> {
  const layout = await ensureWorkspaceLayout(outputRootDir);
  const projectId = `proj_${crypto.randomUUID().slice(0, 8)}`;
  const slug = slugifyProjectName(objective);
  const dirName = `${slug}-${projectId.slice(5)}`;
  const projectDir = path.join(layout.projectsDir, dirName);
  await fs.mkdir(projectDir, { recursive: true });

  const meta: IsolatedProject = {
    projectId,
    slug: dirName,
    projectDir,
    exportsDir: layout.exportsDir,
    createdAt: new Date().toISOString(),
    objective,
  };

  await fs.writeFile(
    path.join(layout.metadataDir, `${projectId}.json`),
    JSON.stringify(meta, null, 2),
    'utf-8',
  );

  return meta;
}
