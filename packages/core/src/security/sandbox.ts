import fs from 'node:fs/promises';
import path from 'node:path';
import { canConfineCommands } from './commandSandbox.js';
import os from 'node:os';
import { PermissionProfile } from '../types.js';

const PROTECTED_PATH_PREFIXES = [
  '/etc',
  '/private/etc',
  '/System',
  '/usr',
  '/bin',
  '/sbin',
  '/var/root',
  '/private/var/root',
  path.join(os.homedir(), '.ssh'),
  path.join(os.homedir(), '.aws'),
  path.join(os.homedir(), '.gnupg'),
  'C:\\Windows',
  'C:\\Program Files',
];

const BLOCKED_COMMAND_PATTERNS: Array<{ pattern: RegExp; reason: string; severity: 'block' | 'approve' }> = [
  { pattern: /\brm\s+-[a-zA-Z]*r[a-zA-Z]*f?\s+\/(\s|$|\*)/i, reason: 'Root filesystem deletion is forbidden', severity: 'block' },
  { pattern: /\b(mkfs|fdisk|diskutil\s+eraseDisk|format\s+[a-z]:)\b/i, reason: 'Disk formatting is forbidden', severity: 'block' },
  { pattern: /:\(\)\s*\{\s*:\|:&\s*\};:/, reason: 'Fork bomb detected', severity: 'block' },
  { pattern: /\b(sudo|su|doas|runas)\b/i, reason: 'Privileged elevation requires explicit approval', severity: 'approve' },
  { pattern: /\b(curl|wget|iwr)\b.*\|\s*(sh|bash|zsh|pwsh|powershell)/i, reason: 'Piping remote script to shell requires approval', severity: 'approve' },
  { pattern: /\b(npm\s+install\s+-g|pip\s+install|brew\s+install|apt-get\s+install|choco\s+install)\b/i, reason: 'Installing dependencies requires approval', severity: 'approve' },
  { pattern: /\bgit\s+push\b/i, reason: 'Pushing to remote Git repository requires approval', severity: 'approve' },
  { pattern: /\b(DROP\s+DATABASE|DROP\s+TABLE|TRUNCATE\s+TABLE)\b/i, reason: 'Destructive SQL operation requires approval', severity: 'approve' },
  { pattern: /\b(rm\s+-rf|del\s+\/s|Remove-Item\s+.*-Recurse)\b/i, reason: 'Recursive deletion requires approval', severity: 'approve' },
];

export interface PathValidationResult {
  allowed: boolean;
  resolvedPath: string;
  insideWorkspace: boolean;
  isProtected: boolean;
  reason?: string;
}

export async function validatePath(
  targetPath: string,
  workspaceRoot: string,
): Promise<PathValidationResult> {
  const rootResolved = await fs.realpath(workspaceRoot).catch(() => path.resolve(workspaceRoot));
  const candidate = path.isAbsolute(targetPath)
    ? path.resolve(targetPath)
    : path.resolve(rootResolved, targetPath);

  let resolvedPath = candidate;
  try {
    resolvedPath = await fs.realpath(candidate);
  } catch {
    // If file doesn't exist yet, resolve its nearest existing parent to catch symlink escapes
    let parent = path.dirname(candidate);
    while (parent !== path.dirname(parent)) {
      try {
        const realParent = await fs.realpath(parent);
        resolvedPath = path.join(realParent, path.relative(parent, candidate));
        break;
      } catch {
        parent = path.dirname(parent);
      }
    }
  }

  const rel = path.relative(rootResolved, resolvedPath);
  const insideWorkspace = rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));

  const lower = resolvedPath.toLowerCase();
  const isProtected = PROTECTED_PATH_PREFIXES.some((prefix) => {
    const p = prefix.toLowerCase();
    return lower === p || lower.startsWith(p + '/') || lower.startsWith(p + '\\');
  });

  if (isProtected) {
    return {
      allowed: false,
      resolvedPath,
      insideWorkspace,
      isProtected: true,
      reason: `Protected system/credential path: ${resolvedPath}`,
    };
  }

  return {
    allowed: insideWorkspace,
    resolvedPath,
    insideWorkspace,
    isProtected: false,
    reason: insideWorkspace ? undefined : `Path is outside authorized workspace (${rootResolved})`,
  };
}

export function inspectCommand(
  command: string,
  profile: PermissionProfile,
  workspaceRoot?: string,
  /** Whether the system can confine the command. Without it, running project code needs a yes. */
  confined = canConfineCommands(),
): { allowed: boolean; requiresApproval: boolean; reason?: string } {
  for (const rule of BLOCKED_COMMAND_PATTERNS) {
    if (rule.pattern.test(command)) {
      if (rule.severity === 'block') {
        return { allowed: false, requiresApproval: false, reason: rule.reason };
      }
      return { allowed: true, requiresApproval: true, reason: rule.reason };
    }
  }

  if (profile === 'read-only') {
    const readOnlySafe = /^(ls|cat|head|tail|pwd|git\s+status|git\s+diff|git\s+log|rg|grep|which|echo)\b/i;
    if (!readOnlySafe.test(command.trim()) || SHELL_INDIRECTION.test(command) || /[;&|<>\n]/.test(command)) {
      return {
        allowed: true,
        requiresApproval: true,
        reason: 'Command execution in read-only profile requires explicit approval',
      };
    }
    return { allowed: true, requiresApproval: false };
  }

  const reason = needsApproval(command, workspaceRoot, confined);
  return reason ? { allowed: true, requiresApproval: true, reason } : { allowed: true, requiresApproval: false };
}

const SHELL_INDIRECTION = /`|\$\(|\$\{|<\(|\beval\b|\bxargs\b|\s-exec\b/;

/** Look at or arrange files without running anything from the project. */
const FILE_COMMANDS: RegExp[] = [
  /^(?:ls|cat|head|tail|pwd|wc|sort|uniq|diff|file|stat|tree|echo|printf|true|test|which|date|mkdir|touch|cp|mv|cd)\b/,
  /^(?:rg|grep|egrep|jq)\b/,
  /^find\b(?!.*\s-(?:delete|ok|okdir|execdir|fprint)\b)/,
  /^git\s+(?:status|diff|log|show|branch(?!\s+-[dDmM])|blame|ls-files|rev-parse|init|add|stash\s+list)\b/,
];

/** Development commands that run project code. Everything not listed is asked about. */
const PROJECT_COMMANDS: RegExp[] = [
  /^(?:npm|pnpm|yarn)\s+(?:test|t|(?:run|run-script)\s+[\w:.-]+|start|build|lint|typecheck)\b/,
  /^(?:npx|pnpm\s+exec|yarn)\s+(?:--no-install\s+)?(?:tsc|eslint|prettier|vitest|jest|mocha|playwright\s+test)\b/,
  /^(?:node|tsc|deno\s+(?:test|check|lint|fmt)|bun\s+test)\b/,
  /^(?:python3?|pytest|ruff|mypy|black)\b(?!.*\s-m\s+(?:pip|ensurepip|http))/,
  /^dotnet\s+(?:build|test|run|format|--version|--info)\b/,
  /^(?:go\s+(?:build|test|vet|fmt|run)|cargo\s+(?:build|test|check|clippy|fmt|run)|mvn\s+(?:-o\s+)?test|gradle\s+test|make|php\s+-l|ruby\s+-c)\b/,
];

function needsApproval(command: string, workspaceRoot: string | undefined, confined: boolean): string | null {
  if (SHELL_INDIRECTION.test(command)) return 'Command substitution hides what will run, so it requires approval';
  for (const raw of command.replace(/\d?>&\d/g, ' ').split(/&&|\|\||[;|&\n]/)) {
    const part = raw.trim();
    if (!part) continue;
    if (/^\w+=/.test(part)) return 'Setting environment variables for a command requires approval';
    const project = PROJECT_COMMANDS.some((re) => re.test(part));
    if (project && !confined) return 'This system cannot confine commands, so running project code requires approval';
    if (!project && !FILE_COMMANDS.some((re) => re.test(part))) return `"${part.split(/\s+/).slice(0, 3).join(' ')}" is not a routine project command and requires approval`;
    const outside = pathOutside(part, workspaceRoot);
    if (outside) return `Command refers to "${outside}", which is outside the project`;
  }
  return null;
}

function pathOutside(part: string, workspaceRoot?: string): string | null {
  for (const token of part.match(/"[^"]*"|'[^']*'|[^\s"'<>=]+/g) ?? []) {
    const t = token.replace(/^["']|["']$/g, '');
    if (/^~|\$HOME\b|\$\w+/.test(t)) return t;
    if (/(?:^|\/)\.\.(?:\/|$)/.test(t)) return t;
    if (path.isAbsolute(t) && !/^\/dev\/null$/.test(t)) {
      if (!workspaceRoot) return t;
      const rel = path.relative(workspaceRoot, t);
      if (rel.startsWith('..') || path.isAbsolute(rel)) return t;
    }
  }
  return null;
}
