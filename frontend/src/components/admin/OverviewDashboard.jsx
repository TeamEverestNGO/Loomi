import { useMemo } from 'react';
import { AlertTriangle, ArrowRight } from 'lucide-react';
import { ago, compact, duration, n } from './adminHelpers';
import { DataTable, ErrorLine, Panel, Shell, Spinner, sqlRows, useLoader } from './studioKit';
import ZohoBentoDashboard from '../zoho/ZohoBentoDashboard';

async function loadOverview() {
  const [[t], records, models, errors, slow] = await Promise.all([
    sqlRows(`SELECT
      (SELECT count(*) FROM users) AS users,
      (SELECT count(*) FROM extractions) AS extractions,
      (SELECT coalesce(sum(total_tokens),0) FROM extractions) AS tokens,
      (SELECT round(CAST(avg(took_seconds) AS numeric),1) FROM extractions) AS avg_s,
      (SELECT count(*) FROM api_keys WHERE is_active = 1) AS keys,
      (SELECT count(*) FROM error_logs) AS errors`),
    sqlRows(`SELECT id, filename, model, method, CASE WHEN api_key_id IS NOT NULL THEN 'api' ELSE 'web' END AS source, 'done' AS status, total_tokens, took_seconds, created_at FROM extractions ORDER BY id DESC LIMIT 500`),
    sqlRows(`SELECT model, count(*) AS runs, coalesce(sum(total_tokens),0) AS tokens, round(CAST(avg(took_seconds) AS numeric),1) AS avg_s FROM extractions GROUP BY model ORDER BY runs DESC`),
    sqlRows(`SELECT id, source, status_code, error_message, created_at FROM error_logs ORDER BY id DESC LIMIT 5`),
    sqlRows(`SELECT id, filename, model, took_seconds, created_at FROM extractions WHERE took_seconds IS NOT NULL ORDER BY took_seconds DESC LIMIT 5`),
  ]);
  return { t, records, models, errors, slow };
}

export default function OverviewDashboard({ live, onNavigate }) {
  const { data, error, loading, reload } = useLoader(loadOverview, live);
  const now = Date.now();

  const bentoProps = useMemo(() => {
    if (!data) return null;
    const recs = data.records || [];
    const okCount = recs.filter((r) => ['done', 'completed', 'ok', 'synced'].includes(String(r.status || '').toLowerCase())).length;
    const successRate = recs.length ? Math.round((okCount / recs.length) * 100) : 100;
    return {
      records: recs,
      totalCount: Number(data.t?.extractions || recs.length),
      successRate,
      issuesCount: Number(data.t?.errors || 0),
      totalLabel: 'Total extractions',
      subtitle: 'Supabase · production',
      okStatuses: ['done', 'completed', 'ok', 'synced'],
      badStatuses: ['error', 'failed'],
      chips: [
        { label: 'Users', value: n(data.t?.users || 0) },
        { label: 'Tokens', value: compact(data.t?.tokens || 0) },
        { label: 'Avg time', value: data.t?.avg_s == null ? '—' : duration(data.t.avg_s) },
        { label: 'API keys', value: n(data.t?.keys || 0) },
      ],
      treemapTitle: 'Breakdown & status',
      treemapTabs: [
        {
          label: 'Status',
          getValue: (r) => r.status || 'done',
          toneOf: (v) => {
            const s = String(v).toLowerCase();
            if (s === 'done' || s === 'completed' || s === 'ok') return 'ok';
            if (s === 'error' || s === 'failed') return 'bad';
            return 'warn';
          },
        },
        { label: 'Model', getValue: (r) => r.model || 'chandra', toneOf: () => 'info' },
        {
          label: 'Source',
          getValue: (r) => r.source || 'web',
          toneOf: (v) => (String(v).toLowerCase() === 'api' ? 'info' : 'ok'),
        },
      ],
      groupTitle: 'Usage by',
      dims: [
        { label: 'Model', getValue: (r) => r.model || 'chandra' },
        { label: 'Source', getValue: (r) => r.source || 'web' },
        { label: 'Method', getValue: (r) => r.method || 'auto' },
      ],
      onShowList: () => onNavigate('table:extractions'),
    };
  }, [data, onNavigate]);

  return (
    <Shell title="Overview" subtitle="Last 14 days · production" loading={loading} onReload={reload}>
      <ErrorLine>{error}</ErrorLine>
      {!data || !bentoProps ? <Spinner /> : (
        <div className="space-y-5 p-5">
          <ZohoBentoDashboard {...bentoProps} />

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