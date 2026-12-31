import React, { useCallback, useEffect, useState } from 'react';
import { ArrowLeft, Check, ChevronRight, Copy, File, Folder, FolderOpen, RefreshCw } from 'lucide-react';
import { API, call } from '../api.js';
import { revealLabel } from './ArtifactCard.js';
import { cx, desktop, IconButton } from './ui.js';

interface Entry {
  name: string;
  isDir: boolean;
}
const query = (sessionId: string, path: string) => new URLSearchParams({ sessionId, path }).toString();

function Level({ sessionId, path, depth, version, onOpen }: { sessionId: string; path: string; depth: number; version: number; onOpen: (path: string) => void }) {
  const [entries, setEntries] = useState<Entry[] | null>(null);
  const [error, setError] = useState('');
  const [open, setOpen] = useState<Record<string, boolean>>({});
  useEffect(() => {
    let current = true;
    setError('');
    call<{ items: Entry[] }>(`/workspace/tree?${query(sessionId, path)}`).then(
      (r) => current && setEntries(r.items),
      (e: Error) => current && setError(e.message),
    );
    return () => void (current = false);
  }, [sessionId, path, version]);

  const indent = { paddingLeft: 12 + depth * 14 };
  if (error) return <p style={indent} className="py-1 pr-3 text-ui text-bad">{error}</p>;
  if (entries?.length === 0) return <p style={indent} className="py-1 pr-3 text-ui text-faint">Empty</p>;
  return (
    <ul>
      {entries?.map((e) => {
        const full = path ? `${path}/${e.name}` : e.name;
        const Icon = e.isDir ? (open[e.name] ? FolderOpen : Folder) : File;
        return (
          <li key={e.name}>
            <button
              type="button"
              style={indent}
              aria-expanded={e.isDir ? Boolean(open[e.name]) : undefined}
              onClick={() => (e.isDir ? setOpen((o) => ({ ...o, [e.name]: !o[e.name] })) : onOpen(full))}
              className="flex w-full items-center gap-1.5 py-1 pr-3 text-left text-ui text-muted hover:bg-hover hover:text-ink"
            >
              <ChevronRight className={cx('h-3 w-3 shrink-0 transition-transform', !e.isDir && 'invisible', open[e.name] && 'rotate-90')} aria-hidden />
              <Icon className="h-3.5 w-3.5 shrink-0 text-faint" aria-hidden />
              <span className="truncate">{e.name}</span>
            </button>
            {e.isDir && open[e.name] && <Level sessionId={sessionId} path={full} depth={depth + 1} version={version} onOpen={onOpen} />}
          </li>
        );
      })}
    </ul>
  );
}

function FileView({ sessionId, path, version, onBack }: { sessionId: string; path: string; version: number; onBack: () => void }) {
  const [file, setFile] = useState<{ content?: string; fullPath?: string; error?: string }>({});
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    let current = true;
    setFile({});
    // Not call(): a refusal for a picture still carries the full path, which the reveal button needs.
    fetch(`${API}/workspace/file?${query(sessionId, path)}`)
      .then((r) => r.json())
      .catch(() => ({ error: 'The file could not be read.' }))
      .then((data) => current && setFile(data));
    return () => void (current = false);
  }, [sessionId, path, version]);
  const lines = file.content?.split('\n') ?? [];
  return (
    <div className="flex h-full flex-col">
      <div className="flex shrink-0 items-center gap-1 border-b border-line px-2 py-1">
        <IconButton icon={ArrowLeft} label="All files" onClick={onBack} />
        <span className="min-w-0 flex-1 truncate font-mono text-xs" title={path}>{path}</span>
        {file.content !== undefined && (
          <IconButton
            icon={copied ? Check : Copy}
            label={copied ? 'Copied' : 'Copy content'}
            onClick={async () => {
              await navigator.clipboard.writeText(file.content!);
              setCopied(true);
              setTimeout(() => setCopied(false), 1500);
            }}
          />
        )}
        {desktop && file.fullPath && <IconButton icon={FolderOpen} label={revealLabel} onClick={() => void desktop!.revealInFinder(file.fullPath!)} />}
      </div>
      {file.error && <p className="p-4 text-ui text-faint">{file.error}</p>}
      {file.content !== undefined && (
        <div className="flex min-h-0 flex-1 overflow-auto py-2 font-mono text-xs leading-5">
          <pre className="w-10 shrink-0 select-none pr-2 text-right text-faint" aria-hidden>{lines.map((_, i) => i + 1).join('\n')}</pre>
          <pre className="pr-3">{file.content}</pre>
        </div>
      )}
    </div>
  );
}

interface FilesPanelProps {
  sessionId: string;
  /** Changes when files may have changed. */
  version: number;
  rootName: string;
  file: string | null;
  onFile: (path: string | null) => void;
}

export function FilesPanel({ sessionId, version, rootName, file, onFile }: FilesPanelProps) {
  const [refreshed, setRefreshed] = useState(0);
  const onBack = useCallback(() => onFile(null), [onFile]);
  if (file) return <FileView sessionId={sessionId} path={file} version={version} onBack={onBack} />;
  return (
    <div className="py-1">
      <div className="flex items-center gap-1 py-1 pl-4 pr-2 text-xs text-faint">
        <span className="min-w-0 flex-1 truncate">{rootName}</span>
        <IconButton icon={RefreshCw} label="Refresh" onClick={() => setRefreshed((n) => n + 1)} />
      </div>
      <Level key={sessionId} sessionId={sessionId} path="" depth={0} version={version + refreshed} onOpen={onFile} />
    </div>
  );
}
