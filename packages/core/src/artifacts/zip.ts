import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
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
  const files = await collectFiles(
    srcCheck.resolvedPath,
    opts.excludedFiles || [],
    explicitIncludes,
  );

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

  return verifyZipArchive(outputPath, opts.requiredFiles);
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
    const missingRequired = requiredFiles.filter((req) => !entrySet.has(req.replace(/\\/g, '/')));
    const sha256 = await computeSha256(zipPath);

    return {
      ok: parsedEntries.length > 0 && missingRequired.length === 0,
      outputPath: zipPath,
      fileSize: stat.size,
      fileCount: parsedEntries.length,
      sha256,
      entries: entryNames.slice(0, 100),
      missingRequired,
      error:
        missingRequired.length > 0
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
