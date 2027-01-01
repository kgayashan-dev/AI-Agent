import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ArrowDown, BookOpen, Check, ChevronRight, Copy, FilePen, FlaskConical, GitFork, Image, MoreHorizontal, Package, Pencil, RefreshCw, Sparkles, Terminal, Trash2, type LucideIcon, Wrench } from 'lucide-react';
import { type ChatItem, type StepKind, summariseSteps, type TaskStatus, toBlocks } from '../chatTimeline.js';
import { ArtifactCard, type ArtifactItem } from './ArtifactCard.js';
import { MarkdownMessage } from './MarkdownMessage.js';
import { cx, IconButton, Menu, openMenuOnContext } from './ui.js';

const STATUS: Partial<Record<TaskStatus, { label: string; tone: string }>> = {
  completed: { label: 'Completed', tone: 'bg-ok/15 text-ok' },
  incomplete: { label: 'Not finished', tone: 'bg-warn/15 text-warn' },
  failed: { label: 'Failed', tone: 'bg-bad/15 text-bad' },
  cancelled: { label: 'Stopped', tone: 'bg-hover text-muted' },
};
const STEP_ICON: Record<StepKind, LucideIcon> = { edit: FilePen, read: BookOpen, run: Terminal, test: FlaskConical, fix: Wrench, package: Package, other: Sparkles };

export const duration = (seconds: number): string => (seconds < 60 ? `${Math.round(seconds)}s` : `${Math.floor(seconds / 60)}m ${Math.round(seconds % 60)}s`);

function Elapsed({ since }: { since: number }) {
  const [, tick] = useState(0);
  useEffect(() => {
    const timer = setInterval(() => tick((n) => n + 1), 1000);
    return () => clearInterval(timer);
  }, []);
  return <span className="tabular-nums text-faint">{duration(Math.floor((Date.now() - since) / 1000))}</span>;
}

function Steps({ items, live }: { items: ChatItem[]; live: boolean }) {
  const failed = items.filter((m) => m.step?.state === 'failed').length;
  return (
    <details open={live} className="group/steps text-ui">
      <summary className="inline-flex cursor-pointer select-none list-none items-center gap-1.5 rounded-md py-0.5 pr-2 text-muted hover:text-ink">
        <ChevronRight className="h-3.5 w-3.5 transition-transform group-open/steps:rotate-90" aria-hidden />
        {summariseSteps(items)}
        {failed > 0 && <span className="text-warn">({failed} did not succeed)</span>}
      </summary>
      <ol className="ml-[7px] mt-1 space-y-px border-l border-line pl-3">
        {items.map((m, i) => {
          const Icon = STEP_ICON[m.step?.kind ?? 'other'];
          const line = (
            <>
              <Icon className={cx('mt-0.5 h-3.5 w-3.5 shrink-0', m.step?.state === 'failed' ? 'text-warn' : 'text-faint')} aria-hidden />
              <span className="min-w-0 break-words [overflow-wrap:anywhere]">{m.content}</span>
              {m.step?.state === 'failed' && <span className="shrink-0 text-warn">failed</span>}
            </>
          );
          return (
            <li key={i} className="text-muted">
              {m.step?.detail ? (
                <details>
                  <summary className="flex cursor-pointer list-none items-start gap-2 rounded-md px-1 py-0.5 hover:bg-hover hover:text-ink">{line}</summary>
                  <pre className="my-1 max-h-60 overflow-auto rounded-lg border border-line bg-side p-2 font-mono text-xs">{m.step.detail}</pre>
                </details>
              ) : (
                <div className="flex items-start gap-2 px-1 py-0.5">{line}</div>
              )}
            </li>
          );
        })}
      </ol>
    </details>
  );
}

interface ConversationProps {
  /** Changes when another conversation is shown. */
  viewKey: string;
  items: ChatItem[];
  running: { status: string; since: number } | null;
  /** False while any task runs: messages cannot be changed then. */
  editable: boolean;
  welcome: React.ReactNode;
  onEdit: (id: string, content: string, regenerate: boolean) => void;
  onRegenerate: (index: number) => void;
  onBranch: (id: string) => void;
  onDelete: (item: ChatItem) => void;
  onArtifactsChanged: () => void;
  onPreview: (artifact: ArtifactItem) => void;
}

export function Conversation(p: ConversationProps) {
  const scroller = useRef<HTMLDivElement>(null);
  const stick = useRef(true);
  const [away, setAway] = useState(false);
  const [copied, setCopied] = useState<number | null>(null);
  const [editing, setEditing] = useState<{ id: string; content: string } | null>(null);

  const toEnd = () => scroller.current?.scrollTo({ top: scroller.current.scrollHeight });
  useLayoutEffect(() => {
    stick.current = true;
    setEditing(null);
    toEnd();
  }, [p.viewKey]);
  // Follows new text only while the reader is at the end, so reading back is not interrupted.
  useLayoutEffect(() => {
    if (stick.current) toEnd();
  }, [p.items, p.running?.status]);

  const copy = async (index: number, text: string) => {
    await navigator.clipboard.writeText(text);
    setCopied(index);
    setTimeout(() => setCopied((c) => (c === index ? null : c)), 1500);
  };

  const actions = (m: ChatItem, index: number) => (
    <div className={cx('flex h-7 items-center gap-0.5 opacity-0 transition-opacity focus-within:opacity-100 group-hover:opacity-100', m.role === 'user' && 'justify-end')}>
      <IconButton icon={copied === index ? Check : Copy} label={copied === index ? 'Copied' : 'Copy'} onClick={() => copy(index, m.content)} />
      {m.id && p.editable && (
        <Menu
          label="Message options"
          align={m.role === 'user' ? 'end' : 'start'}
          className="inline-flex h-7 w-7 items-center justify-center rounded-md text-muted hover:bg-hover hover:text-ink"
          items={[
            m.role === 'user'
              ? { label: 'Edit', icon: Pencil, onSelect: () => setEditing({ id: m.id!, content: m.content }) }
              : { label: 'Answer again', icon: RefreshCw, onSelect: () => p.onRegenerate(index) },
            { label: 'Continue in a new conversation', icon: GitFork, onSelect: () => p.onBranch(m.id!) },
            'separator',
            { label: 'Delete…', icon: Trash2, danger: true, onSelect: () => p.onDelete(m) },
          ]}
        >
          <MoreHorizontal className="h-4 w-4" aria-hidden />
        </Menu>
      )}
    </div>
  );

  const blocks = toBlocks(p.items);
  return (
    <section className="relative min-h-0 flex-1" aria-label="Conversation">
      <div
        ref={scroller}
        onScroll={(e) => {
          const el = e.currentTarget;
          stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
          setAway(!stick.current);
        }}
        className="h-full overflow-y-auto [scrollbar-gutter:stable_both-edges]"
      >
        {p.items.length === 0 ? (
          p.welcome
        ) : (
          <div className="mx-auto w-full max-w-3xl space-y-3 px-6 pb-8 pt-4">
            {blocks.map((b, bi) => {
              if (b.type === 'steps') return <Steps key={`s${b.index}`} items={b.items} live={Boolean(p.running) && bi === blocks.length - 1} />;
              const m = b.item;
              if (m.role === 'artifact') return m.artifact && <ArtifactCard key={m.artifact.id} artifact={m.artifact} onRefresh={p.onArtifactsChanged} onPreview={p.onPreview} />;
              if (m.role === 'user') {
                return (
                  <div key={m.id ?? b.index} className="group pt-3" onContextMenu={openMenuOnContext}>
                    {editing && editing.id === m.id ? (
                      <div className="space-y-2 rounded-2xl border border-accent bg-raised p-3">
                        <textarea autoFocus aria-label="Edit message" value={editing.content} onChange={(e) => setEditing({ ...editing, content: e.target.value })} className="composer-input w-full resize-none bg-transparent text-chat outline-none" />
                        <div className="flex justify-end gap-2">
                          <button type="button" className="btn" onClick={() => setEditing(null)}>Cancel</button>
                          <button type="button" className="btn" onClick={() => { p.onEdit(editing.id, editing.content, false); setEditing(null); }}>Save only</button>
                          <button type="button" className="btn-primary" onClick={() => { p.onEdit(editing.id, editing.content, true); setEditing(null); }}>Save and answer again</button>
                        </div>
                      </div>
                    ) : (
                      <>
                        <div className="ml-auto w-fit max-w-[85%] whitespace-pre-wrap break-words rounded-2xl bg-accent/15 px-4 py-2 text-chat [overflow-wrap:anywhere]">{m.content}</div>
                        {m.pictures && (
                          <p className="ml-auto flex w-fit max-w-[85%] items-start gap-1.5 pt-1.5 text-xs text-faint">
                            <Image className="mt-px h-3.5 w-3.5 shrink-0" aria-hidden />
                            {m.pictures.length} {m.pictures.length === 1 ? 'picture' : 'pictures'}: {m.pictures.map((a) => (a.role === 'design' ? 'design to follow' : a.description || 'no description')).join(', ')}
                          </p>
                        )}
                        {actions(m, b.index)}
                      </>
                    )}
                  </div>
                );
              }
              if (!m.content) return null;
              const status = m.taskStatus && STATUS[m.taskStatus];
              return (
                <div key={m.id ?? b.index} className="group" onContextMenu={openMenuOnContext}>
                  {m.isError ? <p role="alert" className="rounded-xl border border-bad/40 bg-bad/10 px-3 py-2 text-ui text-bad">{m.content}</p> : <MarkdownMessage content={m.content} />}
                  <div className="mt-1 flex items-center gap-2">
                    {status && <span className={cx('badge', status.tone)}>{status.label}</span>}
                    {m.seconds !== undefined && m.seconds >= 1 && <span className="text-xs tabular-nums text-faint">{duration(m.seconds)}</span>}
                    {actions(m, b.index)}
                  </div>
                </div>
              );
            })}
            {p.running && (
              <div className="flex items-center gap-2 text-ui text-muted" role="status">
                <span className="live-dot h-2 w-2 shrink-0 rounded-full bg-accent-ink" aria-hidden />
                <span className="min-w-0 truncate">{p.running.status}</span>
                <span aria-hidden><Elapsed since={p.running.since} /></span>
              </div>
            )}
          </div>
        )}
      </div>
      {away && (
        <button type="button" onClick={toEnd} className="btn absolute bottom-3 left-1/2 -translate-x-1/2 rounded-full shadow-lg">
          <ArrowDown className="h-3.5 w-3.5" aria-hidden /> Latest
        </button>
      )}
    </section>
  );
}
