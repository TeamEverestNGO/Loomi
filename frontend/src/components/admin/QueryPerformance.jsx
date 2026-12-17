import { useMemo } from 'react';
import { compact, duration, n, shortDate } from './adminHelpers';
import { DataTable, Empty, ErrorLine, Panel, Shell, Spinner, Stat, sqlRows, useLoader } from './studioKit';

const pct = (sorted, p) => (sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length))] : null);

async function load() {
  const [slow, models, recent] = await Promise.all([
    sqlRows(`SELECT id, filename, model, method, total_tokens, took_seconds, created_at FROM extractions WHERE took_seconds IS NOT NULL ORDER BY took_seconds DESC LIMIT 20`),
    sqlRows(`SELECT model, count(*) AS runs, round(CAST(avg(took_seconds) AS numeric),1) AS avg_s, round(CAST(max(took_seconds) AS numeric),1) AS max_s, round(CAST(avg(total_tokens) AS numeric)) AS avg_tokens, round(CAST(sum(total_tokens)/nullif(sum(took_seconds),0) AS numeric),1) AS tps FROM extractions WHERE took_seconds IS NOT NULL GROUP BY model ORDER BY avg_s DESC`),
    sqlRows(`SELECT took_seconds FROM extractions WHERE took_seconds IS NOT NULL ORDER BY id DESC LIMIT 500`),
  ]);
  return { slow, models, durations: recent.map((r) => Number(r.took_seconds)).sort((a, b) => a - b) };
}

export default function QueryPerformance({ live, history }) {
  const { data, error, loading, reload } = useLoader(load, live);
  const maxSlow = Math.max(1, ...(data?.slow || []).map((r) => Number(r.took_seconds) || 0));
  const editorRuns = useMemo(() => [...(history || [])].sort((a, b) => b.took_ms - a.took_ms).slice(0, 20), [history]);
  const maxMs = Math.max(1, ...editorRuns.map((r) => r.took_ms));

  return (
    <Shell title="Query performance" subtitle="Slowest requests and SQL editor queries" loading={loading} onReload={reload}>
      <ErrorLine>{error}</ErrorLine>
      {!data ? <Spinner /> : (
        <div className="space-y-4 p-5">
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            <Stat label="Median (p50)" value={data.durations.length ? duration(pct(data.durations, 50)) : '—'} hint={`last ${n(data.durations.length)} requests`} />
            <Stat label="p95" value={data.durations.length ? duration(pct(data.durations, 95)) : '—'} />
            <Stat label="Slowest" value={data.durations.length ? duration(data.durations[data.durations.length - 1]) : '—'} danger />
            <Stat label="Over 60s" value={n(data.durations.filter((d) => d >= 60).length)} />
          </div>

          <Panel title="By model">
            <DataTable
              mono
              rows={data.models}
              rowKey={(m, i) => m.model || i}
              empty={<Empty>No timed extractions yet.</Empty>}
              columns={[
                { key: 'model', label: 'Model', className: 'text-[#18181b] dark:text-[#ededed]', render: (m) => m.model || '—' },
                { key: 'runs', label: 'Runs', right: true, render: (m) => n(m.runs) },
                { key: 'avg_s', label: 'Avg', right: true, render: (m) => duration(m.avg_s) },
                { key: 'max_s', label: 'Max', right: true, className: 'text-[#fde047]', render: (m) => duration(m.max_s) },
                { key: 'avg_tokens', label: 'Avg tokens', right: true, render: (m) => compact(m.avg_tokens) },
                { key: 'tps', label: 'Tokens/sec', right: true, render: (m) => m.tps ?? '—' },
              ]}
            />
          </Panel>

          <Panel title="Slowest extractions">
            <DataTable
              rows={data.slow}
              empty={<Empty>No timed extractions yet.</Empty>}
              columns={[
                { key: 'file', label: 'File', className: 'max-w-[280px] truncate text-[#18181b] dark:text-[#ededed]', render: (r) => r.filename || `#${r.id}` },
                { key: 'model', label: 'Model', className: 'font-mono text-[#71717a] dark:text-[#a1a1aa]' },
                { key: 'method', label: 'Method', className: 'font-mono text-[#71717a] dark:text-[#a1a1aa]' },
                { key: 'total_tokens', label: 'Tokens', right: true, className: 'font-mono', render: (r) => n(r.total_tokens) },
                {
                  key: 'duration',
                  label: 'Duration',
                  className: 'w-56',
                  render: (r) => (
                    <span className="flex items-center gap-2"><span className="h-1.5 flex-1 overflow-hidden rounded-full bg-[#e4e4e7] dark:bg-[#262626]"><span className="block h-full rounded-full bg-[#eab308]" style={{ width: `${(Number(r.took_seconds) / maxSlow) * 100}%` }} /></span><span className="w-14 text-right font-mono font-semibold text-[#fde047]">{duration(r.took_seconds)}</span></span>
                  ),
                },
                { key: 'created_at', label: 'When', className: 'whitespace-nowrap text-[#71717a] dark:text-[#8f8f8f]', render: (r) => shortDate(r.created_at) },
              ]}
            />
          </Panel>

          <Panel title="Slowest SQL editor queries" right={<span className="text-[11px] text-[#71717a] dark:text-[#737373]">this session</span>}>
            <DataTable
              rows={editorRuns}
              rowKey={(_, i) => i}
              empty={<Empty>Run a query in the SQL editor and its timing shows up here.</Empty>}
              columns={[
                { key: 'sql', label: 'Query', className: 'max-w-[420px] truncate font-mono text-[#3f3f46] dark:text-[#d4d4d8]', render: (r) => <span title={r.sql}>{r.sql.replace(/\s+/g, ' ')}</span> },
                { key: 'res', label: 'Result', render: (r) => <span className={r.ok ? 'text-[#d97736]' : 'text-[#dc2626] dark:text-[#fca5a5]'}>{r.ok ? `${n(r.count)} ${r.kind === 'rows' ? 'rows' : 'changed'}` : 'Error'}</span> },
                {
                  key: 'took_ms',
                  label: 'Time',
                  className: 'w-56',
                  render: (r) => (
                    <span className="flex items-center gap-2"><span className="h-1.5 flex-1 overflow-hidden rounded-full bg-[#e4e4e7] dark:bg-[#262626]"><span className="block h-full rounded-full bg-[#60a5fa]" style={{ width: `${(r.took_ms / maxMs) * 100}%` }} /></span><span className="w-16 text-right font-mono">{r.took_ms} ms</span></span>
                  ),
                },
                { key: 'at', label: 'Ran at', className: 'whitespace-nowrap text-[#71717a] dark:text-[#8f8f8f]', render: (r) => new Date(r.at).toLocaleTimeString() },
              ]}
            />
          </Panel>
        </div>
      )}
    </Shell>
  );
}