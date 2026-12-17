import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ChevronRight, Download, FilterX, Info, Search, X } from 'lucide-react';
import { ErrorBanner, Page, Pagination, SelectionBar, Skeleton } from './ExtractionKit';

/**
 * ExtractionTableBento: a second layout for the shared extraction table, matching the bento dashboard.
 * Same props as ExtractionTable, so it is a drop-in replacement:
 *   import ExtractionTable from './ExtractionTableBento';
 *
 *  ┌──────────────────────────────────────────────────────────────┐
 *  │ 248 records                     [search…] [sort ▾] [CSV]      │  sticky header
 *  │ ( All 248 | Completed 230 | Running 10 | Issues 8 )          │  segmented filter
 *  ├──────────────────────────────────────────────────────────────┤
 *  │ Scholar        Course   Bill   Bank   …   Updated            │
 *  │ ▌Sapna Kumari  BCA·S2   ● ok   ● bad  …   16 Dec          ›  │  divided rows
 *  ├──────────────────────────────────────────────────────────────┤
 *  │ Showing 1–10 of 248                         ‹ Page 1 of 25 ›  │
 *  └──────────────────────────────────────────────────────────────┘
 *  "/" focuses search, Esc clears the selection.
 */

const FOCUS = 'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent';
const LINK = `rounded-md font-semibold text-accent underline-offset-2 hover:underline ${FOCUS}`;
const CHECKBOX = `h-[18px] w-[18px] cursor-pointer rounded accent-accent ${FOCUS}`;
const MONO = { fontVariantNumeric: 'tabular-nums', letterSpacing: '-0.04em' };
const PILL_BTN = `inline-flex min-h-8 items-center gap-1.5 rounded-full border border-accent/30 bg-accent/10 px-3 text-xs font-semibold text-accent transition-colors hover:bg-accent/20 ${FOCUS}`;

// Lets the full-row button receive clicks, while real controls inside a cell stay clickable.
const PASS_THROUGH = 'pointer-events-none [&_a]:pointer-events-auto [&_button]:pointer-events-auto [&_input]:pointer-events-auto [&_select]:pointer-events-auto [&_label]:pointer-events-auto [&_[role=button]]:pointer-events-auto';

const fmt = (n) => Math.round(n).toLocaleString('en-US');
const ease = (t) => 1 - Math.pow(1 - t, 3);

const cellValue = (c, r) => {
  if (c.render) return c.render(r);
  const v = r[c.key];
  if (v === null || v === undefined || v === '') return <span className="text-muted/70">—</span>;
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

function CountUp({ value, duration = 800 }) {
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
  return <span ref={ref}>0</span>;
}

/** Filter tabs with a sliding thumb and a live count on each tab. */
function FilterTabs({ filters, value, onChange }) {
  const refs = useRef([]);
  const [thumb, setThumb] = useState({ x: 0, w: 0 });
  const active = Math.max(0, filters.findIndex((f) => f.id === value));
  useLayoutEffect(() => {
    const b = refs.current[active];
    if (b) setThumb({ x: b.offsetLeft, w: b.offsetWidth });
  }, [active, filters]);
  return (
    <div className="-mx-1 overflow-x-auto px-1 pb-1">
      <div role="tablist" aria-label="Filter records" className="relative inline-flex h-9 rounded-xl bg-ink/[0.06] p-[3px]">
        <div aria-hidden="true"
          className="absolute bottom-[3px] top-[3px] rounded-[9px] bg-surface shadow-sm ring-1 ring-line transition-[transform,width] duration-300 [transition-timing-function:cubic-bezier(.2,.9,.25,1)] motion-reduce:transition-none"
          style={{ width: thumb.w, transform: `translateX(${thumb.x - 3}px)`, left: 3 }} />
        {filters.map((f, i) => (
          <button key={f.id} ref={(el) => { refs.current[i] = el; }} role="tab" type="button" aria-selected={i === active} onClick={() => onChange(f.id)}
            className={`relative z-10 inline-flex items-center gap-1.5 whitespace-nowrap rounded-[9px] px-3.5 text-[13px] font-medium tracking-[-0.01em] transition-colors ${FOCUS} ${i === active ? 'text-ink' : 'text-muted hover:text-ink'}`}>
            {f.label}
            {f.count !== undefined && (
              <span className={`rounded-full px-1.5 py-px font-mono text-[10.5px] leading-4 ${i === active ? 'bg-ink/[0.08] text-ink' : 'bg-transparent text-muted'}`} style={MONO}>{f.count}</span>
            )}
          </button>
        ))}
      </div>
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
    ...columns.map((c) => (c === primary ? 'minmax(0,1.5fr)' : 'minmax(0,1fr)')),
    onRowClick ? '1.5rem' : null,
  ].filter(Boolean).join(' ');

  const sortKeys = view?.sorts ? Object.keys(view.sorts) : [];
  const canSort = typeof view?.setSort === 'function' && sortKeys.length > 0;

  let body = null;
  if (!failedEmpty) {
    const list = loading ? (
      <div className="space-y-2 p-4 sm:p-6" aria-busy="true" aria-label="Loading records">
        {Array.from({ length: 5 }, (_, i) => <Skeleton key={i} className="h-16 rounded-2xl" />)}
      </div>
    ) : emptyList ? (
      <div className="px-6 py-4">{empty ?? <p className="py-10 text-center text-sm text-muted">No records.</p>}</div>
    ) : (
      <div role="table" aria-label={title} style={{ '--cols': cols }}>
        <div role="row" className="hidden items-center gap-x-4 border-b border-line bg-ink/[0.025] px-6 py-2.5 text-[10.5px] font-semibold uppercase tracking-[0.08em] text-muted sm:grid sm:[grid-template-columns:var(--cols)]">
          {selectable && (
            <input type="checkbox" className={CHECKBOX} checked={allOnPage} onChange={togglePage} aria-label="Select this page"
              ref={(el) => { if (el) el.indeterminate = onPage > 0 && !allOnPage; }} />
          )}
          {columns.map((c) => <div key={c.key} role="columnheader" className="truncate">{c.header}</div>)}
          {onRowClick && <span aria-hidden="true" />}
        </div>

        {selectable && (
          <label className="flex min-h-12 cursor-pointer items-center gap-3 border-b border-line px-5 text-sm font-medium text-ink sm:hidden">
            <input type="checkbox" className={CHECKBOX} checked={allOnPage} onChange={togglePage}
              ref={(el) => { if (el) el.indeterminate = onPage > 0 && !allOnPage; }} />
            <span className="flex-1">Select this page</span>
            {onPage > 0 && <span className="font-mono text-xs text-muted" style={MONO}>{onPage}/{pageKeys.length}</span>}
          </label>
        )}

        <div className="divide-y divide-line/50">
          {tableRows.map((r, idx) => {
            const k = rowKey(r);
            const on = !!(selectable && selected?.has(k));
            return (
              <div key={k} role="row"
                style={{ animation: `et-row-in .45s cubic-bezier(.2,.9,.25,1) ${Math.min(idx, 12) * 28}ms both` }}
                className={`group relative grid grid-cols-2 items-center gap-x-4 gap-y-3 px-5 ${compact ? 'py-2.5' : 'py-3.5'} transition-colors duration-150 motion-reduce:transition-none sm:px-6 sm:[grid-template-columns:var(--cols)] ${on ? 'bg-accent/[0.07]' : 'hover:bg-ink/[0.03]'} ${onRowClick ? PASS_THROUGH : ''}`}>
                <span aria-hidden="true" className={`absolute inset-y-2.5 left-0 w-[3px] rounded-r-full transition-all duration-200 ${on ? 'bg-accent' : 'bg-transparent group-hover:bg-accent/60'}`} />
                {onRowClick && (
                  <button type="button" onClick={() => onRowClick(r)} aria-label={`Open ${plainLabel(primary, r)}`} className={`absolute inset-0 ${FOCUS}`} />
                )}
                {selectable && (
                  <label className="pointer-events-auto absolute right-3 top-3 z-10 flex cursor-pointer p-2 sm:static sm:m-0 sm:p-0">
                    <input type="checkbox" className={CHECKBOX} checked={on} onChange={() => toggle(k)} aria-label={`Select ${plainLabel(primary, r)}`} />
                  </label>
                )}
                {columns.map((c) => (
                  <div key={c.key} role="cell"
                    className={`relative min-w-0 text-[13px] ${c === primary ? 'col-span-2 pr-10 font-semibold text-ink sm:col-span-1 sm:pr-0' : c.muted ? 'text-muted' : 'text-ink'} ${c.mono ? 'font-mono tabular-nums text-[12.5px]' : ''}`}>
                    {c !== primary && <span className="mb-1 block text-[10.5px] font-semibold uppercase tracking-[0.06em] text-muted sm:hidden">{c.header}</span>}
                    {c === primary && !c.render ? (
                      <span className="flex min-w-0 items-center gap-3">
                        <span aria-hidden="true" className={`grid size-8 flex-none place-items-center rounded-full text-xs font-bold ${toneOf(plainLabel(c, r))}`}>{initialOf(plainLabel(c, r))}</span>
                        <span className="min-w-0 truncate text-sm">{cellValue(c, r)}</span>
                      </span>
                    ) : cellValue(c, r)}
                  </div>
                ))}
                {onRowClick && <ChevronRight size={16} aria-hidden="true" className="relative hidden justify-self-end text-muted/60 transition-all duration-200 group-hover:translate-x-0.5 group-hover:text-accent motion-reduce:transform-none sm:block" />}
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
      <style>{`@keyframes et-row-in{from{opacity:0;transform:translateY(6px)}to{opacity:1;transform:none}}@media (prefers-reduced-motion: reduce){[role=row]{animation:none!important}}`}</style>
      {banner}

      <section className="rounded-[28px] border border-line bg-surface/90 shadow-sm backdrop-blur-sm">
        {view && (
          <header className="sticky -top-px z-20 space-y-3.5 rounded-t-[28px] border-b border-line bg-surface/95 px-5 pb-4 pt-5 backdrop-blur-xl sm:px-6">
            <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3">
              <h2 className="m-0 flex items-baseline gap-2.5 text-[17px] font-semibold tracking-[-0.02em] text-ink">
                <span className="font-mono text-[30px] font-medium leading-none" style={MONO}><CountUp value={view.total ?? tableRows.length} /></span>
                <span className="text-[13px] font-medium text-muted">{(view.total ?? tableRows.length) === 1 ? 'record' : 'records'}</span>
              </h2>
              <div className="flex min-w-0 flex-1 flex-wrap items-center justify-end gap-2 sm:flex-none">
                <label className="relative min-w-[12rem] flex-1 sm:w-72 sm:flex-none">
                  <span className="sr-only">Search records</span>
                  <Search size={15} aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted" />
                  <input ref={searchRef} type="search" value={view.search || ''} onChange={(e) => view.setSearch(e.target.value)} placeholder={placeholder}
                    className={`h-9 w-full rounded-xl border border-line bg-ink/[0.04] pl-9 pr-9 text-[13px] text-ink placeholder:text-muted focus:bg-surface ${FOCUS}`} />
                  {!view.search && (
                    <kbd aria-hidden="true" className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 rounded-md border border-line bg-surface px-1.5 py-px font-mono text-[10px] text-muted">/</kbd>
                  )}
                </label>
                {canSort && (
                  <select aria-label="Sort records" value={view.sort} onChange={(e) => view.setSort(e.target.value)}
                    className={`h-9 rounded-xl border border-line bg-surface px-3 text-[13px] text-ink ${FOCUS}`}>
                    {sortKeys.map((key) => <option key={key} value={key}>{view.sorts[key].label}</option>)}
                  </select>
                )}
                {onExport && (
                  <button type="button" onClick={onExport}
                    className={`inline-flex h-9 items-center gap-1.5 rounded-xl border border-line bg-surface px-3 text-[13px] font-medium text-ink transition-colors hover:bg-ink/5 ${FOCUS}`}>
                    <Download size={14} aria-hidden="true" /> CSV
                  </button>
                )}
                {extra}
              </div>
            </div>

            {filters.length > 0 && <FilterTabs filters={filters} value={view.filter} onChange={(id) => view.setFilter(id)} />}

            {filtered && !loading && (
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5 text-xs text-muted">
                <span role="status" className="mr-1">
                  Showing <b className="font-mono font-semibold text-ink" style={MONO}>{view.total}</b> of <span className="font-mono" style={MONO}>{view.sourceTotal}</span>
                </span>
                {search && <Chip icon={Search} label={`“${search}”`} onRemove={() => view.setSearch('')} removeLabel="Clear search" />}
                {hasFilter && search && (
                  <button type="button" onClick={() => { view.setFilter('all'); view.setSearch(''); }} className={`inline-flex min-h-7 items-center gap-1 px-1 ${LINK}`}>
                    <FilterX size={13} /> Clear all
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
          <footer className="overflow-hidden rounded-b-[28px] border-t border-line"><Pagination view={view} /></footer>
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