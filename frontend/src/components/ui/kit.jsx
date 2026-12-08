import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { Check, Loader2 } from 'lucide-react';

export const focusRing =
  'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent';

export const fieldCls =
  'w-full rounded-xl border border-line bg-surface px-3 text-sm text-ink placeholder:text-muted/60 transition-[border-color,box-shadow] duration-150 hover:border-muted/40 focus:border-accent focus:outline-none focus:ring-4 focus:ring-accent/15 disabled:opacity-60';

/* ---------- Buttons ---------- */
const VARIANTS = {
  primary: 'bg-accent text-accent-ink shadow-sm hover:brightness-110',
  ghost: 'text-ink hover:bg-sunk',
  outline: 'border border-line bg-surface text-ink hover:bg-sunk',
  danger: 'bg-danger text-white shadow-sm hover:brightness-110',
  soft: 'bg-accent/10 text-accent hover:bg-accent/15',
};
const BTN_SIZES = { md: 'h-10 px-4 text-sm', sm: 'h-8 px-3 text-xs' };

export function Button({
  variant = 'primary', size = 'md', loading = false, icon: Icon, className = '', children, disabled, type = 'button', ...rest
}) {
  return (
    <button
      type={type}
      disabled={disabled || loading}
      className={`inline-flex flex-none items-center justify-center gap-1.5 rounded-xl font-semibold transition-[transform,filter,background-color] duration-150 active:scale-[0.97] disabled:cursor-not-allowed disabled:opacity-50 disabled:active:scale-100 ${VARIANTS[variant]} ${BTN_SIZES[size]} ${focusRing} ${className}`}
      {...rest}>
      {loading ? <Loader2 size={14} className="animate-spin" /> : Icon ? <Icon size={14} /> : null}
      {children}
    </button>
  );
}

export function IconButton({ label, className = '', children, ...rest }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      className={`grid h-9 w-9 flex-none place-items-center rounded-xl text-muted transition-[background-color,color,transform] duration-150 hover:bg-sunk hover:text-ink active:scale-90 ${focusRing} ${className}`}
      {...rest}>
      {children}
    </button>
  );
}

/* ---------- Form pieces ---------- */
export function Field({ label, htmlFor, optional, hint, error, right, reserve = false, className = '', children }) {
  const msg = error || hint;
  return (
    <div className={className}>
      <div className="mb-1.5 flex min-h-[1rem] items-center justify-between gap-2">
        <label htmlFor={htmlFor} className="text-xs font-semibold text-ink">
          {label}
          {optional && <span className="font-normal text-muted"> (optional)</span>}
        </label>
        {right}
      </div>
      {children}
      {(msg || reserve) && (
        <p id={htmlFor ? `${htmlFor}-msg` : undefined} className={`mt-1 text-[11px] ${reserve ? 'min-h-[1rem]' : ''} ${error ? 'text-danger' : 'text-muted'}`}>
          {msg}
        </p>
      )}
    </div>
  );
}

function SwitchTrack({ checked }) {
  return (
    <span aria-hidden className={`relative inline-block h-6 w-11 flex-none rounded-full transition-colors duration-200 ${checked ? 'bg-accent' : 'bg-line'}`}>
      <span
        className="absolute left-0.5 top-0.5 h-5 w-5 rounded-full bg-white shadow transition-transform duration-200"
        style={{ transform: checked ? 'translateX(20px)' : 'translateX(0)', transitionTimingFunction: 'cubic-bezier(0.34, 1.45, 0.64, 1)' }}
      />
    </span>
  );
}

export function Switch({ checked, onChange, label, disabled }) {
  return (
    <button type="button" role="switch" aria-checked={checked} aria-label={label} disabled={disabled} onClick={() => onChange(!checked)} className={`rounded-full disabled:opacity-50 ${focusRing}`}>
      <SwitchTrack checked={checked} />
    </button>
  );
}

export function ToggleCard({ icon: Icon, title, desc, checked, onChange }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      onClick={() => onChange(!checked)}
      className={`flex w-full items-center justify-between gap-3 rounded-2xl border px-4 py-3 text-left transition-[border-color,background-color] duration-150 ${focusRing} ${
        checked ? 'border-accent/50 bg-accent/[0.06]' : 'border-line bg-surface hover:border-muted/40'
      }`}>
      <span className="flex min-w-0 items-start gap-3">
        {Icon && (
          <span className={`mt-0.5 grid h-9 w-9 flex-none place-items-center rounded-xl transition-colors duration-150 ${checked ? 'bg-accent text-accent-ink' : 'bg-sunk text-muted'}`}>
            <Icon size={16} />
          </span>
        )}
        <span className="min-w-0">
          <span className="block text-sm font-semibold text-ink">{title}</span>
          {desc && <span className="mt-0.5 block text-xs leading-snug text-muted">{desc}</span>}
        </span>
      </span>
      <SwitchTrack checked={checked} />
    </button>
  );
}

export function Chip({ on, onClick, icon: Icon, children, className = '' }) {
  return (
    <button
      type="button"
      aria-pressed={on}
      onClick={onClick}
      className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-[border-color,background-color,color,transform] duration-150 active:scale-95 ${focusRing} ${
        on ? 'border-accent/50 bg-accent/10 text-accent' : 'border-line bg-surface text-ink hover:border-muted/50 hover:bg-sunk'
      } ${className}`}>
      {on ? <Check size={12} /> : Icon ? <Icon size={12} /> : null}
      {children}
    </button>
  );
}

export function Segmented({ value, onChange, options, label }) {
  return (
    <div role="radiogroup" aria-label={label} className="inline-flex flex-wrap gap-0.5 rounded-xl bg-sunk p-0.5">
      {options.map((o) => {
        const on = o.id === value;
        return (
          <button
            key={o.id}
            type="button"
            role="radio"
            aria-checked={on}
            onClick={() => onChange(o.id)}
            className={`rounded-[10px] px-3 py-1.5 text-[11px] font-semibold transition-[background-color,color,box-shadow] duration-150 ${focusRing} ${
              on ? 'bg-surface text-ink shadow-sm' : 'text-muted hover:text-ink'
            }`}>
            {o.label}
          </button>
        );
      })}
    </div>
  );
}

export function Tabs({ tabs, value, onChange, label }) {
  const uid = useId();
  const onKey = (e) => {
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) return;
    e.preventDefault();
    const i = tabs.findIndex((t) => t.id === value);
    const n = e.key === 'Home' ? 0 : e.key === 'End' ? tabs.length - 1 : (i + (e.key === 'ArrowRight' ? 1 : -1) + tabs.length) % tabs.length;
    onChange(tabs[n].id);
    requestAnimationFrame(() => document.getElementById(`${uid}-${tabs[n].id}`)?.focus());
  };
  return (
    <div role="tablist" aria-label={label} onKeyDown={onKey} className="flex flex-none gap-1 overflow-x-auto border-b border-line px-4 sm:px-6">
      {tabs.map((t) => {
        const active = t.id === value;
        const Icon = t.icon;
        return (
          <button
            key={t.id}
            id={`${uid}-${t.id}`}
            role="tab"
            aria-selected={active}
            tabIndex={active ? 0 : -1}
            onClick={() => onChange(t.id)}
            className={`relative inline-flex flex-none items-center gap-1.5 px-3 py-3 text-[13px] font-semibold transition-colors ${focusRing} ${
              active ? 'text-ink' : 'text-muted hover:text-ink'
            }`}>
            {Icon && <Icon size={14} />}
            <span>{t.label}</span>
            {t.count != null && (
              <span className={`rounded-md px-1.5 py-px font-mono text-[10px] ${active ? 'bg-accent/12 text-accent' : 'bg-sunk text-muted'}`}>{t.count}</span>
            )}
            <span aria-hidden className={`absolute inset-x-2 -bottom-px h-0.5 rounded-full bg-accent transition-transform duration-200 ${active ? 'scale-x-100' : 'scale-x-0'}`} />
          </button>
        );
      })}
    </div>
  );
}

export function EmptyState({ icon: Icon, title, children, className = '' }) {
  return (
    <div className={`rounded-2xl border border-dashed border-line px-4 py-7 text-center ${className}`}>
      {Icon && (
        <span className="mx-auto mb-2.5 grid h-10 w-10 place-items-center rounded-xl bg-sunk text-muted">
          <Icon size={18} />
        </span>
      )}
      <p className="text-sm font-semibold text-ink">{title}</p>
      {children && <p className="mx-auto mt-1 max-w-[16rem] text-xs leading-relaxed text-muted">{children}</p>}
    </div>
  );
}

/* ---------- Hooks ---------- */

/** Two-step destructive action: first click arms an id, second click within `ms` confirms. */
export function useArmed(ms = 4000) {
  const [armed, setArmed] = useState(null);
  const timer = useRef(null);
  const clear = useCallback(() => { clearTimeout(timer.current); setArmed(null); }, []);
  const arm = useCallback((id) => {
    setArmed(id);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setArmed(null), ms);
  }, [ms]);
  useEffect(() => () => clearTimeout(timer.current), []);
  return { armed, arm, clear };
}

/** Wraps destructive navigation. `dialog` spreads straight onto <ConfirmDialog />. */
export function useUnsavedGuard(dirty) {
  const [pending, setPending] = useState(null);
  const guard = useCallback((message, confirmLabel, action) => {
    if (!dirty) return action();
    setPending({ message, confirmLabel, action });
    return undefined;
  }, [dirty]);
  const reset = useCallback(() => setPending(null), []);
  const dialog = {
    open: !!pending,
    title: 'Unsaved changes',
    message: pending?.message,
    confirmLabel: pending?.confirmLabel,
    cancelLabel: 'Keep editing',
    tone: 'warn',
    onCancel: () => setPending(null),
    onConfirm: () => { const a = pending?.action; setPending(null); a?.(); },
  };
  return { guard, dialog, reset };
}