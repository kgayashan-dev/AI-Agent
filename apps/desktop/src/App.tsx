import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, FileDiff, FolderOpen, FolderSearch, PanelLeft, PanelRight, SquarePen, X } from 'lucide-react';
import { API, call, readEvents, uploadPicture } from './api.js';
import { applyEvent, type ChatItem, keepSteps, restoreTimeline } from './chatTimeline.js';
import { type DiffEntry, groupByFile } from './diff.js';
import { type Attachment, chooseRole, MAX_PICTURES, prepare, roleOf, type SentPicture } from './pictures.js';
import { type AgentActivityItem, AgentActivityPanel } from './components/AgentActivityPanel.js';
import { ApprovalCard, type ApprovalReq, type ApprovalScope } from './components/ApprovalCard.js';
import { type ArtifactItem, revealLabel } from './components/ArtifactCard.js';
import { ArtifactsPanel, PreviewDialog } from './components/ArtifactsPanel.js';
import { ChangesPanel, Counts } from './components/ChangesPanel.js';
import { Composer, type OperatingMode, type Strategy, usesPictures } from './components/Composer.js';
import { Conversation } from './components/Conversation.js';
import { ConversationSidebar, type Page, type SessionSummaryItem } from './components/ConversationSidebar.js';
import { FilesPanel } from './components/FilesPanel.js';
import { AuditPage, BenchmarksPage, ModelsPage, SettingsPage } from './components/Pages.js';
import { type PanelTab, SidePanel } from './components/SidePanel.js';
import { ConfirmProvider, cx, desktop, Dialog, IconButton, isMac, Menu, shortcut } from './components/ui.js';

/** What one conversation shows. */
interface View {
  id: string;
  items: ChatItem[];
  diffs: DiffEntry[];
  artifacts: ArtifactItem[];
}
/** The task in progress. It keeps its own view, so it goes on while another conversation is open. */
interface Run extends View {
  status: string;
  since: number;
}

const EMPTY: View = { id: '', items: [], diffs: [], artifacts: [] };
const folderName = (path: string) => path.split(/[\\/]/).filter(Boolean).pop() ?? '';

type Widen<T> = T extends boolean ? boolean : T extends number ? number : string;

/** State that survives a restart of the window. */
function useStored<T extends string | number | boolean>(key: string, initial: T): [Widen<T>, React.Dispatch<React.SetStateAction<Widen<T>>>] {
  const [value, setValue] = useState(() => {
    const saved = localStorage.getItem(`nexora.${key}`);
    if (saved === null) return initial as unknown as Widen<T>;
    return (typeof initial === 'boolean' ? saved === 'true' : typeof initial === 'number' ? Number(saved) || initial : saved) as Widen<T>;
  });
  useEffect(() => localStorage.setItem(`nexora.${key}`, String(value)), [key, value]);
  return [value, setValue];
}

export default function App() {
  return (
    <ConfirmProvider>
      <Workspace />
    </ConfirmProvider>
  );
}

function Workspace() {
  const [theme, setTheme] = useStored('theme', 'dark');
  const [sidebarOpen, setSidebarOpen] = useStored('chatSidebarOpen', true);
  const [sidebarWidth, setSidebarWidth] = useStored('chatSidebarWidth', 268);
  const [panelOpen, setPanelOpen] = useStored('sidePanelOpen', false);
  const [panelWidth, setPanelWidth] = useStored('sidePanelWidth', 440);
  const [model, setModel] = useStored('selectedModel', 'auto');
  const [panelTab, setPanelTab] = useState<PanelTab>('changes');
  const [openFile, setOpenFile] = useState<string | null>(null);
  const [page, setPage] = useState<Page>('workspace');
  const [mode, setMode] = useState<OperatingMode>('agent');
  const [strategy, setStrategy] = useState<Strategy>('auto');

  const [health, setHealth] = useState<{ appName?: string; workspaceRoot?: string }>({});
  const [hardware, setHardware] = useState<any>(null);
  const [catalog, setCatalog] = useState<any[]>([]);
  const [config, setConfig] = useState<any>(null);
  const [sessions, setSessions] = useState<SessionSummaryItem[]>([]);
  const [showArchived, setShowArchived] = useState(false);
  const [root, setRoot] = useState('');
  const [filesVersion, setFilesVersion] = useState(0);

  const [saved, setSaved] = useState<View>(EMPTY);
  const [run, setRun] = useState<Run | null>(null);
  const [agents, setAgents] = useState<AgentActivityItem[]>([]);
  const [approval, setApproval] = useState<ApprovalReq | null>(null);
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [attached, setAttached] = useState<Record<string, Attachment[]>>({});
  const [preparing, setPreparing] = useState(false);
  const [dropping, setDropping] = useState(false);
  const [suggestion, setSuggestion] = useState('');
  const [notice, setNotice] = useState('');
  const [preview, setPreview] = useState<ArtifactItem | null>(null);
  const [deleting, setDeleting] = useState<ChatItem | null>(null);
  /** The conversation on screen and the running task, for code that runs between renders. */
  const shownId = useRef('');
  const live = useRef<Run | null>(null);

  const view = run && run.id === saved.id ? run : saved;
  const running = view === run;
  const files = useMemo(() => groupByFile(view.diffs), [view.diffs]);
  const totals = files.reduce((t, f) => ({ added: t.added + f.added, removed: t.removed + f.removed }), { added: 0, removed: 0 });
  const title = sessions.find((s) => s.id === view.id)?.title ?? (view.items.length > 0 ? view.items[0].content.slice(0, 60) : 'New conversation');

  const attempt = async (work: () => Promise<unknown>) => {
    setNotice('');
    try {
      await work();
    } catch (err) {
      setNotice((err as Error).message);
    }
  };

  const loadSessions = useCallback(async (archived = showArchived) => {
    setSessions((await call<SessionSummaryItem[]>(`/sessions?includeArchived=${archived}`)) ?? []);
  }, [showArchived]);

  const loadSystem = useCallback(async () => {
    const [h, hw, m, c] = await Promise.all([call('/health'), call('/hardware'), call('/models'), call('/config')]);
    setHealth(h);
    setHardware(hw);
    setCatalog(m.catalog ?? []);
    setConfig(c);
  }, []);

  const loadArtifacts = async (id: string): Promise<ArtifactItem[]> => {
    if (!id) return [];
    const list = await call(`/artifacts?conversationId=${encodeURIComponent(id)}`).catch(() => []);
    return Array.isArray(list) ? list : [];
  };

  const show = (next: View) => {
    if (next.id !== shownId.current) {
      setOpenFile(null);
      setSuggestion('');
    }
    shownId.current = next.id;
    if (next.id) localStorage.setItem('nexora.activeSessionId', next.id);
    else localStorage.removeItem('nexora.activeSessionId');
    setSaved(next);
  };

  /** Reads a conversation and what goes with it. */
  const read = async (id: string): Promise<{ view: View; session: any }> => {
    const [session, artifacts] = await Promise.all([call(`/sessions/${id}`), loadArtifacts(id)]);
    return { session, view: { id, items: restoreTimeline(session.messages || [], artifacts), diffs: session.diffs || [], artifacts } };
  };

  const select = async (id: string) => {
    setPage('workspace');
    const wanted = Symbol();
    selection.current = wanted;
    const { view: next, session } = await read(id);
    // Another conversation was clicked while this one was loading.
    if (selection.current !== wanted) return;
    show(next);
    if (session.mode) setMode(session.mode);
    if (session.model) setModel(session.model);
  };
  const selection = useRef<symbol>();

  const startNew = () => {
    selection.current = undefined;
    setPage('workspace');
    show(EMPTY);
  };

  useEffect(() => {
    const last = localStorage.getItem('nexora.activeSessionId');
    void attempt(() => Promise.all([loadSystem(), loadSessions()]));
    if (last) select(last).catch(() => show(EMPTY));
  }, []);

  useEffect(() => {
    call<{ workspaceRoot: string }>(`/workspace/tree?sessionId=${encodeURIComponent(saved.id)}`).then((r) => setRoot(r.workspaceRoot), () => {});
  }, [saved.id, filesVersion, health.workspaceRoot]);

  useEffect(() => void document.documentElement.classList.toggle('dark', theme !== 'light'), [theme]);

  const showPanel = (tab: PanelTab) => {
    setPanelTab(tab);
    setPanelOpen(true);
  };

  const onKey = useRef<(e: KeyboardEvent) => void>(() => {});
  onKey.current = (e) => {
    if (!(e.metaKey || e.ctrlKey) || e.altKey || e.shiftKey) return;
    const action = {
      b: () => setSidebarOpen((v) => !v),
      n: startNew,
      e: () => (panelOpen && panelTab === 'files' ? setPanelOpen(false) : showPanel('files')),
      k: () => {
        setSidebarOpen(true);
        setTimeout(() => document.getElementById('session-search')?.focus());
      },
    }[e.key.toLowerCase()];
    if (!action || document.querySelector('dialog[open]')) return;
    e.preventDefault();
    action();
  };
  useEffect(() => {
    const listener = (e: KeyboardEvent) => onKey.current(e);
    window.addEventListener('keydown', listener);
    return () => window.removeEventListener('keydown', listener);
  }, []);

  const updateRun = (change: (r: Run) => Partial<Run>) => {
    if (!live.current) return;
    live.current = { ...live.current, ...change(live.current) };
    setRun(live.current);
  };

  const onEvent = (ev: any) => {
    const p = ev.payload;
    if (ev.type === 'status' && p?.sessionId) {
      const before = live.current!.id;
      if (before !== p.sessionId) {
        // A new conversation gets its id now. If it is on screen, it stays there.
        updateRun(() => ({ id: p.sessionId }));
        setDrafts(({ [before]: draft = '', ...rest }) => ({ ...rest, [p.sessionId]: draft }));
        setAttached(({ [before]: list = [], ...rest }) => ({ ...rest, [p.sessionId]: list }));
        if (shownId.current === before) show({ ...EMPTY, id: p.sessionId });
      }
      void loadSessions().catch(() => {});
    } else if (ev.type === 'status' && p?.phase === 'mode_suggestion') setSuggestion(p.message);
    else if (ev.type === 'status' && p?.message) updateRun(() => ({ status: p.message }));
    else if (ev.type === 'diff') {
      updateRun((r) => ({ diffs: [p, ...r.diffs] }));
      setFilesVersion((n) => n + 1);
    }
    else if (ev.type === 'artifact') updateRun((r) => ({ artifacts: [p, ...r.artifacts] }));
    else if (ev.type === 'agent_update') {
      setAgents((list) => (list.some((a) => a.id === p.id) ? list.map((a) => (a.id === p.id ? p : a)) : [...list, p]));
      if (!agentsShown.current) showPanel('agents');
      agentsShown.current = true;
    } else if (ev.type === 'approval_required') setApproval(p);
    else if (ev.type === 'approval_resolved') setApproval(null);
    updateRun((r) => ({ items: applyEvent(r.items, ev) }));
  };
  const agentsShown = useRef(false);

  const send = async (text: string, from: View, pictures: SentPicture[] = []) => {
    if (live.current) return;
    live.current = { ...from, items: [...from.items, { role: 'user', content: text, ...(pictures.length > 0 ? { pictures } : {}) }], status: 'Starting…', since: Date.now() };
    setRun(live.current);
    setSuggestion('');
    setNotice('');
    setAgents([]);
    agentsShown.current = false;
    let failure = '';
    try {
      const res = await fetch(`${API}/agent/run`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sessionId: from.id, prompt: text, mode, model, orchestrationStrategy: strategy, pictures }),
      });
      if (!res.ok || !res.body) throw new Error((await res.json().catch(() => null))?.error || `Server error ${res.status}`);
      for await (const ev of readEvents(res)) {
        if (ev.type === 'error') failure = ev.payload?.message || 'Unknown error';
        onEvent(ev);
      }
    } catch (err) {
      failure = (err as Error).message;
      onEvent({ type: 'error', payload: { message: failure } });
    }
    const done: Run = live.current!;
    const seconds = (Date.now() - done.since) / 1000;
    // After an error the stored conversation has no reply; reloading it would hide the message.
    const stored = failure || !done.id ? null : await read(done.id).catch(() => null);
    if (shownId.current === done.id) show(stored ? { ...stored.view, items: keepSteps(stored.view.items, done.items, seconds) } : done);
    else if (failure) setNotice(`A task in another conversation stopped: ${failure}`);
    live.current = null;
    setRun(null);
    setApproval(null);
    setFilesVersion((n) => n + 1);
    await loadSessions().catch(() => {});
  };

  const sendDraft = () => {
    const text = (drafts[view.id] ?? '').trim();
    if (!text || run || preparing) return;
    const list = usesPictures(mode) ? attached[view.id] ?? [] : [];
    void attempt(async () => {
      const pictures: SentPicture[] = [];
      setPreparing(list.length > 0);
      try {
        // One after another: each upload updates the same library index.
        for (const a of list) pictures.push({ id: await uploadPicture(a), description: a.description.trim(), ...(roleOf(a, list.length, text) === 'design' ? { role: 'design' as const } : {}) });
      } finally {
        setPreparing(false);
      }
      setDrafts((d) => ({ ...d, [view.id]: '' }));
      if (list.length > 0) setAttached((all) => ({ ...all, [view.id]: [] }));
      for (const a of list) URL.revokeObjectURL(a.url);
      void send(text, view, pictures);
    });
  };

  const addPictures = (files: File[]) => {
    const id = view.id;
    if (files.length === 0) return;
    void attempt(async () => {
      setPreparing(true);
      const problems: string[] = [];
      const ready: Attachment[] = [];
      const room = MAX_PICTURES - (attached[id]?.length ?? 0);
      if (files.length > room) problems.push(`One message can have ${MAX_PICTURES} pictures.`);
      for (const f of files.slice(0, room)) await prepare(f).then((a) => ready.push(a), (err) => problems.push((err as Error).message));
      setAttached((all) => ({ ...all, [id]: [...(all[id] ?? []), ...ready] }));
      setPreparing(false);
      if (problems.length > 0) throw new Error(problems.join(' '));
    });
  };

  const changePictures = (change: (list: Attachment[]) => Attachment[]) => setAttached((all) => ({ ...all, [view.id]: change(all[view.id] ?? []) }));

  // A file dropped beside the target would otherwise replace the whole window.
  const acceptsDrop = page === 'workspace' && usesPictures(mode);
  const carriesFiles = (e: React.DragEvent) => e.dataTransfer.types.includes('Files');

  /** Sends a question again. The stored one goes first, because sending stores it again. */
  const askAgain = (id: string, text: string, pictures = view.items.find((m) => m.id === id)?.pictures) =>
    attempt(async () => {
      await call(`/sessions/${view.id}/messages/${id}?scope=from_here`, 'DELETE');
      const { view: base } = await read(view.id);
      show(base);
      void send(text, base, pictures);
    });

  const editMessage = (id: string, content: string, regenerate: boolean) => {
    if (!content.trim()) return;
    if (regenerate) return void askAgain(id, content.trim());
    void attempt(async () => {
      await call(`/sessions/${view.id}/messages/${id}`, 'PATCH', { content, truncateAfter: false });
      show((await read(view.id)).view);
    });
  };

  const regenerate = (index: number) => {
    const question = view.items.slice(0, index).reverse().find((m) => m.role === 'user');
    if (question?.id) void askAgain(question.id, question.content);
  };

  const branch = (messageId: string) =>
    void attempt(async () => {
      const branched = await call(`/sessions/${view.id}/branch`, 'POST', { messageId });
      await loadSessions();
      await select(branched.id);
    });

  const deleteMessage = (scope: 'only' | 'pair' | 'from_here') => {
    const id = deleting?.id;
    void attempt(async () => {
      await call(`/sessions/${view.id}/messages/${id}?scope=${scope}`, 'DELETE');
      show((await read(view.id)).view);
      await loadSessions();
    });
  };

  const decide = (scope: ApprovalScope) => {
    const id = approval?.id;
    setApproval(null);
    void attempt(() => call('/agent/approve', 'POST', { id, decision: { scope, decidedBy: 'user' } }));
  };

  // The run ends its stream itself once it has stopped and saved its state.
  const stop = () => {
    updateRun(() => ({ status: 'Stopping…' }));
    void attempt(() => call('/agent/cancel', 'POST', { sessionId: live.current?.id }));
  };

  const openFolder = () =>
    void attempt(async () => {
      const chosen = desktop ? await desktop.selectFolder() : window.prompt('Folder on this computer:', health.workspaceRoot);
      if (!chosen) return;
      await call('/workspace/select', 'POST', { path: chosen });
      setHealth(await call('/health'));
    });

  const refreshArtifacts = () =>
    void attempt(async () => {
      const artifacts = await loadArtifacts(view.id);
      const known = new Map(artifacts.map((a) => [a.id, a]));
      setSaved((s) => ({
        ...s,
        artifacts,
        items: [
          ...s.items.flatMap((m) => (m.artifact ? (known.has(m.artifact.id) ? [{ ...m, artifact: known.get(m.artifact.id) }] : []) : [m])),
          ...artifacts.filter((a) => !s.artifacts.some((o) => o.id === a.id)).map((artifact): ChatItem => ({ role: 'artifact', content: '', artifact })),
        ],
      }));
    });

  const models = ((hardware?.installedOllamaModels ?? []) as string[]).filter((m) => !/[:-]cloud$|embed/i.test(m));
  const approvalCard = approval && <ApprovalCard request={approval} from={running && page === 'workspace' ? undefined : sessions.find((s) => s.id === run?.id)?.title} onDecide={decide} />;
  const noticeBar = notice && (
    <div role="alert" className="flex items-center gap-2 rounded-xl border border-bad/40 bg-bad/10 py-1 pl-3 pr-1 text-ui text-bad">
      <span className="min-w-0 flex-1">{notice}</span>
      <IconButton icon={X} label="Dismiss" onClick={() => setNotice('')} />
    </div>
  );

  return (
    <div
      className="flex h-screen w-screen overflow-hidden"
      onDragOver={(e) => {
        if (!carriesFiles(e)) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = acceptsDrop ? 'copy' : 'none';
        setDropping(acceptsDrop);
      }}
      onDragLeave={(e) => !e.currentTarget.contains(e.relatedTarget as Node | null) && setDropping(false)}
      onDrop={(e) => {
        if (!carriesFiles(e)) return;
        e.preventDefault();
        setDropping(false);
        if (acceptsDrop) addPictures(Array.from(e.dataTransfer.files));
      }}
    >
      {sidebarOpen && (
        <ConversationSidebar
          appName={health.appName || 'NEXORA AI ENGINEER'}
          width={sidebarWidth}
          onWidthChange={setSidebarWidth}
          onClose={() => setSidebarOpen(false)}
          page={page}
          onPage={(next) => setPage(next === page ? 'workspace' : next)}
          sessions={sessions}
          activeSessionId={saved.id}
          runningSessionId={run?.id}
          needsApproval={Boolean(approval)}
          onSelectSession={(id) => void attempt(() => select(id))}
          onNewChat={startNew}
          onUpdateSession={(id, change) => void attempt(async () => { await call(`/sessions/${id}`, 'PATCH', change); await loadSessions(); })}
          onDeleteSession={(id) => void attempt(async () => { await call(`/sessions/${id}`, 'DELETE'); if (id === shownId.current) startNew(); await loadSessions(); })}
          showArchived={showArchived}
          onToggleArchived={() => {
            setShowArchived(!showArchived);
            void attempt(() => loadSessions(!showArchived));
          }}
          offline={config?.offlineMode}
          dark={theme !== 'light'}
          onToggleTheme={() => setTheme(theme === 'light' ? 'dark' : 'light')}
        />
      )}

      <main className="flex min-w-0 flex-1 flex-col">
        <header className={cx('drag flex h-12 shrink-0 items-center gap-2 pr-2', !sidebarOpen && isMac ? 'pl-20' : 'pl-3')}>
          {!sidebarOpen && (
            <>
              <IconButton icon={PanelLeft} label={`Show sidebar (${shortcut('B')})`} onClick={() => setSidebarOpen(true)} />
              <IconButton icon={SquarePen} label={`New conversation (${shortcut('N')})`} onClick={startNew} />
            </>
          )}
          {page === 'workspace' && (
            <>
              <h1 className="min-w-0 truncate pl-1 text-ui font-semibold" title={title}>{title}</h1>
              <Menu
                label={`Folder: ${folderName(root) || 'No folder'}`}
                wide
                className="inline-flex h-7 min-w-0 shrink items-center gap-1 rounded-md px-1.5 text-ui text-faint hover:bg-hover hover:text-ink"
                items={[
                  { label: 'Browse files', hint: root, icon: FolderSearch, onSelect: () => showPanel('files') },
                  ...(desktop ? [{ label: revealLabel, icon: FolderOpen, onSelect: () => void desktop!.revealInFinder(root) }] : []),
                  'separator',
                  { label: 'Open another folder…', hint: 'For conversations without their own project', icon: FolderOpen, onSelect: openFolder },
                ]}
              >
                <span className="truncate">{folderName(root) || 'No folder'}</span> <ChevronDown className="h-3 w-3 shrink-0" aria-hidden />
              </Menu>
              <span className="flex-1" />
              {files.length > 0 && !panelOpen && (
                <button type="button" onClick={() => showPanel('changes')} title="Show changes" className="inline-flex h-7 shrink-0 items-center gap-1.5 rounded-md px-2 text-ui text-muted hover:bg-hover hover:text-ink">
                  <FileDiff className="h-3.5 w-3.5" aria-hidden /> {files.length} {files.length === 1 ? 'file' : 'files'} <Counts {...totals} />
                </button>
              )}
              {!panelOpen && <IconButton icon={PanelRight} label={`Show details (${shortcut('E')} for files)`} onClick={() => setPanelOpen(true)} />}
            </>
          )}
        </header>

        {page === 'workspace' ? (
          <>
            <Conversation
              viewKey={saved.id}
              items={view.items}
              running={running && run ? { status: approval ? 'Waiting for your approval' : run.status, since: run.since } : null}
              editable={!run}
              welcome={
                <div className="flex h-full flex-col items-center justify-center px-6 text-center">
                  <span className="mb-4 flex h-12 w-12 items-center justify-center rounded-2xl bg-accent text-xl font-bold text-white" aria-hidden>N</span>
                  <h2 className="text-xl font-semibold">What should we build?</h2>
                  <p className="mt-1 max-w-sm text-ui text-muted">Everything runs on this computer. Describe a task below, or ask a question about your code.</p>
                </div>
              }
              onEdit={editMessage}
              onRegenerate={regenerate}
              onBranch={branch}
              onDelete={setDeleting}
              onArtifactsChanged={refreshArtifacts}
              onPreview={setPreview}
            />
            <div className="mx-auto w-full max-w-[784px] shrink-0 space-y-2 px-8 pb-4">
              {noticeBar}
              {suggestion && (
                <div className="flex items-center gap-3 rounded-xl border border-warn/40 bg-warn/10 px-3 py-2 text-ui">
                  <span className="min-w-0 flex-1">{suggestion}</span>
                  <button type="button" className="btn" onClick={() => { setMode('agent'); setSuggestion(''); }}>Switch to Agent</button>
                </div>
              )}
              {approvalCard}
              {run && !running && !approval && (
                <p className="flex items-center gap-2 px-1 text-xs text-faint">
                  <span className="live-dot h-1.5 w-1.5 rounded-full bg-accent-ink" aria-hidden /> A task is running in another conversation. You can send here when it ends.
                  <button type="button" className="text-accent-ink hover:underline" onClick={() => void attempt(() => select(run.id))}>Show it</button>
                </p>
              )}
              {dropping && <p role="status" className="rounded-xl border border-dashed border-accent px-3 py-2 text-center text-ui text-accent-ink">Drop pictures for your website, or a design to follow</p>}
              <Composer
                value={drafts[view.id] ?? ''}
                onChange={(text) => setDrafts((d) => ({ ...d, [view.id]: text }))}
                onSend={sendDraft}
                onStop={stop}
                running={running}
                busyElsewhere={Boolean(run) && !running}
                focusKey={saved.id}
                mode={mode}
                onMode={setMode}
                model={model}
                models={models}
                onModel={setModel}
                strategy={strategy}
                onStrategy={setStrategy}
                pictures={attached[view.id] ?? []}
                preparing={preparing}
                onAddPictures={addPictures}
                onDescribePicture={(key, description) => changePictures((list) => list.map((a) => (a.key === key ? { ...a, description } : a)))}
                onPictureRole={(key, role) => changePictures((list) => chooseRole(list, key, role))}
                onRemovePicture={(key) => {
                  const gone = attached[view.id]?.find((a) => a.key === key);
                  if (gone) URL.revokeObjectURL(gone.url);
                  changePictures((list) => list.filter((a) => a.key !== key));
                }}
              />
            </div>
          </>
        ) : (
          <>
            {page === 'models' && <ModelsPage catalog={catalog} hardware={hardware} selected={model} onSelect={setModel} onChanged={() => loadSystem().catch(() => {})} />}
            {page === 'audit' && <AuditPage onRestored={() => setFilesVersion((n) => n + 1)} />}
            {page === 'benchmarks' && <BenchmarksPage model={model} />}
            {page === 'settings' && config && (
              <SettingsPage
                config={config}
                onSaved={(updated) => {
                  setConfig(updated);
                  setHealth((h) => ({ ...h, appName: updated.appName }));
                }}
              />
            )}
            {(approvalCard || noticeBar) && <div className="mx-auto w-full max-w-3xl shrink-0 space-y-2 px-6 pb-4">{noticeBar}{approvalCard}</div>}
          </>
        )}
      </main>

      {panelOpen && page === 'workspace' && (
        <SidePanel
          tab={panelTab}
          onTab={setPanelTab}
          counts={{ changes: files.length, artifacts: view.artifacts.length, agents: agents.length }}
          width={panelWidth}
          onWidthChange={setPanelWidth}
          onClose={() => setPanelOpen(false)}
        >
          {panelTab === 'changes' && <ChangesPanel files={files} onOpenFile={(path) => { setOpenFile(path); setPanelTab('files'); }} />}
          {panelTab === 'files' && <FilesPanel sessionId={saved.id} version={filesVersion} rootName={folderName(root)} file={openFile} onFile={setOpenFile} />}
          {panelTab === 'artifacts' && <ArtifactsPanel artifacts={view.artifacts} onRefresh={refreshArtifacts} onPreview={setPreview} />}
          {panelTab === 'agents' && (
            <AgentActivityPanel
              agents={agents}
              onCancelAgent={(id) => void attempt(() => call(`/agents/${id}/cancel`, 'POST'))}
              onSendInstruction={(id, content) => void attempt(() => call(`/agents/${id}/message`, 'POST', { content }))}
            />
          )}
        </SidePanel>
      )}

      {preview && <PreviewDialog artifact={preview} onClose={() => setPreview(null)} />}
      {deleting && (
        <Dialog title="Delete message" onClose={() => setDeleting(null)}>
          {(close) => {
            const choose = (scope: 'only' | 'pair' | 'from_here') => () => {
              deleteMessage(scope);
              close();
            };
            return (
              <>
                <p className="truncate rounded-lg bg-side px-3 py-2 text-ui text-muted">{deleting.content.slice(0, 120)}</p>
                <p className="text-ui text-muted">Project files and downloads are kept.</p>
                <div className="flex flex-col gap-2">
                  <button type="button" onClick={choose('only')} className="btn justify-start">Only this message</button>
                  <button type="button" onClick={choose('pair')} className="btn justify-start">This message and its {deleting.role === 'user' ? 'answer' : 'steps'}</button>
                  <button type="button" onClick={choose('from_here')} className="btn-danger justify-start">This message and everything after it</button>
                </div>
                <div className="flex justify-end"><button type="button" autoFocus onClick={close} className="btn">Cancel</button></div>
              </>
            );
          }}
        </Dialog>
      )}
    </div>
  );
}
