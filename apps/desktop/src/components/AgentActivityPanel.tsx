import React, { useState } from 'react';
import {
  Bot,
  CheckCircle2,
  Clock,
  Cpu,
  MessageSquare,
  PanelRightClose,
  Send,
  Square,
  XCircle,
} from 'lucide-react';

export interface AgentActivityItem {
  id: string;
  name: string;
  role: string;
  objective: string;
  status: 'queued' | 'running' | 'waiting' | 'completed' | 'failed' | 'cancelled';
  dependencies: string[];
  ownedPaths: string[];
  model: string;
  filesModified: string[];
  tokenUsage: { promptTokens: number; completionTokens: number };
  durationMs?: number;
  resultSummary?: string;
  error?: string;
  conversationMessages?: Array<{ role: string; content: string }>;
}

interface AgentActivityPanelProps {
  open: boolean;
  onClose: () => void;
  agents: AgentActivityItem[];
  onCancelAgent: (id: string) => void;
  onSendInstruction: (id: string, text: string) => void;
}

export const AgentActivityPanel: React.FC<AgentActivityPanelProps> = ({
  open,
  onClose,
  agents,
  onCancelAgent,
  onSendInstruction,
}) => {
  const [inspectId, setInspectId] = useState<string | null>(null);
  const [instruction, setInstruction] = useState('');

  const completed = agents.filter((a) => a.status === 'completed').length;

  return (
    <aside
      style={{ width: open ? '340px' : '0px' }}
      className={`shrink-0 border-l border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/80 flex flex-col overflow-hidden transition-[width] duration-200 ease-in-out ${
        open ? 'opacity-100' : 'opacity-0 border-l-0 pointer-events-none'
      }`}
      aria-hidden={!open}
    >
      <div className="p-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
        <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-slate-500">
          <Bot className="w-4 h-4 text-indigo-500" />
          Agents ({completed}/{agents.length})
        </div>
        <button
          onClick={onClose}
          className="p-1.5 rounded hover:bg-slate-200 dark:hover:bg-slate-800 text-slate-500"
          title="Close Agent Activity Panel"
        >
          <PanelRightClose className="w-4 h-4" />
        </button>
      </div>

      <div className="flex-1 overflow-y-auto p-3 space-y-3">
        {agents.length === 0 && (
          <div className="text-center text-xs text-slate-500 py-8">
            No specialist sub-agents active. Switch to <strong>Multi-Agent</strong> or <strong>Auto</strong> mode on complex projects.
          </div>
        )}

        {agents.map((a) => {
          const isRunning = a.status === 'running' || a.status === 'queued' || a.status === 'waiting';
          return (
            <div
              key={a.id}
              className="rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-3 space-y-2 text-xs"
            >
              <div className="flex items-center justify-between gap-2">
                <div>
                  <div className="font-semibold">{a.name}</div>
                  <div className="text-[10px] uppercase text-indigo-400 font-semibold">
                    {a.role} · {a.ownedPaths.join(', ')}
                  </div>
                </div>
                <span
                  className={`px-2 py-0.5 rounded text-[10px] font-semibold uppercase flex items-center gap-1 ${
                    a.status === 'completed'
                      ? 'bg-emerald-500/15 text-emerald-500'
                      : a.status === 'failed' || a.status === 'cancelled'
                        ? 'bg-rose-500/15 text-rose-500'
                        : 'bg-amber-500/15 text-amber-500'
                  }`}
                >
                  {a.status === 'completed' && <CheckCircle2 className="w-3 h-3" />}
                  {(a.status === 'failed' || a.status === 'cancelled') && <XCircle className="w-3 h-3" />}
                  {isRunning && <Clock className="w-3 h-3 animate-pulse" />}
                  {a.status}
                </span>
              </div>

              <div className="text-[11px] text-slate-600 dark:text-slate-300 line-clamp-2">
                {a.objective}
              </div>

              <div className="flex flex-wrap gap-x-3 gap-y-1 text-[10px] text-slate-400">
                <span className="flex items-center gap-1">
                  <Cpu className="w-3 h-3" /> {a.model}
                </span>
                <span>Tokens: {a.tokenUsage.promptTokens + a.tokenUsage.completionTokens}</span>
                {a.durationMs !== undefined && <span>{(a.durationMs / 1000).toFixed(1)}s</span>}
                {a.dependencies.length > 0 && <span>Deps: {a.dependencies.join(', ')}</span>}
              </div>

              {a.filesModified.length > 0 && (
                <div className="text-[11px] font-mono text-emerald-500 truncate">
                  Files: {a.filesModified.join(', ')}
                </div>
              )}

              {a.error && <div className="text-[11px] text-rose-500">{a.error}</div>}

              <div className="flex items-center gap-1.5 pt-1 border-t border-slate-100 dark:border-slate-800">
                <button
                  onClick={() => setInspectId(inspectId === a.id ? null : a.id)}
                  className="px-2 py-1 rounded bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 flex items-center gap-1"
                >
                  <MessageSquare className="w-3 h-3" /> {inspectId === a.id ? 'Hide' : 'Inspect'}
                </button>
                {isRunning && (
                  <button
                    onClick={() => onCancelAgent(a.id)}
                    className="px-2 py-1 rounded bg-rose-500/15 text-rose-500 hover:bg-rose-500/25 flex items-center gap-1"
                  >
                    <Square className="w-3 h-3" /> Cancel
                  </button>
                )}
              </div>

              {inspectId === a.id && (
                <div className="pt-2 space-y-2 border-t border-slate-100 dark:border-slate-800">
                  <div className="max-h-40 overflow-y-auto space-y-1 text-[11px]">
                    {(a.conversationMessages || []).map((m, mi) => (
                      <div key={mi} className="p-1.5 rounded bg-slate-100 dark:bg-slate-800">
                        <span className="font-semibold uppercase text-[10px]">{m.role}: </span>
                        {m.content.slice(0, 260)}
                      </div>
                    ))}
                  </div>
                  <div className="flex gap-1">
                    <input
                      value={instruction}
                      onChange={(e) => setInstruction(e.target.value)}
                      placeholder="Send instruction to agent..."
                      className="flex-1 px-2 py-1 rounded bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-[11px]"
                    />
                    <button
                      onClick={() => {
                        if (!instruction.trim()) return;
                        onSendInstruction(a.id, instruction);
                        setInstruction('');
                      }}
                      className="px-2 py-1 rounded bg-indigo-600 text-white"
                    >
                      <Send className="w-3 h-3" />
                    </button>
                  </div>
                </div>
              )}
            </div>
          );
        })}
      </div>
    </aside>
  );
};
