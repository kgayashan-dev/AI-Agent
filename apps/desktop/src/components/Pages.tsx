import React, { useCallback, useEffect, useState } from 'react';
import { CheckCircle2, Download, Play, RotateCcw, Trash2, XCircle } from 'lucide-react';
import { API, call, readEvents } from '../api.js';
import { cx, desktop, useConfirm } from './ui.js';

function Page({ title, about, action, children }: { title: string; about: string; action?: React.ReactNode; children: React.ReactNode }) {
  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      <div className="mx-auto max-w-4xl space-y-6 px-6 pb-12 pt-4">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h1 className="text-xl font-semibold">{title}</h1>
            <p className="text-ui text-muted">{about}</p>
          </div>
          {action}
        </div>
        {children}
      </div>
    </div>
  );
}
const ErrorNote = ({ text }: { text: string }) => (text ? <p role="alert" className="rounded-lg border border-bad/40 bg-bad/10 px-3 py-2 text-ui text-bad">{text}</p> : null);

const FIT: Record<string, { label: string; tone: string }> = {
  optimal: { label: 'Runs well here', tone: 'bg-ok/15 text-ok' },
  tight: { label: 'Tight on memory', tone: 'bg-warn/15 text-warn' },
};

interface ModelsPageProps {
  catalog: any[];
  hardware: any;
  selected: string;
  onSelect: (id: string) => void;
  onChanged: () => Promise<void>;
}

export function ModelsPage({ catalog, hardware, selected, onSelect, onChanged }: ModelsPageProps) {
  const [pulling, setPulling] = useState<{ id: string; text: string } | null>(null);
  const [error, setError] = useState('');
  const confirm = useConfirm();
  const pull = async (id: string) => {
    setError('');
    setPulling({ id, text: 'Starting…' });
    try {
      const res = await fetch(`${API}/models/pull`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ model: id }) });
      if (!res.ok) throw new Error((await res.json().catch(() => null))?.error || `Server error ${res.status}`);
      for await (const p of readEvents(res)) {
        if (p.type === 'error') throw new Error(p.payload?.message);
        setPulling({ id, text: `${p.status}${p.total ? ` ${Math.round(((p.completed || 0) / p.total) * 100)}%` : ''}` });
      }
    } catch (err) {
      setError(`${id} was not downloaded: ${(err as Error).message}`);
    } finally {
      setPulling(null);
      await onChanged();
    }
  };
  const remove = async (m: any) => {
    if (!(await confirm({ title: `Delete ${m.name}?`, body: `This frees ${m.fileSizeGB} GB. To use the model again you have to download it again.`, action: 'Delete' }))) return;
    await call(`/models/${encodeURIComponent(m.id)}`, 'DELETE').catch((err: Error) => setError(err.message));
    await onChanged();
  };
  return (
    <Page title="Models" about={hardware ? `They run on this computer: ${hardware.totalRamGB} GB memory, ${hardware.gpu?.name}` : 'They run on this computer'}>
      <ErrorNote text={error} />
      <ul className="space-y-2">
        {catalog.map((m) => {
          const fit = FIT[m.compatibility.level] ?? { label: 'Too large', tone: 'bg-bad/15 text-bad' };
          return (
            <li key={m.id} className="card flex flex-wrap items-center gap-x-4 gap-y-3 p-4">
              <div className="min-w-72 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-[14px] font-semibold">{m.name}</span>
                  <span className={cx('badge', fit.tone)}>{fit.label}</span>
                  {selected === m.id && <span className="badge bg-accent/20 text-accent-ink">In use</span>}
                </div>
                <p className="mt-0.5 text-ui text-muted">{m.description}</p>
                <p className="mt-1 text-xs text-faint">{[m.provider, m.parameterSize, m.quantization, `${m.fileSizeGB} GB`, `context ${m.contextWindow}`, m.supportsTools ? 'can use tools' : 'no tools', m.license].join(' · ')}</p>
                {m.compatibility.warning && <p className="mt-1 text-xs text-warn">{m.compatibility.warning}</p>}
              </div>
              {m.installed ? (
                <div className="flex gap-2">
                  <button type="button" disabled={selected === m.id} onClick={() => onSelect(m.id)} className="btn">Use</button>
                  <button type="button" onClick={() => remove(m)} className="btn px-2" aria-label={`Delete ${m.name}`} title="Delete"><Trash2 className="h-3.5 w-3.5 text-bad" aria-hidden /></button>
                </div>
              ) : pulling?.id === m.id ? (
                <span role="status" className="text-ui tabular-nums text-accent-ink">{pulling!.text}</span>
              ) : (
                <button type="button" disabled={!m.compatibility.compatible || Boolean(pulling)} onClick={() => pull(m.id)} className="btn"><Download className="h-3.5 w-3.5" aria-hidden /> Download</button>
              )}
            </li>
          );
        })}
      </ul>
    </Page>
  );
}

const DECISION: Record<string, { label: string; tone: string }> = {
  allow_once: { label: 'Allowed once', tone: 'text-ok' },
  allow_session: { label: 'Allowed for the session', tone: 'text-ok' },
  allow_remember: { label: 'Always allowed', tone: 'text-ok' },
  auto_allowed: { label: 'Allowed by your settings', tone: 'text-muted' },
  deny: { label: 'Denied', tone: 'text-bad' },
  cancel_task: { label: 'Denied, task stopped', tone: 'text-bad' },
  blocked_by_sandbox: { label: 'Blocked', tone: 'text-warn' },
};
const when = (iso: string) => new Date(iso).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });

/** "write_file: /long/path/site/index.html" reads as "index.html in site". */
const checkpointName = (label: string) => {
  const parts = label.match(/^\w+: (\S.*[\\/].+)$/)?.[1].split(/[\\/]/).filter(Boolean);
  return parts && parts.length > 1 ? `${parts.at(-1)} in ${parts.at(-2)}` : label;
};

export function AuditPage({ onRestored }: { onRestored: () => void }) {
  const [logs, setLogs] = useState<any[]>([]);
  const [checkpoints, setCheckpoints] = useState<any[]>([]);
  const [note, setNote] = useState('');
  const [error, setError] = useState('');
  const confirm = useConfirm();
  const load = useCallback(async () => {
    try {
      const [a, c] = await Promise.all([call<any[]>('/permissions/audit'), call<any[]>('/checkpoints')]);
      setLogs(a);
      setCheckpoints(c);
    } catch (err) {
      setError((err as Error).message);
    }
  }, []);
  useEffect(() => void load(), [load]);
  const run = async (work: () => Promise<unknown>, done: string) => {
    setNote('');
    setError('');
    try {
      await work();
      setNote(done);
      await load();
    } catch (err) {
      setError((err as Error).message);
    }
  };
  const restore = async (cp: any) => {
    const files: string[] = (cp.files ?? []).map((f: any) => f.path.split(/[\\/]/).pop());
    const body = `The current version of ${files.length === 1 ? files[0] : `${files.length} files`} is replaced by the one from ${when(cp.timestamp)}. Files that did not exist then are removed.`;
    if (!(await confirm({ title: `Restore ${checkpointName(cp.label)}?`, body, action: 'Restore' }))) return;
    await run(() => call(`/checkpoints/${cp.id}/restore`, 'POST'), 'Restored.');
    onRestored();
  };
  return (
    <Page
      title="Checkpoints and permissions"
      about="Go back to an earlier version of your files, and see what was allowed"
      action={<button type="button" onClick={() => run(() => call('/permissions/revoke', 'POST'), 'NEXORA will ask again for everything you had allowed.')} className="btn-danger">Forget all permissions</button>}
    >
      <ErrorNote text={error} />
      {note && <p role="status" className="text-ui text-ok">{note}</p>}
      <section className="space-y-2">
        <h2 className="text-ui font-semibold">Checkpoints</h2>
        {checkpoints.length === 0 && <p className="text-ui text-faint">None yet. One is saved before files are changed.</p>}
        <ul className="card max-h-96 divide-y divide-line overflow-y-auto empty:hidden">
          {checkpoints.map((cp) => (
            <li key={cp.id} className="flex items-center gap-3 px-3 py-2">
              <span className="min-w-0 flex-1 truncate text-ui" title={cp.label}>{checkpointName(cp.label)}</span>
              <span className="shrink-0 text-xs text-faint">{when(cp.timestamp)}</span>
              <button type="button" onClick={() => restore(cp)} className="btn py-1"><RotateCcw className="h-3 w-3" aria-hidden /> Restore</button>
            </li>
          ))}
        </ul>
      </section>
      <section className="space-y-2">
        <h2 className="text-ui font-semibold">Permission log</h2>
        {logs.length === 0 && <p className="text-ui text-faint">Nothing recorded yet.</p>}
        <ul className="card max-h-[32rem] divide-y divide-line overflow-y-auto empty:hidden">
          {logs.map((log) => {
            const decision = DECISION[log.decision] ?? { label: log.decision, tone: 'text-muted' };
            return (
              <li key={log.id} className="px-3 py-2 text-xs">
                <div className="flex items-baseline gap-3">
                  <span className="min-w-0 flex-1 truncate font-mono" title={log.action}>{log.action.startsWith(log.toolName) ? log.action : `${log.toolName} ${log.action}`}</span>
                  <span className={cx('shrink-0', decision.tone)}>{decision.label}</span>
                  <span className="shrink-0 text-faint">{when(log.timestamp)}</span>
                </div>
                <p className="text-faint">{log.reason}</p>
              </li>
            );
          })}
        </ul>
      </section>
    </Page>
  );
}

export function BenchmarksPage({ model }: { model: string }) {
  const [results, setResults] = useState<any[]>([]);
  const [running, setRunning] = useState('');
  const [error, setError] = useState('');
  const run = async (name: string, path: string, fallback: string) => {
    setRunning(name);
    setError('');
    try {
      setResults(await call(path, 'POST', { model: model === 'auto' ? fallback : model }));
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setRunning('');
    }
  };
  const passed = results.filter((r) => r.passed).length;
  return (
    <Page
      title="Benchmarks"
      about={`Small local tests for ${model === 'auto' ? 'the usual model of each suite' : model}`}
      action={
        <div className="flex gap-2">
          <button type="button" disabled={Boolean(running)} onClick={() => run('coding', '/eval/run', 'qwen2.5-coder:7b')} className="btn"><Play className="h-3.5 w-3.5" aria-hidden /> Coding</button>
          <button type="button" disabled={Boolean(running)} onClick={() => run('Sinhala', '/eval/sinhala', 'gemma3:4b')} className="btn"><Play className="h-3.5 w-3.5" aria-hidden /> Sinhala</button>
        </div>
      }
    >
      <ErrorNote text={error} />
      {running && <p role="status" className="text-ui text-muted">Running the {running} tests…</p>}
      {!running && results.length > 0 && <p className="text-ui">{passed} of {results.length} passed</p>}
      <ul className="card divide-y divide-line empty:hidden">
        {results.map((r) => (
          <li key={r.taskId} className="flex items-center gap-3 px-4 py-2.5">
            {r.passed ? <CheckCircle2 className="h-4 w-4 shrink-0 text-ok" role="img" aria-label="Passed" /> : <XCircle className="h-4 w-4 shrink-0 text-bad" role="img" aria-label="Failed" />}
            <div className="min-w-0 flex-1"><p className="text-ui font-medium">{r.taskName}</p><p className="text-xs text-muted">{r.notes}</p></div>
            <span className="shrink-0 text-xs tabular-nums text-faint">{(r.latencyMs / 1000).toFixed(1)}s{r.tokensPerSecond ? ` · ${r.tokensPerSecond} tokens/s` : ''}</span>
          </li>
        ))}
      </ul>
    </Page>
  );
}

export function SettingsPage({ config: saved, onSaved }: { config: any; onSaved: (config: any) => void }) {
  const [config, setConfig] = useState(saved);
  const [note, setNote] = useState('');
  const [error, setError] = useState('');
  const set = (change: Record<string, unknown>) => {
    setConfig({ ...config, ...change });
    setNote('');
  };
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    try {
      const updated = await call('/config', 'PUT', config);
      setConfig(updated);
      onSaved(updated);
      setNote('Saved');
    } catch (err) {
      setError((err as Error).message);
    }
  };
  const check = (key: string, title: string, hint: string) => (
    <label className="flex cursor-pointer items-start gap-3">
      <input type="checkbox" checked={Boolean(config[key])} onChange={(e) => set({ [key]: e.target.checked })} className="mt-0.5 h-4 w-4 accent-accent" />
      <span><span className="block text-ui font-medium">{title}</span><span className="block text-xs text-muted">{hint}</span></span>
    </label>
  );
  return (
    <Page title="Settings" about="Saved on this computer">
      <form onSubmit={save} className="max-w-xl space-y-5">
        <label className="block space-y-1">
          <span className="text-ui font-medium">Application name</span>
          <input value={config.appName} onChange={(e) => set({ appName: e.target.value })} className="field" />
        </label>
        <div className="space-y-1">
          <label htmlFor="output-dir" className="text-ui font-medium">Folder for projects and downloads</label>
          <div className="flex gap-2">
            <input id="output-dir" value={config.outputRootDir || ''} onChange={(e) => set({ outputRootDir: e.target.value })} className="field" />
            {desktop && (
              <button
                type="button"
                className="btn"
                onClick={async () => {
                  const chosen = await desktop!.selectFolder();
                  if (chosen) set({ outputRootDir: chosen });
                }}
              >
                Choose…
              </button>
            )}
          </div>
        </div>
        <label className="block space-y-1">
          <span className="text-ui font-medium">What NEXORA may do without asking</span>
          <select value={config.permissionProfile} onChange={(e) => set({ permissionProfile: e.target.value })} className="field">
            <option value="read-only">Read files only</option>
            <option value="workspace-rw">Change files in the project (recommended)</option>
            <option value="workspace-rw-network">Change files in the project and use the network</option>
            <option value="restricted">Nothing: ask before every action</option>
          </select>
        </label>
        {check('offlineMode', 'Work offline', 'Blocks models that are not on this computer, and tools that use the network')}
        {check('autoExportZip', 'Create a ZIP when a project is finished', 'Never for ordinary conversations')}
        <ErrorNote text={error} />
        <div className="flex items-center gap-3">
          <button type="submit" className="btn-primary">Save</button>
          {note && <span role="status" className="text-ui text-ok">{note}</span>}
        </div>
      </form>
    </Page>
  );
}
