import React, { useEffect, useMemo, useState } from 'react';
import { call } from '../api.js';
import { ArtifactCard, type ArtifactItem, formatBytes } from './ArtifactCard.js';
import { Dialog } from './ui.js';

interface ArtifactsPanelProps {
  artifacts: ArtifactItem[];
  onRefresh: () => void;
  onPreview: (artifact: ArtifactItem) => void;
}

const TYPES = { all: 'All types', zip: 'ZIP archives', code: 'Source code', web: 'Web pages', data: 'JSON and CSV', sql: 'SQL scripts', document: 'Documents' };
const ORDER = {
  newest: { label: 'Newest', compare: (a: ArtifactItem, b: ArtifactItem) => b.createdAt.localeCompare(a.createdAt) },
  oldest: { label: 'Oldest', compare: (a: ArtifactItem, b: ArtifactItem) => a.createdAt.localeCompare(b.createdAt) },
  name: { label: 'Name', compare: (a: ArtifactItem, b: ArtifactItem) => a.filename.localeCompare(b.filename) },
  size: { label: 'Size', compare: (a: ArtifactItem, b: ArtifactItem) => b.fileSize - a.fileSize },
};

export function ArtifactsPanel({ artifacts, onRefresh, onPreview }: ArtifactsPanelProps) {
  const [search, setSearch] = useState('');
  const [type, setType] = useState('all');
  const [order, setOrder] = useState<keyof typeof ORDER>('newest');
  const shown = useMemo(() => {
    const q = search.trim().toLowerCase();
    return artifacts
      .filter((a) => (type === 'all' || a.category === type) && (!q || `${a.filename} ${a.description ?? ''}`.toLowerCase().includes(q)))
      .sort(ORDER[order].compare);
  }, [artifacts, search, type, order]);

  if (artifacts.length === 0) return <p className="p-4 text-ui text-faint">Finished downloads of this conversation appear here.</p>;
  return (
    <div className="space-y-3 p-3">
      <div className="flex flex-wrap gap-2">
        <input type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search" aria-label="Search artifacts" className="field min-w-32 flex-1 py-1.5" />
        <select value={type} onChange={(e) => setType(e.target.value)} aria-label="Type" className="field w-auto py-1.5">
          {Object.entries(TYPES).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
        </select>
        <select value={order} onChange={(e) => setOrder(e.target.value as keyof typeof ORDER)} aria-label="Order" className="field w-auto py-1.5">
          {Object.entries(ORDER).map(([id, o]) => <option key={id} value={id}>{o.label}</option>)}
        </select>
      </div>
      {shown.length === 0 && <p className="text-ui text-faint">Nothing found.</p>}
      {shown.map((a) => <ArtifactCard key={a.id} artifact={a} onRefresh={onRefresh} onPreview={onPreview} />)}
    </div>
  );
}

export function PreviewDialog({ artifact, onClose }: { artifact: ArtifactItem; onClose: () => void }) {
  const [data, setData] = useState<{ type?: 'zip' | 'text'; entries?: Array<{ name: string; size: number }>; content?: string; error?: string }>({});
  useEffect(() => {
    call(`/artifacts/${artifact.id}/preview`).then(setData, (err: Error) => setData({ error: err.message }));
  }, [artifact.id]);
  return (
    <Dialog title={artifact.filename} onClose={onClose} wide>
      {(close) => (
        <>
          <div className="min-h-0 overflow-auto rounded-lg border border-line bg-side p-3 font-mono text-xs">
            {data.error && <p className="text-bad">{data.error}</p>}
            {data.type === 'text' && <pre className="whitespace-pre-wrap">{data.content}</pre>}
            {data.type === 'zip' && (
              <ul className="divide-y divide-line">
                {data.entries?.map((e) => (
                  <li key={e.name} className="flex justify-between gap-4 py-1"><span className="min-w-0 break-all">{e.name}</span><span className="shrink-0 text-faint">{formatBytes(e.size)}</span></li>
                ))}
              </ul>
            )}
          </div>
          <div className="flex justify-end"><button type="button" autoFocus onClick={close} className="btn">Close</button></div>
        </>
      )}
    </Dialog>
  );
}
