import React, { useMemo, useRef, useState } from 'react';
import {
  Archive,
  ArchiveRestore,
  Calendar,
  Edit3,
  FolderGit2,
  MessageSquare,
  MoreHorizontal,
  PanelLeftClose,
  Pin,
  PinOff,
  Plus,
  Search,
  Trash2,
} from 'lucide-react';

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

interface ConversationSidebarProps {
  open: boolean;
  width: number;
  onWidthChange: (w: number) => void;
  onClose: () => void;
  sessions: SessionSummaryItem[];
  activeSessionId: string;
  onSelectSession: (id: string) => void;
  onNewChat: () => void;
  onRenameSession: (id: string, title: string) => void;
  onPinSession: (id: string, pinned: boolean) => void;
  onArchiveSession: (id: string, archived: boolean) => void;
  onDeleteSession: (id: string) => void;
  showArchived: boolean;
  onToggleArchived: () => void;
}

function getDateBucket(iso: string): string {
  const date = new Date(iso);
  const now = new Date();
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const startOfYesterday = startOfToday - 86_400_000;
  const sevenDaysAgo = startOfToday - 7 * 86_400_000;
  const ts = date.getTime();
  if (ts >= startOfToday) return 'Today';
  if (ts >= startOfYesterday) return 'Yesterday';
  if (ts >= sevenDaysAgo) return 'Previous 7 Days';
  return 'Older';
}

export const ConversationSidebar: React.FC<ConversationSidebarProps> = ({
  open,
  width,
  onWidthChange,
  onClose,
  sessions,
  activeSessionId,
  onSelectSession,
  onNewChat,
  onRenameSession,
  onPinSession,
  onArchiveSession,
  onDeleteSession,
  showArchived,
  onToggleArchived,
}) => {
  const [search, setSearch] = useState('');
  const [groupBy, setGroupBy] = useState<'date' | 'project'>('date');
  const [menuId, setMenuId] = useState<string | null>(null);
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState('');
  const resizingRef = useRef(false);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return sessions.filter((s) => {
      if (!showArchived && s.archived) return false;
      if (!q) return true;
      return (
        s.title.toLowerCase().includes(q) ||
        s.workspaceRoot.toLowerCase().includes(q)
      );
    });
  }, [sessions, search, showArchived]);

  const groups = useMemo(() => {
    const map = new Map<string, SessionSummaryItem[]>();
    for (const s of filtered) {
      let key: string;
      if (s.pinned) {
        key = 'Pinned';
      } else if (groupBy === 'project') {
        const parts = s.workspaceRoot.split(/[\\/]/).filter(Boolean);
        key = parts[parts.length - 1] || s.workspaceRoot || 'Default';
      } else {
        key = getDateBucket(s.updatedAt);
      }
      if (!map.has(key)) map.set(key, []);
      map.get(key)!.push(s);
    }
    return Array.from(map.entries());
  }, [filtered, groupBy]);

  const startResize = (e: React.MouseEvent) => {
    e.preventDefault();
    resizingRef.current = true;
    const startX = e.clientX;
    const startW = width;

    const onMove = (ev: MouseEvent) => {
      if (!resizingRef.current) return;
      const next = Math.min(420, Math.max(220, startW + (ev.clientX - startX)));
      onWidthChange(next);
    };
    const onUp = () => {
      resizingRef.current = false;
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  };

  return (
    <aside
      style={{ width: open ? `${width}px` : '0px' }}
      className={`relative shrink-0 border-r border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/90 flex flex-col overflow-hidden transition-[width] duration-200 ease-in-out ${
        open ? 'opacity-100' : 'opacity-0 border-r-0 pointer-events-none'
      }`}
      aria-hidden={!open}
    >
      {/* Header */}
      <div className="p-3 border-b border-slate-200 dark:border-slate-800 flex items-center gap-2">
        <button
          onClick={onNewChat}
          className="flex-1 px-3 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold flex items-center justify-center gap-1.5 shadow-sm transition"
          title="New Chat (Cmd/Ctrl+N)"
        >
          <Plus className="w-4 h-4" /> New Chat
        </button>
        <button
          onClick={onClose}
          className="p-2 rounded-lg text-slate-500 hover:bg-slate-200 dark:hover:bg-slate-800"
          title="Collapse Sidebar (Cmd/Ctrl+B)"
        >
          <PanelLeftClose className="w-4 h-4" />
        </button>
      </div>

      {/* Search & Group Controls */}
      <div className="p-2.5 space-y-2 border-b border-slate-200 dark:border-slate-800">
        <div className="relative">
          <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-2.5" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search conversations..."
            className="w-full pl-8 pr-2.5 py-1.5 text-xs rounded-md bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 focus:outline-none focus:ring-1 focus:ring-indigo-500"
          />
        </div>
        <div className="flex items-center justify-between text-[11px] text-slate-500">
          <div className="flex gap-1">
            <button
              onClick={() => setGroupBy('date')}
              className={`px-2 py-0.5 rounded flex items-center gap-1 ${
                groupBy === 'date'
                  ? 'bg-indigo-600/15 text-indigo-500 font-medium'
                  : 'hover:bg-slate-200 dark:hover:bg-slate-800'
              }`}
            >
              <Calendar className="w-3 h-3" /> Date
            </button>
            <button
              onClick={() => setGroupBy('project')}
              className={`px-2 py-0.5 rounded flex items-center gap-1 ${
                groupBy === 'project'
                  ? 'bg-indigo-600/15 text-indigo-500 font-medium'
                  : 'hover:bg-slate-200 dark:hover:bg-slate-800'
              }`}
            >
              <FolderGit2 className="w-3 h-3" /> Project
            </button>
          </div>
          <button
            onClick={onToggleArchived}
            className={`px-2 py-0.5 rounded ${
              showArchived ? 'bg-amber-500/15 text-amber-500' : 'hover:bg-slate-200 dark:hover:bg-slate-800'
            }`}
          >
            {showArchived ? 'Hide Archived' : 'Archived'}
          </button>
        </div>
      </div>

      {/* Conversation List */}
      <div className="flex-1 overflow-y-auto p-2 space-y-3">
        {groups.length === 0 && (
          <div className="text-center text-xs text-slate-500 py-8">
            No conversations yet. Click <strong>New Chat</strong> to start.
          </div>
        )}

        {groups.map(([groupName, items]) => (
          <div key={groupName} className="space-y-0.5">
            <div className="px-2 py-1 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
              {groupName}
            </div>
            {items.map((s) => {
              const active = s.id === activeSessionId;
              return (
                <div
                  key={s.id}
                  onContextMenu={(e) => {
                    e.preventDefault();
                    setMenuId(menuId === s.id ? null : s.id);
                  }}
                  className={`group relative rounded-lg px-2.5 py-2 text-xs cursor-pointer transition flex items-center justify-between gap-1.5 ${
                    active
                      ? 'bg-indigo-600/15 text-indigo-600 dark:text-indigo-300 border border-indigo-500/30 font-medium'
                      : 'hover:bg-slate-200/70 dark:hover:bg-slate-800/70 text-slate-700 dark:text-slate-300'
                  }`}
                  onClick={() => {
                    if (renamingId !== s.id) {
                      setMenuId(null);
                      onSelectSession(s.id);
                    }
                  }}
                >
                  <div className="flex items-center gap-2 min-w-0 flex-1">
                    {s.pinned ? (
                      <Pin className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                    ) : (
                      <MessageSquare className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                    )}
                    {renamingId === s.id ? (
                      <input
                        autoFocus
                        value={renameValue}
                        onChange={(e) => setRenameValue(e.target.value)}
                        onClick={(e) => e.stopPropagation()}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            onRenameSession(s.id, renameValue);
                            setRenamingId(null);
                          } else if (e.key === 'Escape') {
                            setRenamingId(null);
                          }
                        }}
                        onBlur={() => {
                          if (renameValue.trim()) onRenameSession(s.id, renameValue);
                          setRenamingId(null);
                        }}
                        className="w-full px-1.5 py-0.5 rounded bg-white dark:bg-slate-950 border border-indigo-500 text-xs"
                      />
                    ) : (
                      <div className="min-w-0 flex-1">
                        <div className="truncate">{s.title}</div>
                        <div className="text-[10px] text-slate-400 flex items-center gap-1.5">
                          {s.mode && <span className="uppercase">{s.mode}</span>}
                          <span>· {s.messageCount} msgs</span>
                          {s.archived && <span className="text-amber-500">· Archived</span>}
                        </div>
                      </div>
                    )}
                  </div>

                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      setMenuId(menuId === s.id ? null : s.id);
                    }}
                    className="opacity-0 group-hover:opacity-100 p-1 rounded hover:bg-slate-300/60 dark:hover:bg-slate-700 transition"
                    title="Conversation options"
                  >
                    <MoreHorizontal className="w-3.5 h-3.5" />
                  </button>

                  {menuId === s.id && (
                    <div
                      onClick={(e) => e.stopPropagation()}
                      className="absolute right-2 top-9 z-30 w-36 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 shadow-xl py-1 text-xs"
                    >
                      <button
                        onClick={() => {
                          setRenamingId(s.id);
                          setRenameValue(s.title);
                          setMenuId(null);
                        }}
                        className="w-full px-3 py-1.5 text-left hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center gap-2"
                      >
                        <Edit3 className="w-3.5 h-3.5" /> Rename
                      </button>
                      <button
                        onClick={() => {
                          onPinSession(s.id, !s.pinned);
                          setMenuId(null);
                        }}
                        className="w-full px-3 py-1.5 text-left hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center gap-2"
                      >
                        {s.pinned ? <PinOff className="w-3.5 h-3.5" /> : <Pin className="w-3.5 h-3.5" />}
                        {s.pinned ? 'Unpin' : 'Pin'}
                      </button>
                      <button
                        onClick={() => {
                          onArchiveSession(s.id, !s.archived);
                          setMenuId(null);
                        }}
                        className="w-full px-3 py-1.5 text-left hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center gap-2"
                      >
                        {s.archived ? (
                          <ArchiveRestore className="w-3.5 h-3.5" />
                        ) : (
                          <Archive className="w-3.5 h-3.5" />
                        )}
                        {s.archived ? 'Unarchive' : 'Archive'}
                      </button>
                      <button
                        onClick={() => {
                          onDeleteSession(s.id);
                          setMenuId(null);
                        }}
                        className="w-full px-3 py-1.5 text-left text-rose-500 hover:bg-rose-500/10 flex items-center gap-2"
                      >
                        <Trash2 className="w-3.5 h-3.5" /> Delete
                      </button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        ))}
      </div>

      {/* Resize Handle */}
      {open && (
        <div
          onMouseDown={startResize}
          className="absolute top-0 right-0 w-1 h-full cursor-col-resize hover:bg-indigo-500/60 transition"
          title="Drag to resize sidebar"
        />
      )}
    </aside>
  );
};
