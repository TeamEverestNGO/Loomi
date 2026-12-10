import { useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  FolderSync,
  GraduationCap,
  Upload,
} from 'lucide-react';
import { Button } from '../ui/kit';
import { useExtractionData, useListView } from './useExtractionData';
import {
  Avatar,
  Card,
  DataTable,
  DetailHeader,
  EmptyState,
  ErrorBanner,
  HeroSummary,
  KpiCard,
  KpiGrid,
  LinkAll,
  ListToolbar,
  OutputBlock,
  Page,
  RecordList,
  RecordRow,
  StatusBreakdown,
  StatusPill,
  downloadCsv,
  fmtDate,
} from './ExtractionKit';

const DEFAULT_FOLDER_URL =
  'https://workdrive.teameverest.ngo/folder/pmev9f7b783699da243bb8014767bc6a212c0?layout=list';

const SORTS = {
  newest: {
    label: 'Recently updated',
    fn: (a, b) => String(b.updated_at || '').localeCompare(String(a.updated_at || '')),
  },
  name: {
    label: 'Student A–Z',
    fn: (a, b) => String(a.student_name || '~').localeCompare(String(b.student_name || '~')),
  },
};

const FILTERS = {
  done: (r) => r.status === 'done',
  in_progress: (r) => ['queued', 'extracting'].includes(r.status),
  failed: (r) => r.status === 'failed',
};

function formatSection(obj) {
  if (!obj || typeof obj !== 'object') return '';
  return JSON.stringify(obj, null, 2);
}

export default function CollegeModelPanel({ tab = 'dashboard', setTab, notify, pipeline }) {
  const { data, loading, error, reload } = useExtractionData('/api/pipelines/college-model/records');
  const [folderUrl, setFolderUrl] = useState(pipeline?.source_report || DEFAULT_FOLDER_URL);
  const [syncing, setSyncing] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [selectedId, setSelectedId] = useState(null);
  const fileRef = useRef(null);

  const records = data?.records || [];
  const kpis = data?.kpis || { total: 0, succeeded: 0, in_progress: 0, failed: 0 };
  const selected = records.find((r) => r.id === selectedId) || null;

  const view = useListView(records, {
    searchKeys: ['applicant_id', 'token_number', 'student_name', 'interviewer_name', 'college_name', 'file_name'],
    filterFns: FILTERS,
    sorts: SORTS,
    defaultSort: 'newest',
  });

  const handleSync = async () => {
    setSyncing(true);
    try {
      const res = await fetch('/api/college-model/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ folder_url: folderUrl }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.detail || `Sync failed (${res.status})`);
      notify?.(`WorkDrive checked ${body.found} PDF(s) · extracted ${body.processed}, skipped ${body.skipped}`);
      await reload(true);
    } catch (e) {
      notify?.(e.message, 'error');
    } finally {
      setSyncing(false);
    }
  };

  const handleUpload = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setUploading(true);
    try {
      const form = new FormData();
      form.append('file', file);
      const res = await fetch('/api/college-model/upload', { method: 'POST', body: form });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.detail || `Upload failed (${res.status})`);
      notify?.(`Extracted ${body.record?.student_name || file.name}`);
      await reload(true);
      if (body.record?.id) {
        setSelectedId(body.record.id);
        setTab?.('extractions');
      }
    } catch (err) {
      notify?.(err.message, 'error');
    } finally {
      setUploading(false);
    }
  };

  const actionControls = (
    <div className="flex flex-wrap items-center gap-2">
      <input
        type="file"
        ref={fileRef}
        accept=".pdf"
        className="hidden"
        onChange={handleUpload}
      />
      <Button variant="outline" size="sm" icon={Upload} loading={uploading} onClick={() => fileRef.current?.click()}>
        Upload PDF
      </Button>
      <Button size="sm" icon={FolderSync} loading={syncing} onClick={handleSync}>
        Sync WorkDrive Folder
      </Button>
    </div>
  );

  const open = (id) => {
    setSelectedId(id);
    setTab?.('extractions');
  };
  const showList = (f) => {
    view.setFilter(f);
    setSelectedId(null);
    setTab?.('extractions');
  };

  /* ── Detail View ── */
  if (tab === 'extractions' && selected) {
    const r = selected;
    const d = r.extracted_data || {};
    return (
      <Page>
        <DetailHeader
          onBack={() => setSelectedId(null)}
          avatar={<Avatar name={r.student_name} fallback={r.applicant_id || r.file_name} tone="accent" size="md" />}
          title={r.student_name || r.applicant_id || r.file_name}
          badge={<StatusPill status={r.status === 'done' ? 'completed' : r.status} />}
          meta={
            <span className="font-mono">
              Applicant ID <span className="text-ink">{r.applicant_id || '—'}</span>
              {r.token_number ? ` · Token ${r.token_number}` : ''}
              {r.interviewer_name ? ` · Interviewer ${r.interviewer_name}` : ''}
            </span>
          }
          actions={actionControls}
          footer={r.error_message && <ErrorBanner>{r.error_message}</ErrorBanner>}
        />
        <OutputBlock
          icon={GraduationCap}
          title="Page 1 · Student Interview"
          badge="College Model"
          status={r.status === 'done' ? 'completed' : r.status}
          text={formatSection(d.student_interview)}
          sourceInfo={r.file_name}
          notify={notify}
        />
        <OutputBlock
          icon={GraduationCap}
          title="Page 2 · Family Background & Siblings"
          badge="College Model"
          status={r.status === 'done' ? 'completed' : r.status}
          text={formatSection(d.family_background)}
          notify={notify}
        />
        <OutputBlock
          icon={GraduationCap}
          title="Page 3 · Income & College Fee Details"
          badge="College Model"
          status={r.status === 'done' ? 'completed' : r.status}
          text={formatSection(d.income_details)}
          notify={notify}
        />
        <OutputBlock
          icon={GraduationCap}
          title="Page 4 · Family Background Check & Assets"
          badge="College Model"
          status={r.status === 'done' ? 'completed' : r.status}
          text={formatSection(d.family_background_check)}
          notify={notify}
        />
        <OutputBlock
          icon={GraduationCap}
          title="Page 5 · Volunteer Feedback"
          badge="College Model"
          status={r.status === 'done' ? 'completed' : r.status}
          text={formatSection(d.volunteer_feedback)}
          notify={notify}
        />
        <OutputBlock
          icon={GraduationCap}
          title="Page 6 · Final Interview & Skill Set"
          badge="College Model"
          status={r.status === 'done' ? 'completed' : r.status}
          text={formatSection(d.final_interview)}
          notify={notify}
        />
      </Page>
    );
  }

  /* ── Extractions Table ── */
  if (tab === 'extractions') {
    return (
      <Page>
        <ListToolbar
          view={view}
          placeholder="Search student, applicant ID, token, college…"
          filters={[
            { id: 'all', label: 'All', count: records.length },
            { id: 'done', label: 'Extracted', count: kpis.succeeded },
            { id: 'in_progress', label: 'In progress', count: kpis.in_progress },
            { id: 'failed', label: 'Failed', count: kpis.failed },
          ]}
          onExport={() =>
            downloadCsv(
              'college-model-extractions.csv',
              [
                ['ID', (r) => r.id],
                ['Applicant ID', (r) => r.applicant_id],
                ['Token', (r) => r.token_number],
                ['Student Name', (r) => r.student_name],
                ['Interviewer', (r) => r.interviewer_name],
                ['Family Type', (r) => r.family_type],
                ['College', (r) => r.college_name],
                ['Course', (r) => r.course_name],
                ['Recommend', (r) => r.recommend_student],
                ['Status', (r) => r.status],
                ['File Name', (r) => r.file_name],
                ['Updated At', (r) => r.updated_at],
              ],
              view.all,
            )
          }
          extra={actionControls}
        />
        {error && <ErrorBanner>{error}</ErrorBanner>}
        <DataTable
          rows={view.rows}
          rowKey={(r) => r.id}
          loading={loading && !data}
          view={view}
          onRowClick={(r) => open(r.id)}
          empty={
            records.length ? (
              <p className="px-4 py-10 text-center text-xs text-muted">
                No College Model extractions match your filter or search.
              </p>
            ) : (
              <EmptyState
                letter="C"
                title="No College Model extractions yet"
                text="Sync from your Zoho WorkDrive folder or upload a 6-page TEAM EVEREST - INPERSON INTERVIEW PDF."
                action={actionControls}
              />
            )
          }
          columns={[
            {
              key: 'student_name',
              header: 'Student',
              primary: true,
              render: (r) => r.student_name || r.file_name || '—',
            },
            {
              key: 'applicant_id',
              header: 'Applicant ID',
              mono: true,
              render: (r) => r.applicant_id || '—',
            },
            {
              key: 'token_number',
              header: 'Token',
              mono: true,
              render: (r) => r.token_number || '—',
            },
            {
              key: 'interviewer_name',
              header: 'Interviewer',
              muted: true,
              render: (r) => r.interviewer_name || '—',
            },
            {
              key: 'college_name',
              header: 'College / Course',
              muted: true,
              render: (r) => [r.college_name, r.course_name].filter(Boolean).join(' · ') || '—',
            },
            {
              key: 'recommend_student',
              header: 'Recommend',
              render: (r) => r.recommend_student || '—',
            },
            {
              key: 'status',
              header: 'Status',
              render: (r) => <StatusPill status={r.status === 'done' ? 'completed' : r.status} />,
            },
            {
              key: 'updated_at',
              header: 'Updated',
              muted: true,
              render: (r) => fmtDate(r.updated_at),
            },
          ]}
        />
      </Page>
    );
  }

  /* ── Dashboard Tab ── */
  const rate = kpis.total ? Math.round((kpis.succeeded / kpis.total) * 100) : 0;
  return (
    <Page>
      {error && <ErrorBanner>{error}</ErrorBanner>}
      <Card title="WorkDrive Folder Source" subtitle="Reads PDFs from Zoho WorkDrive and stores 6-page interview extractions in Loomi DB (college_extractions).">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
          <input
            type="url"
            value={folderUrl}
            onChange={(e) => setFolderUrl(e.target.value)}
            placeholder="https://workdrive.teameverest.ngo/folder/..."
            className="flex-1 rounded-xl border border-line bg-canvas px-3 py-2 text-xs text-ink outline-none focus:border-accent"
          />
          {actionControls}
        </div>
      </Card>

      <HeroSummary
        rate={rate}
        title="College Model Extractions"
        subtitle={`${kpis.succeeded} of ${kpis.total} interview PDF(s) extracted into college_extractions`}
        stats={[
          { label: 'extracted', value: kpis.succeeded, tone: 'ok' },
          { label: 'in progress', value: kpis.in_progress, tone: 'marker' },
          { label: 'failed', value: kpis.failed, tone: 'danger' },
        ]}
      />

      <KpiGrid>
        <KpiCard label="Total PDFs" value={kpis.total} icon={GraduationCap} onClick={() => showList('all')} />
        <KpiCard label="Extracted" value={kpis.succeeded} icon={CheckCircle2} tone="ok" onClick={() => showList('done')} />
        <KpiCard label="In Progress" value={kpis.in_progress} icon={Clock} tone="marker" onClick={() => showList('in_progress')} />
        <KpiCard label="Failed" value={kpis.failed} icon={AlertTriangle} tone="danger" onClick={() => showList('failed')} />
      </KpiGrid>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card title="Status Breakdown">
          <StatusBreakdown
            rows={[
              { key: 'done', label: 'Extracted', count: kpis.succeeded, tone: 'ok' },
              { key: 'in_progress', label: 'In Progress', count: kpis.in_progress, tone: 'marker' },
              { key: 'failed', label: 'Failed', count: kpis.failed, tone: 'danger' },
            ]}
            onSelect={(k) => showList(k)}
          />
        </Card>
        <Card title="Recent Extractions" right={<LinkAll onClick={() => showList('all')} />}>
          {records.length === 0 ? (
            <p className="py-4 text-center text-xs text-muted">
              {loading ? 'Loading…' : 'No College Model PDFs extracted yet.'}
            </p>
          ) : (
            <RecordList>
              {records.slice(0, 5).map((r) => (
                <RecordRow
                  key={r.id}
                  onClick={() => open(r.id)}
                  title={r.student_name || r.applicant_id || r.file_name}
                  subtitle={`${r.applicant_id || 'No ID'} · ${r.file_name} · ${fmtDate(r.updated_at)}`}
                  status={<StatusPill status={r.status === 'done' ? 'completed' : r.status} />}
                />
              ))}
            </RecordList>
          )}
        </Card>
      </div>
    </Page>
  );
}
