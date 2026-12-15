import { useCallback, useEffect, useRef, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { AUTO_MS } from './adminHelpers';

/* ---------- shared Studio design tokens ---------- */
export const T = {
  panel: 'bg-[#f8f9fa] dark:bg-[#171717]',
  base: 'bg-white dark:bg-[#121212]',
  line: 'border-[#e4e4e7] dark:border-[#262626]',
  field: 'border border-[#d4d4d8] bg-white dark:border-[#2e2e2e] dark:bg-[#1c1c1c]',
  fieldHover: 'hover:border-[#a1a1aa] dark:hover:border-[#404040]',
  ink: 'text-[#18181b] dark:text-[#ededed]',
  soft: 'text-[#3f3f46] dark:text-[#d4d4d8]',
  muted: 'text-[#71717a] dark:text-[#8f8f8f]',
  hover: 'hover:bg-[#ececee] dark:hover:bg-[#232323]',
  selected: 'bg-[#e4e4e7] dark:bg-[#262626]',
  accent: 'text-[#c26327] dark:text-[#e8883f]',
  focus: 'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[#d97736]',
};
export const BTN = `inline-flex h-8 items-center gap-1.5 rounded-md px-2.5 text-xs font-medium transition ${T.field} ${T.fieldHover} ${T.soft} ${T.focus} disabled:cursor-not-allowed disabled:opacity-40`;
export const ICON_BTN = `grid h-8 w-8 place-items-center rounded-md transition ${T.field} ${T.fieldHover} ${T.muted} ${T.focus} hover:text-[#18181b] dark:hover:text-white`;
export const KBD = 'rounded border border-[#d4d4d8] bg-white px-1 font-mono text-[10px] leading-4 text-[#71717a] dark:border-[#333] dark:bg-[#1c1c1c] dark:text-[#8f8f8f]';

/* ---------- data helpers (use only endpoints the Studio already has) ---------- */
export async function sqlRows(sql) {
  const res = await fetch('/api/admin/sql', {
    method: 'POST', cache: 'no-store', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ sql }),
  });
  const b = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(b.detail || `Query failed (${res.status})`);
  if (b.kind !== 'rows') return [];
  return b.rows.map((r) => Object.fromEntries(b.columns.map((c, i) => [c, r[i]])));
}

export async function fetchRows(table, { limit = 250, offset = 0, search = '', sortCol = 'id', sortDir = 'desc' } = {}) {
  const qs = new URLSearchParams({ limit: String(limit), offset: String(offset), search, sort_col: sortCol, sort_dir: sortDir });
  const res = await fetch(`/api/admin/tables/${encodeURIComponent(table)}/rows?${qs}`, { cache: 'no-store' });
  if (!res.ok) {
    const b = await res.json().catch(() => ({}));
    throw new Error(b.detail || `Could not load ${table} (${res.status})`);
  }
  const b = await res.json();
  return { rows: b.rows || [], total: b.total ?? 0 };
}

/* Loads on mount, re-runs when `deps` change, and polls while `live` is on.
   reload() is the manual refresh: it shows the loading state for at least 350 ms so it is visible. */
export function useLoader(fn, live, deps = []) {
  const [state, setState] = useState({ data: null, error: '', loading: true });
  const fnRef = useRef(fn);
  fnRef.current = fn;
  const load = useCallback(async (manual = false) => {
    if (manual) setState((s) => ({ ...s, loading: true }));
    const started = Date.now();
    try {
      const data = await fnRef.current();
      if (manual) await new Promise((r) => setTimeout(r, Math.max(0, 350 - (Date.now() - started))));
      setState({ data, error: '', loading: false });
    } catch (e) {
      setState((s) => ({ ...s, error: e.message || 'Something went wrong.', loading: false }));
    }
  }, []);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { setState((s) => ({ ...s, loading: true })); load(); }, [load, ...deps]);
  useEffect(() => {
    if (!live) return undefined;
    const id = setInterval(() => load(false), AUTO_MS);
    return () => clearInterval(id);
  }, [live, load]);
  const reload = useCallback(() => load(true), [load]);
  return { ...state, reload };
}

/* ---------- small UI pieces ---------- */
export const Shell = ({ title, subtitle, actions, loading, onReload, children }) => (
  <div className="flex min-w-0 flex-1 flex-col bg-white dark:bg-[#121212]">
    <div className="flex h-12 flex-none items-center justify-between gap-3 border-b border-[#e4e4e7] dark:border-[#262626] bg-[#f8f9fa] dark:bg-[#171717] px-5">
      <div className="min-w-0">
        <h2 className="truncate text-[13px] font-semibold text-[#18181b] dark:text-[#ededed]">{title}</h2>
        {subtitle && <p className="truncate text-[11px] text-[#71717a] dark:text-[#737373]">{subtitle}</p>}
      </div>
      <div className="flex items-center gap-2">
        {actions}
        {onReload && (
          <button onClick={onReload} title="Refresh" className="grid h-7 w-7 place-items-center rounded-md border border-[#d4d4d8] dark:border-[#2e2e2e] bg-white dark:bg-[#1f1f1f] text-[#71717a] dark:text-[#a1a1aa] hover:text-[#18181b] dark:hover:text-white">
            <RefreshCw size={13} className={loading ? 'animate-spin' : ''} />
          </button>
        )}
      </div>
    </div>
    {loading && <div className="h-0.5 flex-none animate-pulse bg-[#d97736]/70" />}
    <div className={`min-h-0 flex-1 overflow-y-auto transition-opacity ${loading ? 'opacity-60' : ''}`}>{children}</div>
  </div>
);

export const Panel = ({ title, right, children, className = '' }) => (
  <section className={`overflow-hidden rounded-lg border border-[#e4e4e7] dark:border-[#262626] bg-[#f8f9fa] dark:bg-[#171717] ${className}`}>
    <header className="flex items-center justify-between gap-2 border-b border-[#e4e4e7] dark:border-[#262626] px-4 py-2.5">
      <h3 className="text-xs font-semibold text-[#18181b] dark:text-[#ededed]">{title}</h3>
      {right}
    </header>
    {children}
  </section>
);

export const Stat = ({ label, value, hint, onClick, danger }) => {
  const Tag = onClick ? 'button' : 'div';
  return (
    <Tag onClick={onClick} className={`rounded-lg border border-[#e4e4e7] dark:border-[#262626] bg-[#f8f9fa] dark:bg-[#171717] px-4 py-3 text-left transition ${onClick ? 'hover:border-[#d97736]/50' : ''}`}>
      <p className="text-[11px] text-[#71717a] dark:text-[#8f8f8f]">{label}</p>
      <p className={`mt-1 font-mono text-xl font-semibold tabular-nums ${danger ? 'text-[#dc2626] dark:text-[#fca5a5]' : 'text-[#18181b] dark:text-[#ededed]'}`}>{value}</p>
      {hint && <p className="mt-0.5 truncate text-[11px] text-[#71717a] dark:text-[#737373]">{hint}</p>}
    </Tag>
  );
};

/* data: [{ label, a, b? }]  a = main series, b = highlighted series (e.g. errors) drawn over it */
export const BarChart = ({ data, height = 96, colorA = '#d97736', colorB = '#ef4444', unit = '' }) => {
  const max = Math.max(1, ...data.map((d) => d.a || 0));
  return (
    <div className="flex items-end gap-[3px] px-4 pb-3 pt-4" style={{ height }}>
      {data.map((d, i) => (
        <div key={i} className="group relative flex h-full flex-1 items-end" title={`${d.label}: ${d.a || 0}${unit}${d.b ? ` · ${d.b} errors` : ''}`}>
          <div className="relative w-full rounded-t-sm" style={{ height: `${Math.max(d.a ? 4 : 1, ((d.a || 0) / max) * 100)}%`, background: d.a ? colorA : '#262626', opacity: d.a ? 0.85 : 1 }}>
            {d.b > 0 && <div className="absolute bottom-0 w-full rounded-t-sm" style={{ height: `${Math.min(100, (d.b / d.a) * 100)}%`, background: colorB }} />}
          </div>
        </div>
      ))}
    </div>
  );
};

export const Spinner = () => (
  <div className="space-y-4 p-5" aria-label="Loading">
    <div className="grid grid-cols-2 gap-3 md:grid-cols-4">{Array.from({ length: 4 }, (_, i) => <div key={i} className="h-20 animate-pulse rounded-lg bg-[#f4f4f5] dark:bg-[#1c1c1c]" />)}</div>
    <div className="h-44 animate-pulse rounded-lg bg-[#f4f4f5] dark:bg-[#1c1c1c]" />
    <div className="space-y-2">{Array.from({ length: 5 }, (_, i) => <div key={i} className="h-8 animate-pulse rounded bg-[#f4f4f5] dark:bg-[#1c1c1c]" style={{ width: `${100 - i * 6}%` }} />)}</div>
  </div>
);
export const ErrorLine = ({ children }) => children ? <div className="border-b border-[#ef4444]/30 bg-[#ef4444]/10 px-5 py-2 text-xs text-[#dc2626] dark:text-[#fca5a5]">{children}</div> : null;
export const Empty = ({ children }) => <p className="px-4 py-10 text-center text-xs text-[#71717a] dark:text-[#737373]">{children}</p>;
export const Th = ({ children, right }) => <th className={`whitespace-nowrap border-b border-[#e4e4e7] dark:border-[#262626] px-3 py-2 text-[11px] font-medium text-[#71717a] dark:text-[#8f8f8f] ${right ? 'text-right' : ''}`}>{children}</th>;
export const Td = ({ children, right, className = '' }) => <td className={`border-b border-[#f0f0f2] dark:border-[#202020] px-3 py-2 ${right ? 'text-right tabular-nums' : ''} ${className}`}>{children}</td>;

/* Common table wrapper for admin panels.
   columns: [{ key, label, right?, className?, render?: (row, idx) => ReactNode }] */
export function DataTable({ columns, rows, rowKey, empty, mono = false, onRowClick, className = '' }) {
  if (!rows?.length) return empty || <Empty>No records found.</Empty>;
  return (
    <div className={`overflow-x-auto ${className}`}>
      <table className={`w-full text-left text-xs ${mono ? 'font-mono' : ''}`}>
        <thead>
          <tr>
            {columns.map((c) => <Th key={c.key} right={c.right}>{c.label}</Th>)}
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr
              key={rowKey ? rowKey(r, i) : (r.id ?? i)}
              onClick={onRowClick ? () => onRowClick(r, i) : undefined}
              className={`hover:bg-[#f8f9fa] dark:hover:bg-[#1a1a1a] ${onRowClick ? 'cursor-pointer' : ''}`}
            >
              {columns.map((c) => (
                <Td key={c.key} right={c.right} className={c.className || ''}>
                  {c.render ? c.render(r, i) : (r[c.key] ?? '—')}
                </Td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
export const dayList = (count) => Array.from({ length: count }, (_, i) => new Date(Date.now() - (count - 1 - i) * 864e5).toISOString().slice(0, 10));