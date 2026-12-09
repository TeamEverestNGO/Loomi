import { useMemo } from 'react';
import { compact, duration, n, shortDate } from './adminHelpers';
import { Empty, ErrorLine, Panel, Shell, Spinner, Stat, Td, Th, sqlRows, useLoader } from './studioKit';

const pct = (sorted, p) => (sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length))] : null);

async function load() {
  const [slow, models, recent] = await Promise.all([
    sqlRows(`SELECT id, filename, model, method, total_tokens, took_seconds, created_at FROM extractions WHERE took_seconds IS NOT NULL ORDER BY took_seconds DESC LIMIT 20`),
    sqlRows(`SELECT model, count(*) AS runs, round(avg(took_seconds),1) AS avg_s, round(max(took_seconds),1) AS max_s, round(avg(total_tokens)) AS avg_tokens, round(sum(total_tokens)/nullif(sum(took_seconds),0),1) AS tps FROM extractions WHERE took_seconds IS NOT NULL GROUP BY model ORDER BY avg_s DESC`),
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
            {!data.models.length ? <Empty>No timed extractions yet.</Empty> : (
              <table className="w-full text-left font-mono text-xs">
                <thead><tr><Th>Model</Th><Th right>Runs</Th><Th right>Avg</Th><Th right>Max</Th><Th right>Avg tokens</Th><Th right>Tokens/sec</Th></tr></thead>
                <tbody>{data.models.map((m) => (
                  <tr key={m.model}><Td className="text-[#18181b] dark:text-[#ededed]">{m.model || '—'}</Td><Td right>{n(m.runs)}</Td><Td right>{duration(m.avg_s)}</Td><Td right className="text-[#fde047]">{duration(m.max_s)}</Td><Td right>{compact(m.avg_tokens)}</Td><Td right>{m.tps ?? '—'}</Td></tr>
                ))}</tbody>
              </table>
            )}
          </Panel>

          <Panel title="Slowest extractions">
            {!data.slow.length ? <Empty>No timed extractions yet.</Empty> : (
              <table className="w-full text-left text-xs">
                <thead><tr><Th>File</Th><Th>Model</Th><Th>Method</Th><Th right>Tokens</Th><Th>Duration</Th><Th>When</Th></tr></thead>
                <tbody>{data.slow.map((r) => (
                  <tr key={r.id} className="hover:bg-[#f8f9fa] dark:hover:bg-[#1a1a1a]">
                    <Td className="max-w-[280px] truncate text-[#18181b] dark:text-[#ededed]" >{r.filename || `#${r.id}`}</Td>
                    <Td className="font-mono text-[#a1a1aa] dark:text-[#52525b] dark:text-[#a1a1aa]">{r.model}</Td>
                    <Td className="font-mono text-[#a1a1aa] dark:text-[#52525b] dark:text-[#a1a1aa]">{r.method}</Td>
                    <Td right className="font-mono">{n(r.total_tokens)}</Td>
                    <Td className="w-56">
                      <span className="flex items-center gap-2"><span className="h-1.5 flex-1 overflow-hidden rounded-full bg-[#e4e4e7] dark:bg-[#262626]"><span className="block h-full rounded-full bg-[#eab308]" style={{ width: `${(Number(r.took_seconds) / maxSlow) * 100}%` }} /></span><span className="w-14 text-right font-mono font-semibold text-[#fde047]">{duration(r.took_seconds)}</span></span>
                    </Td>
                    <Td className="whitespace-nowrap text-[#71717a] dark:text-[#8f8f8f]">{shortDate(r.created_at)}</Td>
                  </tr>
                ))}</tbody>
              </table>
            )}
          </Panel>

          <Panel title="Slowest SQL editor queries" right={<span className="text-[11px] text-[#71717a] dark:text-[#737373]">this session</span>}>
            {!editorRuns.length ? <Empty>Run a query in the SQL editor and its timing shows up here.</Empty> : (
              <table className="w-full text-left text-xs">
                <thead><tr><Th>Query</Th><Th>Result</Th><Th>Time</Th><Th>Ran at</Th></tr></thead>
                <tbody>{editorRuns.map((r, i) => (
                  <tr key={i} className="hover:bg-[#f8f9fa] dark:hover:bg-[#1a1a1a]">
                    <Td className="max-w-[420px] truncate font-mono text-[#3f3f46] dark:text-[#d4d4d8]"><span title={r.sql}>{r.sql.replace(/\s+/g, ' ')}</span></Td>
                    <Td className={r.ok ? 'text-[#d97736]' : 'text-[#dc2626] dark:text-[#fca5a5]'}>{r.ok ? `${n(r.count)} ${r.kind === 'rows' ? 'rows' : 'changed'}` : 'Error'}</Td>
                    <Td className="w-56"><span className="flex items-center gap-2"><span className="h-1.5 flex-1 overflow-hidden rounded-full bg-[#e4e4e7] dark:bg-[#262626]"><span className="block h-full rounded-full bg-[#60a5fa]" style={{ width: `${(r.took_ms / maxMs) * 100}%` }} /></span><span className="w-16 text-right font-mono">{r.took_ms} ms</span></span></Td>
                    <Td className="whitespace-nowrap text-[#71717a] dark:text-[#8f8f8f]">{new Date(r.at).toLocaleTimeString()}</Td>
                  </tr>
                ))}</tbody>
              </table>
            )}
          </Panel>
        </div>
      )}
    </Shell>
  );
}