/**
 * ExtractionKit — the ONE set of building blocks for every Zoho extraction screen
 * (Skills, Agents, custom pipelines). If you need a table, status, KPI, chart,
 * filter bar or empty state: use it from here so every screen looks and behaves the same.
 */
import { useMemo, useState } from 'react';
import {
  AlertTriangle, ArrowLeft, ArrowRight, Check, CheckCircle2, ChevronLeft, ChevronRight, Clock, Copy,
  Download, FileText, Loader2, Search, X,
} from 'lucide-react';
import { Button } from '../ui/kit';
import HangingKeychain3D from '../HangingKeychain3D';
import { copyToClipboard } from '../../lib/clipboard';

/* ───────────────────────── tones & statuses ───────────────────────── */

export const TONES = {
  ok: { pill: 'border-ok/35 bg-ok/12 text-ok', text: 'text-ok', bar: 'bg-ok', icon: 'bg-ok/15 text-ok', card: 'border-ok/30 bg-gradient-to-br from-ok/10 via-surface/90 to-surface' },
  accent: { pill: 'border-accent/35 bg-accent/12 text-accent', text: 'text-accent', bar: 'bg-accent', icon: 'bg-accent/12 text-accent', card: 'border-line/75' },
  violet: { pill: 'border-violet/35 bg-violet/12 text-violet', text: 'text-violet', bar: 'bg-violet', icon: 'bg-violet/12 text-violet', card: 'border-line/75' },
  marker: { pill: 'border-marker/35 bg-marker/12 text-marker', text: 'text-marker', bar: 'bg-marker', icon: 'bg-marker/15 text-marker', card: 'border-marker/30 bg-gradient-to-br from-marker/10 via-surface/90 to-surface' },
  danger: { pill: 'border-danger/35 bg-danger/12 text-danger', text: 'text-danger', bar: 'bg-danger', icon: 'bg-danger/15 text-danger', card: 'border-danger/30 bg-gradient-to-br from-danger/10 via-surface/90 to-surface' },
  muted: { pill: 'border-line bg-sunk text-muted', text: 'text-muted', bar: 'bg-muted/50', icon: 'bg-sunk text-muted', card: 'border-line/75' },
};

/** Single source of truth for every status in the app (records AND subagents). */
export const STATUS = {
  completed: { label: 'Completed', tone: 'ok', icon: CheckCircle2 },
  done: { label: 'Done', tone: 'ok', icon: CheckCircle2 },
  synced: { label: 'Synced to Zoho', short: 'Synced', tone: 'ok', icon: CheckCircle2 },
  extracted: { label: 'Extracted', tone: 'accent', icon: FileText },
  partial: { label: 'Partial', tone: 'marker', icon: AlertTriangle },
  running: { label: 'Running…', short: 'Running', tone: 'marker', icon: Loader2, spin: true },
  processing: { label: 'Extracting…', short: 'Extracting', tone: 'marker', icon: Loader2, spin: true },
  in_progress: { label: 'In progress', tone: 'marker', icon: Loader2, spin: true },
  queued: { label: 'Queued', tone: 'muted', icon: Clock },
  pending: { label: 'Pending', tone: 'muted', icon: Clock },
  skipped: { label: 'No file', tone: 'muted', icon: FileText },
  error: { label: 'Failed', tone: 'danger', icon: AlertTriangle },
};

export function StatusPill({ status }) {
  const m = STATUS[status] || { label: status || 'Unknown', tone: 'muted', icon: Clock };
  const Icon = m.icon;
  return (
    <span className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg border px-2.5 py-1 text-[11px] font-bold ${TONES[m.tone].pill}`}>
      {m.spin ? <Icon size={12} className="animate-spin" /> : <span className={`h-1.5 w-1.5 rounded-full ${TONES[m.tone].bar}`} />}
      {m.label}
    </span>
  );
}

export function Chip({ tone = 'muted', children }) {
  return <span className={`inline-flex items-center whitespace-nowrap rounded-md border px-1.5 py-0.5 text-[10.5px] font-semibold ${TONES[tone].pill}`}>{children}</span>;
}

export function YesNoPill({ value }) {
  const v = String(value || '').trim();
  if (!v) return <span className="text-muted">—</span>;
  const low = v.toLowerCase();
  const tone = low === 'yes' ? 'ok' : low === 'no' ? 'danger' : 'marker';
  return <Chip tone={tone}>{v}</Chip>;
}

/* ───────────────────────── helpers ───────────────────────── */

export const toDate = (s) => {
  if (!s) return null;
  const d = new Date(String(s).includes('T') || String(s).includes('Z') ? s : String(s).replace(' ', 'T') + 'Z');
  return Number.isNaN(d.getTime()) ? null : d;
};
export const fmtDate = (s) => {
  const d = toDate(s);
  return d ? d.toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : (s || '—');
};
export const initials = (name, fallback) =>
  String(name || fallback || '?').trim().split(/\s+/).slice(0, 2).map((p) => p[0]?.toUpperCase() || '').join('') || '?';
export const yes = (v) => String(v || '').trim().toLowerCase() === 'yes';
export const countBy = (items, fn) => {
  const m = new Map();
  items.forEach((i) => { const k = String(fn(i) || '').trim(); if (k) m.set(k, (m.get(k) || 0) + 1); });
  return [...m.entries()].sort((a, b) => b[1] - a[1]);
};
export function downloadCsv(filename, columns, rows) {
  if (!rows.length) return;
  const esc = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const csv = [columns.join(','), ...rows.map((r) => columns.map((c) => esc(r[c])).join(','))].join('\n');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
  a.download = filename;
  a.click();
  URL.revokeObjectURL(a.href);
}

/* ───────────────────────── layout ───────────────────────── */

export const Page = ({ children, className = '' }) => (
  <div className={`mx-auto w-full max-w-6xl space-y-5 p-5 sm:p-7 ${className}`}>{children}</div>
);

export function Card({ title, hint, right, children, className = '', pad = true }) {
  return (
    <section className={`overflow-hidden rounded-3xl border border-line/70 bg-surface shadow-[0_1px_2px_rgba(0,0,0,0.04),0_12px_28px_-14px_rgba(0,0,0,0.18)] ${className}`}>
      {(title || right) && (
        <header className="flex items-center justify-between gap-2 border-b border-line/50 bg-gradient-to-r from-sunk/60 to-transparent px-6 py-4">
          <div className="min-w-0 border-l-[3px] border-accent pl-3">
            <h3 className="text-sm font-extrabold tracking-tight text-ink">{title}</h3>
            {hint && <p className="mt-0.5 text-[11.5px] text-muted">{hint}</p>}
          </div>
          {right}
        </header>
      )}
      <div className={pad ? 'p-6' : ''}>{children}</div>
    </section>
  );
}

export const Skeleton = ({ className = '' }) => <div className={`animate-pulse rounded bg-sunk ${className}`} />;

export const ErrorBanner = ({ children }) =>
  children ? <div className="flex items-start gap-2 rounded-2xl border border-danger/40 bg-danger/10 p-3.5 text-xs text-danger"><AlertTriangle size={14} className="mt-0.5 flex-none" /><span className="break-all">{children}</span></div> : null;

export function EmptyState({ letter = 'L', title, text, action }) {
  return (
    <div className="pb-12 pt-2 text-center">
      <HangingKeychain3D letter={letter} cameraZ={5.2} className="mx-auto h-48 max-w-xs" />
      <p className="text-sm font-bold text-ink">{title}</p>
      {text && <p className="mx-auto mt-1 max-w-sm text-xs text-muted">{text}</p>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

export function TabBar({ tabs, value, onChange }) {
  return (
    <div role="tablist" className="inline-flex gap-1 rounded-2xl border border-line/70 bg-sunk/70 p-1">
      {tabs.map(({ id, label, icon: Icon, count }) => (
        <button
          key={id} role="tab" aria-selected={value === id} onClick={() => onChange(id)}
          className={`inline-flex items-center gap-2 rounded-xl px-4 py-2 text-[13px] font-bold transition ${value === id ? 'bg-surface text-ink shadow-md ring-1 ring-line/60' : 'text-muted hover:text-ink'}`}
        >
          {Icon && <Icon size={15} className={value === id ? 'text-accent' : ''} />}
          {label}
          {count != null && <span className="rounded-full bg-sunk px-1.5 py-px font-mono text-[10px] font-bold text-muted">{count}</span>}
        </button>
      ))}
    </div>
  );
}

/* ───────────────────────── dashboard blocks ───────────────────────── */

export const KpiGrid = ({ children }) => <div className="grid grid-cols-2 gap-3.5 lg:grid-cols-4">{children}</div>;

export function KpiCard({ label, value, hint, icon: Icon, tone = 'accent', progress, onClick }) {
  const t = TONES[tone];
  const Tag = onClick ? 'button' : 'div';
  return (
    <Tag onClick={onClick} className={`group relative overflow-hidden rounded-3xl border border-line/70 bg-surface p-5 text-left shadow-[0_12px_28px_-16px_rgba(0,0,0,0.22)] transition ${onClick ? 'hover:-translate-y-1 hover:shadow-xl' : ''}`}>
      <span className={`absolute inset-y-0 left-0 w-1.5 ${t.bar}`} />
      <span className={`pointer-events-none absolute -right-8 -top-8 h-28 w-28 rounded-full opacity-20 blur-2xl ${t.bar}`} />
      <div className="relative flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="text-[11px] font-extrabold uppercase tracking-wider text-muted">{label}</p>
          <p className={`mt-2 font-mono text-4xl font-extrabold tabular-nums ${t.text}`}>{value}</p>
        </div>
        {Icon && <span className={`grid h-11 w-11 flex-none place-items-center rounded-2xl transition group-hover:scale-110 ${t.icon}`}><Icon size={20} /></span>}
      </div>
      {progress != null && (
        <div className="relative mt-3 h-2 overflow-hidden rounded-full bg-sunk">
          <div className={`h-full rounded-full transition-all duration-700 ${t.bar}`} style={{ width: `${Math.min(100, progress)}%` }} />
        </div>
      )}
      {hint && <p className="relative mt-2 text-[11.5px] text-muted">{hint}</p>}
    </Tag>
  );
}

export function BarRow({ label, value, max, tone = 'accent', onClick }) {
  const Tag = onClick ? 'button' : 'div';
  return (
    <Tag onClick={onClick} className={`block w-full text-left ${onClick ? 'rounded-lg transition hover:bg-sunk/50' : ''}`}>
      <div className="flex items-center justify-between gap-3 text-xs">
        <span className="min-w-0 truncate font-medium text-ink">{label}</span>
        <span className="font-mono font-semibold tabular-nums text-muted">{value}</span>
      </div>
      <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-sunk">
        <div className={`h-full rounded-full transition-all duration-500 ${TONES[tone].bar}`} style={{ width: `${Math.max(3, (value / Math.max(1, max)) * 100)}%` }} />
      </div>
    </Tag>
  );
}

export const BarList = ({ rows, max, tone = 'accent', empty = 'Nothing extracted yet.' }) =>
  rows.length ? <div className="space-y-3">{rows.map(([k, v]) => <BarRow key={k} label={k} value={v} max={max} tone={typeof tone === 'function' ? tone(k) : tone} />)}</div>
    : <p className="py-6 text-center text-xs text-muted">{empty}</p>;

/** Big summary banner with a success ring — first thing on every dashboard. */
export function HeroSummary({ title, subtitle, rate = 0, stats = [], action }) {
  const r = 52; const c = 2 * Math.PI * r;
  return (
    <section className="relative overflow-hidden rounded-3xl border border-accent/25 bg-gradient-to-br from-accent/20 via-violet/10 to-ok/15 p-6 shadow-lg">
      <div className="pointer-events-none absolute -right-16 -top-16 h-56 w-56 rounded-full bg-accent/25 blur-3xl" />
      <div className="relative flex flex-wrap items-center gap-6">
        <div className="relative h-32 w-32 flex-none">
          <svg viewBox="0 0 120 120" className="h-full w-full -rotate-90">
            <circle cx="60" cy="60" r={r} fill="none" strokeWidth="12" className="stroke-sunk" />
            <circle cx="60" cy="60" r={r} fill="none" strokeWidth="12" strokeLinecap="round" className="stroke-ok transition-all duration-700" strokeDasharray={c} strokeDashoffset={c * (1 - Math.min(100, rate || 0) / 100)} />
          </svg>
          <div className="absolute inset-0 grid place-items-center text-center">
            <div><p className="font-mono text-2xl font-extrabold text-ink">{rate || 0}%</p><p className="text-[10px] font-extrabold uppercase tracking-wider text-muted">success</p></div>
          </div>
        </div>
        <div className="min-w-0 flex-1">
          <h2 className="text-xl font-extrabold tracking-tight text-ink">{title}</h2>
          <p className="mt-1 text-sm text-muted">{subtitle}</p>
          <div className="mt-4 flex flex-wrap gap-2">
            {stats.map((s) => <span key={s.label} className={`rounded-xl border px-3 py-1.5 text-xs font-bold ${TONES[s.tone].pill}`}><span className="font-mono text-sm">{s.value}</span> {s.label}</span>)}
          </div>
        </div>
        {action}
      </div>
    </section>
  );
}

/** Last-N-days bar chart. Red segment = failed. */
export function DailyChart({ items, getDate = (r) => r.created_at || r.updated_at, isError = (r) => r.status === 'error', days = 14 }) {
  const series = useMemo(() => {
    const keys = Array.from({ length: days }, (_, i) => new Date(Date.now() - (days - 1 - i) * 864e5).toISOString().slice(0, 10));
    const m = Object.fromEntries(keys.map((k) => [k, { total: 0, failed: 0 }]));
    items.forEach((r) => {
      const d = toDate(getDate(r));
      const k = d && d.toISOString().slice(0, 10);
      if (k && m[k]) { m[k].total += 1; if (isError(r)) m[k].failed += 1; }
    });
    return keys.map((k) => ({ key: k, ...m[k] }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [items, days]);
  const max = Math.max(1, ...series.map((s) => s.total));
  return (
    <>
      <div className="flex h-36 items-end gap-1.5">
        {series.map((s) => (
          <div key={s.key} className="group flex h-full flex-1 items-end" title={`${s.key}: ${s.total} extraction${s.total === 1 ? '' : 's'}${s.failed ? `, ${s.failed} failed` : ''}`}>
            <div className={`relative w-full rounded-t-md transition-all ${s.total ? 'bg-accent/80 group-hover:bg-accent' : 'bg-sunk'}`} style={{ height: `${Math.max(s.total ? 6 : 2, (s.total / max) * 100)}%` }}>
              {s.failed > 0 && <div className="absolute bottom-0 w-full rounded-t-md bg-danger" style={{ height: `${(s.failed / s.total) * 100}%` }} />}
            </div>
          </div>
        ))}
      </div>
      <div className="mt-2 flex justify-between font-mono text-[10px] text-muted"><span>{series[0].key.slice(5)}</span><span>{series[days - 1].key.slice(5)}</span></div>
    </>
  );
}

/** Stacked bar + clickable legend: "where is every record right now". rows: [{key,label,count,tone}] */
export function StatusBreakdown({ rows, onSelect }) {
  const total = rows.reduce((a, r) => a + r.count, 0);
  return (
    <>
      <div className="flex h-2.5 overflow-hidden rounded-full bg-sunk">
        {rows.filter((r) => r.count).map((r) => <div key={r.key} className={`${TONES[r.tone].bar} transition-all duration-500`} style={{ width: `${(r.count / Math.max(1, total)) * 100}%` }} />)}
      </div>
      <ul className="mt-3 space-y-0.5">
        {rows.map((r) => (
          <li key={r.key}>
            <button onClick={() => onSelect?.(r.key)} className="flex w-full items-center justify-between rounded-lg px-2 py-1.5 text-xs transition hover:bg-sunk/60">
              <span className="inline-flex items-center gap-2 font-medium text-ink"><span className={`h-2.5 w-2.5 rounded-full ${TONES[r.tone].bar}`} />{r.label}</span>
              <span className="font-mono font-semibold tabular-nums text-muted">{r.count}</span>
            </button>
          </li>
        ))}
      </ul>
    </>
  );
}

export function Avatar({ name, fallback, tone = 'accent', size = 'sm' }) {
  const sz = size === 'lg' ? 'h-14 w-14 rounded-2xl text-lg' : size === 'md' ? 'h-10 w-10 rounded-xl text-sm' : 'h-7 w-7 rounded-lg text-[11px]';
  return <span className={`grid flex-none place-items-center font-bold ${sz} ${TONES[tone].icon}`}>{initials(name, fallback)}</span>;
}

/** Row used by "Recent activity" and "Needs attention" lists. */
export function RecordRow({ title, subtitle, subtitleTone, status, avatarTone, onClick, action }) {
  return (
    <li className="flex items-center justify-between gap-3 py-2.5">
      <button onClick={onClick} className="flex min-w-0 items-center gap-2.5 text-left transition hover:opacity-80">
        <Avatar name={title} tone={avatarTone} />
        <span className="min-w-0">
          <span className="block truncate text-xs font-semibold text-ink">{title}</span>
          <span className={`block truncate text-[10.5px] ${subtitleTone ? `font-mono ${TONES[subtitleTone].text}` : 'text-muted'}`}>{subtitle}</span>
        </span>
      </button>
      {action || (status && <StatusPill status={status} />)}
    </li>
  );
}
export const RecordList = ({ children, empty }) =>
  (Array.isArray(children) ? children.length : children) ? <ul className="divide-y divide-line/50">{children}</ul> : empty;

export const LinkAll = ({ onClick, children = 'All extractions' }) => (
  <button onClick={onClick} className="inline-flex items-center gap-1 text-[11px] font-semibold text-accent hover:underline">{children} <ArrowRight size={11} /></button>
);

/* ───────────────────────── list toolbar ───────────────────────── */

export function FilterChips({ options, value, onChange }) {
  return (
    <div className="flex flex-wrap gap-1.5">
      {options.map(({ id, label, count }) => (
        <button key={id} onClick={() => onChange(id)}
          className={`inline-flex items-center gap-1.5 rounded-full border px-3.5 py-1.5 text-xs font-semibold transition ${value === id ? 'border-accent bg-accent text-accent-ink shadow-sm' : 'border-line bg-surface/80 text-muted hover:text-ink'}`}>
          {label}{count != null && <span className="font-mono text-[10.5px] opacity-75">{count}</span>}
        </button>
      ))}
    </div>
  );
}

export function SearchInput({ value, onChange, placeholder = 'Search…' }) {
  return (
    <div className="relative w-full sm:w-64">
      <Search size={14} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted" />
      <input value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder}
        className="h-9 w-full rounded-xl border border-line bg-surface/90 pl-8 pr-8 text-xs text-ink placeholder:text-muted focus:border-accent focus:outline-none" />
      {value && <button onClick={() => onChange('')} aria-label="Clear search" className="absolute right-2.5 top-1/2 -translate-y-1/2 text-muted hover:text-ink"><X size={13} /></button>}
    </div>
  );
}

export function SortSelect({ value, onChange, sorts }) {
  return (
    <select value={value} onChange={(e) => onChange(e.target.value)} aria-label="Sort by"
      className="h-9 rounded-xl border border-line bg-surface/90 px-2.5 text-xs font-medium text-ink focus:border-accent focus:outline-none">
      {Object.entries(sorts).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
    </select>
  );
}

/** Complete toolbar driven by useListView(). */
export function ListToolbar({ view, filters, placeholder, onExport, extra }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <FilterChips options={filters} value={view.filter} onChange={view.setFilter} />
      <div className="flex flex-wrap items-center gap-2">
        <SearchInput value={view.search} onChange={view.setSearch} placeholder={placeholder} />
        {Object.keys(view.sorts).length > 1 && <SortSelect value={view.sort} onChange={view.setSort} sorts={view.sorts} />}
        {onExport && <Button variant="outline" size="sm" icon={Download} disabled={!view.total} onClick={onExport}>CSV</Button>}
        {extra}
      </div>
    </div>
  );
}

export function SelectionBar({ count, onClear, children }) {
  if (!count) return null;
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-accent/35 bg-accent/10 px-4 py-2.5 text-xs">
      <span className="font-semibold text-ink">{count} selected</span>
      <span className="flex items-center gap-2">{children}<button onClick={onClear} className="px-2 font-semibold text-muted hover:text-ink">Clear</button></span>
    </div>
  );
}

/* ───────────────────────── THE table ───────────────────────── */

export function Pagination({ view }) {
  if (!view.total) return null;
  const btn = 'grid h-7 w-7 place-items-center rounded-lg border border-line bg-surface hover:border-accent disabled:opacity-40';
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line/60 bg-sunk/30 px-4 py-2.5 text-[11px] text-muted">
      <span>Showing <strong className="text-ink">{view.from}–{view.to}</strong> of {view.total}{view.total !== view.sourceTotal ? ` (filtered from ${view.sourceTotal})` : ''}</span>
      <span className="flex items-center gap-2">
        <button className={btn} disabled={view.page === 0} onClick={() => view.setPage(view.page - 1)} aria-label="Previous page"><ChevronLeft size={14} /></button>
        <span>Page <strong className="text-ink">{view.page + 1}</strong> of {view.pages}</span>
        <button className={btn} disabled={view.page + 1 >= view.pages} onClick={() => view.setPage(view.page + 1)} aria-label="Next page"><ChevronRight size={14} /></button>
      </span>
    </div>
  );
}

/**
 * DataTable — use for EVERY table.
 *   columns: [{ key, header, render?(row), className?, mono?, muted?, bold? }]
 *   props:   rows, rowKey(row), onRowClick?, loading?, empty? (node), view? (useListView → pagination),
 *            selectable? + selected(Set) + onSelectedChange, compact?, bare? (no outer card)
 */
export function DataTable({ columns, rows, rowKey, onRowClick, loading, empty, view, selectable, selected, onSelectedChange, compact, bare }) {
  const py = compact ? 'py-2' : 'py-3.5';
  const keys = rows.map(rowKey);
  const allOn = selectable && rows.length > 0 && keys.every((k) => selected?.has(k));
  const toggle = (k) => { const n = new Set(selected); n.has(k) ? n.delete(k) : n.add(k); onSelectedChange(n); };
  const toggleAll = () => { const n = new Set(selected); keys.forEach((k) => (allOn ? n.delete(k) : n.add(k))); onSelectedChange(n); };
  const cellCls = (c) => `px-4 ${py} ${c.mono ? 'font-mono' : ''} ${c.bold || c.primary ? 'font-bold text-ink' : c.muted ? 'text-muted' : 'text-ink'} ${c.className || ''}`;
  const cell = (c, r) => {
    if (c.render) return c.render(r);
    const v = r[c.key] || '—';
    return c.primary ? <span className="flex items-center gap-3"><Avatar name={r[c.key]} /><span className="text-[13px]">{v}</span></span> : v;
  };

  if (!loading && rows.length === 0) {
    return empty || <p className="px-4 py-8 text-center text-xs text-muted">No rows.</p>;
  }
  const body = (
    <div className="overflow-x-auto">
      <table className="w-full text-left text-xs">
        <thead className="sticky top-0 border-b border-line bg-sunk/80 text-[10.5px] uppercase tracking-wider text-muted backdrop-blur">
          <tr>
            {selectable && <th className="w-10 px-4 py-3.5"><input type="checkbox" checked={!!allOn} onChange={toggleAll} aria-label="Select all" /></th>}
            {columns.map((c) => <th key={c.key} className="px-4 py-3.5 font-extrabold">{c.header}</th>)}
            {onRowClick && <th className="w-8 px-3 py-3.5" />}
          </tr>
        </thead>
        <tbody>
          {loading ? Array.from({ length: 6 }, (_, i) => (
            <tr key={i} className="border-t border-line/40">
              {selectable && <td />}
              {columns.map((c) => <td key={c.key} className={`px-4 ${py}`}><Skeleton className="h-4 w-24" /></td>)}
              {onRowClick && <td />}
            </tr>
          )) : rows.map((r) => (
            <tr key={rowKey(r)} onClick={onRowClick ? () => onRowClick(r) : undefined}
              className={`group border-t border-line/40 transition even:bg-sunk/25 hover:bg-accent/10 ${onRowClick ? 'cursor-pointer' : ''}`}>
              {selectable && <td className="px-4" onClick={(e) => e.stopPropagation()}><input type="checkbox" checked={selected?.has(rowKey(r)) || false} onChange={() => toggle(rowKey(r))} aria-label="Select row" /></td>}
              {columns.map((c) => <td key={c.key} className={cellCls(c)}>{cell(c, r)}</td>)}
              {onRowClick && <td className="px-3 text-muted transition group-hover:translate-x-0.5 group-hover:text-accent"><ChevronRight size={16} /></td>}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );

  if (bare) return body;
  return (
    <div className="overflow-hidden rounded-3xl border border-line/70 bg-surface shadow-[0_12px_28px_-16px_rgba(0,0,0,0.2)]">
      {body}
      {view && <Pagination view={view} />}
    </div>
  );
}

/** Small titled table (subforms, nested rows). */
export function SubTable({ title, columns, rows }) {
  return (
    <div className="overflow-hidden rounded-xl border border-line/70 bg-canvas/50">
      <div className="flex items-center justify-between border-b border-line/60 bg-sunk/55 px-3.5 py-2">
        <span className="text-xs font-bold text-ink">{title}</span>
        <span className="rounded-full bg-surface px-2 py-0.5 font-mono text-[10px] font-semibold text-muted">{rows?.length || 0}</span>
      </div>
      {!rows?.length ? <p className="px-3.5 py-3 text-xs text-muted">No rows recorded.</p>
        : <DataTable bare compact rows={rows} rowKey={(r) => JSON.stringify(r)} columns={columns} />}
    </div>
  );
}

/* ───────────────────────── detail screens ───────────────────────── */

export function DetailHeader({ onBack, backLabel = 'All extractions', nav, avatar, title, badge, meta, actions, footer }) {
  const iconBtn = 'grid h-8 w-8 place-items-center rounded-lg border border-line bg-surface text-muted transition hover:border-accent hover:text-ink disabled:opacity-40';
  return (
    <div className="overflow-hidden rounded-2xl border border-line/80 bg-surface/90 shadow-sm backdrop-blur-md">
      <div className="flex items-center justify-between gap-3 border-b border-line/60 bg-sunk/40 px-5 py-2.5">
        <Button variant="outline" size="sm" icon={ArrowLeft} onClick={onBack}>{backLabel}</Button>
        {nav && (
          <div className="flex items-center gap-2 text-xs text-muted">
            <span className="font-mono">{nav.index >= 0 ? `${nav.index + 1} of ${nav.total}` : ''}</span>
            <button className={iconBtn} disabled={!nav.prev} onClick={() => nav.go(nav.prev)} aria-label="Previous record" title="Previous (←)"><ChevronLeft size={15} /></button>
            <button className={iconBtn} disabled={!nav.next} onClick={() => nav.go(nav.next)} aria-label="Next record" title="Next (→)"><ChevronRight size={15} /></button>
          </div>
        )}
      </div>
      <div className="space-y-4 p-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex min-w-0 items-start gap-4">
            {avatar}
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2"><h2 className="text-xl font-bold tracking-tight text-ink">{title}</h2>{badge}</div>
              <div className="mt-1.5 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted">{meta}</div>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">{actions}</div>
        </div>
        {footer}
      </div>
    </div>
  );
}

export const ExternalLinkChip = ({ href, children, primary }) => (
  <a href={href} target="_blank" rel="noreferrer"
    className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-[11px] font-semibold ${primary ? 'border-ok/30 bg-ok/10 text-ok hover:bg-ok/20' : 'border-line bg-canvas/70 text-ink hover:border-accent'}`}>{children}</a>
);

export function SectionCard({ id, icon: Icon, title, children }) {
  return (
    <section id={id} className="scroll-mt-4 space-y-3.5 rounded-2xl border border-line/75 bg-surface/85 p-5 shadow-sm backdrop-blur-sm">
      <div className="flex items-center gap-2.5 border-b border-line/50 pb-2.5">
        <span className="grid h-7 w-7 place-items-center rounded-lg bg-accent/12 text-accent"><Icon size={15} /></span>
        <h3 className="text-sm font-bold tracking-tight text-ink">{title}</h3>
      </div>
      {children}
    </section>
  );
}

export function Field({ label, value, wide }) {
  const box = `rounded-xl border border-line/60 bg-canvas/55 px-3.5 py-2.5 ${wide ? 'sm:col-span-full' : ''}`;
  if (Array.isArray(value)) {
    return (
      <div className={box}>
        <p className="text-[11px] font-medium text-muted">{label}</p>
        {value.length ? <div className="mt-1.5 flex flex-wrap gap-1.5">{value.map((v, i) => <Chip key={i} tone="accent">{v}</Chip>)}</div> : <p className="mt-0.5 text-[13px] font-semibold text-muted">—</p>}
      </div>
    );
  }
  const v = String(value ?? '').trim();
  return (
    <div className={box}>
      <p className="text-[11px] font-medium text-muted">{label}</p>
      <div className="mt-0.5 break-words text-[13px] font-semibold text-ink">
        {!v ? <span className="text-muted">—</span> : /^(yes|no)$/i.test(v) ? <YesNoPill value={v} /> : <span className={wide ? 'whitespace-pre-wrap font-medium leading-relaxed' : ''}>{v}</span>}
      </div>
    </div>
  );
}

export const FieldGrid = ({ cols = 3, children }) => (
  <div className={`grid gap-2.5 ${cols === 4 ? 'sm:grid-cols-4' : 'sm:grid-cols-3'}`}>{children}</div>
);

/** Titled output block with copy button (markdown / raw text). */
export function OutputBlock({ title, badge, status, text, sourceInfo, icon: Icon, emptyText, notify, maxH = 'max-h-96' }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => { await copyToClipboard(text); setCopied(true); notify?.(`Copied ${title}`); setTimeout(() => setCopied(false), 1400); };
  return (
    <section className="rounded-2xl border border-line/75 bg-surface/85 p-4 shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line/50 pb-3">
        <div className="flex items-center gap-2.5">
          {Icon && <span className="grid h-8 w-8 place-items-center rounded-xl bg-accent/12 text-accent"><Icon size={16} /></span>}
          <div>
            <div className="flex flex-wrap items-center gap-2"><h3 className="text-sm font-bold text-ink">{title}</h3>{badge && <Chip tone="violet">{badge}</Chip>}</div>
            {sourceInfo && <p className="mt-0.5 max-w-md truncate font-mono text-[10.5px] text-muted">{sourceInfo}</p>}
          </div>
        </div>
        <div className="flex items-center gap-2">
          {status && <StatusPill status={status} />}
          {text && <Button variant="ghost" size="sm" icon={copied ? Check : Copy} onClick={copy}>{copied ? 'Copied' : 'Copy'}</Button>}
        </div>
      </div>
      <div className="mt-3">
        {text ? <pre className={`${maxH} overflow-auto whitespace-pre-wrap rounded-xl border border-line/60 bg-canvas/70 p-3.5 font-mono text-xs leading-relaxed text-ink`}>{text}</pre>
          : <p className="rounded-xl border border-dashed border-line/60 bg-canvas/40 px-4 py-6 text-center text-xs text-muted">{emptyText || 'No extracted output.'}</p>}
      </div>
    </section>
  );
}