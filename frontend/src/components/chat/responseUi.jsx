// Small shared building blocks for the response views (transcript, extraction, text).
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Check, ChevronDown, Copy } from 'lucide-react';
import { focus } from './chatUtils';

export const RESPONSE_CSS = `
@keyframes rx-pop { from { opacity: 0; transform: translateY(-4px) scale(.98) } to { opacity: 1; transform: none } }
.rx-pop { animation: rx-pop .14s cubic-bezier(.2,.8,.2,1) both; transform-origin: top right; }
@keyframes rx-dot { 0%, 80%, 100% { opacity: .25; transform: translateY(0) } 40% { opacity: 1; transform: translateY(-2px) } }
.rx-dots > span { animation: rx-dot 1.2s infinite ease-in-out; }
.rx-dots > span:nth-child(2) { animation-delay: .15s } .rx-dots > span:nth-child(3) { animation-delay: .3s }
@keyframes rx-shimmer { from { background-position: 200% 0 } to { background-position: -200% 0 } }
.rx-shimmer { background-image: linear-gradient(90deg, transparent 0%, rgba(127,127,127,.16) 50%, transparent 100%); background-size: 200% 100%; animation: rx-shimmer 1.6s linear infinite; }
@keyframes rx-eq { 0%, 100% { transform: scaleY(.3) } 50% { transform: scaleY(1) } }
.rx-eq > span { animation: rx-eq .9s ease-in-out infinite; transform-origin: 50% 100%; }
.rx-eq > span:nth-child(2) { animation-delay: .15s } .rx-eq > span:nth-child(3) { animation-delay: .3s } .rx-eq > span:nth-child(4) { animation-delay: .45s }
@keyframes rx-flash { 0% { background-color: rgba(250, 204, 21, .45) } 100% { background-color: transparent } }
.rx-flash { animation: rx-flash 1.4s ease-out both; }
mark.rx-hit { background: rgba(250, 204, 21, .38); color: inherit; border-radius: 3px; padding: 0 1px; margin: 0 -1px; }
mark.rx-hit[data-current] { background: rgba(251, 146, 60, .7); box-shadow: 0 0 0 1.5px rgba(234, 88, 12, .5); }
.rx-scroll { scrollbar-width: thin; scrollbar-color: rgba(127,127,127,.35) transparent; }
.rx-scroll::-webkit-scrollbar { width: 10px; height: 10px; }
.rx-scroll::-webkit-scrollbar-thumb { background: rgba(127,127,127,.3); border-radius: 99px; border: 3px solid transparent; background-clip: content-box; }
.rx-seg { border-radius: 4px; -webkit-box-decoration-break: clone; box-decoration-break: clone; transition: background-color .15s ease, color .15s ease; }
.rx-clamp-2 { display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
.rx-clamp-3 { display: -webkit-box; -webkit-line-clamp: 3; -webkit-box-orient: vertical; overflow: hidden; }
@media (prefers-reduced-motion: reduce) {
  .rx-pop, .rx-dots > span, .rx-shimmer, .rx-eq > span, .rx-flash { animation: none !important; }
}
`;

export const cx = (...c) => c.filter(Boolean).join(' ');

export function IconBtn({ label, onClick, active, disabled, children, className = '', size = 'md', ...rest }) {
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      aria-pressed={active === undefined ? undefined : !!active}
      disabled={disabled}
      onClick={onClick}
      className={cx(
        'grid flex-none place-items-center rounded-lg transition-colors disabled:pointer-events-none disabled:opacity-40',
        size === 'sm' ? 'h-7 w-7' : 'h-8 w-8',
        active ? 'bg-sunk text-ink' : 'text-muted hover:bg-sunk hover:text-ink',
        focus,
        className,
      )}
      {...rest}>
      {children}
    </button>
  );
}

/** Icon segmented control, like the view switcher in Claude's artifact header. */
export function Segmented({ value, onChange, options, label = 'View', showLabels = false }) {
  const visible = options.filter((o) => !o.hidden);
  return (
    <div role="radiogroup" aria-label={label} className="flex flex-none items-center gap-0.5 rounded-[10px] border border-line/70 bg-sunk/60 p-0.5">
      {visible.map(({ value: v, label: l, icon: Icon, disabled }) => {
        const on = v === value;
        return (
          <button
            key={v}
            type="button"
            role="radio"
            aria-checked={on}
            aria-label={l}
            title={l}
            disabled={disabled}
            onClick={() => onChange(v)}
            className={cx(
              'inline-flex h-7 items-center justify-center gap-1.5 rounded-[8px] text-[12.5px] font-medium transition-all disabled:pointer-events-none disabled:opacity-35',
              showLabels ? 'px-2.5' : 'w-8',
              on ? 'bg-surface text-ink shadow-[0_1px_2px_rgba(0,0,0,0.08),0_0_0_1px_rgba(0,0,0,0.04)]' : 'text-muted hover:text-ink',
              focus,
            )}>
            {Icon && <Icon size={15} strokeWidth={on ? 2.1 : 1.9} />}
            {showLabels && <span>{l}</span>}
          </button>
        );
      })}
    </div>
  );
}

function useDismiss(open, setOpen, refs) {
  useEffect(() => {
    if (!open) return undefined;
    const onDown = (e) => {
      if (refs.some((r) => r.current?.contains(e.target))) return;
      setOpen(false);
    };
    document.addEventListener('pointerdown', onDown);
    return () => document.removeEventListener('pointerdown', onDown);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);
}

/**
 * Popover menu. items: { label, icon, hint, onSelect, disabled } | { section } | { divider: true }
 */
export function MenuList({ items, onClose, align = 'right', returnFocus }) {
  const ref = useRef(null);
  useEffect(() => {
    ref.current?.querySelector('[role="menuitem"]:not([disabled])')?.focus();
  }, []);
  const move = (dir) => {
    const els = [...ref.current.querySelectorAll('[role="menuitem"]:not([disabled])')];
    const at = els.indexOf(document.activeElement);
    els[(at + dir + els.length) % els.length]?.focus();
  };
  const onKeyDown = (e) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); move(1); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); move(-1); }
    else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); onClose(); returnFocus?.current?.focus(); }
    else if (e.key === 'Tab') onClose();
  };
  return (
    <div
      ref={ref}
      role="menu"
      onKeyDown={onKeyDown}
      className={cx(
        'rx-pop absolute top-full z-40 mt-1.5 min-w-[14rem] rounded-xl border border-line/80 bg-surface p-1 shadow-[0_16px_40px_-12px_rgba(0,0,0,0.28),0_2px_6px_-2px_rgba(0,0,0,0.08)]',
        align === 'right' ? 'right-0' : 'left-0',
      )}>
      {items.map((it, i) => {
        if (it.divider) return <div key={i} className="mx-1 my-1 h-px bg-line/70" />;
        if (it.section) return <div key={i} className="px-2.5 pb-1 pt-2 text-[10.5px] font-semibold uppercase tracking-[0.08em] text-muted/80">{it.section}</div>;
        const Icon = it.icon;
        return (
          <button
            key={i}
            type="button"
            role="menuitem"
            disabled={it.disabled}
            onClick={() => { onClose(); it.onSelect?.(); }}
            className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-[7px] text-left text-[13px] text-ink outline-none transition-colors hover:bg-sunk focus:bg-sunk disabled:pointer-events-none disabled:opacity-40">
            {Icon && <Icon size={15} className="flex-none text-muted" />}
            <span className="flex-1 truncate">{it.label}</span>
            {it.hint && <span className="font-mono text-[11px] text-muted/80">{it.hint}</span>}
          </button>
        );
      })}
    </div>
  );
}

/** "Copy ▾" split button — primary copy plus a menu of copy/download formats. */
export function CopyMenu({ copied, onCopy, items, label = 'Copy', compact = false }) {
  const [open, setOpen] = useState(false);
  const wrap = useRef(null);
  const caret = useRef(null);
  useDismiss(open, setOpen, [wrap]);
  return (
    <div ref={wrap} className="relative flex flex-none">
      <button
        type="button"
        onClick={onCopy}
        aria-label={copied ? 'Copied' : label}
        className={cx(
          'inline-flex h-8 items-center gap-1.5 rounded-l-lg border border-line/80 bg-surface text-[13px] font-medium text-ink transition-colors hover:bg-sunk',
          compact ? 'w-8 justify-center' : 'px-2.5',
          focus,
        )}>
        {copied ? <Check size={14} className="text-emerald-600" /> : <Copy size={14} />}
        {!compact && <span>{copied ? 'Copied' : label}</span>}
      </button>
      <button
        ref={caret}
        type="button"
        aria-label="More copy and download options"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        className={cx('-ml-px grid h-8 w-7 place-items-center rounded-r-lg border border-line/80 bg-surface text-muted transition-colors hover:bg-sunk hover:text-ink', open && 'bg-sunk text-ink', focus)}>
        <ChevronDown size={14} className={cx('transition-transform', open && 'rotate-180')} />
      </button>
      {open && <MenuList items={items} onClose={() => setOpen(false)} returnFocus={caret} />}
    </div>
  );
}

/** Width of an element, kept current with ResizeObserver. */
export function useElementWidth() {
  const ref = useRef(null);
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return undefined;
    setWidth(el.getBoundingClientRect().width);
    if (typeof ResizeObserver === 'undefined') return undefined;
    const ro = new ResizeObserver(([entry]) => setWidth(entry.contentRect.width));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, width];
}

/** Escape closes the panel unless something inside handled it first. */
export function useEscape(enabled, handler) {
  const saved = useRef(handler);
  saved.current = handler;
  useEffect(() => {
    if (!enabled) return undefined;
    const f = (e) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return;
      saved.current(e);
    };
    window.addEventListener('keydown', f);
    return () => window.removeEventListener('keydown', f);
  }, [enabled]);
}

/** Panel frame: docked beside the chat, full width, or full screen on small screens. */
export function panelFrame({ expanded, style }) {
  if (expanded) return 'm-2 flex-1 rounded-2xl border border-line/70 shadow-sm';
  if (style) return 'my-2 mr-2 flex-none rounded-2xl border border-line/70 shadow-sm';
  return 'fixed inset-0 z-50 cx-fadein';
}

export function Pending({ label = 'Thinking' }) {
  return (
    <div role="status" aria-label={label} className="rx-dots flex h-6 items-center gap-1 text-muted">
      <span className="h-1.5 w-1.5 rounded-full bg-current" />
      <span className="h-1.5 w-1.5 rounded-full bg-current" />
      <span className="h-1.5 w-1.5 rounded-full bg-current" />
    </div>
  );
}

export function Equalizer({ className = '' }) {
  return (
    <span aria-hidden className={cx('rx-eq inline-flex h-4 items-end gap-[2px]', className)}>
      <span className="h-full w-[3px] rounded-full bg-current" />
      <span className="h-full w-[3px] rounded-full bg-current" />
      <span className="h-full w-[3px] rounded-full bg-current" />
      <span className="h-full w-[3px] rounded-full bg-current" />
    </span>
  );
}

export function SkeletonLines({ lines = 6 }) {
  const widths = ['92%', '84%', '96%', '70%', '88%', '60%', '94%', '78%'];
  return (
    <div className="space-y-3" aria-hidden>
      {Array.from({ length: lines }, (_, i) => (
        <div key={i} className="rx-shimmer h-3 rounded-full bg-sunk" style={{ width: widths[i % widths.length] }} />
      ))}
    </div>
  );
}

export const fmtNum = (n) => (Number.isFinite(n) ? n.toLocaleString() : '');

export function fmtSize(bytes) {
  if (!bytes && bytes !== 0) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 ** 2) return `${(bytes / 1024).toFixed(0)} KB`;
  if (bytes < 1024 ** 3) return `${(bytes / 1024 ** 2).toFixed(1)} MB`;
  return `${(bytes / 1024 ** 3).toFixed(2)} GB`;
}

/** "screen-record-Dec 04 2026-11_39_52.mp4" → "screen-record-D…11_39_52.mp4" (keeps the part that differs). */
export function middleTruncate(name = '', max = 32) {
  if (name.length <= max) return name;
  const dot = name.lastIndexOf('.');
  const ext = dot > 0 && name.length - dot <= 6 ? name.slice(dot) : '';
  const base = ext ? name.slice(0, dot) : name;
  const tail = Math.min(9, Math.max(4, Math.floor((max - ext.length) / 3)));
  const head = Math.max(4, max - tail - ext.length - 1);
  return `${base.slice(0, head)}…${base.slice(-tail)}${ext}`;
}