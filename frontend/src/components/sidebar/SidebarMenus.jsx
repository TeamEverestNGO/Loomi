import { useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { ChevronRight, Sparkles, Star, StarOff, Trash2 } from 'lucide-react';
import { focus, gradient, rowActive, rowIdle } from './sidebarHelpers';

export function Logo() {
  return (
    <span
      className="grid h-7 w-7 flex-none place-items-center rounded-lg"
      style={{ background: gradient, boxShadow: 'inset 0 1px 0 rgb(255 255 255 / 0.25)' }}>
      <Sparkles size={14} className="text-accent-ink" />
    </span>
  );
}

export const Skeleton = ({ className = '' }) => <div className={`skeleton ${className}`} />;

export function MenuItem({ icon: Icon, label, hint, tone = 'text-ink', iconTone = 'text-muted', onClick, className = '' }) {
  return (
    <button
      role="menuitem"
      tabIndex={-1}
      onClick={onClick}
      className={`flex w-full items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-left text-[13px] transition-colors hover:bg-ink/[0.06] focus-visible:bg-ink/[0.06] focus-visible:outline-none ${tone} ${className}`}>
      <Icon size={15} className={iconTone} />
      <span className="flex-1">{label}</span>
      {hint && <kbd className="rounded border border-line bg-sunk px-1.5 py-px font-mono text-[10px] text-muted">{hint}</kbd>}
    </button>
  );
}

export function NavRow({ icon: Icon, label, active, onClick, expanded, iconTone = 'text-muted', right }) {
  return (
    <button
      onClick={onClick}
      data-tip={expanded ? undefined : label}
      aria-label={label}
      aria-current={active ? 'page' : undefined}
      className={`sb-tip relative flex h-8 items-center rounded-lg text-[13px] transition-colors ${focus} ${
        expanded ? 'w-full gap-2.5 px-2.5' : 'w-8 justify-center'
      } ${active ? rowActive : rowIdle}`}>
      <Icon size={16} className={`flex-none ${active ? 'text-ink' : iconTone}`} />
      {expanded && <span className="flex-1 truncate text-left">{label}</span>}
      {expanded && right}
    </button>
  );
}

export function Switch({ on }) {
  return (
    <span aria-hidden="true" className={`relative h-4 w-7 flex-none rounded-full transition-colors ${on ? 'bg-accent' : 'bg-ink/15'}`}>
      <span className={`absolute top-0.5 h-3 w-3 rounded-full bg-white shadow-sm transition-all ${on ? 'left-3.5' : 'left-0.5'}`} />
    </span>
  );
}

export const SectionLabel = ({ children, right, collapsed, onToggle, count }) => (
  <div className="flex h-7 items-center justify-between gap-1 px-1.5 pt-1">
    {onToggle ? (
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={!collapsed}
        className={`group flex min-w-0 items-center gap-1 rounded-md px-1 py-0.5 text-[11px] font-semibold uppercase tracking-wider text-muted transition-colors hover:bg-ink/[0.04] hover:text-ink ${focus}`}>
        <ChevronRight
          size={12}
          className={`flex-none text-muted/80 transition-transform duration-200 ${collapsed ? '' : 'rotate-90'}`}
        />
        <span className="truncate">{children}</span>
        {count != null && (
          <span className="ml-0.5 rounded-full bg-ink/[0.06] px-1.5 py-[1px] font-mono text-[9.5px] font-medium text-muted">
            {count}
          </span>
        )}
      </button>
    ) : (
      <p className="px-1 text-[11px] font-semibold uppercase tracking-wider text-muted">{children}</p>
    )}
    {right}
  </div>
);

export function RowMenu({ anchor, starred, onStar, onDelete, onClose }) {
  const ref = useRef(null);
  const r = anchor.getBoundingClientRect();
  const below = r.bottom + 96 < window.innerHeight;
  const style = {
    position: 'fixed',
    left: Math.max(8, Math.min(r.left, window.innerWidth - 188)),
    ...(below ? { top: r.bottom + 4 } : { bottom: window.innerHeight - r.top + 4 }),
    zIndex: 70,
  };

  const closeRef = useRef(onClose);
  closeRef.current = onClose;

  useEffect(() => {
    ref.current?.querySelector('[role="menuitem"]')?.focus();
  }, []);

  useEffect(() => {
    const close = (refocus) => closeRef.current(refocus);
    const down = (e) => { if (!ref.current?.contains(e.target) && !anchor.contains(e.target)) close(); };
    const key = (e) => {
      if (e.key === 'Escape') { e.stopPropagation(); close(true); }
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        const items = Array.from(ref.current?.querySelectorAll('[role="menuitem"]') || []);
        const i = items.indexOf(document.activeElement);
        items[(i + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length]?.focus();
      }
    };
    const away = (e) => { if (!ref.current?.contains(e.target)) close(); };
    document.addEventListener('mousedown', down);
    document.addEventListener('keydown', key, true);
    window.addEventListener('scroll', away, true);
    window.addEventListener('resize', away);
    return () => {
      document.removeEventListener('mousedown', down);
      document.removeEventListener('keydown', key, true);
      window.removeEventListener('scroll', away, true);
      window.removeEventListener('resize', away);
    };
  }, [anchor]);

  return createPortal(
    <div ref={ref} role="menu" aria-label="Chat options" style={style} className="sb-pop w-44 rounded-xl border border-line/70 bg-surface p-1 shadow-xl">
      <MenuItem icon={starred ? StarOff : Star} label={starred ? 'Unstar' : 'Star'} onClick={onStar} />
      <MenuItem icon={Trash2} label="Delete" tone="text-danger" iconTone="text-danger" onClick={onDelete} className="hover:!bg-danger/10" />
    </div>,
    document.body
  );
}
