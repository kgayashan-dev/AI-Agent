import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import yauzl from 'yauzl';
import {
  ArtifactCategory,
  ArtifactMetadata,
  ArtifactVerificationStatus,
} from '../types.js';

export function inferArtifactCategory(filename: string): {
  fileType: string;
  category: ArtifactCategory;
} {
  const ext = path.extname(filename).toLowerCase();
  const fileType = ext.replace('.', '').toUpperCase() || 'FILE';
  if (ext === '.zip') return { fileType: 'ZIP', category: 'zip' };
  if (['.html', '.htm'].includes(ext)) return { fileType, category: 'web' };
  if (['.png', '.jpg', '.jpeg', '.webp', '.svg', '.gif'].includes(ext)) return { fileType, category: 'image' };
  if (['.md', '.txt', '.pdf', '.docx', '.doc'].includes(ext)) return { fileType, category: 'document' };
  if (['.xlsx', '.xls', '.ods'].includes(ext)) return { fileType, category: 'spreadsheet' };
  if (['.json', '.csv', '.tsv', '.yaml', '.yml'].includes(ext)) return { fileType, category: 'data' };
  if (ext === '.sql') return { fileType: 'SQL', category: 'sql' };
  if (['.ts', '.tsx', '.js', '.jsx', '.cs', '.py', '.css', '.scss'].includes(ext)) {
    return { fileType, category: 'code' };
  }
  return { fileType, category: 'other' };
}

export async function listZipEntries(zipPath: string): Promise<Array<{ name: string; size: number }>> {
  return new Promise((resolve, reject) => {
    const entries: Array<{ name: string; size: number }> = [];
    yauzl.open(zipPath, { lazyEntries: true }, (err, zipfile) => {
      if (err || !zipfile) return reject(err || new Error('Failed to open ZIP archive'));
      zipfile.readEntry();
      zipfile.on('entry', (entry) => {
        if (!/\/$/.test(entry.fileName)) {
          entries.push({ name: entry.fileName, size: entry.uncompressedSize });
        }
        zipfile.readEntry();
      });
      zipfile.on('end', () => resolve(entries));
      zipfile.on('error', reject);
    });
  });
}

export class ArtifactManager {
  private indexPath: string;
  private artifactsDir: string;

  constructor(dataDir: string) {
    this.artifactsDir = path.join(dataDir, 'artifacts');
    this.indexPath = path.join(this.artifactsDir, 'index.json');
  }

  async init(): Promise<void> {
    await fs.mkdir(this.artifactsDir, { recursive: true });
  }

  getDefaultExportDir(workspaceRoot: string): string {
    return path.join(workspaceRoot, '.nexora-exports');
  }

  private async readAll(): Promise<ArtifactMetadata[]> {
    await this.init();
    try {
      const raw = await fs.readFile(this.indexPath, 'utf-8');
      return JSON.parse(raw) as ArtifactMetadata[];
    } catch {
      return [];
    }
  }

  private async writeAll(items: ArtifactMetadata[]): Promise<void> {
    await this.init();
    await fs.writeFile(this.indexPath, JSON.stringify(items, null, 2), 'utf-8');
  }

  async registerArtifact(input: {
    filePath: string;
    conversationId: string;
    workspaceRoot: string;
    sourceDir?: string;
    fileSize?: number;
    verificationStatus?: ArtifactVerificationStatus;
    sha256?: string;
    fileCount?: number;
    entriesPreview?: string[];
    description?: string;
    category?: ArtifactCategory;
  }): Promise<ArtifactMetadata> {
    const all = await this.readAll();
    const filename = path.basename(input.filePath);
    const inferred = inferArtifactCategory(filename);
    const existingVersions = all.filter(
      (a) => a.conversationId === input.conversationId && a.filename === filename,
    );
    const nextVersion =
      existingVersions.length > 0
        ? Math.max(...existingVersions.map((a) => a.version)) + 1
        : 1;

    let actualSize = input.fileSize ?? 0;
    if (!actualSize) {
      const stat = await fs.stat(input.filePath).catch(() => null);
      actualSize = stat?.size ?? 0;
    }

    const artifact: ArtifactMetadata = {
      id: `art_${crypto.randomUUID()}`,
      filename,
      fileType: inferred.fileType,
      category: input.category ?? inferred.category,
      fileSize: actualSize,
      filePath: path.resolve(input.filePath),
      sourceDir: input.sourceDir ? path.resolve(input.sourceDir) : undefined,
      conversationId: input.conversationId,
      workspaceRoot: path.resolve(input.workspaceRoot),
      createdAt: new Date().toISOString(),
      version: nextVersion,
      verificationStatus: input.verificationStatus ?? 'verified',
      sha256: input.sha256,
      fileCount: input.fileCount,
      entriesPreview: input.entriesPreview,
      description: input.description,
      missing: false,
    };

    all.unshift(artifact);
    await this.writeAll(all);
    return artifact;
  }

  async listArtifacts(options?: {
    conversationId?: string;
    search?: string;
    category?: ArtifactCategory | 'all';
    sortBy?: 'newest' | 'oldest' | 'name' | 'size';
  }): Promise<ArtifactMetadata[]> {
    const all = await this.readAll();
    let filtered = all;

    if (options?.conversationId) {
      filtered = filtered.filter((a) => a.conversationId === options.conversationId);
    }
    if (options?.category && options.category !== 'all') {
      filtered = filtered.filter((a) => a.category === options.category);
    }
    if (options?.search?.trim()) {
      const q = options.search.trim().toLowerCase();
      filtered = filtered.filter(
        (a) =>
          a.filename.toLowerCase().includes(q) ||
          (a.description || '').toLowerCase().includes(q) ||
          a.fileType.toLowerCase().includes(q),
      );
    }

    // Check file existence gracefully
    const checked = await Promise.all(
      filtered.map(async (item) => {
        try {
          await fs.access(item.filePath);
          return { ...item, missing: false };
        } catch {
          return { ...item, missing: true, verificationStatus: 'missing' as const };
        }
      }),
    );

    const sortBy = options?.sortBy ?? 'newest';
    return checked.sort((a, b) => {
      if (sortBy === 'oldest') return a.createdAt.localeCompare(b.createdAt);
      if (sortBy === 'name') return a.filename.localeCompare(b.filename);
      if (sortBy === 'size') return b.fileSize - a.fileSize;
      return b.createdAt.localeCompare(a.createdAt);
    });
  }

  async getArtifact(id: string): Promise<ArtifactMetadata | null> {
    const all = await this.readAll();
    const found = all.find((a) => a.id === id);
    if (!found) return null;
    try {
      await fs.access(found.filePath);
      return { ...found, missing: false };
    } catch {
      return { ...found, missing: true, verificationStatus: 'missing' };
    }
  }

  async deleteArtifact(id: string, deleteFileOnDisk = false): Promise<boolean> {
    const all = await this.readAll();
    const target = all.find((a) => a.id === id);
    if (!target) return false;
    if (deleteFileOnDisk) {
      await fs.unlink(target.filePath).catch(() => {});
    }
    const remaining = all.filter((a) => a.id !== id);
    await this.writeAll(remaining);
    return true;
  }
}
