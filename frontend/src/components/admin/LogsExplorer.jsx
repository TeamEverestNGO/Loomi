import { useMemo, useState } from 'react';
import { AlertTriangle, Check, Copy, Search, X } from 'lucide-react';
import { copyToClipboard } from '../../lib/clipboard';
import { duration, longDate, n, parseDate } from './adminHelpers';
import { BarChart, Empty, ErrorLine, Shell, Spinner, fetchRows, useLoader } from './studioKit';

const RANGES = { '1h': 36e5, '24h': 864e5, '7d': 6048e5, all: Infinity };
const LEVELS = ['all', 'error', 'warn', 'info'];
const TONE = {
  error: 'bg-[#ef4444]/15 text-[#dc2626] dark:text-[#fca5a5]',
  warn: 'bg-[#eab308]/15 text-[#fde047]',
  info: 'bg-[#d97736]/10 text-[#d97736]',
};

function normalise(extractions, errors) {
  const ex = extractions.map((r) => {
    const slow = Number(r.took_seconds) >= 60;
    return {
      key: `x${r.id}`, ts: r.created_at, level: slow ? 'warn' : 'info', source: 'extraction', status: 200,
      user: r._username || r.username || r.user_id,
      message: `${r.model || 'model'} · ${r.filename || 'untitled'} · ${duration(r.took_seconds)} · ${n(r.total_tokens)} tokens${slow ? ' · slow' : ''}`,
      raw: r,
    };
  });
  const er = errors.map((r) => ({
    key: `e${r.id}`, ts: r.created_at, level: 'error', source: r.source || 'backend', status: r.status_code || 500,
    user: r._username || r.username || r.user_id, message: r.error_message || 'Unknown error', raw: r,
  }));
  return [...ex, ...er].sort((a, b) => (parseDate(b.ts)?.getTime() || 0) - (parseDate(a.ts)?.getTime() || 0));
}

export default function LogsExplorer({ live }) {
  const { data, error, loading, reload } = useLoader(async () => {
    const [x, e] = await Promise.all([fetchRows('extractions', { limit: 500 }), fetchRows('error_logs', { limit: 500 })]);
    return normalise(x.rows, e.rows);
  }, live);

  const [q, setQ] = useState('');
  const [level, setLevel] = useState('all');
  const [source, setSource] = useState('all');
  const [range, setRange] = useState('24h');
  const [open, setOpen] = useState(null);
  const [copied, setCopied] = useState(false);

  const events = data || [];
  const sources = useMemo(() => ['all', ...new Set(events.map((e) => e.source))], [events]);
  const filtered = useMemo(() => {
    const cutoff = Date.now() - RANGES[range];
    const s = q.trim().toLowerCase();
    return events.filter((e) => {
      const t = parseDate(e.ts)?.getTime() || 0;
      if (t < cutoff) return false;
      if (level !== 'all' && e.level !== level) return false;
      if (source !== 'all' && e.source !== source) return false;
      return !s || `${e.message} ${e.user} ${e.source} ${e.status}`.toLowerCase().includes(s);
    });
  }, [events, q, level, source, range]);

  const buckets = useMemo(() => {
    const COUNT = 36;
    const times = filtered.map((e) => parseDate(e.ts)?.getTime() || 0).filter(Boolean);
    const end = Date.now();
    const start = Number.isFinite(RANGES[range]) ? end - RANGES[range] : Math.min(end - 36e5, ...(times.length ? times : [end]));
    const size = (end - start) / COUNT;
    const out = Array.from({ length: COUNT }, (_, i) => ({ label: new Date(start + i * size).toLocaleString(), a: 0, b: 0 }));
    filtered.forEach((e) => {
      const i = Math.min(COUNT - 1, Math.floor(((parseDate(e.ts)?.getTime() || 0) - start) / size));
      if (i >= 0) { out[i].a += 1; if (e.level === 'error') out[i].b += 1; }
    });
    return out;
  }, [filtered, range]);

  const chip = (active) => `h-7 rounded-md border px-2.5 text-[11px] font-medium capitalize transition ${active ? 'border-[#d97736]/40 bg-[#d97736]/10 text-[#d97736]' : 'border-[#d4d4d8] dark:border-[#2e2e2e] bg-white dark:bg-[#1f1f1f] text-[#a1a1aa] dark:text-[#52525b] dark:text-[#a1a1aa] hover:text-[#18181b] dark:hover:text-white'}`;

  return (
    <Shell title="Logs" subtitle={`${n(filtered.length)} of ${n(events.length)} events`} loading={loading} onReload={reload}>
      <div className="flex h-full min-h-0">
        <div className="flex min-w-0 flex-1 flex-col">
          <div className="flex flex-wrap items-center gap-2 border-b border-[#e4e4e7] dark:border-[#262626] bg-[#f8f9fa] dark:bg-[#171717] px-5 py-2.5">
            <div className="relative min-w-[200px] max-w-sm flex-1">
              <Search size={13} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-[#71717a] dark:text-[#737373]" />
              <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search message, user, status" className="h-7 w-full rounded-md border border-[#d4d4d8] dark:border-[#2e2e2e] bg-white dark:bg-[#121212] pl-8 pr-2 font-mono text-xs text-[#18181b] dark:text-[#ededed] placeholder:text-[#a1a1aa] dark:text-[#52525b] focus:border-[#d97736] focus:outline-none" />
            </div>
            <div className="flex gap-1">{LEVELS.map((l) => <button key={l} onClick={() => setLevel(l)} className={chip(level === l)}>{l}</button>)}</div>
            <select value={source} onChange={(e) => setSource(e.target.value)} className="h-7 rounded-md border border-[#d4d4d8] dark:border-[#2e2e2e] bg-white dark:bg-[#1f1f1f] px-2 text-[11px] text-[#3f3f46] dark:text-[#d4d4d8]">
              {sources.map((s) => <option key={s} value={s}>{s === 'all' ? 'All sources' : s}</option>)}
            </select>
            <div className="ml-auto flex gap-1">{Object.keys(RANGES).map((r) => <button key={r} onClick={() => setRange(r)} className={chip(range === r)}>{r === 'all' ? 'All time' : `Last ${r}`}</button>)}</div>
          </div>
          <ErrorLine>{error}</ErrorLine>
          <div className="border-b border-[#e4e4e7] dark:border-[#262626]"><BarChart data={buckets} height={84} /></div>

          <div className="min-h-0 flex-1 overflow-auto">
            {!data ? <Spinner /> : !filtered.length ? <Empty>No events match these filters. Try a wider time range.</Empty> : (
              <table className="w-full border-collapse text-left font-mono text-[12px]">
                <tbody>
                  {filtered.slice(0, 500).map((e) => (
                    <tr key={e.key} onClick={() => { setOpen(e); setCopied(false); }} className={`cursor-pointer border-b border-[#f0f0f2] dark:border-[#202020] hover:bg-[#f8f9fa] dark:hover:bg-[#1a1a1a] ${open?.key === e.key ? 'bg-[#d97736]/10' : ''}`}>
                      <td className="w-44 whitespace-nowrap px-4 py-1.5 text-[#71717a] dark:text-[#8f8f8f]">{longDate(e.ts)}</td>
                      <td className="w-16 px-2 py-1.5"><span className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${TONE[e.level]}`}>{e.level}</span></td>
                      <td className="w-28 px-2 py-1.5 text-[#a1a1aa] dark:text-[#52525b] dark:text-[#a1a1aa]">{e.source}</td>
                      <td className="w-12 px-2 py-1.5 text-[#71717a] dark:text-[#737373]">{e.status}</td>
                      <td className="max-w-0 truncate px-2 py-1.5 text-[#3f3f46] dark:text-[#d4d4d8]" title={e.message}>{e.message}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </div>

        {open && (
          <aside className="flex w-96 flex-none flex-col border-l border-[#e4e4e7] dark:border-[#262626] bg-[#f8f9fa] dark:bg-[#171717]">
            <div className="flex items-center justify-between border-b border-[#e4e4e7] dark:border-[#262626] px-4 py-3">
              <span className="flex items-center gap-2 font-mono text-xs font-semibold text-[#18181b] dark:text-white">
                {open.level === 'error' && <AlertTriangle size={14} className="text-[#ef4444]" />}Event {open.key}
              </span>
              <span className="flex items-center gap-1">
                <button onClick={async () => { await copyToClipboard(JSON.stringify(open.raw, null, 2)); setCopied(true); }} className="inline-flex items-center gap-1 rounded px-1.5 py-1 text-[11px] text-[#a1a1aa] dark:text-[#52525b] dark:text-[#a1a1aa] hover:bg-[#e4e4e7] dark:bg-[#262626] hover:text-[#18181b] dark:hover:text-white">{copied ? <Check size={12} /> : <Copy size={12} />}{copied ? 'Copied' : 'Copy JSON'}</button>
                <button onClick={() => setOpen(null)} aria-label="Close" className="rounded p-1 text-[#71717a] dark:text-[#737373] hover:bg-[#e4e4e7] dark:bg-[#262626] hover:text-[#18181b] dark:hover:text-white"><X size={14} /></button>
              </span>
            </div>
            <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-4 text-xs">
              <p className={`whitespace-pre-wrap rounded border p-2.5 font-mono ${open.level === 'error' ? 'border-[#ef4444]/30 bg-[#ef4444]/10 text-[#dc2626] dark:text-[#fca5a5]' : 'border-[#e4e4e7] dark:border-[#262626] bg-white dark:bg-[#121212] text-[#3f3f46] dark:text-[#d4d4d8]'}`}>{open.message}</p>
              <pre className="overflow-x-auto rounded border border-[#e4e4e7] dark:border-[#262626] bg-white dark:bg-[#121212] p-3 font-mono text-[11px] leading-relaxed text-[#a1a1aa] dark:text-[#52525b] dark:text-[#a1a1aa]">{JSON.stringify(open.raw, (k, v) => (k === 'text' && typeof v === 'string' && v.length > 400 ? `${v.slice(0, 400)}…` : v), 2)}</pre>
            </div>
          </aside>
        )}
      </div>
    </Shell>
  );
}