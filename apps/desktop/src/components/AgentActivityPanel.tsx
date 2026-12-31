import React, { useState } from 'react';
import { CheckCircle2, Clock, Send, Square, XCircle } from 'lucide-react';
import { cx, IconButton, isEnter } from './ui.js';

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
  agents: AgentActivityItem[];
  onCancelAgent: (id: string) => void;
  onSendInstruction: (id: string, text: string) => void;
}

const STATE = {
  queued: { label: 'Waiting', tone: 'bg-hover text-muted', icon: Clock },
  waiting: { label: 'Waiting', tone: 'bg-hover text-muted', icon: Clock },
  running: { label: 'Working', tone: 'bg-accent/20 text-accent-ink', icon: Clock },
  completed: { label: 'Finished', tone: 'bg-ok/15 text-ok', icon: CheckCircle2 },
  failed: { label: 'Failed', tone: 'bg-bad/15 text-bad', icon: XCircle },
  cancelled: { label: 'Stopped', tone: 'bg-hover text-muted', icon: XCircle },
};

function Agent({ agent: a, onCancelAgent, onSendInstruction }: { agent: AgentActivityItem } & Omit<AgentActivityPanelProps, 'agents'>) {
  const [text, setText] = useState('');
  const active = ['queued', 'running', 'waiting'].includes(a.status);
  const state = STATE[a.status];
  const tokens = a.tokenUsage.promptTokens + a.tokenUsage.completionTokens;
  const send = () => {
    if (!text.trim()) return;
    onSendInstruction(a.id, text.trim());
    setText('');
  };
  return (
    <li className="card space-y-2 p-3 text-ui">
      <div className="flex items-center gap-2">
        <span className="min-w-0 flex-1 truncate font-semibold">{a.name}</span>
        <span className={cx('badge', state.tone)}><state.icon className="h-3 w-3" aria-hidden /> {state.label}</span>
        {active && <IconButton icon={Square} label={`Stop ${a.name}`} onClick={() => onCancelAgent(a.id)} />}
      </div>
      <p className="text-muted">{a.objective}</p>
      <p className="text-xs text-faint">
        {[a.role, a.model, `${tokens} tokens`, a.durationMs !== undefined && `${(a.durationMs / 1000).toFixed(1)}s`, a.dependencies.length > 0 && `after ${a.dependencies.join(', ')}`].filter(Boolean).join(' · ')}
      </p>
      {a.ownedPaths.length > 0 && <p className="break-words font-mono text-xs text-faint">May change: {a.ownedPaths.join(', ')}</p>}
      {a.filesModified.length > 0 && <p className="break-words font-mono text-xs text-ok">Changed: {a.filesModified.join(', ')}</p>}
      {a.error && <p className="text-bad">{a.error}</p>}
      <details>
        <summary className="cursor-pointer list-none text-xs text-muted hover:text-ink">Messages</summary>
        <div className="mt-2 max-h-52 space-y-1.5 overflow-y-auto text-xs">
          {(a.conversationMessages ?? []).map((m, i) => (
            <p key={i} className="whitespace-pre-wrap break-words rounded-lg bg-side p-2"><span className="font-semibold">{m.role}: </span>{m.content.slice(0, 600)}</p>
          ))}
        </div>
        {active && (
          <div className="mt-2 flex items-center gap-1">
            <input value={text} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => isEnter(e) && send()} placeholder="Tell this agent something" aria-label={`Message to ${a.name}`} className="field py-1.5" />
            <IconButton icon={Send} label="Send to agent" onClick={send} />
          </div>
        )}
      </details>
    </li>
  );
}

export function AgentActivityPanel({ agents, ...actions }: AgentActivityPanelProps) {
  if (agents.length === 0) return <p className="p-4 text-ui text-faint">When a task is split between several agents, each one appears here. Choose “Several agents” below the text field to do that.</p>;
  return <ul className="space-y-3 p-3">{agents.map((a) => <Agent key={a.id} agent={a} {...actions} />)}</ul>;
}
