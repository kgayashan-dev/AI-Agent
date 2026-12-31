import React, { useState } from 'react';
import {
  Archive,
  CheckCircle2,
  Copy,
  Database,
  Download,
  Eye,
  FileCode2,
  FileText,
  FolderOpen,
  Globe,
  HardDriveDownload,
  Image as ImageIcon,
  RefreshCw,
  Table,
  Trash2,
  AlertTriangle,
} from 'lucide-react';
import { API } from '../api.js';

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

function CategoryIcon({ category }: { category: string }) {
  if (category === 'zip') return <Archive className="w-5 h-5 text-amber-500 shrink-0" />;
  if (category === 'web') return <Globe className="w-5 h-5 text-sky-500 shrink-0" />;
  if (category === 'image') return <ImageIcon className="w-5 h-5 text-pink-500 shrink-0" />;
  if (category === 'spreadsheet') return <Table className="w-5 h-5 text-emerald-500 shrink-0" />;
  if (category === 'sql') return <Database className="w-5 h-5 text-purple-500 shrink-0" />;
  if (category === 'document') return <FileText className="w-5 h-5 text-slate-400 shrink-0" />;
  return <FileCode2 className="w-5 h-5 text-indigo-500 shrink-0" />;
}

interface ArtifactCardProps {
  artifact: ArtifactItem;
  onRefresh: () => void;
  onPreview: (artifact: ArtifactItem) => void;
}

export const ArtifactCard: React.FC<ArtifactCardProps> = ({ artifact, onRefresh, onPreview }) => {
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false);

  const invalidated = artifact.verificationStatus === 'invalidated' || artifact.artifactState === 'invalidated';
  const isVerified =
    artifact.verificationStatus === 'verified' &&
    !invalidated &&
    !artifact.missing;

  const handleDownload = () => {
    const a = document.createElement('a');
    a.href = `${API}/artifacts/${artifact.id}/download`;
    a.download = artifact.filename;
    a.click();
  };

  const handleSaveAs = async () => {
    const saveApi = (window as any).nexoraDesktop?.saveArtifactAs;
    if (saveApi) {
      await saveApi(artifact.filePath, artifact.filename);
    } else {
      handleDownload();
    }
  };

  const handleReveal = async () => {
    const revealApi = (window as any).nexoraDesktop?.revealInFinder;
    if (revealApi) await revealApi(artifact.filePath);
  };

  const handleOpenProject = async () => {
    const openApi = (window as any).nexoraDesktop?.openPath;
    if (openApi) await openApi(artifact.sourceDir || artifact.workspaceRoot);
  };

  const handleCopyPath = async () => {
    await navigator.clipboard.writeText(artifact.filePath);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  const handleRegenerate = async () => {
    if (!artifact.sourceDir) return;
    setBusy(true);
    try {
      await fetch(`${API}/artifacts/zip`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sourceDir: artifact.sourceDir,
          outputFilename: artifact.filename,
          conversationId: artifact.conversationId,
        }),
      });
      onRefresh();
    } finally {
      setBusy(false);
    }
  };

  const handleDelete = async () => {
    await fetch(`${API}/artifacts/${artifact.id}`, { method: 'DELETE' });
    onRefresh();
  };

  return (
    <div className="rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-3.5 shadow-sm space-y-2.5">
      <div className="flex items-start justify-between gap-2">
        <div className="flex items-start gap-2.5 min-w-0">
          <CategoryIcon category={artifact.category} />
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <span className="font-semibold text-xs truncate">{artifact.filename}</span>
              <span className="text-[10px] px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-500">
                v{artifact.version}
              </span>
              {artifact.artifactState === 'current' && (
                <span className="text-[10px] px-1.5 py-0.5 rounded bg-indigo-500/15 text-indigo-400 font-semibold">
                  CURRENT
                </span>
              )}
              {artifact.artifactState === 'previous' && (
                <span className="text-[10px] px-1.5 py-0.5 rounded bg-slate-500/15 text-slate-400">
                  HISTORICAL
                </span>
              )}
            </div>
            <div className="text-[11px] text-slate-500 flex flex-wrap gap-x-2">
              <span>{artifact.fileType}</span>
              <span>· {formatBytes(artifact.fileSize)}</span>
              {artifact.fileCount !== undefined && <span>· {artifact.fileCount} files</span>}
              <span>· {new Date(artifact.createdAt).toLocaleString()}</span>
            </div>
          </div>
        </div>

        <span
          className={`shrink-0 inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-semibold uppercase ${
            isVerified
              ? 'bg-emerald-500/15 text-emerald-500'
              : 'bg-rose-500/15 text-rose-500'
          }`}
        >
          {isVerified ? <CheckCircle2 className="w-3 h-3" /> : <AlertTriangle className="w-3 h-3" />}
          {artifact.missing ? 'Missing' : isVerified ? 'File intact' : artifact.verificationStatus}
        </span>
      </div>

      {(invalidated || artifact.description) && (
        <p className="text-xs text-slate-600 dark:text-slate-300">
          {invalidated ? 'Withdrawn: this file from an earlier version is empty, incomplete or contains files that do not belong in it. It is still on your disk.' : artifact.description}
        </p>
      )}

      {artifact.sha256 && (
        <div className="text-[10px] font-mono text-slate-400 truncate">
          SHA-256: {artifact.sha256}
        </div>
      )}

      <div className="flex flex-wrap gap-1.5 pt-1 border-t border-slate-100 dark:border-slate-800 text-[11px]">
        <button
          disabled={!isVerified}
          onClick={handleDownload}
          className="px-2 py-1 rounded bg-indigo-600 hover:bg-indigo-500 disabled:opacity-40 text-white flex items-center gap-1"
        >
          <Download className="w-3 h-3" /> Download
        </button>
        <button
          disabled={!isVerified}
          onClick={handleSaveAs}
          className="px-2 py-1 rounded bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 disabled:opacity-40 flex items-center gap-1"
        >
          <HardDriveDownload className="w-3 h-3" /> Save As
        </button>
        <button
          disabled={!isVerified}
          onClick={() => onPreview(artifact)}
          className="px-2 py-1 rounded bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 disabled:opacity-40 flex items-center gap-1"
        >
          <Eye className="w-3 h-3" /> Preview
        </button>
        <button
          disabled={!isVerified}
          onClick={handleReveal}
          className="px-2 py-1 rounded bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 disabled:opacity-40 flex items-center gap-1"
          title="Reveal in Finder / Explorer"
        >
          <FolderOpen className="w-3 h-3" /> Reveal
        </button>
        {artifact.sourceDir && (
          <button
            onClick={handleOpenProject}
            className="px-2 py-1 rounded bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 flex items-center gap-1"
          >
            Open Source
          </button>
        )}
        <button
          onClick={handleCopyPath}
          className="px-2 py-1 rounded bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 flex items-center gap-1"
        >
          <Copy className="w-3 h-3" /> {copied ? 'Copied' : 'Copy Path'}
        </button>
        {artifact.category === 'zip' && artifact.sourceDir && (
          <button
            disabled={busy}
            onClick={handleRegenerate}
            className="px-2 py-1 rounded bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 flex items-center gap-1"
          >
            <RefreshCw className={`w-3 h-3 ${busy ? 'animate-spin' : ''}`} /> Regenerate
          </button>
        )}
        <button
          onClick={handleDelete}
          className="px-2 py-1 rounded text-rose-500 hover:bg-rose-500/10 flex items-center gap-1 ml-auto"
          title="Delete artifact"
        >
          <Trash2 className="w-3 h-3" />
        </button>
      </div>
    </div>
  );
};
