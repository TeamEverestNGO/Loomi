import { useState } from 'react';
import { CheckCircle2, Clock, ExternalLink, GraduationCap, Landmark, List, Receipt, RotateCw, Sparkles, Trash2 } from 'lucide-react';
import { Button } from '../ui/kit';
import { useExtractionData, useListView } from './useExtractionData';
import {
  Avatar, DetailHeader, EmptyState, ErrorBanner, ExternalLinkChip,
  OutputBlock, Page, Skeleton, StatusPill, downloadCsv, fmtDate,
} from './ExtractionKit';
import ExtractionTable, { StatusBadge } from './ExtractionTable';
import FeeRequestBento from './FeeRequestBento';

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

const FOCUS = 'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent';

/* ───────────── small building blocks (solid surfaces, so nothing blends into the page background) ───────────── */

// One tone per outcome. The dot carries the colour, the label stays readable.
const PILL_TONES = {
  ok: { box: 'bg-emerald-500/12 text-emerald-700 dark:text-emerald-300 ring-emerald-500/25', quiet: 'text-ok', dot: 'bg-emerald-500' },
  reject: { box: 'bg-rose-500/12 text-rose-700 dark:text-rose-300 ring-rose-500/25', quiet: 'text-danger', dot: 'bg-rose-500' },
  review: { box: 'bg-amber-500/15 text-amber-800 dark:text-amber-300 ring-amber-500/30', quiet: 'text-marker', dot: 'bg-amber-500' },
  neutral: { box: 'bg-ink/5 text-muted ring-line', quiet: 'text-muted', dot: 'bg-muted' },
};

const shortVerdict = (s) =>
  s
    .replace(/^Extracted\s+(Bill|Bank|Bonafide)$/i, 'Extracted')
    .replace(/^AI Soft Copy\s+/i, '')
    .replace(/^AI\s+/i, '')
    .replace(/^Invalid Image$/i, 'Invalid')
    .replace(/^Need to Review$/i, 'Review')
    .replace(/^Need Review$/i, 'Review');

function DocVerificationPill({ status, quiet = false, compact = false }) {
  const s = String(status || '').trim();
  if (!s) return <span className="text-xs text-muted">—</span>;
  const tone = /^Extracted |^AI Soft Copy Approved$/i.test(s)
    ? 'ok'
    : /^Invalid Image$|^AI Soft Copy Rejected$/i.test(s)
      ? 'reject'
      : /^Need to Review$|^AI Need Review$/i.test(s)
        ? 'review'
        : 'neutral';
  const t = PILL_TONES[tone];
  if (quiet) {
    return (
      <span title={s} className={`inline-flex max-w-full items-center gap-1.5 whitespace-nowrap text-xs font-medium ${t.quiet}`}>
        <span aria-hidden="true" className={`h-1.5 w-1.5 flex-none rounded-full ${t.dot}`} />
        <span className="truncate">{shortVerdict(s)}</span>
      </span>
    );
  }
  return (
    <span title={s}
      className={`inline-flex max-w-full items-center gap-1.5 whitespace-nowrap rounded-full ${compact ? 'px-2 py-1 text-[11px]' : 'px-2.5 py-1 text-[11px]'} font-semibold leading-none ring-1 ring-inset ${t.box}`}>
      <span aria-hidden="true" className={`h-1.5 w-1.5 flex-none rounded-full ${t.dot}`} />
      <span className="truncate">{compact ? shortVerdict(s) : s}</span>
    </span>
  );
}

// Uses the document verdict with StatusBadge (icon + label), otherwise the subagent status.
const DocPill = ({ doc, fallback }) => {
  const s = String(doc || '').trim();
  if (!s) return <StatusBadge value={fallback} size="sm" />;
  const tone = /^Extracted |^AI Soft Copy Approved$/i.test(s)
    ? 'success'
    : /^Invalid Image$|^AI Soft Copy Rejected$/i.test(s)
      ? 'danger'
      : /^Need to Review$|^AI Need Review$/i.test(s)
        ? 'warning'
        : 'neutral';
  return (
    <span title={s} className="inline-flex max-w-full">
      <StatusBadge value={s} tone={tone} label={shortVerdict(s)} size="sm" />
    </span>
  );
};

function Section({ title, hint, right, className = '', children }) {
  return (
    <section className={`rounded-2xl border border-line bg-surface p-5 shadow-sm ${className}`}>
      <header className="mb-4 flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-base font-semibold leading-tight text-ink">{title}</h2>
          {hint && <p className="mt-0.5 text-xs text-muted">{hint}</p>}
        </div>
        {right}
      </header>
      {children}
    </section>
  );
}

function RecordLine({ r, tone = 'violet', sub, subTone, onOpen, action }) {
  const name = r.scholar_name || r.scholar_id || r.zoho_record_id;
  return (
    <li className="flex items-center gap-3 rounded-xl px-2 py-2 transition-colors hover:bg-ink/5">
      <button type="button" onClick={onOpen} aria-label={`Open ${name}`} className={`flex min-w-0 flex-1 items-center gap-3 rounded-lg text-left ${FOCUS}`}>
        <Avatar name={r.scholar_name} fallback={r.scholar_id} tone={tone} size="md" />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-semibold text-ink">{name}</span>
          <span className={`block truncate text-xs ${subTone === 'danger' ? 'text-danger' : 'text-muted'}`}>{sub}</span>
        </span>
      </button>
      <StatusPill status={r.status} />
      {action}
    </li>
  );
}

/* ───────────── panel ───────────── */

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
    const checks = [
      ['Bill receipt', s.bill_doc_status, s.bill_status],
      ['Bank passbook', s.bank_doc_status, s.bank_status],
      ['Bonafide', s.bonafide_doc_status, s.bonafide_status],
      ['AI soft copy', s.ai_softcopy_status, s.status],
    ];
    const synced = s.zoho_push_status === 'done';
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
            {!synced && <Button size="sm" icon={Sparkles} loading={pushingZoho} onClick={() => handlePushZoho(s.zoho_record_id)}>Push to Zoho</Button>}
            <Button variant="outline" size="sm" icon={RotateCw} loading={rerunning} onClick={() => handleRerun(s.zoho_record_id)}>Re-run Agents</Button>
            <Button variant="danger" size="sm" icon={Trash2} onClick={() => handleDelete(s.zoho_record_id)}>Delete</Button>
          </>}
          footer={(s.error_message || s.zoho_push_error) && <ErrorBanner>{[s.error_message, s.zoho_push_error].filter(Boolean).join(' · ')}</ErrorBanner>} />

        {/* Verdicts stay visible while you read the long outputs; on phones they come first */}
        <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_19rem] lg:items-start">
          <aside className="space-y-4 lg:sticky lg:top-20 lg:order-last">
            <Section title="Document checks" hint="Verdict for each document">
              <ul className="divide-y divide-line/70">
                {checks.map(([label, doc, status]) => (
                  <li key={label} className="flex items-center justify-between gap-3 py-2.5 first:pt-0 last:pb-0">
                    <span className="text-sm font-medium text-ink">{label}</span>
                    <DocPill doc={doc} fallback={status} />
                  </li>
                ))}
              </ul>
            </Section>
            <Section title="Zoho sync">
              <p className={`flex items-center gap-2 text-sm font-medium ${synced ? 'text-ok' : 'text-ink'}`}>
                {synced ? <CheckCircle2 size={16} aria-hidden="true" /> : <Clock size={16} className="text-muted" aria-hidden="true" />}
                {synced ? 'Synced to Zoho Creator' : 'Not pushed to Zoho yet'}
              </p>
              {s.zoho_push_error && <p className="mt-2 text-xs text-danger">{s.zoho_push_error}</p>}
              {s.updated_at && <p className="mt-2 text-xs text-muted">Last updated {fmtDate(s.updated_at)}</p>}
            </Section>
          </aside>

          <div className="min-w-0 space-y-5">
            <OutputBlock icon={Receipt} title="Original Paid Bill / Online Bill" badge={s.bill_doc_status || 'Subagent · Bill Receipt'} status={s.bill_status} reason={s.bill_json?.reason} rawJson={s.bill_json} text={s.bill_markdown} sourceInfo={`${s.bill_files?.length || 0} file(s)`} notify={notify}
              emptyText={s.bill_status === 'skipped' ? 'No attachment in Zoho for this subagent.' : ['running', 'queued'].includes(s.bill_status) ? 'Subagent is extracting…' : undefined} />
            <OutputBlock icon={Landmark} title="Soft Copy Bank Passbook" badge={s.bank_doc_status || 'Subagent · Bank Passbook'} status={s.bank_status} reason={s.bank_json?.reason} rawJson={s.bank_json} text={s.bank_markdown} sourceInfo={s.bank_link} notify={notify}
              emptyText={s.bank_status === 'skipped' ? 'No attachment in Zoho for this subagent.' : ['running', 'queued'].includes(s.bank_status) ? 'Subagent is extracting…' : undefined} />
            <OutputBlock icon={GraduationCap} title="Bonafide Certificate" badge={s.bonafide_doc_status || 'Subagent · Bonafide'} status={s.bonafide_status} reason={s.bonafide_json?.reason} rawJson={s.bonafide_json} text={s.bonafide_markdown} sourceInfo={s.bonafide_file} notify={notify}
              emptyText={s.bonafide_status === 'skipped' ? 'No attachment in Zoho for this subagent.' : ['running', 'queued'].includes(s.bonafide_status) ? 'Subagent is extracting…' : undefined} />
          </div>
        </div>
      </Page>
    );
  }

  /* ── extractions list ── */
  if (tab === 'extractions') {
    return (
      <ExtractionTable
        compact
        view={view}
        title="Fee requests"
        placeholder="Search Scholar ID, Name, Course…"
        extra={syncBtn}
        onExport={() => downloadCsv('fee_request_extractions.csv', ['zoho_record_id', 'scholar_id', 'scholar_name', 'course_name', 'college_name', 'bill_doc_status', 'bank_doc_status', 'bonafide_doc_status', 'ai_softcopy_status', 'zoho_push_status', 'status', 'updated_at'], view.all)}
        filters={[
          { id: 'all', label: 'All', count: stats.total },
          { id: 'completed', label: 'Completed', count: stats.completed, tone: 'success' },
          { id: 'in_progress', label: 'Running', count: stats.in_progress, tone: 'running' },
          { id: 'error', label: 'Issues', count: issues, tone: 'danger' },
        ]}
        rowTone={(r) => (FILTERS.error(r) ? 'danger' : FILTERS.in_progress(r) ? 'running' : r.status === 'completed' ? 'success' : undefined)}
        error={error}
        rowKey={(r) => r.zoho_record_id}
        loading={loading && !data}
        onRowClick={(r) => open(r.zoho_record_id)}
        empty={records.length ? <p className="px-4 py-10 text-center text-sm text-muted">No fee requests match your filter or search.</p> : emptyState}
        columns={[
          { key: 'scholar_name', header: 'Scholar', primary: true, width: 'minmax(0,1.25fr)', render: (r) => <span className="block truncate" title={r.scholar_name || ''}>{r.scholar_name || r.scholar_id || r.zoho_record_id}</span> },
          { key: 'scholar_id', header: 'Scholar ID', mono: true, width: 'minmax(0,1.1fr)', render: (r) => <span className="block truncate" title={r.scholar_id || ''}>{r.scholar_id || r.zoho_record_id || '—'}</span> },
          { key: 'course_name', header: 'Course', muted: true, width: 'minmax(0,1.2fr)', render: (r) => <span className="block truncate" title={r.course_name || ''}>{r.course_name || '—'}</span> },
          { key: 'fees_sem', header: 'Sem', mono: true, muted: true, width: 'minmax(0,0.65fr)', render: (r) => <span className="block truncate">{r.fees_sem || '—'}</span> },
          { key: 'bill_status', header: 'Bill', width: 'minmax(0,0.9fr)', render: (r) => <DocPill doc={r.bill_doc_status} fallback={r.bill_status} /> },
          { key: 'bank_status', header: 'Bank', width: 'minmax(0,0.9fr)', render: (r) => <DocPill doc={r.bank_doc_status} fallback={r.bank_status} /> },
          { key: 'bonafide_status', header: 'Bonafide', width: 'minmax(0,0.9fr)', render: (r) => <DocPill doc={r.bonafide_doc_status} fallback={r.bonafide_status} /> },
          { key: 'ai_softcopy_status', header: 'AI Copy', width: 'minmax(0,0.9fr)', render: (r) => <DocPill doc={r.ai_softcopy_status} fallback={r.status} /> },
          { key: 'updated_at', header: 'Updated', muted: true, width: 'minmax(0,0.95fr)', render: (r) => <span className="whitespace-nowrap">{fmtDate(r.updated_at)}</span> },
        ]}
      />
    );
  }

  /* ── dashboard ── */
  if (loading && !data) {
    return (
      <Page>
        <Skeleton className="h-20 rounded-2xl" />
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">{Array.from({ length: 4 }, (_, i) => <Skeleton key={i} className="h-24 rounded-2xl" />)}</div>
        <Skeleton className="h-64 rounded-2xl" />
      </Page>
    );
  }
  if (!loading && !records.length) return <Page>{emptyState}</Page>;

  const attention = records.filter(FILTERS.error).slice(0, 5);

  return (
    <Page>
      <ErrorBanner>{error}</ErrorBanner>

      {/* 1. Where am I: title, one-line summary, and the way into the full list */}
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-2xl font-semibold tracking-tight text-ink">Fee requests</h1>
          <p className="mt-1 text-sm text-muted">
            {stats.total} {stats.total === 1 ? 'request' : 'requests'} · each checked by 3 subagents (Bill, Bank Passbook, Bonafide)
          </p>
        </div>
        <div className="flex items-center gap-2">
          {syncBtn}
          <Button variant="outline" size="sm" icon={List} onClick={() => showList('all')}>View all records</Button>
        </div>
      </div>

      {/* 2. What needs me: failures first, with a one-tap re-run */}
      {issues > 0 ? (
        <Section title={`${issues} ${issues === 1 ? 'request needs' : 'requests need'} attention`} hint="Failed or partial subagent runs. Open one to inspect, or re-run it right here."
          className="border-danger/40"
          right={issues > attention.length ? <button type="button" onClick={() => showList('error')} className={`rounded-md text-xs font-semibold text-accent hover:underline ${FOCUS}`}>See all {issues}</button> : null}>
          <ul className="space-y-1">
            {attention.map((r) => (
              <RecordLine key={r.zoho_record_id} r={r} tone="danger" sub={r.error_message || r.status} subTone="danger" onOpen={() => open(r.zoho_record_id)}
                action={<Button variant="outline" size="sm" icon={RotateCw} loading={rerunning} onClick={() => handleRerun(r.zoho_record_id)}>Re-run</Button>} />
            ))}
          </ul>
        </Section>
      ) : (
        <div role="status" className="flex items-center gap-3 rounded-2xl border border-ok/30 bg-surface px-5 py-4 shadow-sm">
          <span className="grid h-9 w-9 flex-none place-items-center rounded-full bg-ok/10 text-ok"><CheckCircle2 size={18} aria-hidden="true" /></span>
          <p className="text-sm font-medium text-ink">All fee requests extracted cleanly. Nothing needs your attention.</p>
        </div>
      )}

      {/* 3. The numbers: bento grid with live charts; chips and charts open the matching lists */}
      <FeeRequestBento records={records} stats={stats} issues={issues} onShowList={showList} />

      {/* 5. What just happened */}
      <Section title="Recent activity" hint="Latest triggered fee requests"
        right={<button type="button" onClick={() => showList('all')} className={`rounded-md text-xs font-semibold text-accent hover:underline ${FOCUS}`}>View all</button>}>
        <ul className="space-y-1">
          {records.slice(0, 5).map((r) => <RecordLine key={r.zoho_record_id} r={r} sub={fmtDate(r.updated_at)} onOpen={() => open(r.zoho_record_id)} />)}
        </ul>
      </Section>
    </Page>
  );
}