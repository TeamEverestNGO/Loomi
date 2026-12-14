import { useEffect, useState } from 'react';
import { AlertTriangle, Bot, CheckCircle2, Clock, Loader2, Sparkles } from 'lucide-react';
import { Button } from '../ui/kit';
import { useExtractionData, useListView } from './useExtractionData';
import { HeroSummary } from './ExtractionKit';
import {
  Avatar, Card, DailyChart, DetailHeader, EmptyState, ErrorBanner, KpiCard, KpiGrid, LinkAll,
  OutputBlock, Page, RecordList, RecordRow, Skeleton, StatusBreakdown, StatusPill, downloadCsv, fmtDate,
} from './ExtractionKit';
import ExtractionTable from './ExtractionTable';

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

  const selIdx = selected ? view.all.findIndex((r) => r.zoho_record_id === selected.zoho_record_id) : -1;
  const prevId = selIdx > 0 ? view.all[selIdx - 1].zoho_record_id : null;
  const nextId = selIdx >= 0 && selIdx < view.all.length - 1 ? view.all[selIdx + 1].zoho_record_id : null;

  // Esc = back to list, ← / → = previous / next record
  useEffect(() => {
    if (!selectedId || tab !== 'extractions') return undefined;
    const onKey = (e) => {
      if (e.metaKey || e.ctrlKey || e.altKey || ['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName)) return;
      if (e.key === 'Escape') setSelectedId(null);
      else if (e.key === 'ArrowLeft' && prevId) setSelectedId(prevId);
      else if (e.key === 'ArrowRight' && nextId) setSelectedId(nextId);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [selectedId, tab, prevId, nextId]);

  const handleSync = async () => {
    setSyncing(true);
    try {
      const res = await fetch(`${base}/sync`, { method: 'POST' });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.detail || `Sync failed (${res.status})`);
      notify?.(body.queued_count ? `Checked ${body.checked} Zoho record(s) · ${body.queued_count} new queued` : `Checked ${body.checked} Zoho record(s) · nothing new`);
      await reload(true);
    } catch (e) { notify?.(e.message || 'Sync failed', 'error'); } finally { setSyncing(false); }
  };
  const syncBtn = <Button size="sm" icon={Sparkles} loading={syncing} onClick={handleSync}>Sync new records</Button>;
  const open = (id) => { setSelectedId(id); setTab?.('extractions'); };
  const showList = (f) => { view.setFilter(f); setSelectedId(null); setTab?.('extractions'); };
  const letter = pipeline.kind === 'agent' ? 'A' : 'S';
  const emptyState = (
    <EmptyState letter={letter} title="No records extracted yet"
      text={`Sync to pull records from Zoho, or trigger the webhook (POST /api/zoho/pipeline/${pipeline.slug}). Results are saved to ${pipeline.storage_table}.`} action={syncBtn} />
  );

  /* ── detail ── */
  if (tab === 'extractions' && selected) {
    const results = Object.entries(selected.results || {});
    const failedSteps = results.filter(([, o]) => o?.status === 'error').length;
    const nav = selIdx >= 0 ? { index: selIdx, total: view.all.length, prev: prevId, next: nextId, go: setSelectedId } : null;
    return (
      <Page>
        <DetailHeader onBack={() => setSelectedId(null)} nav={nav}
          avatar={<Avatar name={selected.title} fallback={selected.display_id} size="md" tone={selected.status === 'error' ? 'danger' : 'accent'} />}
          title={selected.title || selected.display_id} badge={<StatusPill status={selected.status} />}
          meta={<><span className="font-mono">ID {selected.display_id || '—'}</span><span className="font-mono">Zoho {selected.zoho_record_id}</span><span className="inline-flex items-center gap-1"><Clock size={12} />Updated {fmtDate(selected.updated_at)}</span></>}
          footer={results.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5" aria-label="Subagent results">
              <span className="mr-1 text-[11px] font-semibold text-muted">{pipeline.kind === 'agent' ? 'Subagents' : 'Outputs'}</span>
              {results.map(([label, o]) => (
                <a key={label} href={`#out-${encodeURIComponent(label)}`} className="inline-flex items-center gap-1.5 rounded-lg border border-line bg-canvas/70 px-2 py-1 text-[11px] font-semibold text-ink transition hover:border-accent">
                  {label} <StatusPill status={o?.status} />
                </a>
              ))}
            </div>
          )} />
        {failedSteps > 0 && <ErrorBanner>{failedSteps} of {results.length} {failedSteps === 1 ? 'step' : 'steps'} failed. Open the failed output below to see what was returned.</ErrorBanner>}
        {results.length === 0 && (
          <p className="rounded-2xl border border-dashed border-line/70 px-4 py-10 text-center text-xs text-muted">
            {['queued', 'running', 'processing', 'in_progress', 'pending'].includes(selected.status) ? 'Still extracting. Results appear here as each step finishes.' : 'No output was saved for this record.'}
          </p>
        )}
        {results.map(([label, obj]) => (
          <div key={label} id={`out-${encodeURIComponent(label)}`} className="scroll-mt-4">
            <OutputBlock title={label} status={obj?.status} text={obj?.markdown} notify={notify} emptyText="(No output)" />
          </div>
        ))}
      </Page>
    );
  }

  /* ── extractions list ── */
  if (tab === 'extractions') {
    return (
      <ExtractionTable
        banner={
          stats.in_progress > 0 && (
            <div role="status" aria-live="polite" className="flex items-center gap-2.5 rounded-2xl border border-accent/30 bg-accent/10 px-4 py-3 text-xs font-bold text-ink">
              <Loader2 size={15} className="animate-spin text-accent motion-reduce:animate-none" />{stats.in_progress} record{stats.in_progress === 1 ? '' : 's'} still extracting. This list updates on its own.
            </div>
          )
        }
        view={view}
        placeholder="Search title or ID…"
        extra={syncBtn}
        onExport={() => downloadCsv(`${pipeline.slug}_extractions.csv`, ['zoho_record_id', 'display_id', 'title', 'status', 'updated_at'], view.all)}
        filters={[
          { id: 'all', label: 'All', count: stats.total },
          { id: 'completed', label: 'Completed', count: stats.completed },
          { id: 'in_progress', label: 'In progress', count: stats.in_progress },
          { id: 'error', label: 'Failed', count: stats.error },
        ]}
        error={error}
        rowKey={(r) => r.zoho_record_id}
        loading={loading && !data}
        onRowClick={(r) => open(r.zoho_record_id)}
        empty={records.length ? <p className="px-4 py-10 text-center text-xs text-muted">Nothing matches your search or filter. Clear the filter to see all {records.length} records.</p> : emptyState}
        columns={[
          { key: 'title', header: 'Record', primary: true },
          { key: 'display_id', header: 'ID', mono: true, render: (r) => r.display_id || r.zoho_record_id },
          { key: 'status', header: 'Status', render: (r) => <StatusPill status={r.status} /> },
          { key: 'updated_at', header: 'Updated', muted: true, render: (r) => fmtDate(r.updated_at) },
        ]}
      />
    );
  }

  /* ── dashboard ── */
  if (loading && !data) {
    return <Page><Skeleton className="h-16 rounded-3xl" /><Skeleton className="h-40 rounded-3xl" /><KpiGrid>{Array.from({ length: 4 }, (_, i) => <Skeleton key={i} className="h-28 rounded-3xl" />)}</KpiGrid><Skeleton className="h-52 rounded-3xl" /></Page>;
  }
  if (!records.length) return <Page><ErrorBanner>{error}</ErrorBanner>{emptyState}</Page>;
  const attention = records.filter(FILTERS.error).slice(0, 5);
  const failedCount = records.filter(FILTERS.error).length;
  return (
    <Page>
      <ErrorBanner>{error}</ErrorBanner>
      {failedCount > 0 && (
        <div role="status" className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-danger/30 bg-danger/10 px-4 py-3 text-xs">
          <span className="inline-flex items-center gap-2 font-bold text-ink"><AlertTriangle size={15} className="text-danger" />{failedCount} record{failedCount === 1 ? '' : 's'} failed to extract</span>
          <button type="button" onClick={() => showList('error')} className="font-bold text-accent hover:underline">Review failed</button>
        </div>
      )}
      <Card pad={false}>
        <div className="flex flex-wrap items-center justify-between gap-3 p-4">
          <div className="min-w-0">
            <p className="text-xs font-bold text-ink">{pipeline.description || 'Dynamic Zoho extraction pipeline'}</p>
            <p className="mt-0.5 break-all font-mono text-[11px] text-muted">Table: {pipeline.storage_table} · Webhook: POST /api/zoho/pipeline/{pipeline.slug}</p>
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
          <RecordList empty={<p className="flex items-center justify-center gap-2 py-6 text-xs font-medium text-ok"><CheckCircle2 size={15} />Everything extracted cleanly.</p>}>
            {attention.map((r) => <RecordRow key={r.zoho_record_id} title={r.title || r.display_id} subtitle="Failed. Open to inspect." subtitleTone="danger" status={r.status} avatarTone="danger" onClick={() => open(r.zoho_record_id)} />)}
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