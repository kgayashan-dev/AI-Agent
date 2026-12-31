import React, { useMemo, useRef, useState } from 'react';
import {
  Activity, Archive, ArchiveRestore, Cpu, FolderTree, ListFilter, Moon, MoreHorizontal, PanelLeft, Pencil, Pin, PinOff, Search, Settings, ShieldCheck, SquarePen, Sun, Trash2, WifiOff, Wifi,
} from 'lucide-react';
import { cx, IconButton, isEnter, isMac, Menu, openMenuOnContext, shortcut, useConfirm } from './ui.js';

export interface SessionSummaryItem {
  id: string;
  title: string;
  workspaceRoot: string;
  createdAt: string;
  updatedAt: string;
  pinned: boolean;
  archived: boolean;
  model?: string;
  mode?: string;
  messageCount: number;
}

export type Page = 'workspace' | 'models' | 'audit' | 'benchmarks' | 'settings';

const PAGES = [
  { id: 'models', icon: Cpu, label: 'Models' },
  { id: 'audit', icon: ShieldCheck, label: 'Checkpoints and permissions' },
  { id: 'benchmarks', icon: Activity, label: 'Benchmarks' },
  { id: 'settings', icon: Settings, label: 'Settings' },
] as const;

interface ConversationSidebarProps {
  appName: string;
  width: number;
  onWidthChange: (w: number) => void;
  onClose: () => void;
  page: Page;
  onPage: (page: Page) => void;
  sessions: SessionSummaryItem[];
  activeSessionId: string;
  runningSessionId?: string;
  needsApproval: boolean;
  onSelectSession: (id: string) => void;
  onNewChat: () => void;
  onUpdateSession: (id: string, change: { title?: string; pinned?: boolean; archived?: boolean }) => void;
  onDeleteSession: (id: string) => void;
  showArchived: boolean;
  onToggleArchived: () => void;
  offline?: boolean;
  dark: boolean;
  onToggleTheme: () => void;
}

function dateGroup(iso: string): string {
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const at = new Date(iso).getTime();
  if (at >= today) return 'Today';
  if (at >= today - 86_400_000) return 'Yesterday';
  return at >= today - 7 * 86_400_000 ? 'Previous 7 days' : 'Older';
}

export function ConversationSidebar(p: ConversationSidebarProps) {
  const [search, setSearch] = useState('');
  const [groupBy, setGroupBy] = useState<'date' | 'project'>('date');
  const [renaming, setRenaming] = useState<{ id: string; title: string } | null>(null);
  const cancelRename = useRef(false);
  const confirm = useConfirm();

  const groups = useMemo(() => {
    const q = search.trim().toLowerCase();
    const map = new Map<string, SessionSummaryItem[]>(p.sessions.some((s) => s.pinned) ? [['Pinned', []]] : []);
    for (const s of p.sessions) {
      if ((!p.showArchived && s.archived) || (q && !`${s.title} ${s.workspaceRoot}`.toLowerCase().includes(q))) continue;
      const key = s.pinned ? 'Pinned' : groupBy === 'project' ? s.workspaceRoot.split(/[\\/]/).filter(Boolean).pop() || 'No folder' : dateGroup(s.updatedAt);
      map.set(key, [...(map.get(key) ?? []), s]);
    }
    return [...map].filter(([, items]) => items.length > 0);
  }, [p.sessions, search, p.showArchived, groupBy]);

  const startResize = (e: React.PointerEvent<HTMLDivElement>) => {
    const from = e.clientX - p.width;
    const el = e.currentTarget;
    el.setPointerCapture(e.pointerId);
    el.onpointermove = (ev) => p.onWidthChange(Math.min(420, Math.max(220, ev.clientX - from)));
    el.onpointerup = () => (el.onpointermove = null);
  };

  const finishRename = () => {
    const title = renaming?.title.trim();
    if (renaming && title && !cancelRename.current) p.onUpdateSession(renaming.id, { title });
    cancelRename.current = false;
    setRenaming(null);
  };

  const row = 'flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-ui transition-colors hover:bg-hover';
  return (
    <aside style={{ width: p.width }} className="relative flex shrink-0 flex-col border-r border-line bg-side" aria-label="Conversations">
      <div className={cx('drag flex h-12 shrink-0 items-center gap-1 pr-2', isMac ? 'pl-20' : 'pl-3')}>
        <span className="flex-1" />
        <IconButton icon={PanelLeft} label={`Hide sidebar (${shortcut('B')})`} onClick={p.onClose} />
      </div>

      <div className="flex items-center gap-2 px-4 pb-3">
        <span className="flex h-6 w-6 items-center justify-center rounded-md bg-accent text-xs font-bold text-white" aria-hidden>N</span>
        <span className="truncate text-ui font-semibold tracking-wide">{p.appName}</span>
      </div>

      <div className="space-y-0.5 px-2">
        <button type="button" onClick={p.onNewChat} className={cx(row, 'font-medium')} title={`New conversation (${shortcut('N')})`}>
          <SquarePen className="h-4 w-4 text-accent-ink" aria-hidden />
          <span className="flex-1">New conversation</span>
          <kbd className="font-sans text-xs text-faint">{shortcut('N')}</kbd>
        </button>
        <div className="flex items-center gap-1">
          <label className="relative min-w-0 flex-1">
            <Search className="pointer-events-none absolute left-2 top-2 h-4 w-4 text-faint" aria-hidden />
            <input
              id="session-search"
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search"
              aria-label="Search conversations"
              className="w-full rounded-lg bg-transparent py-1.5 pl-8 pr-2 text-ui placeholder:text-muted hover:bg-hover focus:bg-hover"
            />
          </label>
          <Menu
            label="Group and filter"
            align="end"
            className="inline-flex h-7 w-7 items-center justify-center rounded-md text-muted hover:bg-hover hover:text-ink"
            items={[
              { label: 'Group by date', checked: groupBy === 'date', onSelect: () => setGroupBy('date') },
              { label: 'Group by folder', icon: undefined, checked: groupBy === 'project', onSelect: () => setGroupBy('project') },
              'separator',
              { label: p.showArchived ? 'Hide archived' : 'Show archived', icon: Archive, onSelect: p.onToggleArchived },
            ]}
          >
            {groupBy === 'project' ? <FolderTree className="h-4 w-4" aria-hidden /> : <ListFilter className="h-4 w-4" aria-hidden />}
          </Menu>
        </div>
      </div>

      <nav className="mt-2 min-h-0 flex-1 space-y-3 overflow-y-auto px-2 pb-3" aria-label="Conversation list">
        {groups.length === 0 && <p className="px-2 py-6 text-ui text-faint">{search ? 'Nothing found.' : 'Your conversations will appear here.'}</p>}
        {groups.map(([name, items]) => (
          <section key={name}>
            <h2 className="px-2 pb-1 text-xs font-medium text-faint">{name}</h2>
            {items.map((s) => {
              const active = s.id === p.activeSessionId && p.page === 'workspace';
              const running = s.id === p.runningSessionId;
              return (
                <div key={s.id} onContextMenu={openMenuOnContext} className={cx('group relative flex items-center rounded-lg transition-colors', active ? 'bg-hover' : 'hover:bg-hover/70')}>
                  {renaming?.id === s.id ? (
                    <input
                      autoFocus
                      value={renaming.title}
                      aria-label="New name"
                      onChange={(e) => setRenaming({ id: s.id, title: e.target.value })}
                      onBlur={finishRename}
                      onKeyDown={(e) => {
                        if (e.key === 'Escape') cancelRename.current = true;
                        if (isEnter(e) || e.key === 'Escape') e.currentTarget.blur();
                      }}
                      className="m-0.5 w-full rounded-md border border-accent bg-canvas px-2 py-1 text-ui"
                    />
                  ) : (
                    <>
                      <button
                        type="button"
                        onClick={() => p.onSelectSession(s.id)}
                        onDoubleClick={() => setRenaming({ id: s.id, title: s.title })}
                        aria-current={active ? 'page' : undefined}
                        title={s.title}
                        className={cx('flex min-w-0 flex-1 items-center gap-2 rounded-lg py-1.5 pl-2 pr-2 text-left group-focus-within:pr-8 group-hover:pr-8 text-ui', active ? 'text-ink' : 'text-muted group-hover:text-ink')}
                      >
                        {running && <span className={cx('live-dot h-2 w-2 shrink-0 rounded-full', p.needsApproval ? 'bg-warn' : 'bg-accent-ink')} role="img" aria-label={p.needsApproval ? 'Waiting for your approval' : 'Working'} />}
                        <span className="truncate">{s.title || 'Untitled'}</span>
                        {s.archived && <Archive className="h-3 w-3 shrink-0 text-faint" aria-label="Archived" />}
                      </button>
                      <span className="absolute right-1 opacity-0 focus-within:opacity-100 group-hover:opacity-100">
                        <Menu
                          label={`Options for ${s.title}`}
                          align="end"
                          className="inline-flex h-6 w-6 items-center justify-center rounded-md text-muted hover:text-ink"
                          items={[
                            { label: 'Rename', icon: Pencil, onSelect: () => setRenaming({ id: s.id, title: s.title }) },
                            { label: s.pinned ? 'Unpin' : 'Pin', icon: s.pinned ? PinOff : Pin, onSelect: () => p.onUpdateSession(s.id, { pinned: !s.pinned }) },
                            { label: s.archived ? 'Unarchive' : 'Archive', icon: s.archived ? ArchiveRestore : Archive, onSelect: () => p.onUpdateSession(s.id, { archived: !s.archived }) },
                            ...(running ? [] : ['separator' as const, {
                              label: 'Delete', icon: Trash2, danger: true,
                              onSelect: async () => {
                                if (await confirm({ title: 'Delete this conversation?', body: `“${s.title}” will be removed for good. Project files on your disk stay where they are.`, action: 'Delete' })) p.onDeleteSession(s.id);
                              },
                            }]),
                          ]}
                        >
                          <MoreHorizontal className="h-4 w-4" aria-hidden />
                        </Menu>
                      </span>
                    </>
                  )}
                </div>
              );
            })}
          </section>
        ))}
      </nav>

      <div className="flex shrink-0 items-center gap-0.5 border-t border-line px-2 py-2">
        {PAGES.map((page) => (
          <IconButton key={page.id} icon={page.icon} label={page.label} active={p.page === page.id} onClick={() => p.onPage(page.id)} />
        ))}
        <IconButton icon={p.dark ? Sun : Moon} label={p.dark ? 'Light theme' : 'Dark theme'} onClick={p.onToggleTheme} />
        {p.offline !== undefined && (
          <span className={cx('badge ml-auto', p.offline ? 'text-ok' : 'text-warn')} title={p.offline ? 'Models run on this computer only' : 'Network access is allowed in Settings'}>
            {p.offline ? <WifiOff className="h-3 w-3" aria-hidden /> : <Wifi className="h-3 w-3" aria-hidden />}
            {p.offline ? 'Offline' : 'Online'}
          </span>
        )}
      </div>

      <div onPointerDown={startResize} className="absolute inset-y-0 -right-1 w-2 cursor-col-resize hover:bg-accent/40" aria-hidden />
    </aside>
  );
}
