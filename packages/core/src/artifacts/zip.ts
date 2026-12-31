import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import yauzl from 'yauzl';
import type * as archiverTypes from 'archiver';
import { computeSha256 } from '../models/downloader.js';
import { validatePath } from '../security/sandbox.js';
import { listZipEntries } from './manager.js';

export const DEFAULT_ZIP_EXCLUDED_DIRS = new Set([
  'node_modules',
  '.git',
  '.nexora',
  '.nexora-exports',
  '__pycache__',
  '.venv',
  'venv',
  '.cache',
  '.next',
  'dist-electron',
  'tmp',
]);

export const SENSITIVE_FILE_PATTERNS: RegExp[] = [
  /^\.env($|\.)/i,
  /\.(key|pem|pfx|p12|jks)$/i,
  /^credentials\.json$/i,
  /^id_rsa/i,
  /^id_ed25519/i,
  /\.(gguf|safetensors|onnx|pt|pth|ckpt)$/i,
  /\.log$/i,
  /^\.DS_Store$/,
  /^Thumbs\.db$/i,
  /\.tmp$/i,
  /\.zip$/i,
];

export interface CreateZipOptions {
  sourceDir: string;
  outputFilename: string;
  outputDir: string;
  workspaceRoot: string;
  includedFiles?: string[];
  excludedFiles?: string[];
  compressionLevel?: number;
  requiredFiles?: string[];
  /** Package exactly these relative paths; anything else in the folder is left out. */
  exactFiles?: string[];
}

export interface ZipVerificationResult {
  ok: boolean;
  outputPath: string;
  fileSize: number;
  fileCount: number;
  sha256: string;
  entries: string[];
  missingRequired: string[];
  error?: string;
}

function isSensitiveOrExcluded(
  relPath: string,
  extraExcludes: string[],
  explicitIncludes: Set<string>,
): boolean {
  const normalized = relPath.replace(/\\/g, '/');
  const parts = normalized.split('/');
  const baseName = parts[parts.length - 1];

  // Never allow sensitive credential/key/model files even if requested unless explicitly safe
  for (const pat of SENSITIVE_FILE_PATTERNS) {
    if (pat.test(baseName)) return true;
  }

  // Never allow NEXORA's own source tree to be packaged in a generated project export
  if (
    normalized.startsWith('packages/core/') ||
    normalized.startsWith('packages/server/') ||
    normalized.startsWith('packages/cli/') ||
    normalized.startsWith('apps/desktop/')
  ) {
    return true;
  }

  for (const part of parts.slice(0, -1)) {
    if (DEFAULT_ZIP_EXCLUDED_DIRS.has(part)) return true;
  }

  if (explicitIncludes.has(normalized)) return false;

  for (const ex of extraExcludes) {
    const clean = ex.replace(/\\/g, '/').trim();
    if (!clean) continue;
    if (normalized === clean || normalized.startsWith(clean + '/') || baseName === clean) {
      return true;
    }
  }

  return false;
}

async function collectFiles(
  rootDir: string,
  extraExcludes: string[],
  explicitIncludes: Set<string>,
): Promise<Array<{ fullPath: string; relPath: string }>> {
  const results: Array<{ fullPath: string; relPath: string }> = [];

  const walk = async (dir: string) => {
    const entries = await fsp.readdir(dir, { withFileTypes: true });
    for (const entry of entries) {
      const fullPath = path.join(dir, entry.name);
      const relPath = path.relative(rootDir, fullPath).replace(/\\/g, '/');
      if (entry.isSymbolicLink()) continue; // Do not follow unsafe symlinks
      if (entry.isDirectory()) {
        if (DEFAULT_ZIP_EXCLUDED_DIRS.has(entry.name)) continue;
        if (extraExcludes.includes(entry.name) || extraExcludes.includes(relPath)) continue;
        await walk(fullPath);
      } else if (entry.isFile()) {
        if (!isSensitiveOrExcluded(relPath, extraExcludes, explicitIncludes)) {
          results.push({ fullPath, relPath });
        }
      }
    }
  };

  await walk(rootDir);
  return results;
}

export async function createAndVerifyZip(opts: CreateZipOptions): Promise<ZipVerificationResult> {
  const srcCheck = await validatePath(opts.sourceDir, opts.workspaceRoot);
  if (srcCheck.isProtected) {
    throw new Error(`Protected source path cannot be packaged: ${srcCheck.resolvedPath}`);
  }

  const outDirCheck = await validatePath(opts.outputDir, opts.workspaceRoot);
  if (outDirCheck.isProtected) {
    throw new Error(`Protected output directory cannot be used: ${outDirCheck.resolvedPath}`);
  }

  const safeName = path.basename(opts.outputFilename).endsWith('.zip')
    ? path.basename(opts.outputFilename)
    : `${path.basename(opts.outputFilename)}.zip`;
  const outputPath = path.join(outDirCheck.resolvedPath, safeName);

  await fsp.mkdir(outDirCheck.resolvedPath, { recursive: true });

  const explicitIncludes = new Set(
    (opts.includedFiles || []).map((f) => f.replace(/\\/g, '/')),
  );
  const collected = await collectFiles(
    srcCheck.resolvedPath,
    opts.excludedFiles || [],
    explicitIncludes,
  );
  const exact = opts.exactFiles && new Set(opts.exactFiles.map((f) => f.replace(/\\/g, '/').replace(/^\.\//, '')));
  const files = exact ? collected.filter((f) => exact.has(f.relPath)) : collected;

  if (files.length === 0) {
    return {
      ok: false,
      outputPath,
      fileSize: 0,
      fileCount: 0,
      sha256: '',
      entries: [],
      missingRequired: opts.requiredFiles || [],
      error: 'No eligible source files found to archive.',
    };
  }

  const level = Math.min(9, Math.max(0, opts.compressionLevel ?? 6));
  const { ZipArchive } = (await import('archiver')) as unknown as {
    ZipArchive: new (options?: archiverTypes.ArchiverOptions) => archiverTypes.Archiver;
  };

  await new Promise<void>((resolve, reject) => {
    const output = fs.createWriteStream(outputPath);
    const archive = new ZipArchive({ zlib: { level } });

    output.on('close', () => resolve());
    output.on('error', reject);
    archive.on('error', reject);

    archive.pipe(output);
    for (const file of files) {
      archive.file(file.fullPath, { name: file.relPath });
    }
    archive.finalize();
  });

  const report = await verifyZipArchive(outputPath, opts.requiredFiles);
  if (!report.ok) return report;
  const mismatch = await compareWithSource(outputPath, files);
  return mismatch ? { ...report, ok: false, error: mismatch } : report;
}

/** Reads every entry back and compares it with the file it came from. */
async function compareWithSource(zipPath: string, files: Array<{ fullPath: string; relPath: string }>): Promise<string | null> {
  const expected = new Map(files.map((f) => [f.relPath, f.fullPath]));
  const packed = await hashZipEntries(zipPath);
  const extra = [...packed.keys()].filter((name) => !expected.has(name));
  if (extra.length > 0) return `Archive contains unexpected files: ${extra.slice(0, 5).join(', ')}`;
  for (const [name, fullPath] of expected) {
    const hash = packed.get(name);
    if (!hash) return `Archive is missing ${name}`;
    if (hash !== (await computeSha256(fullPath))) return `Archived copy of ${name} differs from the project file`;
  }
  return null;
}

export async function hashZipEntries(zipPath: string): Promise<Map<string, string>> {
  return new Promise((resolve, reject) => {
    const out = new Map<string, string>();
    yauzl.open(zipPath, { lazyEntries: true }, (err, zip) => {
      if (err || !zip) return reject(err ?? new Error('Failed to open ZIP archive'));
      zip.on('error', reject);
      zip.on('end', () => resolve(out));
      zip.on('entry', (entry) => {
        if (/\/$/.test(entry.fileName)) return zip.readEntry();
        zip.openReadStream(entry, (openErr, stream) => {
          if (openErr || !stream) return reject(openErr ?? new Error(`Cannot read ${entry.fileName}`));
          const hash = crypto.createHash('sha256');
          stream.on('error', reject);
          stream.on('data', (d) => hash.update(d));
          stream.on('end', () => {
            out.set(entry.fileName, hash.digest('hex'));
            zip.readEntry();
          });
        });
      });
      zip.readEntry();
    });
  });
}

export async function verifyZipArchive(
  zipPath: string,
  requiredFiles: string[] = [],
): Promise<ZipVerificationResult> {
  try {
    const stat = await fsp.stat(zipPath);
    if (!stat.isFile() || stat.size === 0) {
      return {
        ok: false,
        outputPath: zipPath,
        fileSize: 0,
        fileCount: 0,
        sha256: '',
        entries: [],
        missingRequired: requiredFiles,
        error: 'Archive file is missing or empty.',
      };
    }

    const parsedEntries = await listZipEntries(zipPath);
    const entryNames = parsedEntries.map((e) => e.name);
    const entrySet = new Set(entryNames);
    const forbiddenLeak = entryNames.filter(
      (e) =>
        e.startsWith('packages/core/') ||
        e.startsWith('apps/desktop/') ||
        e.endsWith('.zip') ||
        e.includes('node_modules/'),
    );
    const missingRequired = requiredFiles.filter((req) => {
      const norm = req.replace(/\\/g, '/').replace(/^\.\//, '');
      // A project may be packaged inside one top-level folder; "about.html" never stands in for "pages/about.html".
      return !entrySet.has(norm) && !entryNames.some((e) => e.endsWith('/' + norm) && e.split('/').length === norm.split('/').length + 1);
    });
    const sha256 = await computeSha256(zipPath);

    return {
      ok: parsedEntries.length > 0 && missingRequired.length === 0 && forbiddenLeak.length === 0,
      outputPath: zipPath,
      fileSize: stat.size,
      fileCount: parsedEntries.length,
      sha256,
      entries: entryNames.slice(0, 100),
      missingRequired,
      error:
        forbiddenLeak.length > 0
          ? `Archive scope violation: unrelated/forbidden files included (${forbiddenLeak.slice(0, 5).join(', ')})`
          : missingRequired.length > 0
            ? `Missing required files in archive: ${missingRequired.join(', ')}`
            : parsedEntries.length === 0
              ? 'Archive contains 0 files.'
              : undefined,
    };
  } catch (err) {
    return {
      ok: false,
      outputPath: zipPath,
      fileSize: 0,
      fileCount: 0,
      sha256: '',
      entries: [],
      missingRequired: requiredFiles,
      error: `Archive verification failed: ${(err as Error).message}`,
    };
  }
}
