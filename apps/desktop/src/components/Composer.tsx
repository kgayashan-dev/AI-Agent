import React, { useEffect, useRef } from 'react';
import { ArrowUp, Bot, ChevronDown, ClipboardList, Eye, MessageCircle, MessageCircleQuestion, Square, Users, Zap, type LucideIcon } from 'lucide-react';
import { cx, isEnter, Menu } from './ui.js';

export type OperatingMode = 'chat' | 'ask' | 'plan' | 'agent' | 'autonomous' | 'review';
export type Strategy = 'auto' | 'single' | 'multi';

const MODES: Record<OperatingMode, { label: string; hint: string; icon: LucideIcon }> = {
  agent: { label: 'Agent', hint: 'Builds and changes files, then tests them', icon: Bot },
  autonomous: { label: 'Autonomous', hint: 'Works through longer tasks within your permissions', icon: Zap },
  plan: { label: 'Plan', hint: 'Writes a plan and changes nothing', icon: ClipboardList },
  ask: { label: 'Ask', hint: 'Answers about your code and changes nothing', icon: MessageCircleQuestion },
  review: { label: 'Review', hint: 'Looks for problems and changes nothing', icon: Eye },
  chat: { label: 'Chat', hint: 'General conversation', icon: MessageCircle },
};
const STRATEGIES: Record<Strategy, { label: string; hint: string }> = {
  auto: { label: 'Automatic', hint: 'One agent, unless you ask for several' },
  single: { label: 'One agent', hint: 'Always a single agent' },
  multi: { label: 'Several agents', hint: 'Slower: they share one local model' },
};

interface ComposerProps {
  value: string;
  onChange: (text: string) => void;
  onSend: () => void;
  onStop: () => void;
  /** A task runs in the conversation on screen. */
  running: boolean;
  /** A task runs in another conversation; only one runs at a time. */
  busyElsewhere: boolean;
  focusKey: string;
  mode: OperatingMode;
  onMode: (m: OperatingMode) => void;
  model: string;
  models: string[];
  onModel: (m: string) => void;
  strategy: Strategy;
  onStrategy: (s: Strategy) => void;
}

export function Composer(p: ComposerProps) {
  const input = useRef<HTMLTextAreaElement>(null);
  useEffect(() => input.current?.focus(), [p.focusKey]);
  const Mode = MODES[p.mode];
  const pill = 'inline-flex h-7 min-w-0 items-center gap-1.5 rounded-lg px-2 text-ui text-muted transition-colors hover:bg-hover hover:text-ink';
  const canSend = Boolean(p.value.trim()) && !p.running && !p.busyElsewhere;

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (canSend) p.onSend();
      }}
      className="rounded-2xl border border-line bg-raised shadow-lg transition-colors focus-within:border-accent"
    >
      <textarea
        ref={input}
        id="composer"
        value={p.value}
        onChange={(e) => p.onChange(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !e.shiftKey) {
            if (!isEnter(e)) return;
            e.preventDefault();
            if (canSend) p.onSend();
          } else if (e.key === 'Escape' && p.running && !e.nativeEvent.isComposing) p.onStop();
        }}
        aria-label="Message"
        placeholder={p.running ? 'Write your next message. You can send it when this task ends.' : 'Describe a task or ask a question'}
        className="composer-input block w-full resize-none bg-transparent px-4 pt-3 text-chat outline-none placeholder:text-faint"
      />
      <div className="flex items-center gap-1 p-2">
        <Menu
          label={`Mode: ${Mode.label}`}
          side="top"
          wide
          className={pill}
          items={(Object.keys(MODES) as OperatingMode[]).map((m) => ({ ...MODES[m], checked: m === p.mode, onSelect: () => p.onMode(m) }))}
        >
          <Mode.icon className="h-3.5 w-3.5 shrink-0" aria-hidden /> {Mode.label} <ChevronDown className="h-3 w-3 shrink-0" aria-hidden />
        </Menu>
        {(p.mode === 'agent' || p.mode === 'autonomous') && (
          <Menu
            label={`Agents: ${STRATEGIES[p.strategy].label}`}
            side="top"
            wide
            className={cx(pill, p.strategy !== 'auto' && 'text-accent-ink')}
            items={(Object.keys(STRATEGIES) as Strategy[]).map((s) => ({ ...STRATEGIES[s], checked: s === p.strategy, onSelect: () => p.onStrategy(s) }))}
          >
            <Users className="h-3.5 w-3.5 shrink-0" aria-hidden /> {p.strategy !== 'auto' && STRATEGIES[p.strategy].label}
          </Menu>
        )}
        <span className="flex-1" />
        <Menu
          label={`Model: ${p.model === 'auto' ? 'Automatic model' : p.model}`}
          side="top"
          align="end"
          wide
          className={pill}
          items={['auto', ...p.models].map((m) => ({ label: m === 'auto' ? 'Automatic' : m, hint: m === 'auto' ? 'Picks an installed model for each task' : undefined, checked: m === p.model, onSelect: () => p.onModel(m) }))}
        >
          <span className="truncate">{p.model === 'auto' ? 'Automatic model' : p.model}</span> <ChevronDown className="h-3 w-3 shrink-0" aria-hidden />
        </Menu>
        {p.running ? (
          <button type="button" onClick={p.onStop} aria-label="Stop" title="Stop (Esc)" className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-ink text-canvas hover:opacity-85">
            <Square className="h-3 w-3 fill-current" aria-hidden />
          </button>
        ) : (
          <button type="submit" disabled={!canSend} aria-label="Send" title="Send (Enter)" className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-accent text-white transition-colors hover:bg-accent/85 disabled:bg-hover disabled:text-faint">
            <ArrowUp className="h-4 w-4" aria-hidden />
          </button>
        )}
      </div>
    </form>
  );
}
