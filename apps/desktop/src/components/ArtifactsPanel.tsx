import React, { useMemo, useState } from 'react';
import { Archive, PanelRightClose, Search, X } from 'lucide-react';
import { ArtifactCard, ArtifactItem } from './ArtifactCard.js';

interface ArtifactsPanelProps {
  open: boolean;
  onClose: () => void;
  artifacts: ArtifactItem[];
  onRefresh: () => void;
}

const API = 'http://127.0.0.1:4242/api/v1';

export const ArtifactsPanel: React.FC<ArtifactsPanelProps> = ({
  open,
  onClose,
  artifacts,
  onRefresh,
}) => {
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState('all');
  const [sortBy, setSortBy] = useState<'newest' | 'oldest' | 'name' | 'size'>('newest');
  const [previewData, setPreviewData] = useState<{
    artifact: ArtifactItem;
    type: 'zip' | 'text';
    entries?: Array<{ name: string; size: number }>;
    content?: string;
  } | null>(null);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return artifacts
      .filter((a) => (category === 'all' ? true : a.category === category))
      .filter((a) =>
        q
          ? a.filename.toLowerCase().includes(q) ||
            (a.description || '').toLowerCase().includes(q)
          : true,
      )
      .sort((a, b) => {
        if (sortBy === 'oldest') return a.createdAt.localeCompare(b.createdAt);
        if (sortBy === 'name') return a.filename.localeCompare(b.filename);
        if (sortBy === 'size') return b.fileSize - a.fileSize;
        return b.createdAt.localeCompare(a.createdAt);
      });
  }, [artifacts, search, category, sortBy]);

  const openPreview = async (artifact: ArtifactItem) => {
    const res = await fetch(`${API}/artifacts/${artifact.id}/preview`);
    if (!res.ok) return;
    const data = await res.json();
    setPreviewData({ artifact, ...data });
  };

  return (
    <>
      <aside
        style={{ width: open ? '340px' : '0px' }}
        className={`shrink-0 border-l border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/80 flex flex-col overflow-hidden transition-[width] duration-200 ease-in-out ${
          open ? 'opacity-100' : 'opacity-0 border-l-0 pointer-events-none'
        }`}
        aria-hidden={!open}
      >
        <div className="p-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
          <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-slate-500">
            <Archive className="w-4 h-4 text-amber-500" /> Artifacts ({filtered.length})
          </div>
          <button
            onClick={onClose}
            className="p-1.5 rounded hover:bg-slate-200 dark:hover:bg-slate-800 text-slate-500"
            title="Close Artifacts Panel"
          >
            <PanelRightClose className="w-4 h-4" />
          </button>
        </div>

        <div className="p-2.5 space-y-2 border-b border-slate-200 dark:border-slate-800 text-xs">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-2" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search artifacts..."
              className="w-full pl-8 pr-2 py-1.5 rounded bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700"
            />
          </div>
          <div className="flex gap-1.5">
            <select
              value={category}
              onChange={(e) => setCategory(e.target.value)}
              className="flex-1 px-2 py-1 rounded bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700"
            >
              <option value="all">All Types</option>
              <option value="zip">ZIP Archives</option>
              <option value="code">Source Code</option>
              <option value="web">Web / HTML</option>
              <option value="data">JSON / CSV</option>
              <option value="sql">SQL Scripts</option>
              <option value="document">Documents</option>
            </select>
            <select
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as typeof sortBy)}
              className="px-2 py-1 rounded bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700"
            >
              <option value="newest">Newest</option>
              <option value="oldest">Oldest</option>
              <option value="name">Name</option>
              <option value="size">Size</option>
            </select>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto p-3 space-y-3">
          {filtered.length === 0 && (
            <div className="text-center text-xs text-slate-500 py-8">
              No artifacts for this conversation yet. Ask Nexora to build and export a project as a ZIP.
            </div>
          )}
          {filtered.map((art) => (
            <ArtifactCard
              key={art.id}
              artifact={art}
              onRefresh={onRefresh}
              onPreview={openPreview}
            />
          ))}
        </div>
      </aside>

      {previewData && (
        <div className="fixed inset-0 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4 z-50">
          <div className="w-full max-w-2xl max-h-[80vh] rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 shadow-2xl flex flex-col">
            <div className="p-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <div className="font-semibold text-sm">
                Preview: {previewData.artifact.filename}
              </div>
              <button
                onClick={() => setPreviewData(null)}
                className="p-1 rounded hover:bg-slate-200 dark:hover:bg-slate-800"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto p-4 text-xs font-mono">
              {previewData.type === 'zip' ? (
                <div className="space-y-1">
                  <div className="text-slate-500 mb-2">
                    Archive Contents ({previewData.entries?.length || 0} files):
                  </div>
                  {(previewData.entries || []).map((e) => (
                    <div key={e.name} className="flex justify-between py-0.5 border-b border-slate-100 dark:border-slate-800">
                      <span>{e.name}</span>
                      <span className="text-slate-400">{e.size} B</span>
                    </div>
                  ))}
                </div>
              ) : (
                <pre className="whitespace-pre-wrap">{previewData.content}</pre>
              )}
            </div>
          </div>
        </div>
      )}
    </>
  );
};
