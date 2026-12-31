export interface DiffEntry {
  path: string;
  action: string;
  unifiedDiff: string;
}

export interface DiffLine {
  kind: 'add' | 'del' | 'same' | 'gap';
  text: string;
  /** Line number in the new file, or in the old one for a removed line. */
  line?: number;
}

/**
 * Finds the lines that did not change inside a removed and re-added run. Stored diffs list everything
 * after the first change as removed and added again, which hides what really changed.
 */
function alignRun(del: DiffLine[], add: DiffLine[]): DiffLine[] {
  const [n, m] = [del.length, add.length];
  if (n === 0 || m === 0 || n * m > 4_000_000) return [...del, ...add];
  // common[i][j]: length of the longest common part of del from i and add from j.
  const common = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
  for (let i = n - 1; i >= 0; i--)
    for (let j = m - 1; j >= 0; j--) common[i][j] = del[i].text === add[j].text ? common[i + 1][j + 1] + 1 : Math.max(common[i + 1][j], common[i][j + 1]);
  const out: DiffLine[] = [];
  let added: DiffLine[] = [];
  let [i, j] = [0, 0];
  while (i < n || j < m) {
    if (i < n && j < m && del[i].text === add[j].text) {
      out.push(...added, { ...add[j++], kind: 'same' });
      added = [];
      i++;
    } else if (i < n && (j === m || common[i + 1][j] >= common[i][j + 1])) out.push(del[i++]);
    else added.push(add[j++]);
  }
  return [...out, ...added];
}

/** Leaves out unchanged lines that are far from any change. */
function trimUnchanged(lines: DiffLine[]): DiffLine[] {
  const near = new Uint8Array(lines.length);
  lines.forEach((l, i) => l.kind !== 'same' && near.fill(1, Math.max(0, i - 3), i + 4));
  const last = near.lastIndexOf(1);
  return lines.flatMap((l, i): DiffLine[] => (near[i] ? [l] : i > 0 && near[i - 1] && i < last ? [{ kind: 'gap', text: '' }] : []));
}

/** Reads a unified diff. Within a changed run, removed lines come before added ones, which reads better. */
export function parseDiff(diff: string): DiffLine[] {
  const out: DiffLine[] = [];
  let oldLine = 0;
  let newLine = 0;
  let inHunk = false;
  let removed: DiffLine[] = [];
  let added: DiffLine[] = [];
  const flush = () => {
    out.push(...alignRun(removed, added));
    [removed, added] = [[], []];
  };
  for (const raw of diff.replace(/\n$/, '').split('\n')) {
    const hunk = raw.match(/^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/);
    if (hunk) {
      flush();
      if (inHunk) out.push({ kind: 'gap', text: '' });
      [oldLine, newLine, inHunk] = [Number(hunk[1]), Number(hunk[2]), true];
    } else if (!inHunk || raw.startsWith('\\')) {
      continue; // The --- and +++ header, or "\ No newline at end of file".
    } else if (raw.startsWith('+')) added.push({ kind: 'add', text: raw.slice(1), line: newLine++ });
    else if (raw.startsWith('-')) removed.push({ kind: 'del', text: raw.slice(1), line: oldLine++ });
    else {
      flush();
      out.push({ kind: 'same', text: raw.slice(1), line: newLine++ });
      oldLine++;
    }
  }
  flush();
  return trimUnchanged(out);
}

export interface FileChange {
  path: string;
  created: boolean;
  deleted: boolean;
  added: number;
  removed: number;
  /** Newest first, as they arrive. */
  edits: DiffLine[][];
}

export function groupByFile(diffs: DiffEntry[]): FileChange[] {
  const files = new Map<string, FileChange>();
  for (const d of diffs) {
    const lines = parseDiff(d.unifiedDiff || '');
    const file = files.get(d.path) ?? { path: d.path, created: false, deleted: d.action === 'delete', added: 0, removed: 0, edits: [] };
    files.set(d.path, file);
    file.created ||= d.action === 'create';
    file.added += lines.filter((l) => l.kind === 'add').length;
    file.removed += lines.filter((l) => l.kind === 'del').length;
    if (lines.length > 0) file.edits.push(lines);
  }
  return [...files.values()];
}
