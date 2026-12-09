import { useState } from 'react';
import { AlertTriangle, Bot, CheckCircle2, Clock, Sparkles } from 'lucide-react';
import { Button } from '../ui/kit';
import { useExtractionData, useListView } from './useExtractionData';
import { HeroSummary } from './ExtractionKit';
import {
  BarList, Card, DailyChart, DataTable, DetailHeader, EmptyState, ErrorBanner, KpiCard, KpiGrid, LinkAll,
  ListToolbar, OutputBlock, Page, RecordList, RecordRow, StatusBreakdown, StatusPill, countBy, downloadCsv, fmtDate,
} from './ExtractionKit';

const SORTS = {
  newest: { label: 'Recently updated', fn: (a, b) => String(b.updated_at || '').localeCompare(String(a.updated_at || '')) },
  name: { label: 'Title A–Z', fn: (a, b) => String(a.title || '~').localeCompare(String(b.title || '~')) },
};
const FILTERS = {
  completed: (r) => r.status === 'completed' || r.status === 'synced' || r.status === 'done',
  in_progress: (r) => ['queued', 'running', 'processing', 'in_progress', 'pending'].includes(r.status),
  error: (r) => r.status === 'error',
};

export default function CustomPipelinePanel({ pipeline, tab = 'dashboard', setTab, notify }) {
  const base = `/api/pipelines/${encodeURIComponent(pipeline.slug)}`;
  const { data, loading, error, reload } = useExtractionData(`${base}/records`);
  const [syncing, setSyncing] = useState(false);
  const [selectedId, setSelectedId] = useState(null);

  const records = data?.records || [];
  const stats = data?.stats || { total: 0, completed: 0, in_progress: 0, error: 0, success_rate: 0 };
  const selected = records.find((r) => r.zoho_record_id === selectedId) || null;
  const view = useListView(records, { searchKeys: ['title', 'display_id', 'zoho_record_id'], filterFns: FILTERS, sorts: SORTS, defaultSort: 'newest' });

  const handleSync = async () => {
    setSyncing(true);
    try {
      const res = await fetch(`${base}/sync`, { method: 'POST' });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.detail || `Sync failed (${res.status})`);
      notify?.(`Checked ${body.checked} Zoho record(s) · queued ${body.queued_count} new`);
      await reload(true);
    } catch (e) { notify?.(e.message || 'Sync failed', 'error'); } finally { setSyncing(false); }
  };
  const syncBtn = <Button size="sm" icon={Sparkles} loading={syncing} onClick={handleSync}>Sync New Records</Button>;
  const open = (id) => { setSelectedId(id); setTab?.('extractions'); };
  const showList = (f) => { view.setFilter(f); setSelectedId(null); setTab?.('extractions'); };
  const letter = pipeline.kind === 'agent' ? 'A' : 'S';
  const emptyState = (
    <EmptyState letter={letter} title="No records extracted yet"
      text={`Click “Sync New Records” or trigger the webhook (POST /api/zoho/pipeline/${pipeline.slug}) to fill ${pipeline.storage_table}.`} action={syncBtn} />
  );

  /* ── detail ── */
  if (tab === 'extractions' && selected) {
    return (
      <Page>
        <DetailHeader onBack={() => setSelectedId(null)}
          title={selected.title || selected.display_id} badge={<StatusPill status={selected.status} />}
          meta={<span className="font-mono">ID {selected.display_id} · Zoho {selected.zoho_record_id}</span>} />
        {Object.entries(selected.results || {}).map(([label, obj]) => (
          <OutputBlock key={label} title={label} status={obj.status} text={obj.markdown} notify={notify} emptyText="(No output)" />
        ))}
      </Page>
    );
  }

  /* ── extractions list ── */
  if (tab === 'extractions') {
    return (
      <Page>
        <ListToolbar view={view} placeholder="Search title or ID…" extra={syncBtn}
          onExport={() => downloadCsv(`${pipeline.slug}_extractions.csv`, ['zoho_record_id', 'display_id', 'title', 'status', 'updated_at'], view.all)}
          filters={[
            { id: 'all', label: 'All', count: stats.total },
            { id: 'completed', label: 'Completed', count: stats.completed },
            { id: 'in_progress', label: 'In progress', count: stats.in_progress },
            { id: 'error', label: 'Failed', count: stats.error },
          ]} />
        <ErrorBanner>{error}</ErrorBanner>
        <DataTable rows={view.rows} rowKey={(r) => r.zoho_record_id} loading={loading && !data} view={view} onRowClick={(r) => open(r.zoho_record_id)}
          empty={records.length ? <p className="px-4 py-10 text-center text-xs text-muted">No records match your filter or search.</p> : emptyState}
          columns={[
            { key: 'title', header: 'Record', primary: true },
            { key: 'display_id', header: 'ID', mono: true, render: (r) => r.display_id || r.zoho_record_id },
            { key: 'status', header: 'Status', render: (r) => <StatusPill status={r.status} /> },
            { key: 'updated_at', header: 'Updated', muted: true, render: (r) => fmtDate(r.updated_at) },
          ]} />
      </Page>
    );
  }

  /* ── dashboard ── */
  if (!loading && !records.length) return <Page>{emptyState}</Page>;
  const attention = records.filter(FILTERS.error).slice(0, 5);
  return (
    <Page>
      <ErrorBanner>{error}</ErrorBanner>
      <Card pad={false}>
        <div className="flex flex-wrap items-center justify-between gap-3 p-4">
          <div>
            <p className="text-xs font-bold text-ink">{pipeline.description || 'Dynamic Zoho extraction pipeline'}</p>
            <p className="mt-0.5 font-mono text-[11px] text-muted">Table: {pipeline.storage_table} · Webhook: POST /api/zoho/pipeline/{pipeline.slug}</p>
          </div>
          {syncBtn}
        </div>
      </Card>
      <HeroSummary title={`${pipeline.name} overview`} rate={stats.success_rate}
        subtitle={`${stats.total} records extracted`}
        stats={[{ label: 'completed', value: stats.completed, tone: 'ok' }, { label: 'in progress', value: stats.in_progress, tone: 'marker' }, { label: 'failed', value: stats.error, tone: 'danger' }]} />
      <KpiGrid>
        <KpiCard label="Total triggered" value={stats.total} icon={Bot} hint="Via Zoho" tone="violet" onClick={() => showList('all')} />
        <KpiCard label="Completed" value={stats.completed} icon={CheckCircle2} tone="ok" progress={stats.success_rate || 0} hint={`${stats.success_rate || 0}% success rate`} onClick={() => showList('completed')} />
        <KpiCard label="In progress" value={stats.in_progress} icon={Clock} tone="marker" hint="Queued or extracting" onClick={() => showList('in_progress')} />
        <KpiCard label="Failed" value={stats.error} icon={AlertTriangle} tone="danger" hint="Open a row to inspect" onClick={() => showList('error')} />
      </KpiGrid>
      <div className="grid gap-5 lg:grid-cols-3">
        <Card title="Extractions per day" hint="Last 14 days · red = failed" className="lg:col-span-2"><DailyChart items={records} /></Card>
        <Card title="Pipeline" hint="Where every record is right now">
          <StatusBreakdown onSelect={showList} rows={[
            { key: 'completed', label: 'Completed', count: stats.completed, tone: 'ok' },
            { key: 'in_progress', label: 'In progress', count: stats.in_progress, tone: 'marker' },
            { key: 'error', label: 'Failed', count: stats.error, tone: 'danger' },
          ]} />
        </Card>
      </div>
      <div className="grid gap-5 lg:grid-cols-2">
        <Card title="Needs attention" hint="Failed records">
          <RecordList empty={<p className="py-6 text-center text-xs font-medium text-ok">Everything extracted cleanly.</p>}>
            {attention.map((r) => <RecordRow key={r.zoho_record_id} title={r.title || r.display_id} subtitle="Failed — open to inspect" subtitleTone="danger" status={r.status} onClick={() => open(r.zoho_record_id)} />)}
          </RecordList>
        </Card>
        <Card title="Recent activity" right={<LinkAll onClick={() => showList('all')} />}>
          <RecordList>
            {records.slice(0, 5).map((r) => <RecordRow key={r.zoho_record_id} title={r.title || r.display_id} subtitle={fmtDate(r.updated_at)} status={r.status} onClick={() => open(r.zoho_record_id)} />)}
          </RecordList>
        </Card>
      </div>
    </Page>
  );
}