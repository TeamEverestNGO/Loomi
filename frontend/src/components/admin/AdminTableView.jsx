import { useEffect, useState } from 'react';
import {
  ArrowDown, ArrowLeft, ArrowRight, ArrowUp, Check, ChevronsLeft, ChevronsRight,
  Code2, Copy, CornerDownLeft, Download, KeyRound, Link2, Maximize2, Minimize2, Plus, Search, Table2, Trash2, X,
} from 'lucide-react';
import { copyToClipboard } from '../../lib/clipboard';
import { n } from './adminHelpers';
import { BTN, ICON_BTN, KBD, T } from './studioKit';

const SHORT_TYPES = {
  INTEGER: 'int8', TEXT: 'text', REAL: 'float8', NUMERIC: 'numeric',
  BLOB: 'bytea', BOOLEAN: 'bool', TIMESTAMP: 'timestamptz', DATE: 'date',
};
export const shortType = (t) => SHORT_TYPES[String(t || '').toUpperCase()] || (t ? String(t).toLowerCase() : 'text');
export const isNumType = (t) => /INT|REAL|NUM|FLOAT|DOUBLE|DECIMAL/i.test(String(t || ''));
const isTimeType = (t) => /TIME|DATE/i.test(String(t || ''));
const isBoolType = (t) => /BOOL/i.test(String(t || ''));

function relTime(date) {
  const s = Math.max(0, Math.round((Date.now() - date) / 1000));
  if (s < 5) return 'just now';
  if (s < 60) return `${s}s ago`;
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  return `${Math.floor(s / 3600)}h ago`;
}

export function Cell({ value, col }) {
  if (value === null || value === undefined) return <span className="italic text-[#a1a1aa] dark:text-[#52525b]">NULL</span>;
  const type = col?.type;
  if (typeof value === 'boolean' || (isBoolType(type) && (value === 0 || value === 1))) {
    const on = value === true || value === 1;
    return (
      <span className={`inline-flex items-center gap-1 rounded-full px-1.5 py-px text-[10.5px] font-medium ${on ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300' : 'bg-[#71717a]/15 text-[#52525b] dark:text-[#a1a1aa]'}`}>
        <span className={`h-1.5 w-1.5 rounded-full ${on ? 'bg-emerald-500' : 'bg-[#a1a1aa]'}`} />
        {on ? 'true' : 'false'}
      </span>
    );
  }
  if (typeof value === 'number') return <span className="block text-right tabular-nums">{value}</span>;
  const s = String(value).replace(/\s+/g, ' ').trim();
  if (isTimeType(type) && !Number.isNaN(Date.parse(s))) {
    return <span className="tabular-nums">{s.replace('T', ' ').replace(/\.\d+Z?$/, '').replace(/Z$/, '')}</span>;
  }
  if (/^[{[]/.test(s)) {
    return <span className="text-[#7c6a9c] dark:text-[#b4a2d6]">{s.length > 80 ? `${s.slice(0, 80)}…` : s}</span>;
  }
  if (s === '') return <span className="italic text-[#a1a1aa] dark:text-[#52525b]">empty</span>;
  return s.length > 90 ? `${s.slice(0, 90)}…` : s;
}

export function TableDefinitionView({ currentMeta, fkMap, openTable, onEditSql, copiedSql, setCopiedSql }) {
  if (!currentMeta) return <p className={`text-xs ${T.muted}`}>Select a table to inspect its definition.</p>;
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <h3 className="font-mono text-base font-bold">{currentMeta.name}</h3>
          <span className="rounded bg-[#d97736]/15 px-1.5 py-0.5 font-mono text-[10px] text-[#c26327] dark:text-[#e8883f]">{currentMeta.type}</span>
          {currentMeta.core && <span className={`rounded ${T.selected} px-1.5 py-0.5 font-mono text-[10px] ${T.muted}`}>core</span>}
          <span className={`text-xs ${T.muted}`}>{n(currentMeta.row_count)} rows, {currentMeta.columns.length} columns</span>
        </div>
        <button onClick={onEditSql} className={`${BTN} hover:border-[#d97736]`}>
          <Code2 size={13} /> Edit in SQL Editor
        </button>
      </div>
      <div className={`overflow-x-auto rounded-lg border ${T.line} ${T.panel}`}>
        <table className="w-full text-left font-mono text-xs">
          <thead className={`border-b ${T.line} bg-[#f4f4f5] text-[11px] dark:bg-[#1c1c1c] ${T.muted}`}>
            <tr>
              <th className="px-3 py-2 font-medium">#</th><th className="px-3 py-2 font-medium">Column</th><th className="px-3 py-2 font-medium">Type</th>
              <th className="px-3 py-2 font-medium">Constraints</th><th className="px-3 py-2 font-medium">Default</th><th className="px-3 py-2 font-medium">Foreign key</th>
            </tr>
          </thead>
          <tbody>
            {currentMeta.columns.map((c) => {
              const fk = fkMap[c.name];
              const unique = currentMeta.indexes?.some((i) => i.unique && i.columns.length === 1 && i.columns[0] === c.name);
              return (
                <tr key={c.cid} className={`border-t ${T.line}`}>
                  <td className={`px-3 py-2 ${T.muted}`}>{c.cid}</td>
                  <td className="px-3 py-2 font-semibold">{c.name}</td>
                  <td className="px-3 py-2 text-[#c26327] dark:text-[#e8883f]">{c.type || 'ANY'}</td>
                  <td className="px-3 py-2">
                    <span className="flex gap-1">
                      {c.pk > 0 && <span className="rounded bg-[#eab308]/20 px-1.5 py-0.5 text-[10px] text-[#a16207] dark:text-[#fde047]">PK</span>}
                      {c.notnull && <span className={`rounded ${T.selected} px-1.5 py-0.5 text-[10px] ${T.soft}`}>NOT NULL</span>}
                      {unique && <span className="rounded bg-[#d97736]/15 px-1.5 py-0.5 text-[10px] text-[#c26327] dark:text-[#e8883f]">UNIQUE</span>}
                    </span>
                  </td>
                  <td className={`px-3 py-2 ${T.muted}`}>{c.default ?? '—'}</td>
                  <td className="px-3 py-2">
                    {fk ? (
                      <button onClick={() => openTable(fk.table)} className="inline-flex items-center gap-1 text-[#c26327] hover:underline dark:text-[#e8883f]">
                        <Link2 size={11} /> {fk.table}.{fk.to}
                      </button>
                    ) : '—'}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {currentMeta.indexes?.length > 0 && (
        <div>
          <p className={`mb-1.5 text-xs font-medium ${T.muted}`}>Indexes</p>
          <div className="flex flex-wrap gap-2">
            {currentMeta.indexes.map((i) => (
              <span key={i.name} className={`rounded-md border ${T.line} ${T.panel} px-2.5 py-1.5 font-mono text-[11px] ${T.soft}`}>
                {i.unique && <span className="mr-1 text-[#c26327] dark:text-[#e8883f]">UNIQUE</span>}{i.name} <span className={T.muted}>({i.columns.join(', ')})</span>
              </span>
            ))}
          </div>
        </div>
      )}
      {currentMeta.sql && (
        <div>
          <div className="mb-1.5 flex items-center justify-between">
            <span className={`text-xs font-medium ${T.muted}`}>CREATE statement</span>
            <button
              onClick={async () => { await copyToClipboard(currentMeta.sql); setCopiedSql(true); setTimeout(() => setCopiedSql(false), 1200); }}
              className={`inline-flex items-center gap-1 text-xs ${T.muted} hover:text-[#18181b] dark:hover:text-white`}
            >
              {copiedSql ? <Check size={12} /> : <Copy size={12} />} {copiedSql ? 'Copied' : 'Copy'}
            </button>
          </div>
          <pre className={`overflow-x-auto rounded-lg border ${T.line} ${T.panel} p-4 font-mono text-xs leading-relaxed ${T.soft}`}>
            {currentMeta.sql}
          </pre>
        </div>
      )}
    </>
  );
}

export function TableDataGrid({
  cols, fkMap, sort, toggleSort, allChecked, toggleAll, loadingRows, rows,
  hasFilter, dq, activeTable, setSearch, currentMeta, openInsert, rowKey,
  checked, focusIdx, setFocusIdx, inspectable, setInspectRow, toggleOne,
  rowPad, copyCell, openTable, onUpdateCell,
}) {
  const [editing, setEditing] = useState(null); // { row, col, value, rect, expand }
  const [savingCell, setSavingCell] = useState(false);

  useEffect(() => {
    setEditing(null);
  }, [activeTable, rows]);

  const startCellEdit = (e, r, c) => {
    e.stopPropagation();
    if (!inspectable || c.pk > 0 || !onUpdateCell) {
      copyCell(r[c.name]);
      return;
    }
    const rect = e.currentTarget.getBoundingClientRect();
    const raw = r[c.name];
    const value = raw === null || raw === undefined ? '' : (typeof raw === 'object' ? JSON.stringify(raw, null, 2) : String(raw));
    setEditing({ row: r, col: c, value, rect, expand: value.length > 60 || value.includes('\n') });
  };

  const commitCell = async (nextVal) => {
    if (!editing || savingCell) return;
    setSavingCell(true);
    try {
      await onUpdateCell(editing.row, editing.col, nextVal);
      setEditing(null);
    } finally {
      setSavingCell(false);
    }
  };

  return (
    <div className={`relative min-h-0 flex-1 overflow-auto ${T.base}`}>
      <table className="w-full border-collapse text-left font-mono text-[12px]">
        <thead className={`sticky top-0 z-10 ${T.panel} shadow-[0_1px_0_#e4e4e7] dark:shadow-[0_1px_0_#262626]`}>
          <tr>
            <th className={`sticky left-0 z-20 w-10 border-r px-2.5 py-2 text-center ${T.line} ${T.panel}`}>
              <input type="checkbox" checked={allChecked} onChange={toggleAll} aria-label="Select all rows" className="accent-[#d97736]" />
            </th>
            {cols.map((c) => {
              const fk = fkMap[c.name];
              const sorted = sort.key === c.name;
              return (
                <th
                  key={c.name}
                  onClick={() => toggleSort(c.name)}
                  aria-sort={sorted ? (sort.dir === 'asc' ? 'ascending' : 'descending') : 'none'}
                  className={`cursor-pointer select-none whitespace-nowrap border-r px-3 py-2 font-medium transition ${T.line} ${T.hover} ${sorted ? 'text-[#c26327] dark:text-[#e8883f]' : ''}`}
                >
                  <div className={`flex items-center gap-1.5 ${isNumType(c.type) ? 'justify-end' : ''}`}>
                    {c.pk > 0 && <KeyRound size={11} className="text-[#d97736]" />}
                    {fk && <Link2 size={11} className="text-[#d97736]" title={`References ${fk.table}.${fk.to}`} />}
                    <span>{c.name}</span>
                    <span className={`text-[10.5px] font-normal ${T.muted}`}>{shortType(c.type)}</span>
                    {sorted && (sort.dir === 'asc' ? <ArrowUp size={10} /> : <ArrowDown size={10} />)}
                  </div>
                </th>
              );
            })}
          </tr>
        </thead>
        <tbody>
          {loadingRows && rows.length === 0 ? Array.from({ length: 10 }, (_, i) => (
            <tr key={`sk${i}`} className="border-b border-[#f0f0f2] dark:border-[#202020]">
              <td className={`border-r px-2.5 py-2.5 ${T.line}`}><div className="mx-auto h-3.5 w-3.5 animate-pulse rounded bg-[#ececee] dark:bg-[#222]" /></td>
              {(cols.length ? cols : [{ name: 'a' }, { name: 'b' }, { name: 'c' }, { name: 'd' }]).map((c, j) => (
                <td key={c.name} className={`border-r px-3 py-2.5 ${T.line}`}>
                  <div className="h-3.5 animate-pulse rounded bg-[#ececee] dark:bg-[#222]" style={{ width: `${40 + ((i * 7 + j * 13) % 50)}%` }} />
                </td>
              ))}
            </tr>
          )) : rows.length === 0 ? (
            <tr>
              <td colSpan={cols.length + 1} className="px-4 py-16 text-center font-sans">
                <div className={`mx-auto grid h-10 w-10 place-items-center rounded-full ${T.selected} ${T.muted}`}>
                  {hasFilter ? <Search size={18} /> : <Table2 size={18} />}
                </div>
                <p className="mt-3 text-sm font-semibold">
                  {hasFilter ? `No rows match “${dq.trim()}”` : `${activeTable} has no rows yet`}
                </p>
                <p className={`mt-1 text-xs ${T.muted}`}>
                  {hasFilter ? 'Check the spelling or search a different column value.' : 'Add the first row to get started.'}
                </p>
                <div className="mt-4 flex justify-center gap-2">
                  {hasFilter && <button onClick={() => setSearch('')} className={BTN}>Clear search</button>}
                  {!hasFilter && currentMeta?.type === 'table' && (
                    <button onClick={openInsert} className="inline-flex h-8 items-center gap-1.5 rounded-md bg-[#c26327] px-3 text-xs font-semibold text-white hover:bg-[#d97736]">
                      <Plus size={14} /> Add row
                    </button>
                  )}
                </div>
              </td>
            </tr>
          ) : rows.map((r, idx) => {
            const rk = rowKey(r);
            const isSel = checked.has(rk);
            const isFocus = idx === focusIdx;
            return (
              <tr
                key={rk}
                data-row-idx={idx}
                onClick={() => { setFocusIdx(idx); if (inspectable) setInspectRow(r); }}
                className={`group border-b border-[#f0f0f2] transition-colors dark:border-[#202020] ${inspectable ? 'cursor-pointer' : ''} ${
                  isSel ? 'bg-[#d97736]/10' : isFocus ? 'bg-[#f4f4f5] dark:bg-[#1a1a1a]' : 'hover:bg-[#f8f9fa] dark:hover:bg-[#181818]'
                } ${loadingRows ? 'opacity-60' : ''}`}
              >
                <td
                  className={`sticky left-0 z-[5] border-r px-2.5 text-center ${rowPad} ${T.line} ${isSel ? 'bg-[#fbeee3] dark:bg-[#2a1d14]' : `${T.base}`} ${isFocus ? 'shadow-[inset_2px_0_0_#d97736]' : ''}`}
                  onClick={(e) => e.stopPropagation()}
                >
                  <input type="checkbox" checked={isSel} onChange={() => toggleOne(rk)} aria-label={`Select row ${rk}`} className="accent-[#d97736]" />
                </td>
                {cols.map((c) => {
                  const fk = fkMap[c.name];
                  const val = r[c.name];
                  return (
                    <td
                      key={c.name}
                      onDoubleClick={(e) => startCellEdit(e, r, c)}
                      className={`max-w-[300px] truncate border-r px-3 ${rowPad} ${T.line} ${T.soft}`}
                      title={val == null ? 'NULL' : `${String(val).slice(0, 300)}\n\n${inspectable && c.pk === 0 ? 'Double-click to edit cell' : 'Double-click to copy'}`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="min-w-0 flex-1 truncate"><Cell value={val} col={c} /></span>
                        {fk && val != null && (
                          <button
                            onClick={(e) => { e.stopPropagation(); openTable(fk.table); }}
                            title={`Open ${fk.table}`}
                            aria-label={`Open ${fk.table}`}
                            className={`grid h-5 w-5 flex-none place-items-center rounded border ${T.line} ${T.muted} opacity-0 transition hover:border-[#d97736] hover:text-[#d97736] group-hover:opacity-100 focus-visible:opacity-100`}
                          >
                            <ArrowRight size={10} />
                          </button>
                        )}
                      </div>
                    </td>
                  );
                })}
              </tr>
            );
          })}
        </tbody>
      </table>

      {editing && (
        <>
          <div className="fixed inset-0 z-40" onClick={() => setEditing(null)} />
          <div
            onClick={(e) => e.stopPropagation()}
            style={{
              left: Math.min(Math.max(12, editing.rect.left), window.innerWidth - (editing.expand ? 440 : 340)),
              top: Math.min(editing.rect.bottom + 4, window.innerHeight - (editing.expand ? 320 : 230)),
              width: editing.expand ? 420 : Math.max(300, Math.min(360, editing.rect.width + 80)),
            }}
            className="fixed z-50 overflow-hidden rounded-lg border border-[#e4e4e7] bg-white shadow-2xl dark:border-[#2e2e2e] dark:bg-[#171717]"
          >
            <div className="flex items-center justify-between border-b border-[#e4e4e7] px-3 py-1.5 font-mono text-[11px] dark:border-[#262626]">
              <span className="truncate font-semibold text-[#18181b] dark:text-[#ededed]">{editing.col.name}</span>
              <span className={`text-[10px] ${T.muted}`}>{shortType(editing.col.type)}</span>
            </div>
            <textarea
              autoFocus
              rows={editing.expand ? 9 : 5}
              value={editing.value}
              onChange={(e) => setEditing((p) => (p ? { ...p, value: e.target.value } : null))}
              onKeyDown={(e) => {
                if (e.key === 'Escape') { e.preventDefault(); setEditing(null); }
                else if (e.key === 'Enter' && (!e.shiftKey || e.metaKey || e.ctrlKey)) {
                  e.preventDefault();
                  commitCell(editing.value);
                }
              }}
              className="w-full resize-none bg-transparent p-3 font-mono text-xs leading-relaxed text-[#18181b] focus:outline-none dark:text-[#ededed]"
            />
            <div className="flex items-center justify-between gap-2 border-t border-[#e4e4e7] bg-[#f8f9fa] px-2.5 py-2 dark:border-[#262626] dark:bg-[#1c1c1c]">
              <div className="space-y-1 text-[11px] text-[#71717a] dark:text-[#a1a1aa]">
                <button
                  type="button"
                  disabled={savingCell}
                  onClick={() => commitCell(editing.value)}
                  className="flex items-center gap-1.5 hover:text-[#18181b] dark:hover:text-white"
                >
                  <kbd className="grid h-4 w-4 place-items-center rounded border border-[#d4d4d8] bg-white font-mono text-[9px] dark:border-[#3f3f46] dark:bg-[#262626]"><CornerDownLeft size={9} /></kbd>
                  <span>Save changes</span>
                </button>
                <button
                  type="button"
                  onClick={() => setEditing(null)}
                  className="flex items-center gap-1.5 hover:text-[#18181b] dark:hover:text-white"
                >
                  <kbd className="rounded border border-[#d4d4d8] bg-white px-1 font-mono text-[9px] dark:border-[#3f3f46] dark:bg-[#262626]">Esc</kbd>
                  <span>Cancel changes</span>
                </button>
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setEditing((p) => (p ? { ...p, expand: !p.expand } : null))}
                  title={editing.expand ? 'Shrink' : 'Expand'}
                  className="grid h-7 w-7 place-items-center rounded border border-[#e4e4e7] bg-white text-[#71717a] hover:text-[#18181b] dark:border-[#2e2e2e] dark:bg-[#222] dark:text-[#a1a1aa] dark:hover:text-white"
                >
                  {editing.expand ? <Minimize2 size={12} /> : <Maximize2 size={12} />}
                </button>
                {!editing.col.notnull && (
                  <button
                    type="button"
                    disabled={savingCell}
                    onClick={() => commitCell(null)}
                    className="h-7 rounded border border-[#e4e4e7] bg-white px-2.5 text-[11px] font-medium text-[#3f3f46] hover:bg-[#f4f4f5] dark:border-[#2e2e2e] dark:bg-[#222] dark:text-[#ededed] dark:hover:bg-[#2a2a2a]"
                  >
                    Set to NULL
                  </button>
                )}
              </div>
            </div>
          </div>
        </>
      )}
    </div>
  );
}

export function TableSelectionBar({ count, onExport, onDelete, onClear }) {
  if (count <= 0) return null;
  return (
    <div className="pointer-events-none absolute inset-x-0 bottom-14 z-20 flex justify-center px-4">
      <div className="pointer-events-auto flex items-center gap-2 rounded-xl border border-[#d97736]/40 bg-white px-3 py-2 text-xs shadow-2xl dark:bg-[#1c1c1c]">
        <span className="font-semibold tabular-nums">{count} selected</span>
        <span className="h-4 w-px bg-[#e4e4e7] dark:bg-[#333]" />
        <button onClick={onExport} className={`${BTN} h-7`}><Download size={12} /> Export</button>
        <button
          onClick={onDelete}
          className="inline-flex h-7 items-center gap-1.5 rounded-md border border-[#ef4444]/40 bg-[#ef4444]/10 px-2.5 text-xs font-medium text-[#dc2626] transition hover:bg-[#ef4444]/20 dark:text-[#fca5a5]"
        >
          <Trash2 size={12} /> Delete
        </button>
        <button onClick={onClear} aria-label="Clear selection" className={`${T.muted} hover:text-[#18181b] dark:hover:text-white`}>
          <X size={14} />
        </button>
      </div>
    </div>
  );
}

export function TablePaginationFooter({
  page, totalPages, setPage, pageSize, setPageSize, rangeStart, rangeEnd, total, lastUpdated, viewMode, setViewMode,
}) {
  return (
    <footer className={`flex min-h-10 flex-none flex-wrap items-center justify-between gap-2 border-t ${T.line} ${T.panel} px-3 py-1 text-xs ${T.muted}`}>
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex items-center gap-1">
          <button disabled={page === 0} onClick={() => setPage(0)} aria-label="First page" className={`${ICON_BTN} !h-6 !w-6`}><ChevronsLeft size={12} /></button>
          <button disabled={page === 0} onClick={() => setPage((p) => Math.max(0, p - 1))} aria-label="Previous page" className={`${ICON_BTN} !h-6 !w-6 disabled:opacity-35`}><ArrowLeft size={12} /></button>
          <span className="px-1 tabular-nums">Page <strong className={T.ink}>{page + 1}</strong> of {n(totalPages)}</span>
          <button disabled={page + 1 >= totalPages} onClick={() => setPage((p) => p + 1)} aria-label="Next page" className={`${ICON_BTN} !h-6 !w-6 disabled:opacity-35`}><ArrowRight size={12} /></button>
          <button disabled={page + 1 >= totalPages} onClick={() => setPage(totalPages - 1)} aria-label="Last page" className={`${ICON_BTN} !h-6 !w-6 disabled:opacity-35`}><ChevronsRight size={12} /></button>
        </div>
        <select
          value={pageSize}
          onChange={(e) => { setPage(0); setPageSize(Number(e.target.value)); }}
          aria-label="Rows per page"
          className={`h-6 rounded border px-1.5 font-mono text-[11px] ${T.field} ${T.ink}`}
        >
          <option value={50}>50 rows</option>
          <option value={100}>100 rows</option>
          <option value={250}>250 rows</option>
        </select>
        <span className="font-mono text-[11px] tabular-nums">
          {n(rangeStart)}–{n(rangeEnd)} of {n(total)}
        </span>
        {lastUpdated && <span className="hidden text-[11px] lg:inline">Updated {relTime(lastUpdated)}</span>}
      </div>

      <div className="flex items-center gap-3">
        <span className="hidden items-center gap-1 text-[11px] xl:flex">
          <kbd className={KBD}>J</kbd><kbd className={KBD}>K</kbd> move
          <kbd className={`${KBD} ml-1`}>Enter</kbd> open
          <kbd className={`${KBD} ml-1`}>X</kbd> select
        </span>
        <div className={`flex items-center rounded-md border p-0.5 text-[11px] ${T.line} ${T.base}`} role="tablist">
          {['data', 'definition'].map((m) => (
            <button
              key={m}
              role="tab"
              aria-selected={viewMode === m}
              onClick={() => setViewMode(m)}
              className={`rounded px-2.5 py-0.5 font-medium capitalize transition ${viewMode === m ? `${T.selected} ${T.ink}` : `${T.muted} hover:text-[#18181b] dark:hover:text-white`}`}
            >
              {m}
            </button>
          ))}
        </div>
      </div>
    </footer>
  );
}
