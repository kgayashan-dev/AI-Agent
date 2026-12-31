import React from 'react';
import { X } from 'lucide-react';
import { cx, IconButton } from './ui.js';

export type PanelTab = 'changes' | 'files' | 'artifacts' | 'agents';
const TABS: Record<PanelTab, string> = { changes: 'Changes', files: 'Files', artifacts: 'Artifacts', agents: 'Agents' };

interface SidePanelProps {
  tab: PanelTab;
  onTab: (tab: PanelTab) => void;
  counts: Partial<Record<PanelTab, number>>;
  width: number;
  onWidthChange: (w: number) => void;
  onClose: () => void;
  children: React.ReactNode;
}

/** Beside the conversation in a wide window, above it in a narrow one, so the text never gets squeezed. */
export function SidePanel({ tab, onTab, counts, width, onWidthChange, onClose, children }: SidePanelProps) {
  const ids = Object.keys(TABS) as PanelTab[];
  const startResize = (e: React.PointerEvent<HTMLDivElement>) => {
    const from = e.clientX + width;
    const el = e.currentTarget;
    el.setPointerCapture(e.pointerId);
    el.onpointermove = (ev) => onWidthChange(Math.min(760, Math.max(320, from - ev.clientX)));
    el.onpointerup = () => (el.onpointermove = null);
  };
  const onKey = (e: React.KeyboardEvent) => {
    const step = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
    if (!step) return;
    const next = ids[(ids.indexOf(tab) + step + ids.length) % ids.length];
    onTab(next);
    document.getElementById(`tab-${next}`)?.focus();
  };
  return (
    <aside style={{ width }} aria-label="Details" className="relative flex max-w-[60vw] shrink-0 flex-col border-l border-line bg-canvas max-[1180px]:absolute max-[1180px]:inset-y-0 max-[1180px]:right-0 max-[1180px]:z-20 max-[1180px]:shadow-2xl">
      <div className="drag flex h-12 shrink-0 items-center gap-1 border-b border-line pl-2 pr-2">
        <div role="tablist" aria-label="Details" onKeyDown={onKey} className="flex min-w-0 flex-1 gap-0.5">
          {ids.map((id) => (
            <button
              key={id}
              id={`tab-${id}`}
              type="button"
              role="tab"
              aria-selected={id === tab}
              aria-controls="panel-content"
              tabIndex={id === tab ? 0 : -1}
              onClick={() => onTab(id)}
              className={cx('rounded-lg px-2 py-1 text-ui transition-colors', id === tab ? 'bg-hover text-ink' : 'text-muted hover:text-ink')}
            >
              {TABS[id]}
              {Boolean(counts[id]) && <span className="ml-1 text-xs tabular-nums text-faint">{counts[id]}</span>}
            </button>
          ))}
        </div>
        <IconButton icon={X} label="Close panel" onClick={onClose} />
      </div>
      <div id="panel-content" role="tabpanel" aria-labelledby={`tab-${tab}`} className="min-h-0 flex-1 overflow-y-auto">{children}</div>
      <div onPointerDown={startResize} className="absolute inset-y-0 -left-1 w-2 cursor-col-resize hover:bg-accent/40" aria-hidden />
    </aside>
  );
}
