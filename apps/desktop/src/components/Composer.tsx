import React, { useEffect, useRef } from 'react';
import { ArrowUp, Bot, ChevronDown, ClipboardList, Eye, ImagePlus, MessageCircle, MessageCircleQuestion, Square, Users, X, Zap, type LucideIcon } from 'lucide-react';
import { type Attachment, type PictureRole, roleOf } from '../pictures.js';
import { cx, IconButton, isEnter, Menu } from './ui.js';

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
  pictures: Attachment[];
  /** Pictures are being made ready or sent. */
  preparing: boolean;
  onAddPictures: (files: File[]) => void;
  onDescribePicture: (key: string, description: string) => void;
  onPictureRole: (key: string, role: PictureRole) => void;
  onRemovePicture: (key: string) => void;
}

/** Only these modes build something a picture can go into. */
export const usesPictures = (mode: OperatingMode) => mode === 'agent' || mode === 'autonomous';

export function Composer(p: ComposerProps) {
  const input = useRef<HTMLTextAreaElement>(null);
  const picker = useRef<HTMLInputElement>(null);
  useEffect(() => input.current?.focus(), [p.focusKey]);
  const Mode = MODES[p.mode];
  const pill = 'inline-flex h-7 min-w-0 items-center gap-1.5 rounded-lg px-2 text-ui text-muted transition-colors hover:bg-hover hover:text-ink';
  const canSend = Boolean(p.value.trim()) && !p.running && !p.busyElsewhere && !p.preparing;
  const building = usesPictures(p.mode);
  const roles = p.pictures.map((a) => roleOf(a, p.pictures.length, p.value));

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (canSend) p.onSend();
      }}
      className="rounded-2xl border border-line bg-raised shadow-lg transition-colors focus-within:border-accent"
    >
      {p.pictures.length > 0 && (
        <fieldset className="border-b border-line px-3 pb-3 pt-2">
          <legend className="sr-only">Pictures for the website</legend>
          <ul className="flex max-h-44 flex-wrap gap-2 overflow-y-auto">
            {p.pictures.map((a, i) => (
              <li key={a.key} className="flex w-72 items-center gap-2 rounded-lg border border-line bg-canvas p-1.5">
                <img src={a.url} alt="" className="h-11 w-11 shrink-0 rounded-md object-cover" />
                <div className="min-w-0 flex-1">
                  <select
                    aria-label={`Use of picture ${i + 1}`}
                    value={roles[i]}
                    onChange={(e) => p.onPictureRole(a.key, e.target.value as PictureRole)}
                    className="-ml-1 block max-w-full rounded bg-canvas py-0.5 text-xs text-muted hover:text-ink"
                  >
                    <option value="picture">Picture for the site</option>
                    <option value="design">Design to follow</option>
                  </select>
                  {roles[i] === 'design' ? <p className="truncate text-ui text-ink" title={a.name}>{a.name}</p> : (
                    <input
                      type="text"
                      aria-label={`What picture ${i + 1} shows`}
                      name={`picture-${i + 1}`}
                      value={a.description}
                      maxLength={160}
                      autoComplete="off"
                      title={a.name}
                      placeholder="What it shows, e.g. our terrace"
                      onChange={(e) => p.onDescribePicture(a.key, e.target.value)}
                      onKeyDown={(e) => {
                        // Enter here means "done with this field", not "send".
                        if (!isEnter(e)) return;
                        e.preventDefault();
                        input.current?.focus();
                      }}
                      className="block w-full truncate bg-transparent text-ui text-ink outline-none placeholder:text-faint"
                    />
                  )}
                </div>
                <IconButton icon={X} label={`Remove picture ${i + 1}${a.description ? `: ${a.description}` : ''}`} onClick={() => { p.onRemovePicture(a.key); input.current?.focus(); }} />
              </li>
            ))}
          </ul>
          <p className="pt-2 text-xs text-faint">
            {building ? (roles.includes('design') ? 'NEXORA reads the design, shows you what it understood, and builds after your OK. It stays on this computer.' : 'The description decides where a picture goes. Pictures stay on this computer.') : 'Pictures are sent only in Agent or Autonomous mode.'}
          </p>
        </fieldset>
      )}
      <textarea
        ref={input}
        id="composer"
        value={p.value}
        onChange={(e) => p.onChange(e.target.value)}
        onPaste={(e) => {
          const files = Array.from(e.clipboardData.files).filter((f) => f.type.startsWith('image/'));
          if (!building || files.length === 0) return;
          e.preventDefault();
          p.onAddPictures(files);
        }}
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
        {building && (
          <>
            <input
              ref={picker}
              type="file"
              accept="image/jpeg,image/png,image/webp,image/gif"
              multiple
              hidden
              aria-hidden
              tabIndex={-1}
              onChange={(e) => {
                p.onAddPictures(Array.from(e.target.files ?? []));
                // The same file can be chosen again after it was removed.
                e.target.value = '';
              }}
            />
            <IconButton icon={ImagePlus} label="Add pictures or a design" disabled={p.preparing} onClick={() => picker.current?.click()} />
          </>
        )}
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
