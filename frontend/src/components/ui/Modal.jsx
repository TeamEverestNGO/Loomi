import { useEffect, useId, useRef } from 'react';
import { createPortal } from 'react-dom';
import { AlertTriangle, X } from 'lucide-react';
import { Button, IconButton } from './kit';

/* ---------- Layer stack: only the top layer reacts to Esc / Tab ---------- */
const stack = [];
let lockCount = 0;
let prevOverflow = '';
const FOCUSABLE =
  'a[href],button:not([disabled]),input:not([disabled]):not([type="hidden"]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])';

/** Lets global shortcuts (e.g. "/" in the sidebar) stand down while any modal is open. */
export const isModalOpen = () => stack.length > 0;

function lockScroll() {
  if (lockCount++ === 0) {
    prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    document.body.dataset.modalOpen = 'true';
  }
}
function unlockScroll() {
  if (--lockCount === 0) {
    document.body.style.overflow = prevOverflow;
    delete document.body.dataset.modalOpen;
  }
}

export function useLayer({ open, ref, onEscape, initialFocusRef }) {
  const idRef = useRef({});
  const esc = useRef(onEscape);
  esc.current = onEscape;

  useEffect(() => {
    if (!open) return undefined;
    const id = idRef.current;
    const returnTo = document.activeElement;
    stack.push(id);
    lockScroll();

    const raf = requestAnimationFrame(() => {
      const root = ref.current;
      if (!root) return;
      if (root.contains(document.activeElement) && document.activeElement !== root) return;
      const body = root.querySelector('[data-modal-body]');
      const target =
        initialFocusRef?.current ||
        root.querySelector('[data-autofocus]') ||
        (body || root).querySelector(FOCUSABLE) ||
        root;
      target.focus({ preventScroll: true });
    });

    const onKey = (e) => {
      if (stack[stack.length - 1] !== id) return;
      if (e.key === 'Escape') {
        if (e.isComposing) return;
        e.preventDefault();
        e.stopPropagation();
        esc.current?.();
        return;
      }
      if (e.key !== 'Tab') return;
      const root = ref.current;
      if (!root) return;
      const nodes = [...root.querySelectorAll(FOCUSABLE)].filter((n) => n.offsetParent !== null || n === document.activeElement);
      if (!nodes.length) { e.preventDefault(); root.focus(); return; }
      const first = nodes[0];
      const last = nodes[nodes.length - 1];
      const active = document.activeElement;
      if (!root.contains(active)) { e.preventDefault(); first.focus(); }
      else if (e.shiftKey && (active === first || active === root)) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && active === last) { e.preventDefault(); first.focus(); }
    };
    document.addEventListener('keydown', onKey, true);

    return () => {
      cancelAnimationFrame(raf);
      document.removeEventListener('keydown', onKey, true);
      const i = stack.indexOf(id);
      if (i >= 0) stack.splice(i, 1);
      unlockScroll();
      if (returnTo && returnTo.isConnected) returnTo.focus?.({ preventScroll: true });
    };
  }, [open, ref, initialFocusRef]);
}

export const MODAL_CSS = `
@keyframes ui-fade  { from { opacity: 0; } to { opacity: 1; } }
@keyframes ui-rise  { from { opacity: 0; transform: translateY(12px) scale(.985); } to { opacity: 1; transform: none; } }
@keyframes ui-sheet { from { transform: translateY(100%); } to { transform: none; } }
.ui-fade { animation: ui-fade .16s ease both; }
.ui-rise { animation: ui-rise .24s cubic-bezier(.22,1,.36,1) both; }
@media (max-width: 639px) { .ui-rise { animation-name: ui-sheet; animation-duration: .3s; } }
@media (prefers-reduced-motion: reduce) { .ui-fade, .ui-rise { animation: none !important; } }
`;

const SIZES = { sm: 'sm:max-w-md', md: 'sm:max-w-xl', lg: 'sm:max-w-3xl', xl: 'sm:max-w-4xl', '2xl': 'sm:max-w-5xl' };

export default function Modal({
  open, onClose, onEscape, title, description, icon: Icon, size = 'lg', actions, children,
  initialFocusRef, dismissible = true, ariaLabel, className = '',
}) {
  const panelRef = useRef(null);
  const downOnBackdrop = useRef(false);
  const titleId = useId();
  useLayer({ open, ref: panelRef, onEscape: dismissible ? onEscape || onClose : undefined, initialFocusRef });

  if (!open || typeof document === 'undefined') return null;

  return createPortal(
    <div
      className="ui-fade fixed inset-0 flex items-end justify-center bg-ink/50 backdrop-blur-[3px] sm:items-center sm:p-6"
      style={{ zIndex: 60 }}
      onMouseDown={(e) => { downOnBackdrop.current = e.target === e.currentTarget; }}
      onClick={(e) => {
        if (dismissible && downOnBackdrop.current && e.target === e.currentTarget) onClose?.();
        downOnBackdrop.current = false;
      }}>
      <style>{MODAL_CSS}</style>
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-label={ariaLabel}
        aria-labelledby={ariaLabel ? undefined : titleId}
        tabIndex={-1}
        className={`ui-rise relative flex max-h-[92dvh] w-full flex-col overflow-hidden rounded-t-3xl border border-line bg-surface shadow-[0_28px_90px_-20px_rgb(0_0_0/0.45)] outline-none sm:rounded-3xl ${SIZES[size] || SIZES.lg} ${className}`}>
        <div aria-hidden className="mx-auto mt-2.5 h-1 w-10 flex-none rounded-full bg-line sm:hidden" />
        <header className="flex flex-none items-center justify-between gap-3 border-b border-line/70 px-5 py-4 sm:px-6">
          <div className="flex min-w-0 items-center gap-3">
            {Icon && (
              <span className="grid h-10 w-10 flex-none place-items-center rounded-xl bg-accent/10 text-accent">
                <Icon size={18} />
              </span>
            )}
            <div className="min-w-0">
              <h2 id={titleId} className="truncate font-display text-[17px] font-bold leading-tight tracking-tight text-ink">{title}</h2>
              {description && <p className="mt-0.5 truncate text-xs text-muted">{description}</p>}
            </div>
          </div>
          <div className="flex flex-none items-center gap-1">
            {actions}
            {dismissible && <IconButton label="Close" onClick={onClose}><X size={17} /></IconButton>}
          </div>
        </header>
        {children}
      </div>
    </div>,
    document.body,
  );
}

export function ModalBody({ children, flush = false, scrollRef, className = '' }) {
  return (
    <div
      ref={scrollRef}
      data-modal-body
      className={`min-h-0 flex-1 bg-surface ${flush ? '' : 'space-y-5 overflow-y-auto p-5 sm:p-6'} ${className}`}>
      {children}
    </div>
  );
}

export function ModalFooter({ note, children, className = '' }) {
  return (
    <footer className={`flex flex-none items-center justify-between gap-3 border-t border-line/70 bg-sunk/50 px-5 py-3.5 sm:px-6 ${className}`}>
      <div className="min-w-0 truncate text-xs text-muted" aria-live="polite">{note}</div>
      <div className="flex flex-none items-center gap-2">{children}</div>
    </footer>
  );
}

const SPLIT = {
  '2-3': ['md:col-span-2', 'md:col-span-3', 'md:grid-cols-5'],
  '4-8': ['md:col-span-4', 'md:col-span-8', 'md:grid-cols-12'],
};

/** List on the left, editor on the right. Stacks (and scrolls as one) on mobile. */
export function ModalSplit({ ratio = '2-3', side, children }) {
  const [s, m, g] = SPLIT[ratio] || SPLIT['2-3'];
  return (
    <div className={`grid min-h-0 flex-1 grid-cols-1 overflow-y-auto md:overflow-hidden ${g}`}>
      <aside className={`flex min-h-0 flex-col border-b border-line/70 bg-sunk/40 md:border-b-0 md:border-r ${s}`}>
        {side}
      </aside>
      <div className={`flex min-h-0 flex-col ${m}`}>{children}</div>
    </div>
  );
}

export function ConfirmDialog({
  open, title, message, confirmLabel = 'Confirm', cancelLabel = 'Cancel', tone = 'danger', busy = false, onConfirm, onCancel,
}) {
  const ref = useRef(null);
  const tid = useId();
  useLayer({ open, ref, onEscape: onCancel });
  if (!open || typeof document === 'undefined') return null;
  const warn = tone === 'warn';
  return createPortal(
    <div
      className="ui-fade fixed inset-0 grid place-items-center bg-ink/55 p-4 backdrop-blur-[3px]"
      style={{ zIndex: 70 }}
      onMouseDown={(e) => { if (e.target === e.currentTarget) onCancel?.(); }}>
      <style>{MODAL_CSS}</style>
      <div ref={ref} role="alertdialog" aria-modal="true" aria-labelledby={tid} tabIndex={-1} className="ui-rise w-full max-w-sm rounded-2xl border border-line bg-surface p-5 shadow-[0_24px_70px_-16px_rgb(0_0_0/0.5)] outline-none">
        <div className="flex items-start gap-3">
          <span className={`grid h-10 w-10 flex-none place-items-center rounded-xl ${warn ? 'bg-amber-500/15 text-amber-600' : 'bg-danger/12 text-danger'}`}>
            <AlertTriangle size={18} />
          </span>
          <div className="pt-0.5">
            <h3 id={tid} className="text-sm font-semibold text-ink">{title}</h3>
            {message && <p className="mt-1 text-xs leading-relaxed text-muted">{message}</p>}
          </div>
        </div>
        <div className="mt-5 flex justify-end gap-2">
          <Button variant="outline" size="sm" data-autofocus onClick={onCancel}>{cancelLabel}</Button>
          <Button variant={warn ? 'primary' : 'danger'} size="sm" loading={busy} onClick={onConfirm}>{confirmLabel}</Button>
        </div>
      </div>
    </div>,
    document.body,
  );
}