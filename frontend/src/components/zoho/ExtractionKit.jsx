/**
 * ExtractionKit — the ONE set of building blocks for every Zoho extraction screen
 * (Skills, Agents, custom pipelines). If you need a table, status, KPI, chart,
 * filter bar or empty state: use it from here so every screen looks and behaves the same.
 */
import { isValidElement, useMemo, useRef, useState } from 'react';
import { ArtifactDoc } from '../chat/MarkdownBody';
import {
  AlertTriangle, ArrowLeft, ArrowRight, Check, CheckCircle2, ChevronLeft, ChevronRight, Clock, Copy,
  Download, FileText, Loader2, Search, X,
} from 'lucide-react';
import { Button } from '../ui/kit';
import AstronautLoader from '../brand/AstronautLoader';
import { copyToClipboard } from '../../lib/clipboard';

const FOCUS = 'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent';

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
  extracting: { label: 'Extracting…', short: 'Extracting', tone: 'marker', icon: Loader2, spin: true },
  in_progress: { label: 'In progress', tone: 'marker', icon: Loader2, spin: true },
  queued: { label: 'Queued', tone: 'muted', icon: Clock },
  pending: { label: 'Pending', tone: 'muted', icon: Clock },
  skipped: { label: 'No file', tone: 'muted', icon: FileText },
  error: { label: 'Failed', tone: 'danger', icon: AlertTriangle },
  failed: { label: 'Failed', tone: 'danger', icon: AlertTriangle },
};

export function StatusPill({ status, quiet = false }) {
  if (isValidElement(status)) return status;
  const m = STATUS[status] || { label: status || 'Unknown', tone: 'muted', icon: Clock };
  const Icon = m.icon;
  if (quiet) {
    return (
      <span title={m.label} className={`inline-flex items-center gap-1.5 whitespace-nowrap text-xs font-medium ${TONES[m.tone].text}`}>
        {m.spin ? <Icon size={12} className="animate-spin motion-reduce:animate-none" /> : <span className={`h-1.5 w-1.5 rounded-full ${TONES[m.tone].bar}`} />}
        {m.short || m.label}
      </span>
    );
  }
  return (
    <span className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg border px-2.5 py-1 text-[11px] font-bold ${TONES[m.tone].pill}`}>
      {m.spin ? <Icon size={12} className="animate-spin motion-reduce:animate-none" /> : <span className={`h-1.5 w-1.5 rounded-full ${TONES[m.tone].bar}`} />}
      {m.label}
    </span>
  );
}

export function Chip({ tone = 'muted', children }) {
  return <span className={`inline-flex items-center whitespace-nowrap rounded-md border px-1.5 py-0.5 text-[10.5px] font-semibold ${TONES[tone].pill}`}>{children}</span>;
}

export function YesNoPill({ value, quiet = false }) {
  const v = String(value || '').trim();
  if (!v) return <span className="text-muted">—</span>;
  const low = v.toLowerCase();
  const tone = low === 'yes' ? 'ok' : low === 'no' ? 'danger' : 'marker';
  if (quiet) {
    return (
      <span className={`inline-flex items-center gap-1.5 text-xs font-medium ${TONES[tone].text}`}>
        <span className={`h-1.5 w-1.5 rounded-full ${TONES[tone].bar}`} />{v}
      </span>
    );
  }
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
/**
 * columns: string keys, or [header, (row) => value] pairs.
 * Adds a UTF-8 BOM so Excel shows Tamil/Hindi names correctly, and neutralises
 * cells that start with = + @ (spreadsheet formula injection).
 */
export function downloadCsv(filename, columns, rows) {
  if (!rows.length) return;
  const safe = (v) => {
    const s = String(v ?? '');
    return /^[=+@]|^-(?!\d)/.test(s) ? `'${s}` : s;
  };
  const esc = (v) => `"${safe(v).replace(/"/g, '""')}"`;
  const cols = columns.map((c) => (Array.isArray(c) ? c : [c, (r) => r[c]]));
  const csv = [cols.map(([h]) => esc(h)).join(','), ...rows.map((r) => cols.map(([, fn]) => esc(fn(r))).join(','))].join('\r\n');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob(['\uFEFF', csv], { type: 'text/csv;charset=utf-8' }));
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

/* ───────────────────────── layout ───────────────────────── */

export const Page = ({ children, className = '' }) => (
  <div className={`mx-auto w-full max-w-7xl animate-[fadeIn_.25s_ease-out] space-y-6 p-4 motion-reduce:animate-none sm:px-8 sm:py-7 ${className}`}>{children}</div>
);

export function Card({ id, title, hint, subtitle, right, children, className = '', pad = true }) {
  hint = hint ?? subtitle;
  return (
    <section id={id} className={`overflow-hidden rounded-2xl border border-line/80 bg-surface/80 backdrop-blur-md ${className}`}>
      {(title || right) && (
        <header className="flex items-center justify-between gap-3 border-b border-line/60 px-5 py-3.5">
          <div className="min-w-0">
            <h3 className="text-[13px] font-semibold text-ink">{title}</h3>
            {hint && <p className="mt-0.5 text-[11.5px] text-muted">{hint}</p>}
          </div>
          {right}
        </header>
      )}
      <div className={pad ? 'p-5' : ''}>{children}</div>
    </section>
  );
}

export const Skeleton = ({ className = '' }) => <div aria-hidden="true" className={`animate-pulse rounded bg-sunk motion-reduce:animate-none ${className}`} />;

export const ErrorBanner = ({ children }) =>
  children ? (
    <div role="alert" className="flex items-start gap-2 rounded-2xl border border-danger/40 bg-danger/10 p-3.5 text-xs text-danger">
      <AlertTriangle size={14} className="mt-0.5 flex-none" /><span className="min-w-0 break-words">{children}</span>
    </div>
  ) : null;

export function EmptyState({ title, text, action }) {
  return (
    <div className="pb-12 pt-6 text-center">
      <AstronautLoader size="lg" className="mx-auto mb-5" />
      <p className="text-sm font-bold text-ink">{title}</p>
      {text && <p className="mx-auto mt-1 max-w-sm text-xs text-muted">{text}</p>}
      {action && <div className="mt-4 flex justify-center">{action}</div>}
    </div>
  );
}

/** Tabs with roving focus: ← / → / Home / End move between tabs. */
/** Underline tabs with roving focus: ← / → / Home / End move between tabs. */
export function TabBar({ tabs, value, onChange }) {
  const refs = useRef([]);
  const onKeyDown = (e, i) => {
    const last = tabs.length - 1;
    const next = e.key === 'ArrowRight' ? (i === last ? 0 : i + 1) : e.key === 'ArrowLeft' ? (i === 0 ? last : i - 1) : e.key === 'Home' ? 0 : e.key === 'End' ? last : null;
    if (next === null) return;
    e.preventDefault();
    onChange(tabs[next].id);
    refs.current[next]?.focus();
  };
  return (
    <div role="tablist" className="flex max-w-full gap-6 overflow-x-auto">
      {tabs.map(({ id, label, icon: Icon, count }, i) => (
        <button
          key={id} ref={(el) => { refs.current[i] = el; }} role="tab" aria-selected={value === id} tabIndex={value === id ? 0 : -1}
          onClick={() => onChange(id)} onKeyDown={(e) => onKeyDown(e, i)}
          className={`-mb-px inline-flex items-center gap-2 whitespace-nowrap border-b-2 pb-3 pt-1 text-[13px] font-semibold transition ${FOCUS} ${value === id ? 'border-accent text-ink' : 'border-transparent text-muted hover:text-ink'}`}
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

export const KpiGrid = ({ children }) => <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">{children}</div>;

export function KpiCard({ label, value, hint, icon: Icon, tone = 'accent', progress, onClick }) {
  const t = TONES[tone];
  const Tag = onClick ? 'button' : 'div';
  const shown = typeof value === 'number' ? value.toLocaleString() : value;
  return (
    <Tag
      {...(onClick ? { type: 'button', onClick, 'aria-label': `${label}: ${shown}. Show list` } : {})}
      className={`group relative flex flex-col rounded-2xl border border-line bg-surface p-4 text-left transition ${FOCUS} ${onClick ? 'hover:border-accent/50 hover:shadow-md' : ''}`}
    >
      <div className="flex items-center gap-2.5">
        {Icon && <span className={`grid h-8 w-8 flex-none place-items-center rounded-lg ${t.icon}`}><Icon size={16} /></span>}
        <p className="truncate text-xs font-medium text-muted">{label}</p>
        {onClick && <ArrowRight size={13} className="ml-auto text-muted opacity-0 transition group-hover:opacity-100" />}
      </div>
      <p className="mt-3 font-mono text-3xl font-semibold tabular-nums text-ink">{shown}</p>
      {progress != null && (
        <div className="mt-3 h-1 overflow-hidden rounded-full bg-sunk" role="progressbar" aria-valuenow={Math.round(progress)} aria-valuemin={0} aria-valuemax={100}>
          <div className={`h-full rounded-full transition-all duration-700 ${t.bar}`} style={{ width: `${Math.min(100, progress)}%` }} />
        </div>
      )}
      {hint && <p className="mt-2 text-[11.5px] text-muted">{hint}</p>}
    </Tag>
  );
}

export function BarRow({ label, value, max, tone = 'accent', onClick }) {
  const Tag = onClick ? 'button' : 'div';
  return (
    <Tag {...(onClick ? { type: 'button', onClick } : {})} className={`block w-full text-left ${onClick ? `rounded-lg transition hover:bg-sunk/50 ${FOCUS}` : ''}`}>
      <div className="flex items-center justify-between gap-3 text-xs">
        <span className="min-w-0 truncate font-medium text-ink" title={label}>{label}</span>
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
/** Overview banner: big success rate + one segmented bar showing the whole outcome split. */
export function HeroSummary({ title, subtitle, rate = 0, stats = [], action }) {
  const total = stats.reduce((a, x) => a + (x.value || 0), 0);
  return (
    <section className="rounded-2xl border border-line bg-surface p-5 sm:p-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="min-w-0">
          <h2 className="text-lg font-semibold tracking-tight text-ink">{title}</h2>
          <p className="mt-0.5 text-sm text-muted">{subtitle}</p>
        </div>
        <div className="flex items-end gap-5">
          <div className="text-right">
            <p className="font-mono text-4xl font-semibold leading-none tabular-nums text-ink">{rate || 0}<span className="text-2xl text-muted">%</span></p>
            <p className="mt-1 text-[11px] font-medium text-muted">success rate</p>
          </div>
          {action}
        </div>
      </div>
      <div className="mt-5 flex h-2.5 gap-0.5 overflow-hidden rounded-full bg-sunk" role="img" aria-label={stats.map((x) => `${x.value} ${x.label}`).join(', ')}>
        {stats.filter((x) => x.value).map((x) => <div key={x.label} className={`${TONES[x.tone].bar} transition-all duration-700`} style={{ width: `${(x.value / Math.max(1, total)) * 100}%` }} />)}
      </div>
      <div className="mt-3 flex flex-wrap gap-x-6 gap-y-1.5 text-xs">
        {stats.map((x) => (
          <span key={x.label} className="inline-flex items-center gap-2 text-muted">
            <span className={`h-2 w-2 rounded-full ${TONES[x.tone].bar}`} />
            <span className="font-mono text-sm font-semibold text-ink">{x.value}</span>{x.label}
          </span>
        ))}
      </div>
    </section>
  );
}

/** Last-N-days bar chart. Red segment = failed. */
export function DailyChart({ items, getDate = (r) => r.created_at || r.updated_at, isError = (r) => r.status === 'error' || r.status === 'failed', days = 14 }) {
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
  const total = series.reduce((a, s) => a + s.total, 0);
  const label = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' });
  return (
    <>
      <p className="sr-only">{total} extractions in the last {days} days.</p>
      <div className="flex h-36 items-end gap-1 sm:gap-1.5" role="img" aria-label={`Extractions per day, last ${days} days`}>
        {series.map((s) => (
          <div key={s.key} className="group relative flex h-full flex-1 items-end" title={`${label.format(new Date(`${s.key}T00:00:00Z`))}: ${s.total} extraction${s.total === 1 ? '' : 's'}${s.failed ? `, ${s.failed} failed` : ''}`}>
            {s.total > 0 && <span className="pointer-events-none absolute -top-5 left-1/2 -translate-x-1/2 font-mono text-[10px] font-bold text-ink opacity-0 transition group-hover:opacity-100">{s.total}</span>}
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
      <div className="flex h-2.5 overflow-hidden rounded-full bg-sunk" aria-hidden="true">
        {rows.filter((r) => r.count).map((r) => <div key={r.key} className={`${TONES[r.tone].bar} transition-all duration-500`} style={{ width: `${(r.count / Math.max(1, total)) * 100}%` }} />)}
      </div>
      <ul className="mt-3 space-y-0.5">
        {rows.map((r) => (
          <li key={r.key}>
            <button type="button" onClick={() => onSelect?.(r.key)} disabled={!r.count} className={`flex w-full items-center justify-between rounded-lg px-2 py-1.5 text-xs transition hover:bg-sunk/60 disabled:cursor-default disabled:opacity-60 disabled:hover:bg-transparent ${FOCUS}`}>
              <span className="inline-flex items-center gap-2 font-medium text-ink"><span className={`h-2.5 w-2.5 rounded-full ${TONES[r.tone].bar}`} />{r.label}</span>
              <span className="font-mono font-semibold tabular-nums text-muted">{r.count}{total > 0 && r.count > 0 ? <span className="ml-1.5 text-[10px] opacity-70">{Math.round((r.count / total) * 100)}%</span> : null}</span>
            </button>
          </li>
        ))}
      </ul>
    </>
  );
}

export function Avatar({ name, fallback, tone = 'accent', size = 'sm' }) {
  const sz = size === 'lg' ? 'h-14 w-14 rounded-2xl text-lg' : size === 'md' ? 'h-10 w-10 rounded-xl text-sm' : 'h-7 w-7 rounded-lg text-[11px]';
  return <span aria-hidden="true" className={`grid flex-none place-items-center font-bold ${sz} ${TONES[tone].icon}`}>{initials(name, fallback)}</span>;
}

/** Row used by "Recent activity" and "Needs attention" lists. */
export function RecordRow({ title, subtitle, subtitleTone, status, avatarTone, onClick, action }) {
  return (
    <li className="flex items-center justify-between gap-3 py-2.5">
      <button type="button" onClick={onClick} className={`flex min-w-0 items-center gap-2.5 rounded-lg text-left transition hover:opacity-80 ${FOCUS}`}>
        <Avatar name={title} tone={avatarTone} />
        <span className="min-w-0">
          <span className="block truncate text-xs font-semibold text-ink">{title}</span>
          <span className={`block truncate text-[10.5px] ${subtitleTone ? `font-mono ${TONES[subtitleTone].text}` : 'text-muted'}`} title={typeof subtitle === 'string' ? subtitle : undefined}>{subtitle}</span>
        </span>
      </button>
      {action || (status && <StatusPill status={status} />)}
    </li>
  );
}
export const RecordList = ({ children, empty }) =>
  (Array.isArray(children) ? children.length : children) ? <ul className="divide-y divide-line/50">{children}</ul> : empty;

export const LinkAll = ({ onClick, children = 'All extractions' }) => (
  <button type="button" onClick={onClick} className={`inline-flex items-center gap-1 rounded-md text-[11px] font-semibold text-accent hover:underline ${FOCUS}`}>{children} <ArrowRight size={11} /></button>
);

/* ───────────────────────── list toolbar ───────────────────────── */

/** Segmented control. */
export function FilterChips({ options, value, onChange }) {
  return (
    <div className="inline-flex max-w-full gap-0.5 overflow-x-auto rounded-xl bg-sunk p-0.5" role="group" aria-label="Filter by status">
      {options.map(({ id, label, count }) => (
        <button key={id} type="button" aria-pressed={value === id} onClick={() => onChange(id)}
          className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-[10px] px-3 py-1.5 text-xs font-semibold transition ${FOCUS} ${value === id ? 'bg-surface text-ink shadow-sm' : 'text-muted hover:text-ink'}`}>
          {label}{count != null && <span className={`font-mono text-[10.5px] ${value === id ? 'text-accent' : 'opacity-70'}`}>{count}</span>}
        </button>
      ))}
    </div>
  );
}

export function SearchInput({ value, onChange, placeholder = 'Search…' }) {
  return (
    <div className="relative w-full sm:w-64">
      <Search size={14} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted" />
      <input type="search" value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} aria-label={placeholder}
        onKeyDown={(e) => { if (e.key === 'Escape' && value) { e.stopPropagation(); onChange(''); } }}
        className="h-9 w-full rounded-xl border border-line bg-surface/90 pl-8 pr-8 text-xs text-ink transition placeholder:text-muted focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/20 [&::-webkit-search-cancel-button]:hidden" />
      {value && <button type="button" onClick={() => onChange('')} aria-label="Clear search" className="absolute right-2.5 top-1/2 -translate-y-1/2 text-muted hover:text-ink"><X size={13} /></button>}
    </div>
  );
}

export function SortSelect({ value, onChange, sorts }) {
  return (
    <select value={value} onChange={(e) => onChange(e.target.value)} aria-label="Sort by"
      className="h-9 rounded-xl border border-line bg-surface/90 px-2.5 text-xs font-medium text-ink focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/20">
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
    <div role="status" className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-accent/35 bg-accent/10 px-4 py-2.5 text-xs">
      <span className="font-semibold text-ink">{count} selected</span>
      <span className="flex items-center gap-2">{children}<button type="button" onClick={onClear} className={`rounded-md px-2 font-semibold text-muted hover:text-ink ${FOCUS}`}>Clear</button></span>
    </div>
  );
}

/* ───────────────────────── THE table ───────────────────────── */

export function Pagination({ view }) {
  if (!view.total) return null;
  const btn = `grid h-7 w-7 place-items-center rounded-lg border border-line bg-surface hover:border-accent disabled:opacity-40 ${FOCUS}`;
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line/60 bg-sunk/30 px-4 py-2.5 text-[11px] text-muted">
      <span aria-live="polite">Showing <strong className="text-ink">{view.from}–{view.to}</strong> of {view.total}{view.total !== view.sourceTotal ? ` (filtered from ${view.sourceTotal})` : ''}</span>
      <span className="flex items-center gap-2">
        <button type="button" className={btn} disabled={view.page === 0} onClick={() => view.setPage(view.page - 1)} aria-label="Previous page"><ChevronLeft size={14} /></button>
        <span>Page <strong className="text-ink">{view.page + 1}</strong> of {view.pages}</span>
        <button type="button" className={btn} disabled={view.page + 1 >= view.pages} onClick={() => view.setPage(view.page + 1)} aria-label="Next page"><ChevronRight size={14} /></button>
      </span>
    </div>
  );
}

/**
 * DataTable — use for EVERY table.
 *   columns: [{ key, header, render?(row), className?, mono?, muted?, bold? }]
 *   props:   rows, rowKey(row), onRowClick?, loading?, empty? (node), view? (useListView → pagination),
 *            selectable? + selected(Set) + onSelectedChange, compact?, bare? (no outer card)
 * Rows with onRowClick are keyboard reachable: Tab to a row, Enter or Space opens it.
 */
export function DataTable({ columns, rows, rowKey, onRowClick, loading, empty, view, selectable, selected, onSelectedChange, compact, bare }) {
  const py = compact ? 'py-2' : 'py-3';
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
  const rowKeyDown = (e, r) => {
    if (e.target !== e.currentTarget) return;
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onRowClick(r); }
  };

  if (!loading && rows.length === 0) {
    return empty || <p className="px-4 py-8 text-center text-xs text-muted">No rows.</p>;
  }
  const body = (
    <div className="overflow-x-auto">
      <table className="w-full text-left text-xs" aria-busy={loading || undefined}>
        <thead className="sticky top-0 border-b border-line bg-sunk/60 text-[11px] text-muted">
          <tr>
            {selectable && <th scope="col" className="w-10 px-4 py-3.5"><input type="checkbox" className="accent-accent" checked={!!allOn} onChange={toggleAll} aria-label="Select all rows on this page" /></th>}
            {columns.map((c) => <th scope="col" key={c.key} className="whitespace-nowrap px-4 py-3.5 font-semibold">{c.header}</th>)}
            {onRowClick && <th scope="col" className="w-8 px-3 py-3.5"><span className="sr-only">Open</span></th>}
          </tr>
        </thead>
        <tbody>
          {loading ? Array.from({ length: 6 }, (_, i) => (
            <tr key={i} className="border-t border-line/40" aria-hidden="true">
              {selectable && <td />}
              {columns.map((c) => <td key={c.key} className={`px-4 ${py}`}><Skeleton className="h-4 w-24" /></td>)}
              {onRowClick && <td />}
            </tr>
          )) : rows.map((r) => {
            const k = rowKey(r);
            const on = selectable && selected?.has(k);
            return (
              <tr key={k} onClick={onRowClick ? () => onRowClick(r) : undefined}
                {...(onRowClick ? { tabIndex: 0, onKeyDown: (e) => rowKeyDown(e, r) } : {})}
                aria-selected={on || undefined}
                className={`group border-t border-line/50 transition hover:bg-sunk/60 focus-visible:bg-accent/10 focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent ${on ? 'bg-accent/10' : ''} ${onRowClick ? 'cursor-pointer' : ''}`}>
                {selectable && <td className="px-4" onClick={(e) => e.stopPropagation()}><input type="checkbox" className="accent-accent" checked={on || false} onChange={() => toggle(k)} aria-label="Select row" /></td>}
                {columns.map((c) => <td key={c.key} className={cellCls(c)}>{cell(c, r)}</td>)}
                {onRowClick && <td className="px-3 text-muted transition group-hover:translate-x-0.5 group-hover:text-accent"><ChevronRight size={16} /></td>}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );

  if (bare) return body;
  return (
    <div className="overflow-hidden rounded-2xl border border-line/80 bg-surface/80 backdrop-blur-md">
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
      {!rows?.length ? <p className="px-3.5 py-3 text-xs italic text-muted">No rows recorded.</p>
        : <DataTable bare compact rows={rows} rowKey={(r) => JSON.stringify(r)} columns={columns} />}
    </div>
  );
}

/* ───────────────────────── detail screens ───────────────────────── */

export function DetailHeader({ onBack, backLabel = 'All extractions', nav, avatar, title, badge, meta, actions, footer }) {
  const iconBtn = `grid h-8 w-8 place-items-center rounded-lg border border-line bg-surface text-muted transition hover:border-accent hover:text-ink disabled:opacity-40 ${FOCUS}`;
  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-3">
        <button type="button" onClick={onBack} title="Back to list (Esc)" className={`inline-flex items-center gap-1.5 rounded-lg py-1 pr-2 text-xs font-semibold text-muted transition hover:text-ink ${FOCUS}`}>
          <ArrowLeft size={14} /> {backLabel}
        </button>
        {nav && (
          <div className="flex items-center gap-2 text-xs text-muted">
            <span className="font-mono" aria-live="polite">{nav.index >= 0 ? `${nav.index + 1} of ${nav.total}` : ''}</span>
            <button type="button" className={iconBtn} disabled={!nav.prev} onClick={() => nav.go(nav.prev)} aria-label="Previous record" title="Previous (←)"><ChevronLeft size={15} /></button>
            <button type="button" className={iconBtn} disabled={!nav.next} onClick={() => nav.go(nav.next)} aria-label="Next record" title="Next (→)"><ChevronRight size={15} /></button>
          </div>
        )}
      </div>
      <div className="rounded-2xl border border-line bg-surface p-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex min-w-0 items-start gap-4">
            {avatar}
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2.5"><h2 className="break-words text-2xl font-semibold tracking-tight text-ink">{title}</h2>{badge}</div>
              <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted">{meta}</div>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">{actions}</div>
        </div>
        {footer && <div className="mt-4 space-y-3 border-t border-line/60 pt-4">{footer}</div>}
      </div>
    </div>
  );
}

export const ExternalLinkChip = ({ href, children, primary }) => (
  <a href={href} target="_blank" rel="noreferrer"
    className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-[11px] font-semibold ${FOCUS} ${primary ? 'border-ok/30 bg-ok/10 text-ok hover:bg-ok/20' : 'border-line bg-canvas/70 text-ink hover:border-accent'}`}>{children}</a>
);

export function SectionCard({ id, icon: Icon, title, children }) {
  return (
    <section id={id} className="scroll-mt-4 rounded-2xl border border-line bg-surface">
      <div className="flex items-center gap-2.5 border-b border-line/60 px-5 py-3.5">
        <span className="grid h-7 w-7 place-items-center rounded-lg bg-accent/12 text-accent"><Icon size={15} /></span>
        <h3 className="text-[13px] font-semibold text-ink">{title}</h3>
      </div>
      <div className="space-y-4 p-5">{children}</div>
    </section>
  );
}

export function Field({ label, value, wide }) {
  const cls = wide ? 'sm:col-span-full' : '';
  if (Array.isArray(value)) {
    return (
      <div className={cls}>
        <p className="text-[11px] font-medium text-muted">{label}</p>
        {value.length ? <div className="mt-1.5 flex flex-wrap gap-1.5">{value.map((v, i) => <Chip key={i} tone="accent">{v}</Chip>)}</div> : <p className="mt-0.5 text-[13px] text-muted">—</p>}
      </div>
    );
  }
  const v = String(value ?? '').trim();
  return (
    <div className={cls}>
      <p className="text-[11px] font-medium text-muted">{label}</p>
      <div className="mt-1 break-words text-[13px] font-medium text-ink">
        {!v ? <span className="text-muted">—</span> : /^(yes|no)$/i.test(v) ? <YesNoPill value={v} /> : <span className={wide ? 'whitespace-pre-wrap leading-relaxed' : ''}>{v}</span>}
      </div>
    </div>
  );
}

export const FieldGrid = ({ cols = 3, children }) => (
  <div className={`grid gap-x-6 gap-y-4 sm:grid-cols-2 ${cols === 4 ? 'lg:grid-cols-4' : 'lg:grid-cols-3'}`}>{children}</div>
);

function formatReadableMarkdown(raw) {
  const lines = String(raw || '').split('\n');
  const out = [];
  let i = 0;
  while (i < lines.length) {
    const ln = lines[i].trim();
    if (ln.startsWith('|') && ln.endsWith('|')) {
      const block = [];
      while (i < lines.length && lines[i].trim().startsWith('|') && lines[i].trim().endsWith('|')) {
        block.push(lines[i].trim());
        i += 1;
      }
      const hasSep = block.length >= 2 && /^\|[\s:-]+(\|[\s:-]+)+\|$/.test(block[1]);
      if (!hasSep) {
        const cols = Math.max(1, block[0].split('|').length - 2);
        const headers = cols === 2 ? '| Field | Details |' : `| ${Array.from({ length: cols }, (_, k) => `Col ${k + 1}`).join(' | ')} |`;
        const sep = `| ${Array.from({ length: cols }, () => ':---').join(' | ')} |`;
        out.push(headers, sep, ...block);
      } else {
        out.push(...block);
      }
    } else {
      out.push(lines[i]);
      i += 1;
    }
  }
  return out.join('\n');
}

/** Titled output block with readable Markdown/table rendering + Raw JSON toggle and copy button. */
export function OutputBlock({ title, badge, status, text, rawJson, reason, sourceInfo, icon: Icon, emptyText, notify, maxH = 'max-h-96' }) {
  const [copied, setCopied] = useState(false);
  const [rawMode, setRawMode] = useState(false);
  const [wrap, setWrap] = useState(true);
  const rawText = rawJson && typeof rawJson === 'object' && Object.keys(rawJson).length
    ? JSON.stringify(rawJson, null, 2)
    : text;
  const copy = async () => {
    try {
      await copyToClipboard(rawMode ? rawText : text);
      setCopied(true);
      notify?.(`Copied ${title}`);
      setTimeout(() => setCopied(false), 1400);
    } catch {
      notify?.('Could not copy. Select the text and copy it manually.', 'error');
    }
  };
  const lines = rawText ? String(rawText).split('\n').length : 0;
  return (
    <section className="rounded-2xl border border-line/75 bg-surface/85 p-4 shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line/50 pb-3">
        <div className="flex items-center gap-2.5">
          {Icon && <span className="grid h-8 w-8 place-items-center rounded-xl bg-accent/12 text-accent"><Icon size={16} /></span>}
          <div>
            <div className="flex flex-wrap items-center gap-2"><h3 className="text-sm font-bold text-ink">{title}</h3>{badge && <Chip tone="violet">{badge}</Chip>}</div>
            {sourceInfo && <p className="mt-0.5 max-w-md truncate font-mono text-[10.5px] text-muted" title={sourceInfo}>{sourceInfo}</p>}
          </div>
        </div>
        <div className="flex items-center gap-2">
          {rawText && rawMode && <span className="hidden font-mono text-[10.5px] text-muted sm:inline">{lines} lines</span>}
          {status && <StatusPill status={status} />}
          {rawText && rawMode && <Button variant="ghost" size="sm" onClick={() => setWrap((w) => !w)}>{wrap ? 'No wrap' : 'Wrap'}</Button>}
          {(text || rawText) && <Button variant="ghost" size="sm" onClick={() => setRawMode((r) => !r)}>{rawMode ? 'Readable' : (rawJson && Object.keys(rawJson).length ? 'Raw JSON' : 'Raw')}</Button>}
          {(text || rawText) && <Button variant="ghost" size="sm" icon={copied ? Check : Copy} onClick={copy}>{copied ? 'Copied' : 'Copy'}</Button>}
        </div>
      </div>
      {reason && (
        <p className="mt-2.5 rounded-xl border border-line/60 bg-canvas/55 px-3 py-2 text-xs text-muted">
          <span className="font-semibold text-ink">Verification note:</span> {reason}
        </p>
      )}
      <div className="mt-3">
        {text || rawText ? (
          rawMode ? (
            <pre tabIndex={0} className={`${maxH} overflow-auto ${wrap ? 'whitespace-pre-wrap' : 'whitespace-pre'} rounded-xl border border-line/60 bg-canvas/70 p-3.5 font-mono text-xs leading-relaxed text-ink ${FOCUS}`}>{rawText}</pre>
          ) : (
            <div className={`${maxH} overflow-auto rounded-xl border border-line/60 bg-canvas/55 p-3.5 text-xs text-ink [&_.cx-tbl]:my-1 [&_.cx-tbl]:overflow-x-auto [&_table]:my-1 [&_table]:w-full [&_th]:whitespace-nowrap [&_th]:px-3.5 [&_th]:py-2.5 [&_th]:text-xs [&_td]:px-3.5 [&_td]:py-2.5 [&_td]:[overflow-wrap:break-word] [&_td.cx-nw]:whitespace-nowrap [&_td.cx-num]:whitespace-nowrap [&_td.cx-num]:tabular-nums [&_td:not(.cx-nw)]:min-w-[14rem]`}>
              <ArtifactDoc text={formatReadableMarkdown(text || rawText)} />
            </div>
          )
        ) : (
          <p className="rounded-xl border border-dashed border-line/60 bg-canvas/40 px-4 py-6 text-center text-xs text-muted">{emptyText || 'No extracted output.'}</p>
        )}
      </div>
    </section>
  );
}