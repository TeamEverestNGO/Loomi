import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  AlertTriangle, CheckCircle2, ChevronRight, Clock, Download, FilterX, Info,
  Loader2, Minus, Search, X, XCircle,
} from 'lucide-react';
import { ErrorBanner, Page, Pagination, SelectionBar, Skeleton } from './ExtractionKit';
import { SwarmSelect } from '../ui/PixelSwarmDropdown';

/**
 * ExtractionTableBento (v2): drop-in replacement for ExtractionTable. All previous props still work.
 *
 * What's new
 *  - Status system: <StatusBadge /> (exported) with 6 tones, icons + text (never colour alone),
 *    a live spinner for "running", auto-detected from the cell value.
 *  - Column options:
 *      { status: true }                      render the value as a status badge (tone inferred)
 *      { status: true, tone: (row) => 'danger' }   force a tone
 *      { status: true, statusMap: { 1: { tone: 'success', label: 'Paid' } } }   map raw values
 *      { sub: (row) => 'BCA · Sem 2' }       secondary line under the primary cell
 *  - Optional prop `rowTone={(row) => 'danger'}` tints the row's left edge by health.
 *  - Filters may carry `tone` ('success' | 'running' | 'warning' | 'danger' | 'info' | 'neutral').
 *    Otherwise it is inferred from the label. Tabs get a status dot, and a proportional
 *    status bar under the tabs shows the overall health at a glance (click a segment to filter).
 *
 *  "/" focuses search, Esc clears the selection.
 */

const FOCUS = 'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent';
const LINK = `rounded-md font-semibold text-accent underline-offset-2 hover:underline ${FOCUS}`;
const CHECKBOX = `h-[18px] w-[18px] cursor-pointer rounded-md accent-accent ${FOCUS}`;
const NUM = { fontVariantNumeric: 'tabular-nums', letterSpacing: '-0.02em' };
const PILL_BTN = `inline-flex min-h-8 items-center gap-1.5 rounded-full border border-accent/30 bg-accent/10 px-3 text-xs font-semibold text-accent transition-colors hover:bg-accent/20 ${FOCUS}`;

// Lets the full-row button receive clicks, while real controls inside a cell stay clickable.
const PASS_THROUGH = 'pointer-events-none [&_a]:pointer-events-auto [&_button]:pointer-events-auto [&_input]:pointer-events-auto [&_select]:pointer-events-auto [&_label]:pointer-events-auto [&_[role=button]]:pointer-events-auto';

const fmt = (n) => Math.round(n).toLocaleString('en-US');
const ease = (t) => 1 - Math.pow(1 - t, 3);

/* ───────────────────────────── Status system ───────────────────────────── */

// Full class strings so Tailwind can see them.
export const TONES = {
  success: { label: 'Completed', icon: CheckCircle2, dot: 'bg-ok', bar: 'bg-ok', pill: 'bg-ok/12 text-ok ring-ok/25' },
  running: { label: 'Running', icon: Loader2, dot: 'bg-accent', bar: 'bg-accent', pill: 'bg-accent/12 text-accent ring-accent/25' },
  warning: { label: 'Pending', icon: Clock, dot: 'bg-marker', bar: 'bg-marker', pill: 'bg-marker/15 text-marker ring-marker/30' },
  danger: { label: 'Failed', icon: XCircle, dot: 'bg-danger', bar: 'bg-danger', pill: 'bg-danger/12 text-danger ring-danger/25' },
  info: { label: 'Review', icon: AlertTriangle, dot: 'bg-accent', bar: 'bg-accent/70', pill: 'bg-accent/10 text-accent ring-accent/25' },
  neutral: { label: 'None', icon: Minus, dot: 'bg-muted/60', bar: 'bg-muted/50', pill: 'bg-ink/[0.05] text-muted ring-line' },
};

export function inferTone(value) {
  if (value === true) return 'success';
  if (value === false) return 'danger';
  const s = String(value ?? '').trim().toLowerCase();
  if (!s) return 'neutral';
  if (/inactive|draft|archiv|skipp|^n\/?a$|^none$|^-$/.test(s)) return 'neutral';
  if (/fail|error|issue|invalid|reject|mismatch|overdue|missing|declin|\bbad\b|^no$/.test(s)) return 'danger';
  if (/running|process|progress|sync|extract|upload/.test(s)) return 'running';
  if (/pending|wait|queue|partial|hold|retry|scheduled/.test(s)) return 'warning';
  if (/review|check|verify needed|flag/.test(s)) return 'info';
  if (/^ok$|^yes$|complet|success|paid|verified|approved|pass|done|active/.test(s)) return 'success';
  return 'neutral';
}

const prettify = (v) => {
  if (v === true) return 'Yes';
  if (v === false) return 'No';
  const s = String(v ?? '').replace(/[_-]+/g, ' ').trim();
  return s ? s.charAt(0).toUpperCase() + s.slice(1) : '';
};

/** Status pill: icon + text, with a live spinner for "running". */
export function StatusBadge({ value, tone, label, size = 'md', className = '' }) {
  const t = TONES[tone] ? tone : inferTone(value);
  const { icon: Icon, pill } = TONES[t];
  const text = label ?? prettify(value) ?? TONES[t].label;
  return (
    <span
      className={`inline-flex max-w-full items-center gap-1.5 rounded-full font-semibold ring-1 ring-inset ${pill} ${size === 'sm' ? 'h-5 px-2 text-[11px]' : 'h-6 px-2.5 text-xs'} ${className}`}>
      <Icon size={size === 'sm' ? 11 : 13} strokeWidth={2.5} aria-hidden="true"
        className={`flex-none ${t === 'running' ? 'animate-spin motion-reduce:animate-none' : ''}`} />
      <span className="truncate">{text}</span>
    </span>
  );
}

/* ───────────────────────────── Helpers ───────────────────────────── */

const isEmpty = (v) => v === null || v === undefined || v === '';

const cellValue = (c, r) => {
  if (c.render) return c.render(r);
  const v = r[c.key];
  if (c.status) {
    if (isEmpty(v)) return <StatusBadge tone="neutral" label="Not set" />;
    const mapped = c.statusMap?.[v];
    return <StatusBadge value={v} tone={c.tone?.(r) ?? mapped?.tone} label={mapped?.label} />;
  }
  if (isEmpty(v)) return <span className="text-muted/60">—</span>;
  if (typeof v === 'boolean') return v ? 'Yes' : 'No';
  return v; // 0 stays 0
};

const plainLabel = (column, row) => {
  const v = row[column?.key];
  return typeof v === 'string' || typeof v === 'number' ? String(v) : 'record';
};

const AVATAR_TONES = [
  'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300',
  'bg-sky-500/15 text-sky-700 dark:text-sky-300',
  'bg-violet-500/15 text-violet-700 dark:text-violet-300',
  'bg-amber-500/15 text-amber-700 dark:text-amber-300',
  'bg-rose-500/15 text-rose-700 dark:text-rose-300',
];
const initialOf = (s) => {
  const t = String(s || '').trim();
  return t ? t.charAt(0).toUpperCase() : '#';
};
const toneOf = (s) => {
  const t = String(s || '');
  let h = 0;
  for (let i = 0; i < t.length; i++) h = (h * 31 + t.charCodeAt(i)) >>> 0;
  return AVATAR_TONES[h % AVATAR_TONES.length];
};

const isTyping = (el) =>
  !!el && (el.isContentEditable || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' ||
    (el.tagName === 'INPUT' && !['checkbox', 'radio', 'button'].includes(el.type)));

function useReducedMotion() {
  const [r, setR] = useState(false);
  useEffect(() => {
    const m = window.matchMedia('(prefers-reduced-motion: reduce)');
    setR(m.matches);
    const on = () => setR(m.matches);
    m.addEventListener('change', on);
    return () => m.removeEventListener('change', on);
  }, []);
  return r;
}

function CountUp({ value, duration = 700 }) {
  const ref = useRef(null);
  const from = useRef(0);
  const reduce = useReducedMotion();
  useEffect(() => {
    const el = ref.current;
    if (!el) return undefined;
    if (reduce) { el.textContent = fmt(value); from.current = value; return undefined; }
    const a = from.current, t0 = performance.now();
    let raf = 0;
    const f = (now) => {
      const t = Math.min(1, (now - t0) / duration), v = a + (value - a) * ease(t);
      el.textContent = fmt(v);
      from.current = v;
      if (t < 1) raf = requestAnimationFrame(f);
    };
    raf = requestAnimationFrame(f);
    return () => cancelAnimationFrame(raf);
  }, [value, duration, reduce]);
  return <span ref={ref}>{fmt(value)}</span>;
}

const filterTone = (f) => f.tone || (f.id === 'all' ? null : inferTone(`${f.id} ${f.label}`));

/** Filter tabs with a sliding thumb, a status dot and a live count on each tab. */
function FilterTabs({ filters, value, onChange }) {
  const refs = useRef([]);
  const [thumb, setThumb] = useState({ x: 0, w: 0 });
  const active = Math.max(0, filters.findIndex((f) => f.id === value));
  useLayoutEffect(() => {
    const b = refs.current[active];
    if (b) setThumb({ x: b.offsetLeft, w: b.offsetWidth });
  }, [active, filters]);
  return (
    <div className="-mx-1 overflow-x-auto px-1 py-0.5">
      <div role="tablist" aria-label="Filter records" className="relative inline-flex h-10 rounded-2xl bg-ink/[0.05] p-1">
        <div aria-hidden="true"
          className="absolute bottom-1 top-1 rounded-xl bg-surface shadow-[0_1px_2px_rgba(0,0,0,.08),0_0_0_1px_var(--tw-ring-color)] ring-line transition-[transform,width] duration-300 [transition-timing-function:cubic-bezier(.2,.9,.25,1)] motion-reduce:transition-none"
          style={{ width: thumb.w, transform: `translateX(${thumb.x - 4}px)`, left: 4 }} />
        {filters.map((f, i) => {
          const tone = filterTone(f);
          const on = i === active;
          return (
            <button key={f.id} ref={(el) => { refs.current[i] = el; }} role="tab" type="button" aria-selected={on} onClick={() => onChange(f.id)}
              className={`relative z-10 inline-flex items-center gap-2 whitespace-nowrap rounded-xl px-3.5 text-[13px] font-medium transition-colors ${FOCUS} ${on ? 'text-ink' : 'text-muted hover:text-ink'}`}>
              {tone && (
                <span aria-hidden="true" className="relative grid size-2 place-items-center">
                  {tone === 'running' && <span className={`absolute inline-flex size-full animate-ping rounded-full opacity-60 motion-reduce:hidden ${TONES[tone].dot}`} />}
                  <span className={`relative size-2 rounded-full ${TONES[tone].dot}`} />
                </span>
              )}
              {f.label}
              {f.count !== undefined && (
                <span className={`rounded-md px-1.5 text-[11px] font-semibold leading-5 ${on ? 'bg-ink/[0.07] text-ink' : 'text-muted'}`} style={NUM}>{f.count}</span>
              )}
            </button>
          );
        })}
      </div>
    </div>
  );
}

/** Proportional health bar. Each segment is a filter shortcut. */
function StatusBar({ filters, value, onChange }) {
  const segs = filters
    .filter((f) => f.id !== 'all' && typeof f.count === 'number' && f.count > 0)
    .map((f) => ({ f, tone: filterTone(f) || 'neutral' }));
  const total = segs.reduce((n, s) => n + s.f.count, 0);
  if (!segs.length) return null;
  return (
    <div className="flex h-1.5 w-full gap-[3px]" role="group" aria-label="Status breakdown">
      {segs.map(({ f, tone }) => {
        const on = value === f.id;
        const dim = value !== 'all' && !on;
        return (
          <button key={f.id} type="button" onClick={() => onChange(on ? 'all' : f.id)}
            title={`${f.label}: ${f.count} (${Math.round((f.count / total) * 100)}%)`}
            aria-label={`${f.label}: ${f.count}. ${on ? 'Show all' : 'Filter'}`}
            aria-pressed={on}
            style={{ flexGrow: f.count, flexBasis: 0, minWidth: 8 }}
            className={`rounded-full transition-[opacity,transform] duration-200 hover:scale-y-[1.8] motion-reduce:transition-none ${TONES[tone].bar} ${dim ? 'opacity-25' : 'opacity-100'} ${FOCUS}`} />
        );
      })}
    </div>
  );
}

function Chip({ icon: Icon, label, onRemove, removeLabel }) {
  return (
    <span className="inline-flex max-w-full items-center gap-1.5 rounded-full border border-accent/30 bg-accent/10 py-0.5 pl-2.5 pr-0.5 text-xs font-medium text-ink">
      {Icon && <Icon size={12} className="flex-none text-accent" aria-hidden="true" />}
      <span className="max-w-[16rem] truncate">{label}</span>
      <button type="button" onClick={onRemove} aria-label={removeLabel}
        className={`grid h-6 w-6 flex-none place-items-center rounded-full text-muted transition-colors hover:bg-accent/20 hover:text-ink ${FOCUS}`}>
        <X size={13} />
      </button>
    </span>
  );
}

/* ───────────────────────────── Component ───────────────────────────── */

export default function ExtractionTableBento({
  view,
  filters = [],
  placeholder = 'Search…',
  title = 'Records',
  onExport,
  extra,
  banner,
  error,
  columns,
  rows,
  rowKey,
  onRowClick,
  rowTone,
  loading = false,
  empty,
  selectable = false,
  selected,
  onSelectedChange,
  selectionActions,
  onClearSelection,
  wrapTable,
  compact = false,
  className = '',
}) {
  const tableRows = rows ?? view?.rows ?? [];
  const searchRef = useRef(null);
  const selCount = selected?.size || 0;
  const primary = columns.find((c) => c.primary) || columns[0];
  const clearSelection = () => (onClearSelection ? onClearSelection() : onSelectedChange?.(new Set()));

  // Keep the latest values for the key handler so the listener is attached only once.
  const latest = useRef({});
  latest.current = { selCount, clearSelection };
  useEffect(() => {
    const onKey = (e) => {
      if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey) return;
      if (isTyping(document.activeElement) || document.querySelector('[aria-modal="true"], dialog[open]')) return;
      if (e.key === '/' && document.activeElement !== searchRef.current) {
        if (searchRef.current) { e.preventDefault(); searchRef.current.focus(); }
      } else if (e.key === 'Escape' && latest.current.selCount) {
        latest.current.clearSelection();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const search = String(view?.search || '').trim();
  const hasFilter = !!view && view.filter !== 'all';
  const filtered = hasFilter || !!search;
  const filterLabel = filters.find((f) => f.id === view?.filter)?.label ?? view?.filter;

  const allKeys = view?.all ? view.all.map(rowKey) : [];
  const canSelectAll = selectable && selCount > 0 && view?.pages > 1 && allKeys.some((k) => !selected.has(k));
  const matching = new Set(allKeys);
  const hiddenCount = !loading && filtered && view?.all && selCount ? [...selected].filter((k) => !matching.has(k)).length : 0;
  const keepVisible = () => onSelectedChange?.(new Set([...selected].filter((k) => matching.has(k))));

  const failedEmpty = !!error && !loading && tableRows.length === 0;
  const emptyList = !loading && tableRows.length === 0;

  // Selection on the current page
  const pageKeys = tableRows.map(rowKey);
  const onPage = pageKeys.filter((k) => selected?.has(k)).length;
  const allOnPage = onPage > 0 && onPage === pageKeys.length;
  const toggle = (k) => { const next = new Set(selected); if (next.has(k)) next.delete(k); else next.add(k); onSelectedChange?.(next); };
  const togglePage = () => { const next = new Set(selected); pageKeys.forEach((k) => (allOnPage ? next.delete(k) : next.add(k))); onSelectedChange?.(next); };

  const cols = [
    selectable ? '1.75rem' : null,
    ...columns.map((c) => c.width || (c === primary ? 'minmax(0,1.6fr)' : c.status ? 'minmax(0,1.1fr)' : 'minmax(0,1fr)')),
    onRowClick ? '1.5rem' : null,
  ].filter(Boolean).join(' ');

  const sortKeys = view?.sorts ? Object.keys(view.sorts) : [];
  const canSort = typeof view?.setSort === 'function' && sortKeys.length > 0;
  const total = view?.total ?? tableRows.length;

  let body = null;
  if (!failedEmpty) {
    const list = loading ? (
      <div className="space-y-1.5 p-3 sm:p-4" aria-busy="true" aria-label="Loading records">
        {Array.from({ length: 6 }, (_, i) => <Skeleton key={i} className="h-[60px] rounded-2xl" />)}
      </div>
    ) : emptyList ? (
      <div className="px-6 py-4">
        {empty ?? (
          <div className="grid place-items-center gap-2 py-14 text-center">
            <span className="grid size-11 place-items-center rounded-2xl bg-ink/[0.05] text-muted"><Search size={18} aria-hidden="true" /></span>
            <p className="m-0 text-sm font-semibold text-ink">{filtered ? 'No records match' : 'No records yet'}</p>
            <p className="m-0 max-w-xs text-[13px] text-muted">{filtered ? 'Try a different search or clear the filter.' : 'Records will appear here once they are extracted.'}</p>
            {filtered && view?.setFilter && (
              <button type="button" onClick={() => { view.setFilter('all'); view.setSearch?.(''); }} className={`mt-1 inline-flex min-h-8 items-center gap-1 px-2 text-[13px] ${LINK}`}>
                <FilterX size={14} aria-hidden="true" /> Clear filters
              </button>
            )}
          </div>
        )}
      </div>
    ) : (
      <div role="table" aria-label={title} style={{ '--cols': cols }}>
        <div role="row" className="hidden items-center gap-x-4 border-b border-line/70 px-6 py-2.5 text-xs font-medium text-muted sm:grid sm:[grid-template-columns:var(--cols)]">
          {selectable && (
            <input type="checkbox" className={CHECKBOX} checked={allOnPage} onChange={togglePage} aria-label="Select this page"
              ref={(el) => { if (el) el.indeterminate = onPage > 0 && !allOnPage; }} />
          )}
          {columns.map((c) => <div key={c.key} role="columnheader" className="truncate">{c.header}</div>)}
          {onRowClick && <span aria-hidden="true" />}
        </div>

        {selectable && (
          <label className="flex min-h-12 cursor-pointer items-center gap-3 border-b border-line/70 px-5 text-sm font-medium text-ink sm:hidden">
            <input type="checkbox" className={CHECKBOX} checked={allOnPage} onChange={togglePage}
              ref={(el) => { if (el) el.indeterminate = onPage > 0 && !allOnPage; }} />
            <span className="flex-1">Select this page</span>
            {onPage > 0 && <span className="text-xs text-muted" style={NUM}>{onPage}/{pageKeys.length}</span>}
          </label>
        )}

        <div className="space-y-0.5 p-2 sm:p-2.5">
          {tableRows.map((r, idx) => {
            const k = rowKey(r);
            const on = !!(selectable && selected?.has(k));
            const tone = rowTone?.(r);
            const edge = on ? 'bg-accent' : tone && TONES[tone] ? `${TONES[tone].bar} opacity-70 group-hover:opacity-100` : 'bg-transparent group-hover:bg-accent/50';
            return (
              <div key={k} role="row"
                style={{ animation: `et-row-in .28s ease-out ${Math.min(idx, 10) * 18}ms both` }}
                className={`group relative grid grid-cols-2 items-center gap-x-4 gap-y-3 rounded-2xl px-3.5 ${compact ? 'py-2' : 'py-3'} transition-colors duration-150 motion-reduce:transition-none sm:[grid-template-columns:var(--cols)] sm:px-4 ${on ? 'bg-accent/[0.08]' : 'hover:bg-ink/[0.035]'} ${onRowClick ? PASS_THROUGH : ''}`}>
                <span aria-hidden="true" className={`absolute inset-y-3 left-0 w-[3px] rounded-full transition-all duration-200 ${edge}`} />
                {onRowClick && (
                  <button type="button" onClick={() => onRowClick(r)} aria-label={`Open ${plainLabel(primary, r)}`} className={`absolute inset-0 rounded-2xl ${FOCUS}`} />
                )}
                {selectable && (
                  <label className="pointer-events-auto absolute right-3 top-3 z-10 flex cursor-pointer p-2 sm:static sm:m-0 sm:p-0">
                    <input type="checkbox" className={CHECKBOX} checked={on} onChange={() => toggle(k)} aria-label={`Select ${plainLabel(primary, r)}`} />
                  </label>
                )}
                {columns.map((c) => (
                  <div key={c.key} role="cell"
                    className={`relative min-w-0 overflow-hidden text-[13px] ${c === primary ? 'col-span-2 pr-10 text-ink sm:col-span-1 sm:pr-0' : c.muted ? 'text-muted' : 'text-ink'} ${c.mono ? 'font-mono text-[12.5px]' : ''}`}
                    style={c.mono ? NUM : undefined}>
                    {c !== primary && <span className="mb-1 block text-[11px] font-medium text-muted sm:hidden">{c.header}</span>}
                    {c === primary && !c.render ? (
                      <span className="flex min-w-0 items-center gap-3">
                        <span aria-hidden="true" className={`grid size-9 flex-none place-items-center rounded-xl text-[13px] font-bold ${toneOf(plainLabel(c, r))}`}>{initialOf(plainLabel(c, r))}</span>
                        <span className="min-w-0">
                          <span className="block truncate text-sm font-semibold leading-tight">{cellValue(c, r)}</span>
                          {c.sub && <span className="mt-0.5 block truncate text-xs text-muted">{c.sub(r)}</span>}
                        </span>
                      </span>
                    ) : cellValue(c, r)}
                  </div>
                ))}
                {onRowClick && <ChevronRight size={16} aria-hidden="true" className="relative hidden justify-self-end text-muted/50 transition-all duration-200 group-hover:translate-x-0.5 group-hover:text-accent motion-reduce:transform-none sm:block" />}
              </div>
            );
          })}
        </div>
      </div>
    );
    body = wrapTable ? wrapTable(list) : list;
  }

  return (
    <Page className={className}>
      <style>{`@keyframes et-row-in{from{opacity:0}to{opacity:1}}@media (prefers-reduced-motion: reduce){[role=row]{animation:none!important}}`}</style>
      {banner}

      <section className="rounded-[28px] border border-line bg-surface/90 shadow-sm backdrop-blur-sm">
        {view && (
          <header className="sticky -top-px z-20 space-y-3.5 rounded-t-[28px] border-b border-line/70 bg-surface/95 px-5 pb-4 pt-5 backdrop-blur-xl sm:px-6">
            <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3">
              <h2 className="m-0 flex items-baseline gap-2.5 text-ink">
                <span className="text-[32px] font-semibold leading-none tracking-[-0.03em]" style={NUM}><CountUp value={total} /></span>
                <span className="text-sm font-medium text-muted">{total === 1 ? 'record' : 'records'}</span>
              </h2>
              <div className="flex min-w-0 flex-1 flex-wrap items-center justify-end gap-2 sm:flex-none">
                <label className="relative min-w-[12rem] flex-1 sm:w-72 sm:flex-none">
                  <span className="sr-only">Search records</span>
                  <Search size={15} aria-hidden="true" className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-muted" />
                  <input ref={searchRef} type="search" value={view.search || ''} onChange={(e) => view.setSearch(e.target.value)} placeholder={placeholder}
                    className={`h-10 w-full rounded-2xl border border-transparent bg-ink/[0.05] pl-10 pr-10 text-[13px] text-ink transition-colors placeholder:text-muted hover:bg-ink/[0.07] focus:border-line focus:bg-surface ${FOCUS}`} />
                  {!view.search && (
                    <kbd aria-hidden="true" className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 rounded-md border border-line bg-surface px-1.5 py-px font-mono text-[10px] text-muted">/</kbd>
                  )}
                </label>
                {canSort && (
                  <SwarmSelect
                    aria-label="Sort records"
                    value={view.sort}
                    onChange={(v) => view.setSort(v)}
                    options={sortKeys.map((key) => ({ value: key, label: view.sorts[key].label }))}
                  />
                )}
                {onExport && (
                  <button type="button" onClick={onExport}
                    className={`inline-flex h-10 items-center gap-1.5 rounded-2xl bg-ink px-4 text-[13px] font-semibold text-surface transition-opacity hover:opacity-90 ${FOCUS}`}>
                    <Download size={14} aria-hidden="true" /> Export CSV
                  </button>
                )}
                {extra}
              </div>
            </div>

            {filters.length > 0 && (
              <div className="space-y-2.5">
                <FilterTabs filters={filters} value={view.filter} onChange={(id) => view.setFilter(id)} />
                <StatusBar filters={filters} value={view.filter} onChange={(id) => view.setFilter(id)} />
              </div>
            )}

            {filtered && !loading && (
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5 text-xs text-muted">
                <span role="status" className="mr-1">
                  Showing <b className="font-semibold text-ink" style={NUM}>{view.total}</b> of <span style={NUM}>{view.sourceTotal}</span>
                </span>
                {search && <Chip icon={Search} label={`“${search}”`} onRemove={() => view.setSearch('')} removeLabel="Clear search" />}
                {hasFilter && search && (
                  <button type="button" onClick={() => { view.setFilter('all'); view.setSearch(''); }} className={`inline-flex min-h-7 items-center gap-1 px-1 ${LINK}`}>
                    <FilterX size={13} aria-hidden="true" /> Clear all
                  </button>
                )}
                {hasFilter && !search && <span>in <b className="font-semibold text-ink">{filterLabel}</b></span>}
              </div>
            )}
          </header>
        )}

        {error && <div className="p-4 sm:px-6"><ErrorBanner>{error}</ErrorBanner></div>}

        {body}

        {view && !loading && !emptyList && (
          <footer className="overflow-hidden rounded-b-[28px] border-t border-line/70"><Pagination view={view} /></footer>
        )}
      </section>

      {selectable && selCount > 0 && (
        <div className="sticky bottom-[max(1rem,env(safe-area-inset-bottom))] z-30 mt-4">
          <div className="overflow-hidden rounded-[22px] border border-accent/40 bg-surface/95 shadow-2xl ring-1 ring-ink/5 backdrop-blur-xl">
            {hiddenCount > 0 && (
              <div role="status" className="flex flex-wrap items-center gap-x-3 gap-y-1.5 border-b border-amber-500/30 bg-amber-500/10 px-4 py-2.5 text-xs text-ink">
                <Info size={15} className="flex-none text-amber-600 dark:text-amber-400" aria-hidden="true" />
                <span className="min-w-0 flex-1">
                  {hiddenCount} selected {hiddenCount === 1 ? 'record is' : 'records are'} outside this filtered view and will still be included in bulk actions.
                </span>
                <button type="button" onClick={keepVisible} className={LINK}>Deselect hidden</button>
              </div>
            )}
            <SelectionBar count={selCount} onClear={clearSelection}>
              {canSelectAll && (
                <button type="button" onClick={() => onSelectedChange?.(new Set([...(selected || []), ...allKeys]))} className={PILL_BTN}>
                  Select all {allKeys.length}
                </button>
              )}
              {selectionActions}
            </SelectionBar>
          </div>
        </div>
      )}
    </Page>
  );
}