import { useState } from 'react';
import { AlertTriangle, Bot, CheckCircle2, Clock, ExternalLink, GraduationCap, Landmark, Receipt, RotateCw, Sparkles, Trash2 } from 'lucide-react';
import { Button } from '../ui/kit';
import { useExtractionData, useListView } from './useExtractionData';
import { HeroSummary } from './ExtractionKit';
import {
  Avatar, BarList, Card, DailyChart, DetailHeader, EmptyState, ErrorBanner, ExternalLinkChip, KpiCard, KpiGrid,
  LinkAll, OutputBlock, Page, RecordList, RecordRow, StatusBreakdown, StatusPill, countBy, downloadCsv, fmtDate,
} from './ExtractionKit';
import ExtractionTable from './ExtractionTable';

const SORTS = {
  newest: { label: 'Recently updated', fn: (a, b) => String(b.updated_at || '').localeCompare(String(a.updated_at || '')) },
  name: { label: 'Scholar A–Z', fn: (a, b) => String(a.scholar_name || '~').localeCompare(String(b.scholar_name || '~')) },
};
const FILTERS = {
  completed: (r) => r.status === 'completed',
  in_progress: (r) => ['queued', 'running'].includes(r.status),
  error: (r) => ['error', 'partial'].includes(r.status),
};
const ZOHO_URL = (id) => `https://creatorapp.zoho.com/teameverest/iatc-scholarship/#Report:OCR_Active_Scholar_Fee_Request_Signup_Report?ID=${id}`;
const ZOHO_EXTRACTION_REPORT_URL = 'https://creatorapp.zoho.com/teameverest/iatc-scholarship/#Report:OCR_Extraction_From_Report';

function DocVerificationPill({ status }) {
  const s = String(status || '').trim();
  if (!s) return <span className="text-[11px] text-muted">—</span>;
  const isOk = /^Extracted |^AI Soft Copy Approved$/i.test(s);
  const isReject = /^Invalid Image$|^AI Soft Copy Rejected$/i.test(s);
  const isReview = /^Need to Review$|^AI Need Review$/i.test(s);
  const cls = isOk
    ? 'border-ok/30 bg-ok/10 text-ok'
    : isReject
      ? 'border-danger/30 bg-danger/10 text-danger'
      : isReview
        ? 'border-marker/40 bg-marker/15 text-ink'
        : 'border-line bg-canvas text-muted';
  return (
    <span className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[10.5px] font-semibold ${cls}`}>
      {s}
    </span>
  );
}

export default function FeeRequestAgentPanel({ tab = 'dashboard', setTab, notify }) {
  const { data, loading, error, reload } = useExtractionData('/api/fee-requests');
  const [syncing, setSyncing] = useState(false);
  const [rerunning, setRerunning] = useState(false);
  const [pushingZoho, setPushingZoho] = useState(false);
  const [selectedId, setSelectedId] = useState(null);

  const records = data?.records || [];
  const stats = data?.stats || { total: 0, completed: 0, partial: 0, running: 0, queued: 0, error: 0, in_progress: 0, success_rate: 0 };
  const issues = (stats.error || 0) + (stats.partial || 0);
  const selected = records.find((r) => r.zoho_record_id === selectedId) || null;
  const view = useListView(records, {
    searchKeys: ['scholar_id', 'scholar_name', 'zoho_record_id', 'college_name', 'course_name'],
    filterFns: FILTERS, sorts: SORTS, defaultSort: 'newest',
  });

  const call = async (url, method, okMsg, failMsg) => {
    const res = await fetch(url, { method });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(body.detail || `${failMsg} (${res.status})`);
    notify?.(typeof okMsg === 'function' ? okMsg(body) : okMsg);
    await reload(true);
  };
  const handleSync = async () => {
    setSyncing(true);
    try { await call('/api/fee-requests/sync', 'POST', (b) => `Checked ${b.checked} Zoho record(s) · queued ${b.queued_count} new`, 'Sync failed'); }
    catch (e) { notify?.(e.message, 'error'); } finally { setSyncing(false); }
  };
  const handleRerun = async (rid) => {
    setRerunning(true);
    try { await call(`/api/fee-requests/${encodeURIComponent(rid)}/rerun`, 'POST', `Re-running 3 subagents for ${rid}`, 'Rerun failed'); }
    catch (e) { notify?.(e.message, 'error'); } finally { setRerunning(false); }
  };
  const handlePushZoho = async (rid) => {
    setPushingZoho(true);
    try { await call(`/api/fee-requests/${encodeURIComponent(rid)}/push-zoho`, 'POST', `Pushed ${rid} to Zoho Creator`, 'Zoho push failed'); }
    catch (e) { notify?.(e.message, 'error'); } finally { setPushingZoho(false); }
  };
  const handleDelete = async (rid) => {
    try { await call(`/api/fee-requests/${encodeURIComponent(rid)}`, 'DELETE', `Deleted ${rid}`, 'Delete failed'); if (selectedId === rid) setSelectedId(null); }
    catch (e) { notify?.(e.message, 'error'); }
  };

  const syncBtn = null;
  const open = (id) => { setSelectedId(id); setTab?.('extractions'); };
  const showList = (f) => { view.setFilter(f); setSelectedId(null); setTab?.('extractions'); };
  const emptyState = <EmptyState letter="A" title="No fee requests extracted yet" text="Triggered automatically via Zoho Creator webhook when a new Fee Request record is submitted." />;

  /* ── detail ── */
  if (tab === 'extractions' && selected) {
    const s = selected;
    const idx = view.all.findIndex((x) => x.zoho_record_id === s.zoho_record_id);
    const nav = idx >= 0 ? {
      index: idx,
      total: view.all.length,
      prev: view.all[idx - 1]?.zoho_record_id ?? null,
      next: view.all[idx + 1]?.zoho_record_id ?? null,
      go: (id) => setSelectedId(id),
    } : null;
    return (
      <Page>
        <DetailHeader onBack={() => setSelectedId(null)} nav={nav}
          avatar={<Avatar name={s.scholar_name} fallback={s.scholar_id} tone="violet" size="md" />}
          title={s.scholar_name || s.scholar_id || s.zoho_record_id}
          badge={
            <div className="flex flex-wrap items-center gap-1.5">
              <StatusPill status={s.status} />
              {s.ai_softcopy_status && <DocVerificationPill status={s.ai_softcopy_status} />}
            </div>
          }
          meta={<span className="font-mono">Scholar ID <span className="text-ink">{s.scholar_id || '—'}</span> · Zoho {s.zoho_record_id}{s.course_name ? ` · ${s.course_name}` : ''}</span>}
          actions={<>
            <ExternalLinkChip href={ZOHO_EXTRACTION_REPORT_URL}>Extraction Report <ExternalLink size={11} /></ExternalLinkChip>
            <ExternalLinkChip href={ZOHO_URL(s.zoho_record_id)}>Zoho Report <ExternalLink size={11} /></ExternalLinkChip>
            {s.zoho_push_status === 'done' ? (
              <span className="inline-flex items-center gap-1 rounded-full border border-ok/30 bg-ok/10 px-2.5 py-1 text-[11px] font-semibold text-ok">
                <CheckCircle2 size={12} /> Synced to Zoho
              </span>
            ) : (
              <Button size="sm" icon={Sparkles} loading={pushingZoho} onClick={() => handlePushZoho(s.zoho_record_id)}>Push to Zoho</Button>
            )}
            <Button variant="outline" size="sm" icon={RotateCw} loading={rerunning} onClick={() => handleRerun(s.zoho_record_id)}>Re-run Agents</Button>
            <Button variant="danger" size="sm" icon={Trash2} onClick={() => handleDelete(s.zoho_record_id)}>Delete</Button>
          </>}
          footer={(s.error_message || s.zoho_push_error) && <ErrorBanner>{[s.error_message, s.zoho_push_error].filter(Boolean).join(' · ')}</ErrorBanner>} />
        <OutputBlock icon={Receipt} title="Original Paid Bill / Online Bill" badge={s.bill_doc_status || 'Subagent · Bill Receipt'} status={s.bill_status} text={s.bill_markdown} sourceInfo={`${s.bill_files?.length || 0} file(s)`} notify={notify}
          emptyText={s.bill_status === 'skipped' ? 'No attachment in Zoho for this subagent.' : ['running', 'queued'].includes(s.bill_status) ? 'Subagent is extracting…' : undefined} />
        <OutputBlock icon={Landmark} title="Soft Copy Bank Passbook" badge={s.bank_doc_status || 'Subagent · Bank Passbook'} status={s.bank_status} text={s.bank_markdown} sourceInfo={s.bank_link} notify={notify}
          emptyText={s.bank_status === 'skipped' ? 'No attachment in Zoho for this subagent.' : ['running', 'queued'].includes(s.bank_status) ? 'Subagent is extracting…' : undefined} />
        <OutputBlock icon={GraduationCap} title="Bonafide Certificate" badge={s.bonafide_doc_status || 'Subagent · Bonafide'} status={s.bonafide_status} text={s.bonafide_markdown} sourceInfo={s.bonafide_file} notify={notify}
          emptyText={s.bonafide_status === 'skipped' ? 'No attachment in Zoho for this subagent.' : ['running', 'queued'].includes(s.bonafide_status) ? 'Subagent is extracting…' : undefined} />
      </Page>
    );
  }

  /* ── extractions list ── */
  if (tab === 'extractions') {
    return (
      <ExtractionTable
        view={view}
        placeholder="Search Scholar ID, Name, Course…"
        extra={syncBtn}
        onExport={() => downloadCsv('fee_request_extractions.csv', ['zoho_record_id', 'scholar_id', 'scholar_name', 'course_name', 'college_name', 'bill_doc_status', 'bank_doc_status', 'bonafide_doc_status', 'ai_softcopy_status', 'zoho_push_status', 'status', 'updated_at'], view.all)}
        filters={[
          { id: 'all', label: 'All', count: stats.total },
          { id: 'completed', label: 'Completed', count: stats.completed },
          { id: 'in_progress', label: 'Running', count: stats.in_progress },
          { id: 'error', label: 'Issues', count: issues },
        ]}
        error={error}
        rowKey={(r) => r.zoho_record_id}
        loading={loading && !data}
        onRowClick={(r) => open(r.zoho_record_id)}
        empty={records.length ? <p className="px-4 py-10 text-center text-xs text-muted">No fee requests match your filter or search.</p> : emptyState}
        columns={[
          { key: 'scholar_name', header: 'Scholar', primary: true },
          { key: 'scholar_id', header: 'Scholar ID', mono: true, render: (r) => r.scholar_id || r.zoho_record_id },
          { key: 'course', header: 'Course / Sem', muted: true, render: (r) => [r.course_name, r.fees_sem].filter(Boolean).join(' · ') || '—' },
          { key: 'bill_status', header: 'Bill Receipt', render: (r) => r.bill_doc_status ? <DocVerificationPill status={r.bill_doc_status} /> : <StatusPill status={r.bill_status} /> },
          { key: 'bank_status', header: 'Bank Passbook', render: (r) => r.bank_doc_status ? <DocVerificationPill status={r.bank_doc_status} /> : <StatusPill status={r.bank_status} /> },
          { key: 'bonafide_status', header: 'Bonafide', render: (r) => r.bonafide_doc_status ? <DocVerificationPill status={r.bonafide_doc_status} /> : <StatusPill status={r.bonafide_status} /> },
          { key: 'ai_softcopy_status', header: 'AI Soft Copy', render: (r) => r.ai_softcopy_status ? <DocVerificationPill status={r.ai_softcopy_status} /> : <StatusPill status={r.status} /> },
          { key: 'updated_at', header: 'Updated', muted: true, render: (r) => fmtDate(r.updated_at) },
        ]}
      />
    );
  }

  /* ── dashboard ── */
  if (!loading && !records.length) return <Page>{emptyState}</Page>;
  const done = (k) => records.filter((r) => r[k] === 'done').length;
  const courses = countBy(records, (r) => r.course_name || 'Unspecified').slice(0, 4);
  const sems = countBy(records, (r) => [r.fees_year, r.fees_sem].filter(Boolean).join(' · ') || 'Unspecified').slice(0, 4);
  const attention = records.filter(FILTERS.error).slice(0, 5);
  return (
    <Page>
      <ErrorBanner>{error}</ErrorBanner>
      <HeroSummary title="Fee Request overview" rate={stats.success_rate} action={syncBtn}
        subtitle={`${stats.total} requests · 3 subagents each (Bill, Bank Passbook, Bonafide)`}
        stats={[{ label: 'completed', value: stats.completed || 0, tone: 'ok' }, { label: 'running', value: stats.in_progress || 0, tone: 'marker' }, { label: 'need attention', value: issues, tone: 'danger' }]} />
      <KpiGrid>
        <KpiCard label="Total triggered" value={stats.total} icon={Bot} tone="violet" hint="Via Zoho Fee Request" onClick={() => showList('all')} />
        <KpiCard label="Completed" value={stats.completed} icon={CheckCircle2} tone="ok" progress={stats.success_rate || 0} hint={`${stats.success_rate || 0}% success rate`} onClick={() => showList('completed')} />
        <KpiCard label="In progress" value={stats.in_progress} icon={Clock} tone="marker" hint="3 subagents running" onClick={() => showList('in_progress')} />
        <KpiCard label="Partial / Failed" value={issues} icon={AlertTriangle} tone="danger" hint="Open a row to inspect & rerun" onClick={() => showList('error')} />
      </KpiGrid>
      <div className="grid gap-5 lg:grid-cols-3">
        <Card title="Extractions per day" hint="Last 14 days · red = failed" right={syncBtn} className="lg:col-span-2">
          <DailyChart items={records} getDate={(r) => r.updated_at || r.created_at} />
        </Card>
        <Card title="Pipeline" hint="Where every record is right now">
          <StatusBreakdown onSelect={showList} rows={[
            { key: 'completed', label: 'Completed', count: stats.completed || 0, tone: 'ok' },
            { key: 'error', label: 'Partial / Failed', count: issues, tone: 'danger' },
            { key: 'in_progress', label: 'Running / Queued', count: stats.in_progress || 0, tone: 'marker' },
          ]} />
        </Card>
      </div>
      <div className="grid gap-5 md:grid-cols-3">
        <Card title="Subagent output" hint="Completed per skill subagent">
          <BarList tone="ok" max={records.length} rows={[['Bill Receipt', done('bill_status')], ['Bank Passbook', done('bank_status')], ['Bonafide', done('bonafide_status')]]} />
        </Card>
        <Card title="Courses" hint="Fee requests by course"><BarList rows={courses} max={records.length} /></Card>
        <Card title="Year & Semester" hint="Requested fee period"><BarList rows={sems} max={records.length} tone="violet" /></Card>
      </div>
      <div className="grid gap-5 lg:grid-cols-2">
        <Card title="Needs attention" hint="Failed or partial subagent runs">
          <RecordList empty={<p className="py-6 text-center text-xs font-medium text-ok">All fee requests extracted cleanly.</p>}>
            {attention.map((r) => <RecordRow key={r.zoho_record_id} title={r.scholar_name || r.scholar_id} subtitle={r.error_message || r.status} subtitleTone="danger" status={r.status} avatarTone="danger" onClick={() => open(r.zoho_record_id)} />)}
          </RecordList>
        </Card>
        <Card title="Recent activity" hint="Latest triggered fee requests" right={<LinkAll onClick={() => showList('all')} />}>
          <RecordList>
            {records.slice(0, 5).map((r) => <RecordRow key={r.zoho_record_id} title={r.scholar_name || r.scholar_id} subtitle={fmtDate(r.updated_at)} status={r.status} avatarTone="violet" onClick={() => open(r.zoho_record_id)} />)}
          </RecordList>
        </Card>
      </div>
    </Page>
  );
}