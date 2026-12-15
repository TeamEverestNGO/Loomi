import { useMemo } from 'react';
import { AlertTriangle, ArrowRight } from 'lucide-react';
import { ago, compact, duration, n } from './adminHelpers';
import { BarChart, DataTable, ErrorLine, Panel, Shell, Spinner, Stat, dayList, sqlRows, useLoader } from './studioKit';

const DAYS = 14;

async function loadOverview() {
  const [[t], daily, errDaily, models, errors, slow] = await Promise.all([
    sqlRows(`SELECT
      (SELECT count(*) FROM users) AS users,
      (SELECT count(*) FROM extractions) AS extractions,
      (SELECT coalesce(sum(total_tokens),0) FROM extractions) AS tokens,
      (SELECT round(avg(took_seconds),1) FROM extractions) AS avg_s,
      (SELECT count(*) FROM api_keys WHERE is_active = 1) AS keys,
      (SELECT count(*) FROM error_logs) AS errors`),
    sqlRows(`SELECT date(created_at) AS d, count(*) AS c, coalesce(sum(total_tokens),0) AS t FROM extractions WHERE created_at >= date('now','-${DAYS - 1} days') GROUP BY d`),
    sqlRows(`SELECT date(created_at) AS d, count(*) AS c FROM error_logs WHERE created_at >= date('now','-${DAYS - 1} days') GROUP BY d`),
    sqlRows(`SELECT model, count(*) AS runs, coalesce(sum(total_tokens),0) AS tokens, round(avg(took_seconds),1) AS avg_s FROM extractions GROUP BY model ORDER BY runs DESC`),
    sqlRows(`SELECT id, source, status_code, error_message, created_at FROM error_logs ORDER BY id DESC LIMIT 5`),
    sqlRows(`SELECT id, filename, model, took_seconds, created_at FROM extractions WHERE took_seconds IS NOT NULL ORDER BY took_seconds DESC LIMIT 5`),
  ]);
  return { t, daily, errDaily, models, errors, slow };
}

export default function OverviewDashboard({ live, onNavigate }) {
  const { data, error, loading, reload } = useLoader(loadOverview, live);
  const now = Date.now();
  const series = useMemo(() => {
    if (!data) return { req: [], tok: [] };
    const byDay = Object.fromEntries(data.daily.map((r) => [r.d, r]));
    const errByDay = Object.fromEntries(data.errDaily.map((r) => [r.d, r.c]));
    const days = dayList(DAYS);
    return {
      req: days.map((d) => ({ label: d, a: byDay[d]?.c || 0, b: errByDay[d] || 0 })),
      tok: days.map((d) => ({ label: d, a: byDay[d]?.t || 0 })),
    };
  }, [data]);

  return (
    <Shell title="Overview" subtitle={`Last ${DAYS} days · production`} loading={loading} onReload={reload}>
      <ErrorLine>{error}</ErrorLine>
      {!data ? <Spinner /> : (
        <div className="space-y-4 p-5">
          <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
            <Stat label="Users" value={n(data.t.users)} onClick={() => onNavigate('table:users')} />
            <Stat label="Extractions" value={n(data.t.extractions)} onClick={() => onNavigate('table:extractions')} />
            <Stat label="Tokens used" value={compact(data.t.tokens)} hint={`${n(data.t.tokens)} total`} />
            <Stat label="Avg duration" value={data.t.avg_s == null ? '—' : duration(data.t.avg_s)} onClick={() => onNavigate('perf')} />
            <Stat label="Active API keys" value={n(data.t.keys)} onClick={() => onNavigate('keys')} />
            <Stat label="Errors" value={n(data.t.errors)} danger={data.t.errors > 0} onClick={() => onNavigate('logs')} />
          </div>

          <div className="grid gap-4 lg:grid-cols-2">
            <Panel title="Requests per day" right={<span className="flex items-center gap-1.5 text-[11px] text-[#71717a] dark:text-[#737373]"><i className="h-2 w-2 rounded-sm bg-[#ef4444]" />errors</span>}>
              <BarChart data={series.req} height={130} />
            </Panel>
            <Panel title="Tokens per day"><BarChart data={series.tok} height={130} colorA="#60a5fa" /></Panel>
          </div>

          <div className="grid gap-4 lg:grid-cols-3">
            <Panel title="Models" className="lg:col-span-1">
              <DataTable
                mono
                rows={data.models}
                rowKey={(m, i) => m.model || i}
                columns={[
                  { key: 'model', label: 'Model', className: 'text-[#18181b] dark:text-[#ededed]', render: (m) => m.model || '—' },
                  { key: 'runs', label: 'Runs', right: true, render: (m) => n(m.runs) },
                  { key: 'tokens', label: 'Tokens', right: true, render: (m) => compact(m.tokens) },
                  { key: 'avg_s', label: 'Avg', right: true, render: (m) => (m.avg_s == null ? '—' : duration(m.avg_s)) },
                ]}
              />
            </Panel>

            <Panel title="Slowest requests" right={<button onClick={() => onNavigate('perf')} className="inline-flex items-center gap-1 text-[11px] text-[#d97736] hover:underline">Query performance <ArrowRight size={11} /></button>}>
              <ul className="divide-y divide-[#202020]">
                {data.slow.map((r) => (
                  <li key={r.id} className="flex items-center justify-between gap-3 px-4 py-2 text-xs">
                    <span className="min-w-0"><span className="block truncate text-[#18181b] dark:text-[#ededed]">{r.filename || `#${r.id}`}</span><span className="font-mono text-[10px] text-[#71717a] dark:text-[#737373]">{r.model} · {ago(r.created_at, now)}</span></span>
                    <span className="font-mono font-semibold text-[#fde047]">{duration(r.took_seconds)}</span>
                  </li>
                ))}
                {!data.slow.length && <li className="px-4 py-8 text-center text-xs text-[#71717a] dark:text-[#737373]">No timed requests yet.</li>}
              </ul>
            </Panel>

            <Panel title="Recent errors" right={<button onClick={() => onNavigate('logs')} className="inline-flex items-center gap-1 text-[11px] text-[#d97736] hover:underline">Open logs <ArrowRight size={11} /></button>}>
              <ul className="divide-y divide-[#202020]">
                {data.errors.map((e) => (
                  <li key={e.id} className="flex gap-2 px-4 py-2 text-xs">
                    <AlertTriangle size={13} className="mt-0.5 flex-none text-[#ef4444]" />
                    <span className="min-w-0"><span className="block truncate text-[#dc2626] dark:text-[#fca5a5]">{e.error_message}</span><span className="font-mono text-[10px] text-[#71717a] dark:text-[#737373]">{e.source} · {e.status_code || 500} · {ago(e.created_at, now)}</span></span>
                  </li>
                ))}
                {!data.errors.length && <li className="px-4 py-8 text-center text-xs text-[#71717a] dark:text-[#737373]">No errors recorded.</li>}
              </ul>
            </Panel>
          </div>
        </div>
      )}
    </Shell>
  );
}