import { useEffect, useRef, useState } from 'react';
import { ChevronRight, FilterX, Info, Search, X } from 'lucide-react';
import { DataTable, ErrorBanner, ListToolbar, Page, Pagination, SelectionBar, Skeleton } from './ExtractionKit';

/**
 * ExtractionTable: the shared table screen for Home Visit, College Model, Fee Request and custom pipelines.
 * Same props as before.
 *  - Toolbar stays pinned and lifts with a shadow once content scrolls under it.
 *  - Active search and filter show as chips that can be removed one at a time.
 *  - Phones get record cards with large touch targets and a "select this page" control.
 *  - Bulk selection: "Select all N" across the filter, with a warning when selected records are filtered out of view.
 *  - "/" focuses search, Esc clears the selection.
 */

const FOCUS = 'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent';
const LINK = `rounded-md font-semibold text-accent hover:underline ${FOCUS}`;
const CHECKBOX = `h-[18px] w-[18px] cursor-pointer accent-accent ${FOCUS}`;

// Lets the full-card button receive taps, while real controls inside a cell stay clickable.
const PASS_THROUGH = 'pointer-events-none [&_a]:pointer-events-auto [&_button]:pointer-events-auto [&_input]:pointer-events-auto [&_select]:pointer-events-auto [&_label]:pointer-events-auto [&_[role=button]]:pointer-events-auto';

const cellValue = (c, r) => {
  if (c.render) return c.render(r);
  const v = r[c.key];
  if (v === null || v === undefined || v === '') return <span className="text-muted">—</span>;
  if (typeof v === 'boolean') return v ? 'Yes' : 'No';
  return v; // 0 stays 0
};

const plainLabel = (column, row) => {
  const v = row[column?.key];
  return typeof v === 'string' || typeof v === 'number' ? String(v) : 'record';
};

const isTyping = (el) =>
  !!el && (el.isContentEditable || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' ||
    (el.tagName === 'INPUT' && !['checkbox', 'radio', 'button'].includes(el.type)));

function Chip({ icon: Icon, label, onRemove, removeLabel }) {
  return (
    <span className="inline-flex max-w-full items-center gap-1.5 rounded-full border border-accent/25 bg-accent/10 py-0.5 pl-2.5 pr-1 text-xs font-medium text-ink">
      {Icon && <Icon size={11} className="flex-none text-accent" aria-hidden="true" />}
      <span className="truncate">{label}</span>
      <button type="button" onClick={onRemove} aria-label={removeLabel}
        className={`grid h-5 w-5 flex-none place-items-center rounded-full text-muted transition hover:bg-accent/15 hover:text-ink ${FOCUS}`}>
        <X size={12} />
      </button>
    </span>
  );
}

function MobileRows({ rows, columns, rowKey, onRowClick, selectable, selected, onSelectedChange, loading }) {
  const primary = columns.find((c) => c.primary) || columns[0];
  const rest = columns.filter((c) => c !== primary);

  if (loading) {
    return (
      <ul className="space-y-2.5" aria-busy="true" aria-label="Loading records">
        {Array.from({ length: 4 }, (_, i) => <li key={i}><Skeleton className="h-28 rounded-2xl" /></li>)}
      </ul>
    );
  }

  const pageKeys = rows.map(rowKey);
  const onPage = pageKeys.filter((k) => selected?.has(k)).length;
  const allOnPage = onPage > 0 && onPage === pageKeys.length;

  const toggle = (k) => {
    const next = new Set(selected);
    if (next.has(k)) next.delete(k); else next.add(k);
    onSelectedChange?.(next);
  };
  const togglePage = () => {
    const next = new Set(selected);
    pageKeys.forEach((k) => (allOnPage ? next.delete(k) : next.add(k)));
    onSelectedChange?.(next);
  };

  return (
    <>
      {selectable && (
        <label className="mb-1 flex min-h-11 cursor-pointer items-center gap-3 px-4 text-xs font-semibold text-muted">
          <input type="checkbox" className={CHECKBOX} checked={allOnPage} onChange={togglePage}
            ref={(el) => { if (el) el.indeterminate = onPage > 0 && !allOnPage; }} />
          Select all on this page
        </label>
      )}
      <ul className="space-y-2.5">
        {rows.map((r) => {
          const k = rowKey(r);
          const on = !!(selectable && selected?.has(k));
          return (
            <li key={k} className={`relative rounded-2xl border shadow-sm transition-colors ${on ? 'border-accent bg-accent/5 ring-1 ring-accent' : 'border-line bg-surface'}`}>
              {onRowClick && (
                <button type="button" onClick={() => onRowClick(r)} aria-label={`Open ${plainLabel(primary, r)}`}
                  className={`absolute inset-0 rounded-2xl active:bg-ink/5 ${FOCUS}`} />
              )}
              <div className={`relative p-4 ${onRowClick ? PASS_THROUGH : ''}`}>
                <div className="flex items-start gap-3">
                  {selectable && (
                    <label className="pointer-events-auto -m-3 flex-none cursor-pointer p-3">
                      <input type="checkbox" className={`block ${CHECKBOX}`} checked={on} onChange={() => toggle(k)}
                        aria-label={`Select ${plainLabel(primary, r)}`} />
                    </label>
                  )}
                  <div className="min-w-0 flex-1 break-words text-[15px] font-semibold leading-snug text-ink">{cellValue(primary, r)}</div>
                  {onRowClick && <ChevronRight size={18} className="mt-0.5 flex-none text-muted" aria-hidden="true" />}
                </div>
                {rest.length > 0 && (
                  <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-3 border-t border-line/60 pt-3">
                    {rest.map((c) => (
                      <div key={c.key} className="min-w-0">
                        <dt className="text-[11px] font-medium uppercase tracking-wide text-muted">{c.header}</dt>
                        <dd className={`mt-1 line-clamp-2 break-words text-[13px] ${c.mono ? 'font-mono tabular-nums' : ''} ${c.muted ? 'text-muted' : 'text-ink'}`}>{cellValue(c, r)}</dd>
                      </div>
                    ))}
                  </dl>
                )}
              </div>
            </li>
          );
        })}
      </ul>
    </>
  );
}

export default function ExtractionTable({
  view,
  filters = [],
  placeholder = 'Search…',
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
  const toolbarRef = useRef(null);
  const [stuck, setStuck] = useState(false);
  const hasView = !!view;
  const selCount = selected?.size || 0;

  const clearSelection = () => (onClearSelection ? onClearSelection() : onSelectedChange?.(new Set()));

  // The toolbar sticks at -1px, so it is slightly clipped only while pinned.
  useEffect(() => {
    const el = toolbarRef.current;
    if (!el || typeof IntersectionObserver === 'undefined') return undefined;
    const io = new IntersectionObserver(
      ([entry]) => setStuck(entry.intersectionRatio < 1 && entry.boundingClientRect.top < window.innerHeight / 2),
      { threshold: [1] },
    );
    io.observe(el);
    return () => io.disconnect();
  }, [hasView]);

  // "/" jumps to search, Esc clears a selection. Both stay out of the way of open dialogs.
  useEffect(() => {
    const onKey = (e) => {
      if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey) return;
      if (isTyping(document.activeElement) || document.querySelector('[aria-modal="true"], dialog[open]')) return;
      if (e.key === '/') {
        const input = toolbarRef.current?.querySelector('input[type="search"]');
        if (input) { e.preventDefault(); input.focus(); }
      } else if (e.key === 'Escape' && selCount) {
        clearSelection();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }); // eslint-disable-line react-hooks/exhaustive-deps

  const search = String(view?.search || '').trim();
  const hasFilter = !!view && view.filter !== 'all';
  const filtered = hasFilter || !!search;
  const filterLabel = filters.find((f) => f.id === view?.filter)?.label ?? view?.filter;

  const allKeys = view?.all ? view.all.map(rowKey) : [];
  const canSelectAll = selectable && selCount > 0 && view?.pages > 1 && allKeys.some((k) => !selected.has(k));

  // Selected records that the current search or filter has hidden. Bulk actions could still hit them.
  const matching = new Set(allKeys);
  const hiddenCount = !loading && filtered && view?.all && selCount
    ? [...selected].filter((k) => !matching.has(k)).length
    : 0;
  const keepVisible = () => onSelectedChange?.(new Set([...selected].filter((k) => matching.has(k))));

  // A failed load shows only the error, not a misleading "nothing here" state.
  const failedEmpty = !!error && !loading && tableRows.length === 0;
  const emptyList = !loading && tableRows.length === 0;

  let content = null;
  if (!failedEmpty) {
    const node = emptyList ? (
      <DataTable columns={columns} rows={tableRows} rowKey={rowKey} loading={false} view={view} empty={empty} />
    ) : (
      <>
        <div className="hidden sm:block">
          <DataTable
            columns={columns} rows={tableRows} rowKey={rowKey} loading={loading} view={view} onRowClick={onRowClick}
            empty={empty} selectable={selectable} selected={selected} onSelectedChange={onSelectedChange} compact={compact}
          />
        </div>
        <div className="sm:hidden">
          <MobileRows
            rows={tableRows} columns={columns} rowKey={rowKey} onRowClick={onRowClick} loading={loading}
            selectable={selectable} selected={selected} onSelectedChange={onSelectedChange}
          />
          {view && !loading && <div className="mt-3 overflow-hidden rounded-2xl border border-line bg-surface"><Pagination view={view} /></div>}
        </div>
      </>
    );
    content = wrapTable ? wrapTable(node) : node;
  }

  return (
    <Page className={className}>
      {banner}

      {view && (
        <div
          ref={toolbarRef}
          className={`sticky -top-px z-20 -mx-4 space-y-2.5 border-b px-4 py-3 backdrop-blur-xl transition-[border-color,box-shadow,background-color] duration-200 motion-reduce:transition-none sm:-mx-8 sm:px-8 ${stuck ? 'border-line bg-canvas/80 shadow-md' : 'border-transparent bg-canvas/50'}`}
        >
          <ListToolbar view={view} filters={filters} placeholder={placeholder} onExport={onExport} extra={extra} />
          {filtered && !loading && (
            <div className="flex flex-wrap items-center gap-2 text-xs text-muted">
              <span role="status">
                <strong className="font-semibold tabular-nums text-ink">{view.total}</strong> of <span className="tabular-nums">{view.sourceTotal}</span> match
              </span>
              {hasFilter && <Chip label={filterLabel} onRemove={() => view.setFilter('all')} removeLabel={`Remove filter ${filterLabel}`} />}
              {search && <Chip icon={Search} label={search} onRemove={() => view.setSearch('')} removeLabel="Clear search" />}
              {hasFilter && search && (
                <button type="button" onClick={() => { view.setFilter('all'); view.setSearch(''); }}
                  className={`inline-flex items-center gap-1 ${LINK}`}>
                  <FilterX size={12} /> Clear all
                </button>
              )}
            </div>
          )}
        </div>
      )}

      {error && <ErrorBanner>{error}</ErrorBanner>}

      {content}

      {selectable && selCount > 0 && (
        <div className="sticky bottom-[max(1rem,env(safe-area-inset-bottom))] z-20">
          <div className="overflow-hidden rounded-2xl border border-accent/30 bg-surface shadow-2xl">
            {hiddenCount > 0 && (
              <div role="status" className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-line bg-accent/10 px-4 py-2 text-xs text-ink">
                <Info size={14} className="flex-none text-accent" aria-hidden="true" />
                <span>{hiddenCount} selected {hiddenCount === 1 ? 'record is' : 'records are'} outside this filtered view.</span>
                <button type="button" onClick={keepVisible} className={LINK}>Deselect hidden</button>
              </div>
            )}
            <SelectionBar count={selCount} onClear={clearSelection}>
              {canSelectAll && (
                <button type="button" onClick={() => onSelectedChange?.(new Set([...(selected || []), ...allKeys]))}
                  className={`px-2 text-xs ${LINK}`}>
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