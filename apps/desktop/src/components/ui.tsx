import React, { createContext, useCallback, useContext, useEffect, useId, useRef, useState } from 'react';
import { Check, type LucideIcon } from 'lucide-react';

export const cx = (...names: Array<string | false | null | undefined>): string => names.filter(Boolean).join(' ');

interface DesktopBridge {
  selectFolder: () => Promise<string | null>;
  saveArtifactAs: (source: string, name: string) => Promise<{ saved: boolean; error?: string }>;
  revealInFinder: (target: string) => Promise<boolean>;
  openPath: (target: string) => Promise<boolean>;
}
export const desktop = (window as unknown as { nexoraDesktop?: DesktopBridge }).nexoraDesktop;
export const isMac = /mac/i.test(navigator.platform);
export const shortcut = (key: string): string => (isMac ? `⌘${key}` : `Ctrl+${key}`);

/** An Enter that only confirms a character while typing with an input method must not send anything. */
export const isEnter = (e: React.KeyboardEvent): boolean => e.key === 'Enter' && !e.nativeEvent.isComposing && e.keyCode !== 229;

interface IconButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  icon: LucideIcon;
  label: string;
  active?: boolean;
}

export function IconButton({ icon: Icon, label, active, className, ...rest }: IconButtonProps) {
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      aria-pressed={active}
      className={cx('inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md transition-colors', active ? 'bg-hover text-ink' : 'text-muted hover:bg-hover hover:text-ink', className)}
      {...rest}
    >
      <Icon className="h-4 w-4" aria-hidden />
    </button>
  );
}

export interface MenuItem {
  label: string;
  hint?: string;
  icon?: LucideIcon;
  /** Set for choices of which one is active. */
  checked?: boolean;
  danger?: boolean;
  onSelect: () => void;
}

interface MenuProps {
  label: string;
  items: Array<MenuItem | 'separator'>;
  children: React.ReactNode;
  className?: string;
  /** Which edge of the button the menu lines up with. */
  align?: 'start' | 'end';
  side?: 'top' | 'bottom';
  wide?: boolean;
}

/** A menu in the browser's top layer: never clipped, closed by Escape or a click elsewhere, usable by keyboard. */
export function Menu({ label, items, children, className, align = 'start', side = 'bottom', wide }: MenuProps) {
  const id = `menu-${useId().replace(/:/g, '')}`;
  const trigger = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const enter = useRef(false);
  const [open, setOpen] = useState(false);
  const entries = () => Array.from(menu.current?.querySelectorAll<HTMLButtonElement>('[role^="menuitem"]') ?? []);

  useEffect(() => {
    const el = menu.current;
    const onToggle = (e: Event) => {
      const opened = (e as ToggleEvent).newState === 'open';
      setOpen(opened);
      if (opened && enter.current) (el?.querySelector<HTMLElement>('[aria-checked="true"]') ?? entries()[0])?.focus();
      enter.current = false;
    };
    el?.addEventListener('toggle', onToggle);
    return () => el?.removeEventListener('toggle', onToggle);
  }, []);

  const close = () => {
    trigger.current?.focus();
    menu.current?.hidePopover();
  };
  const onMenuKey = (e: React.KeyboardEvent) => {
    const list = entries();
    const at = list.indexOf(document.activeElement as HTMLButtonElement);
    const next = { ArrowDown: (at + 1) % list.length, ArrowUp: (at - 1 + list.length) % list.length, Home: 0, End: list.length - 1 }[e.key];
    if (next !== undefined) {
      e.preventDefault();
      list[next]?.focus();
    } else if (e.key === 'Tab') menu.current?.hidePopover();
  };

  const native = { popover: 'auto' } as object;
  const target = { popovertarget: id } as object;
  return (
    <>
      <button
        ref={trigger}
        type="button"
        data-menu-trigger
        title={label}
        aria-label={label}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={(e) => {
          e.stopPropagation();
          // Opened by keyboard (no pointer), so focus moves into the menu.
          enter.current = e.detail === 0;
        }}
        onKeyDown={(e) => {
          if (e.key !== 'ArrowDown') return;
          e.preventDefault();
          if (open) entries()[0]?.focus();
          else trigger.current?.click();
        }}
        style={{ anchorName: `--${id}` } as React.CSSProperties}
        className={className}
        {...target}
      >
        {children}
      </button>
      <div
        ref={menu}
        id={id}
        role="menu"
        aria-label={label}
        onKeyDown={onMenuKey}
        onClick={(e) => e.stopPropagation()}
        style={{ positionAnchor: `--${id}`, positionArea: `${side} ${align === 'start' ? 'span-right' : 'span-left'}` } as React.CSSProperties}
        className={cx('menu rounded-xl border border-line bg-raised p-1 text-ui text-ink shadow-2xl', wide ? 'w-72' : 'min-w-44')}
        {...native}
      >
        {items.map((item, i) =>
          item === 'separator' ? (
            <hr key={i} className="my-1 border-line" />
          ) : (
            <button
              key={item.label}
              type="button"
              tabIndex={-1}
              role={item.checked === undefined ? 'menuitem' : 'menuitemradio'}
              aria-checked={item.checked}
              onPointerMove={(e) => e.currentTarget.focus()}
              onClick={() => {
                close();
                item.onSelect();
              }}
              className={cx('flex w-full items-start gap-2 rounded-lg px-2 py-1.5 text-left outline-none focus:bg-hover', item.danger && 'text-bad')}
            >
              {item.icon && <item.icon className="mt-0.5 h-3.5 w-3.5 shrink-0 opacity-80" aria-hidden />}
              <span className="min-w-0 flex-1">
                <span className="block truncate">{item.label}</span>
                {item.hint && <span className="block text-xs text-faint">{item.hint}</span>}
              </span>
              {item.checked && <Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-accent-ink" aria-hidden />}
            </button>
          ),
        )}
      </div>
    </>
  );
}

/** Right click opens the same menu as the "more" button inside the element. */
export const openMenuOnContext = (e: React.MouseEvent<HTMLElement>): void => {
  const button = e.currentTarget.querySelector<HTMLButtonElement>('[data-menu-trigger]');
  if (!button || window.getSelection()?.toString()) return;
  e.preventDefault();
  button.click();
};

interface DialogProps {
  title: string;
  onClose: () => void;
  wide?: boolean;
  children: (close: () => void) => React.ReactNode;
}

export function Dialog({ title, onClose, wide, children }: DialogProps) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  useEffect(() => {
    if (!ref.current?.open) ref.current?.showModal();
  }, []);
  // Every way out goes through the native close, which also gives focus back.
  const close = () => ref.current?.close();
  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      onClose={onClose}
      onClick={(e) => e.target === ref.current && close()}
      className={cx('m-auto max-h-[80vh] w-full overflow-hidden rounded-2xl border border-line bg-raised p-0 text-ink shadow-2xl', wide ? 'max-w-3xl' : 'max-w-md')}
    >
      <div className="flex max-h-[80vh] flex-col gap-3 p-5">
        <h2 id={titleId} className="shrink-0 text-[15px] font-semibold">{title}</h2>
        {children(close)}
      </div>
    </dialog>
  );
}

interface ConfirmOptions {
  title: string;
  body: string;
  action: string;
}
const ConfirmContext = createContext<(o: ConfirmOptions) => Promise<boolean>>(async () => false);
export const useConfirm = () => useContext(ConfirmContext);

export function ConfirmProvider({ children }: { children: React.ReactNode }) {
  const [asked, setAsked] = useState<(ConfirmOptions & { answer: (yes: boolean) => void }) | null>(null);
  const yes = useRef(false);
  const confirm = useCallback((o: ConfirmOptions) => {
    yes.current = false;
    return new Promise<boolean>((answer) => setAsked({ ...o, answer }));
  }, []);
  return (
    <ConfirmContext.Provider value={confirm}>
      {children}
      {asked && (
        <Dialog
          title={asked.title}
          onClose={() => {
            asked.answer(yes.current);
            setAsked(null);
          }}
        >
          {(close) => (
            <>
              <p className="text-ui text-muted">{asked.body}</p>
              <div className="flex justify-end gap-2 pt-1">
                <button type="button" autoFocus onClick={close} className="btn">Cancel</button>
                <button
                  type="button"
                  onClick={() => {
                    yes.current = true;
                    close();
                  }}
                  className="btn-danger"
                >
                  {asked.action}
                </button>
              </div>
            </>
          )}
        </Dialog>
      )}
    </ConfirmContext.Provider>
  );
}
