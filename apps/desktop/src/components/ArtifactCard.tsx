import React, { useState } from 'react';
import { AlertTriangle, Archive, CheckCircle2, Copy, Database, Download, Eye, FileCode2, FileText, FolderOpen, Globe, HardDriveDownload, Image, MoreHorizontal, RefreshCw, Table, Trash2, type LucideIcon } from 'lucide-react';
import { API, call } from '../api.js';
import { cx, desktop, isMac, Menu, useConfirm } from './ui.js';

export interface ArtifactItem {
  id: string;
  filename: string;
  fileType: string;
  category: string;
  fileSize: number;
  filePath: string;
  sourceDir?: string;
  conversationId: string;
  workspaceRoot: string;
  createdAt: string;
  version: number;
  verificationStatus: 'verified' | 'corrupted' | 'failed' | 'missing' | 'invalidated';
  artifactState?: 'current' | 'previous' | 'pending' | 'verified' | 'failed' | 'invalidated';
  taskExecutionId?: string;
  sha256?: string;
  fileCount?: number;
  entriesPreview?: string[];
  description?: string;
  missing?: boolean;
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

const ICONS: Record<string, LucideIcon> = { zip: Archive, web: Globe, image: Image, spreadsheet: Table, sql: Database, document: FileText };
export const revealLabel = isMac ? 'Show in Finder' : 'Show in folder';

interface ArtifactCardProps {
  artifact: ArtifactItem;
  onRefresh: () => void;
  onPreview: (artifact: ArtifactItem) => void;
}

export function ArtifactCard({ artifact: a, onRefresh, onPreview }: ArtifactCardProps) {
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState('');
  const confirm = useConfirm();
  const withdrawn = a.verificationStatus === 'invalidated' || a.artifactState === 'invalidated';
  const intact = a.verificationStatus === 'verified' && !withdrawn && !a.missing;
  const Icon = ICONS[a.category] ?? FileCode2;

  const act = async (work: () => Promise<unknown>) => {
    setBusy(true);
    setNote('');
    try {
      await work();
    } catch (err) {
      setNote((err as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const download = () => {
    const link = document.createElement('a');
    link.href = `${API}/artifacts/${a.id}/download`;
    link.download = a.filename;
    link.click();
  };
  const saveAs = () =>
    act(async () => {
      if (!desktop) return download();
      const result = await desktop.saveArtifactAs(a.filePath, a.filename);
      if (result.error) throw new Error(result.error);
    });
  const remove = async () => {
    if (!(await confirm({ title: `Remove ${a.filename}?`, body: 'It disappears from this list. The file itself stays on your disk.', action: 'Remove' }))) return;
    await act(() => call(`/artifacts/${a.id}`, 'DELETE'));
    onRefresh();
  };
  const createAgain = () =>
    act(async () => {
      await call('/artifacts/zip', 'POST', { sourceDir: a.sourceDir, outputFilename: a.filename, conversationId: a.conversationId });
      onRefresh();
    });

  const facts = [a.fileType, formatBytes(a.fileSize), a.fileCount !== undefined && `${a.fileCount} ${a.fileCount === 1 ? 'file' : 'files'}`, new Date(a.createdAt).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })];
  const text = withdrawn
    ? 'Withdrawn: this file from an earlier version is empty, incomplete or contains files that do not belong in it. It is still on your disk.'
    : a.description;
  return (
    <article className="card space-y-3 p-3.5" aria-label={a.filename}>
      <div className="flex items-start gap-3">
        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-hover text-accent-ink"><Icon className="h-[18px] w-[18px]" aria-hidden /></span>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
            <span className="min-w-0 break-words text-ui font-semibold [overflow-wrap:anywhere]">{a.filename}</span>
            <span className="text-xs text-faint">v{a.version}</span>
            {a.artifactState === 'previous' && <span className="badge bg-hover text-muted">Older version</span>}
            <span className={cx('badge', intact ? 'bg-ok/15 text-ok' : 'bg-bad/15 text-bad')} title={a.sha256 && `SHA-256: ${a.sha256}`}>
              {intact ? <CheckCircle2 className="h-3 w-3" aria-hidden /> : <AlertTriangle className="h-3 w-3" aria-hidden />}
              {a.missing ? 'Missing' : intact ? 'File intact' : withdrawn ? 'Withdrawn' : a.verificationStatus}
            </span>
          </div>
          <p className="text-xs text-faint">{facts.filter(Boolean).join(' · ')}</p>
        </div>
      </div>
      {text && <p className="text-ui text-muted">{text}</p>}
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" disabled={!intact} onClick={download} className="btn-primary"><Download className="h-3.5 w-3.5" aria-hidden /> Download</button>
        <button type="button" disabled={!intact || busy} onClick={saveAs} className="btn"><HardDriveDownload className="h-3.5 w-3.5" aria-hidden /> Save as…</button>
        <button type="button" disabled={!intact} onClick={() => onPreview(a)} className="btn"><Eye className="h-3.5 w-3.5" aria-hidden /> Contents</button>
        <Menu
          label={`More for ${a.filename}`}
          align="end"
          className="btn ml-auto px-2"
          items={[
            ...(desktop && !a.missing ? [{ label: revealLabel, icon: FolderOpen, onSelect: () => void desktop!.revealInFinder(a.filePath) }] : []),
            ...(desktop && a.sourceDir ? [{ label: 'Open project folder', icon: FolderOpen, onSelect: () => void desktop!.openPath(a.sourceDir!) }] : []),
            { label: 'Copy path', icon: Copy, onSelect: () => void navigator.clipboard.writeText(a.filePath) },
            ...(a.category === 'zip' && a.sourceDir ? [{ label: 'Create again', icon: RefreshCw, onSelect: () => void createAgain() }] : []),
            'separator',
            { label: 'Remove from list', icon: Trash2, danger: true, onSelect: () => void remove() },
          ]}
        >
          <MoreHorizontal className="h-4 w-4" aria-hidden />
        </Menu>
      </div>
      {note && <p role="alert" className="text-xs text-bad">{note}</p>}
    </article>
  );
}
