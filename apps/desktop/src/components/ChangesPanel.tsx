import React from 'react';
import { ChevronRight, FileSearch } from 'lucide-react';
import type { DiffLine, FileChange } from '../diff.js';
import { cx, IconButton } from './ui.js';

const TONE: Record<DiffLine['kind'], string> = { add: 'bg-ok/10', del: 'bg-bad/10', same: '', gap: '' };
const SIGN: Record<DiffLine['kind'], string> = { add: '+', del: '−', same: '', gap: '' };
const MAX_LINES = 600;

function Diff({ lines }: { lines: DiffLine[] }) {
  return (
    <div className="overflow-x-auto font-mono text-xs leading-5">
      <div className="w-max min-w-full">
        {lines.slice(0, MAX_LINES).map((l, i) =>
          l.kind === 'gap' ? (
            <div key={i} className="my-1 select-none bg-side px-3 text-faint" aria-hidden>⋯</div>
          ) : (
            <div key={i} className={cx('flex', TONE[l.kind])}>
              <span className="w-10 shrink-0 select-none pr-2 text-right tabular-nums text-faint">{l.line}</span>
              <span className={cx('w-4 shrink-0 select-none', l.kind === 'add' ? 'text-ok' : 'text-bad')}>{SIGN[l.kind]}</span>
              <span className="whitespace-pre pr-3">{l.text || ' '}</span>
            </div>
          ),
        )}
      </div>
      {lines.length > MAX_LINES && <p className="px-3 py-2 font-sans text-faint">{lines.length - MAX_LINES} more lines. Open the file to see everything.</p>}
    </div>
  );
}

export function Counts({ added, removed }: { added: number; removed: number }) {
  return (
    <span className="shrink-0 text-xs tabular-nums">
      <span className="text-ok">+{added}</span> <span className="text-bad">−{removed}</span>
    </span>
  );
}

export function ChangesPanel({ files, onOpenFile }: { files: FileChange[]; onOpenFile: (path: string) => void }) {
  if (files.length === 0) return <p className="p-4 text-ui text-faint">When NEXORA changes files in this conversation, you see the changes here.</p>;
  return (
    <div className="divide-y divide-line">
      {files.map((f, i) => (
        <details key={f.path} open={i < 3} className={cx('group/file', i >= 3 && '[contain-intrinsic-size:auto_none_auto_32px] [content-visibility:auto]')}>
          <summary className="flex cursor-pointer select-none list-none items-center gap-2 px-3 py-1.5 text-ui hover:bg-hover">
            <ChevronRight className="h-3.5 w-3.5 shrink-0 text-faint transition-transform group-open/file:rotate-90" aria-hidden />
            <span className="min-w-0 flex-1 truncate font-mono text-xs" title={f.path}>{f.path}</span>
            {f.created && <span className="badge bg-ok/15 text-ok">New</span>}
            {f.deleted && <span className="badge bg-bad/15 text-bad">Deleted</span>}
            <Counts added={f.added} removed={f.removed} />
            {!f.deleted && (
              <IconButton
                icon={FileSearch}
                label={`Open ${f.path}`}
                onClick={(e) => {
                  e.preventDefault();
                  onOpenFile(f.path);
                }}
              />
            )}
          </summary>
          {f.edits.length === 0 && <p className="px-9 pb-3 text-xs text-faint">The content did not change.</p>}
          {f.edits.map((lines, n) => (
            <div key={n} className="pb-2">
              {f.edits.length > 1 && <p className="px-9 py-1 text-xs text-faint">{n === 0 ? 'Latest change' : `Change ${f.edits.length - n} of ${f.edits.length}`}</p>}
              <Diff lines={lines} />
            </div>
          ))}
        </details>
      ))}
    </div>
  );
}
