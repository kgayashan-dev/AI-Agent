import { existsSync } from 'node:fs';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

const PASS_THROUGH = /^(?:PATH|HOME|USER|LOGNAME|SHELL|LANG|LC_\w+|TERM|TMPDIR|TEMP|TMP|SystemRoot|ComSpec|PATHEXT|APPDATA|LOCALAPPDATA|ProgramFiles|NVM_\w+|VOLTA_HOME|JAVA_HOME|DOTNET_ROOT|PYENV_ROOT|PLAYWRIGHT_BROWSERS_PATH)$/i;

/** Tokens and keys in the app's own environment are none of a generated command's business. */
export function commandEnvironment(source: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const out: NodeJS.ProcessEnv = { CI: '1', NO_COLOR: '1' };
  for (const [k, v] of Object.entries(source)) if (PASS_THROUGH.test(k)) out[k] = v;
  return out;
}

const SANDBOX_EXEC = '/usr/bin/sandbox-exec';

export function canConfineCommands(): boolean {
  return process.platform === 'darwin' && existsSync(SANDBOX_EXEC);
}

const quote = (p: string) => `"${p.replace(/(["\\])/g, '\\$1')}"`;

/**
 * Operating-system confinement for commands that run without asking the user: they can write only
 * inside the workspace and temporary folders, cannot read credentials, and can reach only this
 * machine. Returns null where the platform has no equivalent.
 */
export async function confinedCommand(command: string, workspaceRoot: string): Promise<{ file: string; args: string[] } | null> {
  if (!canConfineCommands()) return null;
  const real = async (p: string) => fs.realpath(p).catch(() => p);
  const home = os.homedir();
  const writable = [await real(workspaceRoot), await real(os.tmpdir()), '/private/tmp', path.join(home, '.npm', '_logs'), path.join(home, '.cache')];
  const secret = ['.ssh', '.aws', '.gnupg', '.config/gh', '.netrc', '.npmrc', '.docker', '.kube', '.nexora', 'Library/Keychains', 'Library/Application Support/Google', 'Library/Cookies'].map((p) => path.join(home, p));
  const profile = [
    '(version 1)',
    '(allow default)',
    '(deny network*)',
    // Bind and accept locally. A "local ip" rule on outbound traffic would match every connection.
    '(allow network-bind network-inbound (local ip "localhost:*"))',
    '(allow network-outbound (remote ip "localhost:*"))',
    '(deny file-write*)',
    `(allow file-write* ${writable.map((p) => `(subpath ${quote(p)})`).join(' ')} (literal "/dev/null") (literal "/dev/tty") (regex #"^/dev/fd/"))`,
    `(deny file-read* ${secret.map((p) => `(subpath ${quote(p)})`).join(' ')})`,
    // The project may itself live below one of the denied folders.
    `(allow file-read* (subpath ${quote(await real(workspaceRoot))}))`,
  ].join('\n');
  return { file: SANDBOX_EXEC, args: ['-p', profile, '/bin/sh', '-c', command] };
}
