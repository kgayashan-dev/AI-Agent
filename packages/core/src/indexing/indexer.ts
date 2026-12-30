import fs from 'node:fs/promises';
import path from 'node:path';
import { ModelProvider } from '../models/provider.js';

export interface CodeSymbol {
  name: string;
  kind: 'class' | 'interface' | 'function' | 'method' | 'procedure' | 'table' | 'route' | 'export';
  file: string;
  line: number;
  signature: string;
}

export interface IndexedFile {
  path: string;
  relativePath: string;
  language: string;
  sizeBytes: number;
  mtimeMs: number;
  symbols: CodeSymbol[];
  imports: string[];
  chunks: Array<{
    startLine: number;
    endLine: number;
    text: string;
    embedding?: number[];
    tokens: Map<string, number>;
  }>;
}

const DEFAULT_EXCLUDES = new Set([
  '.git',
  'node_modules',
  'dist',
  'build',
  'out',
  'bin',
  'obj',
  '.next',
  '.nexora',
  '__pycache__',
  '.venv',
  'venv',
]);

const TEXT_EXTENSIONS = new Set([
  '.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs',
  '.cs', '.csproj', '.sln',
  '.py', '.sql',
  '.html', '.css', '.scss',
  '.json', '.yaml', '.yml', '.toml', '.md', '.txt',
  '.sh', '.ps1', '.dockerfile',
]);

function detectLanguage(filePath: string): string {
  const ext = path.extname(filePath).toLowerCase();
  if (ext === '.ts' || ext === '.tsx') return 'typescript';
  if (ext === '.js' || ext === '.jsx' || ext === '.mjs' || ext === '.cjs') return 'javascript';
  if (ext === '.cs') return 'csharp';
  if (ext === '.py') return 'python';
  if (ext === '.sql') return 'sql';
  if (ext === '.json') return 'json';
  if (ext === '.md') return 'markdown';
  return ext.replace('.', '') || 'text';
}

function tokenize(text: string): Map<string, number> {
  const freq = new Map<string, number>();
  const words = text
    .toLowerCase()
    .split(/[^a-z0-9_]+/)
    .filter((w) => w.length >= 2);
  for (const w of words) {
    freq.set(w, (freq.get(w) || 0) + 1);
  }
  return freq;
}

function cosineMapSimilarity(a: Map<string, number>, b: Map<string, number>): number {
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (const [, v] of a) normA += v * v;
  for (const [, v] of b) normB += v * v;
  if (normA === 0 || normB === 0) return 0;
  for (const [k, v] of a) {
    const bv = b.get(k);
    if (bv) dot += v * bv;
  }
  return dot / (Math.sqrt(normA) * Math.sqrt(normB));
}

function cosineVectorSimilarity(a: number[], b: number[]): number {
  if (a.length === 0 || a.length !== b.length) return 0;
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    normA += a[i] * a[i];
    normB += b[i] * b[i];
  }
  return normA === 0 || normB === 0 ? 0 : dot / (Math.sqrt(normA) * Math.sqrt(normB));
}

export function extractSymbols(relativePath: string, content: string, language: string): CodeSymbol[] {
  const symbols: CodeSymbol[] = [];
  const lines = content.split('\n');

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const lineNum = i + 1;

    if (language === 'typescript' || language === 'javascript') {
      const mClass = line.match(/^\s*(?:export\s+)?(?:abstract\s+)?class\s+([A-Za-z0-9_]+)/);
      if (mClass) symbols.push({ name: mClass[1], kind: 'class', file: relativePath, line: lineNum, signature: line.trim() });

      const mIface = line.match(/^\s*(?:export\s+)?interface\s+([A-Za-z0-9_]+)/);
      if (mIface) symbols.push({ name: mIface[1], kind: 'interface', file: relativePath, line: lineNum, signature: line.trim() });

      const mFn = line.match(/^\s*(?:export\s+)?(?:async\s+)?function\s+([A-Za-z0-9_]+)/);
      if (mFn) symbols.push({ name: mFn[1], kind: 'function', file: relativePath, line: lineNum, signature: line.trim() });
    } else if (language === 'csharp') {
      const mClass = line.match(/\b(?:public|internal|private|protected)?\s*(?:static|abstract|sealed|partial)?\s*class\s+([A-Za-z0-9_]+)/);
      if (mClass) symbols.push({ name: mClass[1], kind: 'class', file: relativePath, line: lineNum, signature: line.trim() });

      const mIface = line.match(/\binterface\s+([A-Za-z0-9_]+)/);
      if (mIface) symbols.push({ name: mIface[1], kind: 'interface', file: relativePath, line: lineNum, signature: line.trim() });

      const mRoute = line.match(/\[Http(Get|Post|Put|Delete|Patch)(?:\("([^"]*)"\))?\]/);
      if (mRoute) symbols.push({ name: `${mRoute[1].toUpperCase()} ${mRoute[2] || ''}`.trim(), kind: 'route', file: relativePath, line: lineNum, signature: line.trim() });
    } else if (language === 'python') {
      const mClass = line.match(/^class\s+([A-Za-z0-9_]+)/);
      if (mClass) symbols.push({ name: mClass[1], kind: 'class', file: relativePath, line: lineNum, signature: line.trim() });
      const mDef = line.match(/^\s*(?:async\s+)?def\s+([A-Za-z0-9_]+)/);
      if (mDef) symbols.push({ name: mDef[1], kind: 'function', file: relativePath, line: lineNum, signature: line.trim() });
    } else if (language === 'sql') {
      const mProc = line.match(/\bCREATE\s+(?:OR\s+ALTER\s+)?PROC(?:EDURE)?\s+([A-Za-z0-9_.\[\]]+)/i);
      if (mProc) symbols.push({ name: mProc[1], kind: 'procedure', file: relativePath, line: lineNum, signature: line.trim() });
      const mTable = line.match(/\bCREATE\s+TABLE\s+([A-Za-z0-9_.\[\]]+)/i);
      if (mTable) symbols.push({ name: mTable[1], kind: 'table', file: relativePath, line: lineNum, signature: line.trim() });
    }
  }

  return symbols;
}

export function extractImports(content: string, language: string): string[] {
  const imports: string[] = [];
  if (language === 'typescript' || language === 'javascript') {
    for (const m of content.matchAll(/import\s+.*?\s+from\s+['"]([^'"]+)['"]/g)) {
      imports.push(m[1]);
    }
  } else if (language === 'python') {
    for (const m of content.matchAll(/^(?:from|import)\s+([a-zA-Z0-9_.]+)/gm)) {
      imports.push(m[1]);
    }
  } else if (language === 'csharp') {
    for (const m of content.matchAll(/^using\s+([a-zA-Z0-9_.]+);/gm)) {
      imports.push(m[1]);
    }
  }
  return imports;
}

export class RepositoryIndexer {
  private files = new Map<string, IndexedFile>();

  constructor(
    private readonly workspaceRoot: string,
    private readonly embeddingProvider?: { provider: ModelProvider; model: string },
  ) {}

  async indexWorkspace(options?: { withEmbeddings?: boolean; maxFiles?: number }): Promise<{
    fileCount: number;
    symbolCount: number;
  }> {
    const maxFiles = options?.maxFiles ?? 1500;
    const discovered: string[] = [];

    const walk = async (dir: string) => {
      if (discovered.length >= maxFiles) return;
      const entries = await fs.readdir(dir, { withFileTypes: true }).catch(() => []);
      for (const entry of entries) {
        if (discovered.length >= maxFiles) break;
        if (DEFAULT_EXCLUDES.has(entry.name)) continue;
        if (entry.name.startsWith('.env')) continue;
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          await walk(full);
        } else if (entry.isFile()) {
          const ext = path.extname(entry.name).toLowerCase();
          if (TEXT_EXTENSIONS.has(ext) || entry.name === 'Dockerfile') {
            discovered.push(full);
          }
        }
      }
    };

    await walk(this.workspaceRoot);

    for (const fullPath of discovered) {
      await this.indexFile(fullPath, options?.withEmbeddings ?? false);
    }

    let symbolCount = 0;
    for (const f of this.files.values()) symbolCount += f.symbols.length;

    return { fileCount: this.files.size, symbolCount };
  }

  async indexFile(fullPath: string, withEmbeddings = false): Promise<void> {
    try {
      const stat = await fs.stat(fullPath);
      if (stat.size > 512 * 1024) return; // skip > 512 KB files
      const existing = this.files.get(fullPath);
      if (existing && existing.mtimeMs === stat.mtimeMs) return;

      const content = await fs.readFile(fullPath, 'utf-8');
      const relativePath = path.relative(this.workspaceRoot, fullPath);
      const language = detectLanguage(fullPath);
      const symbols = extractSymbols(relativePath, content, language);
      const imports = extractImports(content, language);

      const lines = content.split('\n');
      const chunks: IndexedFile['chunks'] = [];
      const chunkSize = 60;
      for (let i = 0; i < lines.length; i += chunkSize) {
        const slice = lines.slice(i, i + chunkSize).join('\n');
        if (!slice.trim()) continue;
        let embedding: number[] | undefined;
        if (withEmbeddings && this.embeddingProvider) {
          embedding = await this.embeddingProvider.provider
            .embed(slice.slice(0, 2000), this.embeddingProvider.model)
            .catch(() => undefined);
        }
        chunks.push({
          startLine: i + 1,
          endLine: Math.min(i + chunkSize, lines.length),
          text: slice,
          embedding,
          tokens: tokenize(slice),
        });
      }

      this.files.set(fullPath, {
        path: fullPath,
        relativePath,
        language,
        sizeBytes: stat.size,
        mtimeMs: stat.mtimeMs,
        symbols,
        imports,
        chunks,
      });
    } catch {
      // skip unreadable files
    }
  }

  removeFile(fullPath: string): void {
    this.files.delete(fullPath);
  }

  getSummary(): {
    fileCount: number;
    languages: Record<string, number>;
    topSymbols: CodeSymbol[];
  } {
    const languages: Record<string, number> = {};
    const topSymbols: CodeSymbol[] = [];
    for (const f of this.files.values()) {
      languages[f.language] = (languages[f.language] || 0) + 1;
      for (const s of f.symbols) {
        if (topSymbols.length < 100) topSymbols.push(s);
      }
    }
    return { fileCount: this.files.size, languages, topSymbols };
  }

  searchSymbols(query: string, limit = 20): CodeSymbol[] {
    const q = query.toLowerCase();
    const matches: CodeSymbol[] = [];
    for (const f of this.files.values()) {
      for (const s of f.symbols) {
        if (s.name.toLowerCase().includes(q) || s.signature.toLowerCase().includes(q)) {
          matches.push(s);
          if (matches.length >= limit) return matches;
        }
      }
    }
    return matches;
  }

  async searchHybrid(
    query: string,
    limit = 8,
  ): Promise<Array<{ file: string; startLine: number; endLine: number; score: number; snippet: string }>> {
    const queryTokens = tokenize(query);
    let queryEmbedding: number[] | undefined;
    if (this.embeddingProvider) {
      queryEmbedding = await this.embeddingProvider.provider
        .embed(query, this.embeddingProvider.model)
        .catch(() => undefined);
    }

    const scored: Array<{ file: string; startLine: number; endLine: number; score: number; snippet: string }> = [];

    for (const f of this.files.values()) {
      for (const chunk of f.chunks) {
        const kwScore = cosineMapSimilarity(queryTokens, chunk.tokens);
        const vecScore =
          queryEmbedding && chunk.embedding
            ? cosineVectorSimilarity(queryEmbedding, chunk.embedding)
            : 0;
        const score = queryEmbedding && chunk.embedding ? kwScore * 0.4 + vecScore * 0.6 : kwScore;
        if (score > 0.05) {
          scored.push({
            file: f.relativePath,
            startLine: chunk.startLine,
            endLine: chunk.endLine,
            score: Math.round(score * 1000) / 1000,
            snippet: chunk.text.slice(0, 600),
          });
        }
      }
    }

    return scored.sort((a, b) => b.score - a.score).slice(0, limit);
  }
}
