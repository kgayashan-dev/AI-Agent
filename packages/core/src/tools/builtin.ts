import fs from 'node:fs/promises';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { ExecutionBroker } from './registry.js';
import { computeUnifiedDiff } from './diff.js';
import { validatePath } from '../security/sandbox.js';
import { commandEnvironment, confinedCommand } from '../security/commandSandbox.js';
import { RepositoryIndexer } from '../indexing/indexer.js';
import { ArtifactManager } from '../artifacts/manager.js';
import { createAndVerifyZip } from '../artifacts/zip.js';

export function registerBuiltinTools(
  broker: ExecutionBroker,
  indexer?: RepositoryIndexer,
  artifacts?: ArtifactManager,
): void {
  broker.register({
    definition: {
      name: 'list_dir',
      description: 'List files and directories at a given path inside the workspace.',
      category: 'filesystem',
      mutating: false,
      parameters: {
        type: 'object',
        properties: {
          path: { type: 'string', description: 'Relative or absolute directory path (default ".")' },
        },
      },
    },
    extractPaths: (args) => [String(args.path || '.')],
    handler: async (args, ctx) => {
      const check = await validatePath(String(args.path || '.'), ctx.workspaceRoot);
      const entries = await fs.readdir(check.resolvedPath, { withFileTypes: true });
      const lines = entries
        .filter((e) => e.name !== '.git' && e.name !== 'node_modules')
        .map((e) => `${e.isDirectory() ? '[DIR]' : '[FILE]'} ${e.name}`)
        .sort();
      return {
        result: { ok: true, output: lines.join('\n') || '(empty directory)', durationMs: 0 },
      };
    },
  });

  broker.register({
    definition: {
      name: 'read_file',
      description: 'Read the contents of a text file with optional line range.',
      category: 'filesystem',
      mutating: false,
      parameters: {
        type: 'object',
        properties: {
          path: { type: 'string', description: 'File path to read' },
          startLine: { type: 'number', description: '1-based start line (optional)' },
          endLine: { type: 'number', description: '1-based end line (optional)' },
        },
        required: ['path'],
      },
    },
    extractPaths: (args) => [String(args.path)],
    handler: async (args, ctx) => {
      const check = await validatePath(String(args.path), ctx.workspaceRoot);
      const content = await fs.readFile(check.resolvedPath, 'utf-8');
      const lines = content.split('\n');
      const start = Math.max(1, Number(args.startLine || 1));
      const end = Math.min(lines.length, Number(args.endLine || lines.length));
      const slice = lines
        .slice(start - 1, end)
        .map((l, idx) => `${start + idx}: ${l}`)
        .join('\n');
      return {
        result: { ok: true, output: slice.slice(0, 32000), durationMs: 0 },
        untrustedSource: `file:${path.relative(ctx.workspaceRoot, check.resolvedPath)}`,
      };
    },
  });

  broker.register({
    definition: {
      name: 'create_directory',
      description: 'Explicitly create a directory (and parent directories) inside the workspace.',
      category: 'filesystem',
      mutating: true,
      parameters: {
        type: 'object',
        properties: {
          path: { type: 'string', description: 'Directory path to create' },
        },
        required: ['path'],
      },
    },
    extractPaths: (args) => [String(args.path)],
    describeAction: (args) => ({
      operation: 'Create directory',
      commandOrAction: `create_directory ${args.path}`,
      reason: `Create directory ${args.path}`,
      expectedChanges: `Creates directory ${args.path} on disk`,
      securityImplications: 'Creates folder inside workspace',
      reversible: true,
    }),
    handler: async (args, ctx) => {
      const check = await validatePath(String(args.path), ctx.workspaceRoot);
      const realRoot = await fs.realpath(ctx.workspaceRoot).catch(() => ctx.workspaceRoot);
      const rel = path.relative(realRoot, check.resolvedPath) || '.';
      await fs.mkdir(check.resolvedPath, { recursive: true });
      return {
        result: {
          ok: true,
          output: `Created directory ${rel}`,
          durationMs: 0,
        },
      };
    },
  });

  broker.register({
    definition: {
      name: 'write_file',
      description: 'Create or overwrite a file in the workspace with full content.',
      category: 'filesystem',
      mutating: true,
      parameters: {
        type: 'object',
        properties: {
          path: { type: 'string', description: 'Target file path' },
          content: { type: 'string', description: 'Full file content' },
        },
        required: ['path', 'content'],
      },
    },
    extractPaths: (args) => [String(args.path)],
    describeAction: (args) => ({
      operation: 'Write file',
      commandOrAction: `write_file ${args.path}`,
      reason: `Create or update ${args.path}`,
      expectedChanges: `Writes ${String(args.content || '').length} characters to ${args.path}`,
      securityImplications: 'Modifies file on disk',
      reversible: true,
    }),
    handler: async (args, ctx) => {
      const check = await validatePath(String(args.path), ctx.workspaceRoot);
      const realRoot = await fs.realpath(ctx.workspaceRoot).catch(() => ctx.workspaceRoot);
      const rel = path.relative(realRoot, check.resolvedPath);
      let before = '';
      let existed = true;
      try {
        before = await fs.readFile(check.resolvedPath, 'utf-8');
      } catch {
        existed = false;
      }
      const after = String(args.content ?? '');
      await fs.mkdir(path.dirname(check.resolvedPath), { recursive: true });
      await fs.writeFile(check.resolvedPath, after, 'utf-8');
      await indexer?.indexFile(check.resolvedPath);
      const unifiedDiff = computeUnifiedDiff(rel, before, after);
      return {
        result: {
          ok: true,
          output: `${existed ? 'Updated' : 'Created'} ${rel} (${after.split('\n').length} lines)`,
          filesModified: [rel],
          durationMs: 0,
        },
        diffs: [
          {
            path: rel,
            action: existed ? 'modify' : 'create',
            beforeContent: before,
            afterContent: after,
            unifiedDiff,
          },
        ],
      };
    },
  });

  broker.register({
    definition: {
      name: 'edit_file',
      description: 'Apply a precise search-and-replace patch to an existing file.',
      category: 'filesystem',
      mutating: true,
      parameters: {
        type: 'object',
        properties: {
          path: { type: 'string', description: 'Target file path' },
          target: { type: 'string', description: 'Exact existing text to replace' },
          replacement: { type: 'string', description: 'New text to substitute' },
        },
        required: ['path', 'target', 'replacement'],
      },
    },
    extractPaths: (args) => [String(args.path)],
    describeAction: (args) => ({
      operation: 'Edit file',
      commandOrAction: `edit_file ${args.path}`,
      reason: `Patch ${args.path}`,
      expectedChanges: 'Replaces targeted block in file',
      securityImplications: 'Modifies file on disk',
      reversible: true,
    }),
    handler: async (args, ctx) => {
      const check = await validatePath(String(args.path), ctx.workspaceRoot);
      const realRoot = await fs.realpath(ctx.workspaceRoot).catch(() => ctx.workspaceRoot);
      const rel = path.relative(realRoot, check.resolvedPath);
      const before = await fs.readFile(check.resolvedPath, 'utf-8');
      const target = String(args.target);
      const replacement = String(args.replacement);
      if (!before.includes(target)) {
        return {
          result: {
            ok: false,
            output: '',
            error: `Target text not found in ${rel}. Read the file first to get exact text.`,
            durationMs: 0,
          },
        };
      }
      const after = before.replace(target, () => replacement);
      await fs.writeFile(check.resolvedPath, after, 'utf-8');
      await indexer?.indexFile(check.resolvedPath);
      const unifiedDiff = computeUnifiedDiff(rel, before, after);
      return {
        result: {
          ok: true,
          output: `Patched ${rel}\n${unifiedDiff}`,
          filesModified: [rel],
          durationMs: 0,
        },
        diffs: [
          {
            path: rel,
            action: 'modify',
            beforeContent: before,
            afterContent: after,
            unifiedDiff,
          },
        ],
      };
    },
  });

  broker.register({
    definition: {
      name: 'delete_file',
      description: 'Delete a file from the workspace (always requires user approval).',
      category: 'filesystem',
      mutating: true,
      requiresApprovalByDefault: true,
      parameters: {
        type: 'object',
        properties: {
          path: { type: 'string', description: 'File path to delete' },
        },
        required: ['path'],
      },
    },
    extractPaths: (args) => [String(args.path)],
    describeAction: (args) => ({
      operation: 'Delete file',
      commandOrAction: `delete_file ${args.path}`,
      reason: `Delete ${args.path}`,
      expectedChanges: `Removes ${args.path} from disk`,
      securityImplications: 'Irreversible file deletion (unless in git/checkpoint)',
      reversible: false,
    }),
    handler: async (args, ctx) => {
      const check = await validatePath(String(args.path), ctx.workspaceRoot);
      const realRoot = await fs.realpath(ctx.workspaceRoot).catch(() => ctx.workspaceRoot);
      const rel = path.relative(realRoot, check.resolvedPath);
      const before = await fs.readFile(check.resolvedPath, 'utf-8').catch(() => '');
      await fs.unlink(check.resolvedPath);
      indexer?.removeFile(check.resolvedPath);
      return {
        result: {
          ok: true,
          output: `Deleted ${rel}`,
          filesModified: [rel],
          durationMs: 0,
        },
        diffs: [{ path: rel, action: 'delete', beforeContent: before, unifiedDiff: '' }],
      };
    },
  });

  broker.register({
    definition: {
      name: 'search_codebase',
      description: 'Search indexed repository symbols and code snippets semantically and by keyword.',
      category: 'search',
      mutating: false,
      parameters: {
        type: 'object',
        properties: {
          query: { type: 'string', description: 'Symbol name, concept, or keyword query' },
          limit: { type: 'number', description: 'Max results (default 8)' },
        },
        required: ['query'],
      },
    },
    handler: async (args) => {
      if (!indexer) {
        return {
          result: { ok: false, output: '', error: 'Repository indexer not initialized', durationMs: 0 },
        };
      }
      const query = String(args.query);
      const limit = Number(args.limit || 8);
      const symbols = indexer.searchSymbols(query, limit);
      const chunks = await indexer.searchHybrid(query, limit);
      const out = [
        '=== Matching Symbols ===',
        ...symbols.map((s) => `${s.kind} ${s.name} (${s.file}:${s.line}) — ${s.signature}`),
        '',
        '=== Relevant Code Snippets ===',
        ...chunks.map((c) => `--- ${c.file}:${c.startLine}-${c.endLine} (score ${c.score}) ---\n${c.snippet}`),
      ].join('\n');
      return {
        result: { ok: true, output: out, durationMs: 0 },
        untrustedSource: 'codebase_search',
      };
    },
  });

  broker.register({
    definition: {
      name: 'run_command',
      description: 'Execute a shell command in the workspace (build, test, lint, git, etc.).',
      category: 'terminal',
      mutating: true,
      timeoutMs: 120_000,
      parameters: {
        type: 'object',
        properties: {
          command: { type: 'string', description: 'Shell command to execute' },
          cwd: { type: 'string', description: 'Optional relative working directory' },
        },
        required: ['command'],
      },
    },
    extractPaths: (args) => (args.cwd ? [String(args.cwd)] : []),
    describeAction: (args) => ({
      operation: 'Run shell command',
      commandOrAction: String(args.command),
      reason: `Execute "${args.command}" in workspace`,
      expectedChanges: 'Executes local process; may build, test, or modify workspace files',
      securityImplications: 'Runs with current user privileges inside sandboxed workspace',
      reversible: false,
    }),
    handler: async (args, ctx) => {
      const command = String(args.command);
      let cwd = ctx.workspaceRoot;
      if (args.cwd) {
        const check = await validatePath(String(args.cwd), ctx.workspaceRoot);
        cwd = check.resolvedPath;
      }

      // A command the user approved may need the network or other folders; all others are confined.
      const confined = ctx.userApproved ? null : await confinedCommand(command, ctx.workspaceRoot);
      const posix = process.platform !== 'win32';
      return new Promise((resolve, reject) => {
        const options = { cwd, env: commandEnvironment(), detached: posix };
        const child = confined ? spawn(confined.file, confined.args, options) : spawn(command, { ...options, shell: true });
        let stdout = '';
        let stderr = '';
        const kill = () => {
          try {
            // The whole group: a shell's children would otherwise survive it.
            if (posix && child.pid) process.kill(-child.pid, 'SIGKILL');
            else child.kill('SIGKILL');
          } catch {
            // already gone
          }
        };
        ctx.signal?.addEventListener('abort', kill, { once: true });
        child.on('error', (err) => reject(err));
        child.stdout.on('data', (d) => {
          const s = d.toString();
          stdout += s;
          ctx.onOutput?.('stdout', s);
        });
        child.stderr.on('data', (d) => {
          const s = d.toString();
          stderr += s;
          ctx.onOutput?.('stderr', s);
        });
        child.on('close', (code) => {
          ctx.signal?.removeEventListener('abort', kill);
          const combined = [
            `Exit code: ${code}`,
            stdout ? `STDOUT:\n${stdout.slice(-16000)}` : '',
            stderr ? `STDERR:\n${stderr.slice(-8000)}` : '',
          ]
            .filter(Boolean)
            .join('\n\n');
          resolve({
            result: {
              ok: code === 0,
              output: combined,
              error: code === 0 ? undefined : `Command exited with code ${code}`,
              durationMs: 0,
            },
            untrustedSource: `command:${command}`,
          });
        });
      });
    },
  });

  broker.register({
    definition: {
      name: 'sql_analyze_tsql',
      description:
        'Analyze T-SQL / SQL Server stored procedures or queries for transaction safety, XACT_ABORT, TRY/CATCH, savepoints, and SQL injection risks.',
      category: 'database',
      mutating: false,
      parameters: {
        type: 'object',
        properties: {
          sql: { type: 'string', description: 'T-SQL script or stored procedure source' },
        },
        required: ['sql'],
      },
    },
    handler: async (args) => {
      const sql = String(args.sql || '');
      const findings: Array<{ severity: 'HIGH' | 'MEDIUM' | 'LOW'; issue: string; recommendation: string }> = [];

      if (/CREATE\s+(?:OR\s+ALTER\s+)?PROC/i.test(sql)) {
        if (!/SET\s+XACT_ABORT\s+ON/i.test(sql)) {
          findings.push({
            severity: 'HIGH',
            issue: 'Missing SET XACT_ABORT ON in stored procedure.',
            recommendation: 'Add SET XACT_ABORT ON; at the top of the procedure to ensure automatic rollback on runtime errors.',
          });
        }
        if (!/BEGIN\s+TRY/i.test(sql) || !/BEGIN\s+CATCH/i.test(sql)) {
          findings.push({
            severity: 'HIGH',
            issue: 'Missing BEGIN TRY / BEGIN CATCH error handling block.',
            recommendation: 'Wrap transactional logic in TRY/CATCH and use THROW; in CATCH.',
          });
        }
        if (/BEGIN\s+TRAN/i.test(sql) && !/@@TRANCOUNT/i.test(sql)) {
          findings.push({
            severity: 'MEDIUM',
            issue: 'Transaction started without @@TRANCOUNT ownership / nested transaction check.',
            recommendation: 'Track @TranStarted = CASE WHEN @@TRANCOUNT = 0 THEN 1 ELSE 0 END and use SAVE TRANSACTION for nested calls.',
          });
        }
      }
      if (/\bEXEC\s*\(\s*@/i.test(sql) || /\+\s*@\w+/i.test(sql)) {
        findings.push({
          severity: 'HIGH',
          issue: 'Potential dynamic SQL concatenation detected.',
          recommendation: 'Use sp_executesql with strongly typed parameters instead of string concatenation.',
        });
      }
      if (/\b(UPDATE|DELETE)\b(?![\s\S]*\bWHERE\b)/i.test(sql)) {
        findings.push({
          severity: 'HIGH',
          issue: 'UPDATE or DELETE statement without a WHERE clause.',
          recommendation: 'Add an explicit WHERE clause or verify intentional full-table operation.',
        });
      }

      const summary =
        findings.length === 0
          ? 'No T-SQL safety or transaction-pattern issues detected.'
          : findings.map((f) => `[${f.severity}] ${f.issue}\n  Fix: ${f.recommendation}`).join('\n\n');

      return {
        result: { ok: true, output: summary, data: findings, durationMs: 0 },
      };
    },
  });

  broker.register({
    definition: {
      name: 'create_zip_artifact',
      description:
        'Package a directory or project into a verified ZIP archive, excluding node_modules, .git, .env, credentials, and model weights by default.',
      category: 'filesystem',
      mutating: true,
      parameters: {
        type: 'object',
        properties: {
          sourceDir: { type: 'string', description: 'Source directory to compress (default ".")' },
          outputFilename: { type: 'string', description: 'Output ZIP filename (e.g. "website.zip")' },
          outputDir: { type: 'string', description: 'Output directory (default ".nexora-exports")' },
          includedFiles: {
            type: 'array',
            items: { type: 'string' },
            description: 'Optional list of relative paths to explicitly include',
          },
          excludedFiles: {
            type: 'array',
            items: { type: 'string' },
            description: 'Optional list of relative paths or names to exclude',
          },
          requiredFiles: {
            type: 'array',
            items: { type: 'string' },
            description: 'Authoritative list of required files that must exist in the verified ZIP',
          },
          exactFiles: {
            type: 'array',
            items: { type: 'string' },
            description: 'Package exactly these relative paths and nothing else',
          },
          compressionLevel: { type: 'number', description: 'ZIP compression level 0-9 (default 6)' },
          conversationId: { type: 'string', description: 'Associated conversation ID' },
          description: { type: 'string', description: 'Short description of the packaged artifact' },
        },
        required: [],
      },
    },
    extractPaths: (args) => [
      String(args.sourceDir || '.'),
      String(args.outputDir || '.nexora-exports'),
    ],
    describeAction: (args) => ({
      operation: 'Create ZIP artifact',
      commandOrAction: `create_zip_artifact ${args.sourceDir || '.'} -> ${args.outputFilename}`,
      reason: `Package ${args.sourceDir || 'project'} into downloadable ZIP archive`,
      expectedChanges: `Creates verified ZIP file ${args.outputFilename} in ${args.outputDir || '.nexora-exports'}`,
      securityImplications: 'Excludes .env, keys, .git, node_modules, and model weights',
      reversible: true,
    }),
    handler: async (args, ctx) => {
      const sourceDir = String(args.sourceDir || '.');
      const outputDir = String(args.outputDir || '.nexora-exports');
      const outputFilename = String(args.outputFilename || 'project-export.zip');
      const zipRes = await createAndVerifyZip({
        sourceDir,
        outputFilename,
        outputDir,
        workspaceRoot: ctx.workspaceRoot,
        includedFiles: Array.isArray(args.includedFiles) ? args.includedFiles.map(String) : undefined,
        excludedFiles: Array.isArray(args.excludedFiles) ? args.excludedFiles.map(String) : undefined,
        requiredFiles: Array.isArray(args.requiredFiles) ? args.requiredFiles.map(String) : undefined,
        exactFiles: Array.isArray(args.exactFiles) ? args.exactFiles.map(String) : undefined,
        compressionLevel: typeof args.compressionLevel === 'number' ? args.compressionLevel : 6,
      });

      if (!zipRes.ok) {
        return {
          result: {
            ok: false,
            output: '',
            error: zipRes.error || 'ZIP creation or verification failed.',
            durationMs: 0,
          },
        };
      }

      const artifact = artifacts
        ? await artifacts.registerArtifact({
            filePath: zipRes.outputPath,
            sourceDir: path.resolve(ctx.workspaceRoot, sourceDir),
            conversationId: String(args.conversationId || ctx.sessionId),
            workspaceRoot: ctx.workspaceRoot,
            fileSize: zipRes.fileSize,
            // The archive is intact. Whether the project in it is finished is decided by the caller,
            // which then publishes the artifact.
            verificationStatus: 'verified',
            artifactState: 'pending',
            sha256: zipRes.sha256,
            fileCount: zipRes.fileCount,
            entriesPreview: zipRes.entries,
            description: args.description ? String(args.description) : `Verified ZIP export (${zipRes.fileCount} files)`,
            category: 'zip',
          })
        : undefined;

      return {
        result: {
          ok: true,
          output: `Created and verified ${path.basename(zipRes.outputPath)} (${zipRes.fileCount} files, ${zipRes.fileSize} bytes, SHA-256: ${zipRes.sha256.slice(0, 12)}...)`,
          data: artifact,
          durationMs: 0,
        },
      };
    },
  });
}
