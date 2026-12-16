import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Code2,
  Copy,
  Eye,
  EyeOff,
  FolderSync,
  GraduationCap,
  HeartHandshake,
  Home,
  Loader2,
  Save,
  Upload,
  UserCheck,
  Users,
  Wallet,
} from 'lucide-react';
import { Button } from '../ui/kit';
import { useExtractionData, useListView } from './useExtractionData';
import {
  Avatar,
  Card,
  Chip,
  DetailHeader,
  EmptyState,
  ErrorBanner,
  HeroSummary,
  KpiCard,
  KpiGrid,
  LinkAll,
  OutputBlock,
  Page,
  RecordList,
  RecordRow,
  StatusBreakdown,
  StatusPill,
  downloadCsv,
  fmtDate,
} from './ExtractionKit';
import ExtractionTable from './ExtractionTable';

const DEFAULT_FOLDER_URL =
  'https://workdrive.teameverest.ngo/folder/8vaxica96ba92fb484f57bf1dbece04424bf6';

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

const filled = (v) => v !== null && v !== undefined && String(v).trim() !== '';
const join = (...parts) => parts.filter(filled).join(' · ');
const pillStatus = (s) => (s === 'done' ? 'completed' : s);
const isYes = (v) => /^(yes|y|true)$/i.test(String(v || '').trim());
const isNo = (v) => /^(no|n|false)$/i.test(String(v || '').trim());

/* ───────────── small building blocks ───────────── */

function CopyableValue({ value, label, notify }) {
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(String(value));
      notify?.(`Copied ${label}`);
    } catch {
      notify?.('Copy is not available in this browser', 'error');
    }
  };
  return (
    <button
      type="button"
      onClick={copy}
      title="Click to copy"
      className="group/copy -mx-1 inline-flex max-w-full items-start gap-1.5 rounded-md px-1 text-left transition hover:bg-accent/10 focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent"
    >
      <span className="break-words">{String(value)}</span>
      <Copy size={11} className="mt-0.5 flex-none text-accent opacity-0 transition group-hover/copy:opacity-100 group-focus-visible/copy:opacity-100" />
    </button>
  );
}

function FieldGrid({ items, hideEmpty, notify }) {
  const visible = hideEmpty ? items.filter(([, v]) => filled(v)) : items;
  if (visible.length === 0) {
    return <p className="text-xs italic text-muted">Nothing was answered in this part.</p>;
  }
  return (
    <dl className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
      {visible.map(([label, val]) => (
        <div
          key={label}
          className={`rounded-xl border px-3.5 py-2.5 transition ${
            filled(val) ? 'border-line/60 bg-canvas/50 hover:border-accent/40' : 'border-dashed border-line/60 bg-transparent'
          }`}
        >
          <dt className="text-[10.5px] font-bold uppercase tracking-wider text-muted">{label}</dt>
          <dd className="mt-1 break-words text-xs font-medium text-ink">
            {filled(val) ? <CopyableValue value={val} label={label} notify={notify} /> : <span className="text-muted">Not answered</span>}
          </dd>
        </div>
      ))}
    </dl>
  );
}

function SubHeading({ children }) {
  return <p className="mb-1 mt-5 text-[11px] font-extrabold uppercase tracking-wider text-muted">{children}</p>;
}

function MiniTable({ headers, rows }) {
  if (!rows || rows.length === 0) {
    return <p className="mt-2 rounded-xl border border-dashed border-line/70 px-3 py-3 text-center text-xs italic text-muted">No rows recorded.</p>;
  }
  return (
    <div className="mt-2 overflow-x-auto rounded-xl border border-line/70">
      <table className="w-full border-collapse text-left text-xs">
        <thead className="bg-sunk/60 text-[10.5px] font-bold uppercase tracking-wider text-muted">
          <tr>
            {headers.map((h) => (
              <th key={h} className="whitespace-nowrap border-b border-line/70 px-3 py-2">{h}</th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-line/50 bg-surface">
          {rows.map((row, idx) => (
            <tr key={idx} className="even:bg-canvas/40 hover:bg-sunk/40">
              {row.map((cell, ci) => (
                <td key={ci} className="px-3 py-2 text-ink">
                  {filled(cell) ? String(cell) : <span className="text-muted">—</span>}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function SectionCard({ id, icon: Icon, title, subtitle, badge, answered, total, children }) {
  const pct = total ? Math.round((answered / total) * 100) : null;
  return (
    <div id={id} className="scroll-mt-20">
      <Card
        title={
          <span className="inline-flex flex-wrap items-center gap-2">
            {Icon && (
              <span className="grid h-7 w-7 place-items-center rounded-lg bg-accent/12 text-accent">
                <Icon size={14} />
              </span>
            )}
            <span>{title}</span>
            {badge && <Chip tone="accent">{badge}</Chip>}
            {pct !== null && (
              <span
                className={`rounded-full px-2 py-0.5 font-mono text-[10px] font-bold ${
                  pct === 100 ? 'bg-ok/12 text-ok' : pct >= 50 ? 'bg-marker/12 text-marker' : 'bg-danger/12 text-danger'
                }`}
                title={`${answered} of ${total} fields answered`}
              >
                {answered}/{total}
              </span>
            )}
          </span>
        }
        subtitle={subtitle}
      >
        {children}
      </Card>
    </div>
  );
}

function LiveProgressBanner({ kpis }) {
  if (!kpis.in_progress) return null;
  const pct = kpis.total ? Math.round(((kpis.succeeded + kpis.failed) / kpis.total) * 100) : 0;
  return (
    <div role="status" aria-live="polite" className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-accent/30 bg-accent/10 px-4 py-3 text-xs shadow-sm">
      <div className="flex items-center gap-2.5">
        <Loader2 size={15} className="animate-spin text-accent" />
        <span className="font-bold text-ink">
          Reading PDFs in the background: {kpis.succeeded} done · {kpis.in_progress} remaining
          {kpis.failed ? ` · ${kpis.failed} failed` : ''}
        </span>
      </div>
      <div className="flex items-center gap-2.5">
        <div className="h-2 w-36 overflow-hidden rounded-full bg-surface" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}>
          <div className="h-full rounded-full bg-accent transition-all duration-500" style={{ width: `${pct}%` }} />
        </div>
        <span className="font-mono font-bold text-accent">{pct}%</span>
      </div>
    </div>
  );
}

function DropZone({ onFile, busy, children }) {
  const [over, setOver] = useState(false);
  return (
    <div
      onDragOver={(e) => { e.preventDefault(); setOver(true); }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        e.preventDefault();
        setOver(false);
        if (e.dataTransfer.files?.length) onFile(e.dataTransfer.files);
      }}
      className={`relative rounded-2xl transition ${over ? 'ring-2 ring-accent ring-offset-2 ring-offset-canvas' : ''}`}
    >
      {children}
      {(over || busy) && (
        <div className="pointer-events-none absolute inset-0 z-10 grid place-items-center rounded-2xl bg-surface/85 text-xs font-bold text-accent backdrop-blur-sm">
          <span className="inline-flex items-center gap-2">
            {busy ? <Loader2 size={15} className="animate-spin" /> : <Upload size={15} />}
            {busy ? 'Creating PDF & extracting…' : 'Drop PDF or page images to extract'}
          </span>
        </div>
      )}
    </div>
  );
}

function ListSkeleton() {
  return (
    <div className="space-y-2" aria-hidden="true">
      {Array.from({ length: 5 }, (_, i) => (
        <div key={i} className="h-12 animate-pulse rounded-xl bg-sunk/60" />
      ))}
    </div>
  );
}

const SECTION_NAV = [
  ['p1', 'Student interview', GraduationCap],
  ['p2', 'Family & siblings', Users],
  ['p3', 'Income & fees', Wallet],
  ['p4', 'Home & assets', Home],
  ['p5', 'Volunteer feedback', HeartHandshake],
  ['p6', 'Final interview', UserCheck],
];

/* ───────────── main panel ───────────── */

export default function CollegeModelPanel({ tab = 'dashboard', setTab, notify, pipeline, onPipelineUpdated }) {
  const { data, loading, error, reload } = useExtractionData('/api/pipelines/college-model/records');
  const [folderUrl, setFolderUrl] = useState(pipeline?.source_report || DEFAULT_FOLDER_URL);
  const [savingFolder, setSavingFolder] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [selectedId, setSelectedId] = useState(null);
  const [showRawJson, setShowRawJson] = useState(false);
  const [hideEmpty, setHideEmpty] = useState(false);
  const [activeSection, setActiveSection] = useState('p1');
  const [pushingZoho, setPushingZoho] = useState(false);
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

  const idx = selected ? view.all.findIndex((x) => x.id === selected.id) : -1;
  const prevId = idx > 0 ? view.all[idx - 1].id : null;
  const nextId = idx >= 0 && idx < view.all.length - 1 ? view.all[idx + 1].id : null;

  /* keyboard: Esc closes, ← / → move between records */
  useEffect(() => {
    if (!selectedId || tab !== 'extractions') return undefined;
    const onKey = (e) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName)) return;
      if (e.key === 'Escape') setSelectedId(null);
      else if (e.key === 'ArrowLeft' && prevId) { setSelectedId(prevId); setShowRawJson(false); }
      else if (e.key === 'ArrowRight' && nextId) { setSelectedId(nextId); setShowRawJson(false); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [selectedId, tab, prevId, nextId]);

  /* scroll-spy for the section nav */
  useEffect(() => {
    if (!selected || showRawJson || tab !== 'extractions') return undefined;
    const onScroll = () => {
      const els = SECTION_NAV.map(([id]) => document.getElementById(id)).filter(Boolean);
      if (!els.length) return;
      const doc = document.documentElement;
      if (window.innerHeight + window.scrollY >= doc.scrollHeight - 24) {
        setActiveSection(els[els.length - 1].id);
        return;
      }
      let cur = els[0].id;
      for (const el of els) {
        if (el.getBoundingClientRect().top <= 160) cur = el.id;
      }
      setActiveSection(cur);
    };
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, [selected, showRawJson, tab]);

  const handlePushZoho = async (recordId) => {
    setPushingZoho(true);
    try {
      const res = await fetch(`/api/college-model/${recordId}/push-zoho`, { method: 'POST' });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.detail || `Zoho push failed (${res.status})`);
      const doneCnt = Object.values(body.zoho_sync_status || {}).filter((s) => s?.status === 'done').length;
      notify?.(`Synced ${doneCnt}/5 Zoho Creator reports`);
      await reload(true);
    } catch (e) {
      notify?.(e.message, 'error');
    } finally {
      setPushingZoho(false);
    }
  };

  const savedFolderUrl = (pipeline?.source_report || DEFAULT_FOLDER_URL).trim();
  const folderDirty = folderUrl.trim() !== savedFolderUrl;

  useEffect(() => {
    if (pipeline?.source_report) {
      setFolderUrl(pipeline.source_report);
    }
  }, [pipeline?.source_report]);

  const handleSaveFolder = async () => {
    const cleaned = folderUrl.trim();
    if (!cleaned) {
      notify?.('Enter a WorkDrive folder URL', 'error');
      return;
    }
    setSavingFolder(true);
    try {
      const res = await fetch('/api/college-model/folder', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ folder_url: cleaned }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.detail || `Save failed (${res.status})`);
      setFolderUrl(body.folder_url || cleaned);
      notify?.('WorkDrive folder link saved');
      onPipelineUpdated?.();
    } catch (e) {
      notify?.(e.message, 'error');
    } finally {
      setSavingFolder(false);
    }
  };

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
      notify?.(`Checked ${body.found} PDF(s) · ${body.processed} queued, ${body.skipped} already done`);
      await reload(true);
    } catch (e) {
      notify?.(e.message, 'error');
    } finally {
      setSyncing(false);
    }
  };

  const uploadFile = useCallback(
    async (input) => {
      const list = input instanceof File ? [input] : Array.from(input || []);
      if (!list.length) return;
      const isSinglePdf = list.length === 1 && /\.pdf$/i.test(list[0].name);
      const allImages = list.every((f) => /\.(png|jpe?g|webp|bmp|tiff?)$/i.test(f.name) || f.type?.startsWith('image/'));
      if (!isSinglePdf && !allImages) {
        notify?.('Upload 1 PDF or page images (JPG/PNG)', 'error');
        return;
      }
      setUploading(true);
      try {
        const form = new FormData();
        list.forEach((f) => form.append('files', f));
        const res = await fetch('/api/college-model/upload', { method: 'POST', body: form });
        const body = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(body.detail || `Upload failed (${res.status})`);
        notify?.(`Extracted ${body.record?.student_name || body.record?.file_name || list[0].name}`);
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
    },
    [notify, reload, setTab],
  );

  const handleUpload = (e) => {
    const files = e.target.files;
    if (files?.length) uploadFile(files);
    e.target.value = '';
  };

  const actionControls = (
    <div className="flex flex-wrap items-center gap-2">
      <input type="file" ref={fileRef} multiple accept=".pdf,application/pdf,image/*" className="hidden" onChange={handleUpload} />
      <Button variant="outline" size="sm" icon={Upload} loading={uploading} onClick={() => fileRef.current?.click()}>
        Upload PDF / Images
      </Button>
      <Button size="sm" icon={FolderSync} loading={syncing} onClick={handleSync}>
        Sync WorkDrive
      </Button>
    </div>
  );

  const open = (id) => {
    setSelectedId(id);
    setShowRawJson(false);
    setActiveSection('p1');
    setTab?.('extractions');
  };
  const showList = (f) => {
    view.setFilter(f);
    setSelectedId(null);
    setTab?.('extractions');
  };

  /* ───────── Detail view ───────── */
  if (tab === 'extractions' && selected) {
    const r = selected;
    const nav = idx >= 0
      ? {
          index: idx,
          total: view.all.length,
          prev: prevId,
          next: nextId,
          go: (id) => { setSelectedId(id); setShowRawJson(false); },
        }
      : null;
    const d = r.extracted_data || {};
    const si = d.student_interview || {};
    const fb = d.family_background || {};
    const inc = d.income_details || {};
    const fbc = d.family_background_check || {};
    const vf = d.volunteer_feedback || {};
    const fin = d.final_interview || {};

    const sections = {
      p1: [
        ['Token Number', r.token_number || d.token_number],
        ['Applicant ID', r.applicant_id || d.applicant_id],
        ['Student Name', r.student_name || d.student_name],
        ['College Name', r.college_name || d.college_name],
        ['Course Name', r.course_name || d.course_name],
        ['Interviewer', r.interviewer_name || d.interviewer_name],
        ['Category / Grade Note', d.category_grade],
        ['PU / 12th % Note', d.pu_percentage],
        ['Career Goals', si.career_goals],
        ['Strengths', si.strengths],
        ['Weaknesses', si.weaknesses],
        ['Extracurricular Activities', si.extracurricular_activities],
        ['Won Prizes in School', si.won_prizes_in_school],
        ['Part-Time Job (Past 3 Yrs)', si.part_time_job_past_3_years],
        ['Jobs Count / Role', join(si.part_time_jobs_count, si.job_role)],
        ['Salary / Duration', join(si.job_salary, si.total_duration_months)],
        ['Attend Training 15km Sunday', si.attend_training_15km_sunday],
      ],
      p2: [
        ['Family Type', fb.family_type],
        ['Who Joined Interview', fb.who_joined_interview],
        ['Others Mentioned', fb.who_joined_others],
      ],
      p3: [
        ['Other Source of Income', join(inc.has_other_income, inc.other_income_amount)],
        ['Own Other Assets', join(inc.own_other_assets_or_properties, inc.other_assets_details)],
        ['Debt Amount', join(inc.debt_amount, inc.debt_amount_in_words)],
        ['Plus-2 School Fees', inc.plus_2_school_fees],
        ['Joined College?', inc.have_joined_college],
        ['College & City', inc.college_name_and_city],
        ['Course Name', inc.course_name],
        ['Fees / Semester', inc.college_fees_per_semester],
        ['Fees / Year', inc.college_fees_per_year],
        ['Fee Quota Note', inc.fee_quota_notes],
        ['Planning to Join', inc.planning_to_join_details],
        ['How Pay Fees', inc.how_pay_college_fees],
        ['Health Issues', join(inc.has_health_issues, inc.health_issues_details)],
        ['Student Phone Model', inc.student_phone_model],
      ],
      p4: [
        ['Total Family Members', fbc.total_family_members_living],
        ['House Ownership', join(fbc.house, fbc.rent_or_lease_amount)],
        ['Type of House', fbc.type_of_house],
        ['Type of Ceiling', fbc.type_of_ceiling],
        ['Other Expensive Appliances', fbc.other_expensive_appliances],
        ['Bathroom', fbc.bathroom],
        ['Kitchen Type', fbc.kitchen_type],
        ['Assets', Array.isArray(fbc.assets) ? fbc.assets.join(', ') : fbc.assets],
        ['Assets (Others)', fbc.assets_others],
        ['Last Electricity Bill', fbc.last_electricity_bill],
        ['Other Properties', join(fbc.grandparents_parents_student_assets, fbc.grandparents_parents_student_assets_details)],
        ['Other Income', join(fbc.other_source_of_income, fbc.other_source_of_income_details)],
        ['Has Loans?', fbc.has_loans],
        ['2-Wheeler', join(fbc.has_2_wheeler, fbc.num_two_wheelers, fbc.two_wheeler_names)],
      ],
      p5: [
        ['First Impression (Student)', vf.first_impression_student],
        ['Clarity Rating', vf.clarity_rating],
        ['Confidence Level', vf.confidence_level],
        ['Hard Work Needed', vf.hard_work_needed],
        ['Personal Motivation', vf.personal_motivation],
        ['Social Skill', vf.social_skill],
        ['Regularly Attend Training', vf.regularly_attend_training],
        ['First Impression (Family)', vf.first_impression_family],
        ['Recommend Student?', vf.recommend_student],
        ['Comments', vf.comments],
      ],
      p6: [
        ['First Impression (Student)', fin.first_impression_student],
        ['First Impression (Family)', fin.first_impression_family],
        ['Confidence Level', fin.confidence_level],
        ['Financial Need Comments', fin.financial_need_comments],
        ['Regularly Attend Training', fin.regularly_attend_training],
        ['Hard Work Needed', fin.hard_work_needed],
        ['Will Recommend?', fin.will_recommend],
        ['Skill & Training Comments', fin.skill_training_and_other_comments],
      ],
    };
    const count = (id) => sections[id].filter(([, v]) => filled(v)).length;
    const totalAnswered = Object.keys(sections).reduce((n, id) => n + count(id), 0);
    const totalFields = Object.keys(sections).reduce((n, id) => n + sections[id].length, 0);

    const recommend = vf.recommend_student || fin.will_recommend;
    const loans = (fbc.loan_details || []).length;
    const glance = [
      ['Family type', fb.family_type || '—', ''],
      ['College', join(inc.college_name_and_city) || r.college_name || '—', ''],
      ['Fees / year', inc.college_fees_per_year || '—', ''],
      ['Loans', loans || (isYes(fbc.has_loans) ? 'Yes' : '0'), loans || isYes(fbc.has_loans) ? 'text-marker' : ''],
      ['Recommended', recommend || '—', isYes(recommend) ? 'text-ok' : isNo(recommend) ? 'text-danger' : ''],
    ];

    const jump = (id) => {
      setActiveSection(id);
      document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    };

    return (
      <Page>
        <DetailHeader
          onBack={() => setSelectedId(null)}
          nav={nav}
          avatar={<Avatar name={r.student_name} fallback={r.applicant_id || r.file_name} tone="accent" size="md" />}
          title={r.student_name || r.applicant_id || r.file_name}
          badge={<StatusPill status={pillStatus(r.status)} />}
          meta={
            <span className="font-mono">
              Applicant ID <span className="text-ink">{r.applicant_id || '—'}</span>
              {r.token_number ? ` · Token ${r.token_number}` : ''}
              {r.interviewer_name ? ` · Interviewer ${r.interviewer_name}` : ''}
            </span>
          }
          actions={
            <div className="flex flex-wrap items-center gap-2">
              {(() => {
                const syncMap = r.zoho_sync_status || {};
                const allSynced =
                  ['family_background', 'parent_interview', 'student_interview', 'volunteer_feedback', 'final_interview'].every(
                    (k) => syncMap[k]?.status === 'done' && syncMap[k]?.recordId,
                  );
                if (allSynced) {
                  return (
                    <span className="inline-flex items-center gap-1.5 rounded-full border border-ok/30 bg-ok/10 px-2.5 py-1 text-[11px] font-semibold text-ok">
                      <CheckCircle2 size={12} /> Synced to Zoho
                    </span>
                  );
                }
                return (
                  <Button size="sm" icon={FolderSync} loading={pushingZoho} onClick={() => handlePushZoho(r.id)}>
                    Push to Zoho
                  </Button>
                );
              })()}
              <Button variant="outline" size="sm" icon={Code2} onClick={() => setShowRawJson((v) => !v)}>
                {showRawJson ? 'Structured view' : 'Raw JSON'}
              </Button>
              {!showRawJson && (
                <Button variant="outline" size="sm" icon={hideEmpty ? Eye : EyeOff} onClick={() => setHideEmpty((v) => !v)}>
                  {hideEmpty ? 'Show empty fields' : 'Hide empty fields'}
                </Button>
              )}
            </div>
          }
          footer={
            <div className="space-y-2">
              {r.error_message && <ErrorBanner>{r.error_message}</ErrorBanner>}
              <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                <span className="mr-1 font-semibold text-muted">Zoho Creator:</span>
                {[
                  ['student_interview', 'Student Interview', 'OCR_View_Student_Interview_Report'],
                  ['parent_interview', 'Parent Interview', 'OCR_View_All_Parent_Interview_Report'],
                  ['family_background', 'Family Background', 'OCR_View_All_Family_Background_Report'],
                  ['volunteer_feedback', 'Volunteer Ratings', 'OCR_View_All_Volunteer_Ratings_Report'],
                  ['final_interview', 'Final Interview', 'OCR_View_All_Final_Interview_Report'],
                ].map(([k, lbl, rpt]) => {
                  const st = r.zoho_sync_status?.[k];
                  const ok = st?.status === 'done';
                  const err = st?.status === 'error';
                  return (
                    <a
                      key={k}
                      href={`https://creatorapp.zoho.com/teameverest/iatc-selection-one-app#Report:${rpt}${st?.recordId ? `?ID=${encodeURIComponent(st.recordId)}` : ''}`}
                      target="_blank"
                      rel="noreferrer"
                      title={err ? st.error : ok ? `Open Zoho record ${st.recordId || ''}` : 'Not synced yet'}
                      className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 font-medium transition hover:opacity-80 ${
                        ok
                          ? 'border-ok/35 bg-ok/10 text-ok'
                          : err
                            ? 'border-danger/35 bg-danger/10 text-danger'
                            : 'border-line bg-sunk/60 text-muted'
                      }`}
                    >
                      <span className={`h-1.5 w-1.5 rounded-full ${ok ? 'bg-ok' : err ? 'bg-danger' : 'bg-muted/50'}`} />
                      {lbl}
                      {ok && st?.recordId && <span className="font-mono text-[10px] opacity-80">#{st.recordId.slice(-6)}</span>}
                    </a>
                  );
                })}
              </div>
            </div>
          }
        />

        {showRawJson ? (
          <OutputBlock
            icon={Code2}
            title="Complete extracted JSON"
            badge="6 pages merged"
            status={pillStatus(r.status)}
            text={JSON.stringify(d, null, 2)}
            sourceInfo={r.file_name}
            notify={notify}
          />
        ) : (
          <div className="grid gap-5 lg:grid-cols-[190px_minmax(0,1fr)]">
            <nav aria-label="Interview pages" className="hidden self-start lg:sticky lg:top-4 lg:block">
              <ul className="space-y-0.5 rounded-2xl border border-line/75 bg-surface/85 p-2 shadow-sm">
                {SECTION_NAV.map(([id, label, Icon]) => {
                  const a = count(id);
                  const t = sections[id].length;
                  return (
                    <li key={id}>
                      <button
                        onClick={() => jump(id)}
                        aria-current={activeSection === id ? 'true' : undefined}
                        className={`flex w-full items-center gap-2 rounded-xl px-2.5 py-2 text-left text-xs font-semibold transition ${
                          activeSection === id ? 'bg-accent/12 text-accent' : 'text-muted hover:bg-sunk/60 hover:text-ink'
                        }`}
                      >
                        <Icon size={14} className="flex-none" />
                        <span className="min-w-0 flex-1 truncate">{label}</span>
                        <span className={`font-mono text-[10px] ${a === t ? 'text-ok' : 'text-muted'}`}>{a}/{t}</span>
                      </button>
                    </li>
                  );
                })}
              </ul>
              <p className="mt-3 px-2 text-[10.5px] leading-relaxed text-muted">
                <kbd className="rounded border border-line px-1 font-mono">←</kbd>{' '}
                <kbd className="rounded border border-line px-1 font-mono">→</kbd> switch student ·{' '}
                <kbd className="rounded border border-line px-1 font-mono">Esc</kbd> close
              </p>
            </nav>

            <div className="min-w-0 space-y-5">
              {/* mobile section chips */}
              <div className="-mx-1 flex gap-1.5 overflow-x-auto px-1 pb-1 lg:hidden">
                {SECTION_NAV.map(([id, label]) => (
                  <button
                    key={id}
                    onClick={() => jump(id)}
                    className={`flex-none rounded-full border px-3 py-1 text-[11px] font-bold transition ${
                      activeSection === id ? 'border-accent bg-accent/12 text-accent' : 'border-line bg-surface text-muted'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>

              {/* at a glance */}
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
                {glance.map(([label, value, tone]) => (
                  <div key={label} className="min-w-0 rounded-2xl border border-line/75 bg-surface/85 px-4 py-3 shadow-sm">
                    <p className="text-[11px] font-medium text-muted">{label}</p>
                    <p className={`mt-1 truncate text-sm font-bold ${tone || 'text-ink'}`} title={String(value)}>{value}</p>
                  </div>
                ))}
              </div>

              <div className="flex flex-wrap items-center gap-3 rounded-2xl border border-line/70 bg-surface/70 px-4 py-2.5 text-xs">
                <span className="font-semibold text-ink">Extraction completeness</span>
                <div className="h-1.5 min-w-[120px] flex-1 overflow-hidden rounded-full bg-sunk">
                  <div className="h-full rounded-full bg-accent transition-all" style={{ width: `${totalFields ? (totalAnswered / totalFields) * 100 : 0}%` }} />
                </div>
                <span className="font-mono font-bold text-muted">{totalAnswered}/{totalFields} fields</span>
              </div>

              <SectionCard id="p1" icon={GraduationCap} title="Page 1 · Student interview" badge={r.file_name} answered={count('p1')} total={sections.p1.length}>
                <FieldGrid items={sections.p1} hideEmpty={hideEmpty} notify={notify} />
              </SectionCard>

              <SectionCard id="p2" icon={Users} title="Page 2 · Family background & siblings" answered={count('p2')} total={sections.p2.length}>
                <FieldGrid items={sections.p2} hideEmpty={hideEmpty} notify={notify} />
                {Array.isArray(fb.death_or_separation_details) && fb.death_or_separation_details.length > 0 && (
                  <>
                    <SubHeading>Death / separation details</SubHeading>
                    <MiniTable
                      headers={['Family member', 'Year', 'Reason']}
                      rows={fb.death_or_separation_details.map((x) => [x.family_member, x.year_of_death_separation, x.reason])}
                    />
                  </>
                )}
                <SubHeading>2A · Family details (same house)</SubHeading>
                <MiniTable
                  headers={['Member', 'Name', 'Age', 'Education', 'Occupation', 'Monthly income']}
                  rows={(fb.family_members_in_house || []).map((x) => [x.family_member, x.name, x.age, x.education, x.occupation, x.monthly_income])}
                />
                <SubHeading>2B · Sibling data</SubHeading>
                <MiniTable
                  headers={['Member', 'Name', 'Age', 'Education', 'School / college', 'Fees', 'Occupation', 'Income']}
                  rows={(fb.sibling_data || []).map((x) => [x.family_member, x.name, x.age, x.education, x.school_or_college, x.fees, x.occupation, x.monthly_income])}
                />
              </SectionCard>

              <SectionCard id="p3" icon={Wallet} title="Page 3 · Income & college fees" answered={count('p3')} total={sections.p3.length}>
                <FieldGrid items={sections.p3} hideEmpty={hideEmpty} notify={notify} />
              </SectionCard>

              <SectionCard id="p4" icon={Home} title="Page 4 · Home background check & assets" answered={count('p4')} total={sections.p4.length}>
                <FieldGrid items={sections.p4} hideEmpty={hideEmpty} notify={notify} />
                {Array.isArray(fbc.loan_details) && fbc.loan_details.length > 0 && (
                  <>
                    <SubHeading>Loan details</SubHeading>
                    <MiniTable
                      headers={['Sr. No', 'Purpose', 'Amount taken', 'Pending amount']}
                      rows={fbc.loan_details.map((x) => [x.sr_no, x.loan_purpose, x.loan_amount_taken, x.pending_loan_amount])}
                    />
                  </>
                )}
              </SectionCard>

              <SectionCard id="p5" icon={HeartHandshake} title="Page 5 · Volunteer feedback" answered={count('p5')} total={sections.p5.length}>
                <FieldGrid items={sections.p5} hideEmpty={hideEmpty} notify={notify} />
              </SectionCard>

              <SectionCard id="p6" icon={UserCheck} title="Page 6 · Final interview & skill set" answered={count('p6')} total={sections.p6.length}>
                <FieldGrid items={sections.p6} hideEmpty={hideEmpty} notify={notify} />
              </SectionCard>
            </div>
          </div>
        )}
      </Page>
    );
  }

  /* ───────── Extractions table ───────── */
  if (tab === 'extractions') {
    return (
      <ExtractionTable
        banner={<LiveProgressBanner kpis={kpis} />}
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
        error={error}
        wrapTable={(table) => <DropZone onFile={uploadFile} busy={uploading}>{table}</DropZone>}
        rowKey={(r) => r.id}
        loading={loading && !data}
        onRowClick={(r) => open(r.id)}
        empty={
          records.length ? (
            <p className="px-4 py-10 text-center text-xs text-muted">
              Nothing matches your search or filter. Clear the filter to see all {records.length} extractions.
            </p>
          ) : (
            <EmptyState
              letter="C"
              title="No interviews extracted yet"
              text="Sync your WorkDrive folder, or drop a 6-page TEAM EVEREST in-person interview PDF anywhere on this table."
              action={actionControls}
            />
          )
        }
        columns={[
              { key: 'student_name', header: 'Student', primary: true, render: (r) => r.student_name || r.file_name || '—' },
              { key: 'applicant_id', header: 'Applicant ID', mono: true, render: (r) => r.applicant_id || '—' },
              { key: 'token_number', header: 'Token', mono: true, render: (r) => r.token_number || '—' },
              { key: 'interviewer_name', header: 'Interviewer', muted: true, render: (r) => r.interviewer_name || '—' },
              {
                key: 'college_name',
                header: 'College / course',
                muted: true,
                render: (r) => join(r.college_name, r.course_name) || '—',
              },
              {
                key: 'recommend_student',
                header: 'Recommend',
                render: (r) => (
                  <span className={isYes(r.recommend_student) ? 'font-semibold text-ok' : isNo(r.recommend_student) ? 'font-semibold text-danger' : 'text-muted'}>
                    {r.recommend_student || '—'}
                  </span>
                ),
              },
              { key: 'status', header: 'Status', render: (r) => <StatusPill status={pillStatus(r.status)} /> },
              { key: 'updated_at', header: 'Updated', muted: true, render: (r) => fmtDate(r.updated_at) },
            ]}
          />
    );
  }

  /* ───────── Dashboard ───────── */
  const rate = kpis.total ? Math.round((kpis.succeeded / kpis.total) * 100) : 0;
  const failedRecords = records.filter((r) => r.status === 'failed').slice(0, 5);
  const recYes = records.filter((r) => isYes(r.recommend_student)).length;
  const recNo = records.filter((r) => isNo(r.recommend_student)).length;
  const recStats = { yes: recYes, no: recNo, open: records.length - recYes - recNo };

  return (
    <Page>
      {error && <ErrorBanner>{error}</ErrorBanner>}
      <LiveProgressBanner kpis={kpis} />

      <DropZone onFile={uploadFile} busy={uploading}>
        <Card
          title="WorkDrive folder"
          subtitle="Reads interview PDFs from Zoho WorkDrive and saves each 6-page extraction to Loomi (college_extractions). You can also drop a PDF here."
        >
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
            <label className="sr-only" htmlFor="folder-url">WorkDrive folder URL</label>
            <input
              id="folder-url"
              type="url"
              value={folderUrl}
              onChange={(e) => setFolderUrl(e.target.value)}
              placeholder="https://workdrive.teameverest.ngo/folder/..."
              className="flex-1 rounded-xl border border-line bg-canvas px-3 py-2 text-xs text-ink outline-none transition focus:border-accent focus:ring-2 focus:ring-accent/20"
            />
            <Button
              variant={folderDirty ? 'primary' : 'outline'}
              size="sm"
              icon={Save}
              loading={savingFolder}
              disabled={!folderDirty && !savingFolder}
              onClick={handleSaveFolder}
            >
              {folderDirty ? 'Save' : 'Saved'}
            </Button>
            {actionControls}
          </div>
        </Card>
      </DropZone>

      <HeroSummary
        rate={rate}
        title="College Model extractions"
        subtitle={`${kpis.succeeded} of ${kpis.total} interview PDF(s) extracted`}
        stats={[
          { label: 'extracted', value: kpis.succeeded, tone: 'ok' },
          { label: 'in progress', value: kpis.in_progress, tone: 'marker' },
          { label: 'failed', value: kpis.failed, tone: 'danger' },
        ]}
      />

      <KpiGrid>
        <KpiCard label="Total PDFs" value={kpis.total} icon={GraduationCap} onClick={() => showList('all')} />
        <KpiCard label="Extracted" value={kpis.succeeded} icon={CheckCircle2} tone="ok" progress={rate} onClick={() => showList('done')} />
        <KpiCard label="In progress" value={kpis.in_progress} icon={Clock} tone="marker" onClick={() => showList('in_progress')} />
        <KpiCard label="Failed" value={kpis.failed} icon={AlertTriangle} tone="danger" onClick={() => showList('failed')} />
      </KpiGrid>

      <div className="grid gap-4 lg:grid-cols-3">
        <Card title="Status breakdown">
          <StatusBreakdown
            rows={[
              { key: 'done', label: 'Extracted', count: kpis.succeeded, tone: 'ok' },
              { key: 'in_progress', label: 'In progress', count: kpis.in_progress, tone: 'marker' },
              { key: 'failed', label: 'Failed', count: kpis.failed, tone: 'danger' },
            ]}
            onSelect={(k) => showList(k)}
          />
        </Card>

        <Card title="Recommendation" subtitle="Volunteer verdict on Page 5">
          {records.length === 0 ? (
            <p className="py-4 text-center text-xs text-muted">Appears after the first extraction.</p>
          ) : (
            <div className="space-y-2.5 text-xs">
              {[
                ['Recommended', recStats.yes, 'bg-ok', 'text-ok'],
                ['Not recommended', recStats.no, 'bg-danger', 'text-danger'],
                ['No answer', recStats.open, 'bg-muted/50', 'text-muted'],
              ].map(([label, n, bar, text]) => (
                <div key={label}>
                  <div className="mb-1 flex justify-between font-semibold">
                    <span className="text-ink">{label}</span>
                    <span className={`font-mono ${text}`}>{n}</span>
                  </div>
                  <div className="h-1.5 overflow-hidden rounded-full bg-sunk">
                    <div className={`h-full rounded-full ${bar} transition-all`} style={{ width: `${(n / records.length) * 100}%` }} />
                  </div>
                </div>
              ))}
            </div>
          )}
        </Card>

        <Card title="Needs attention" subtitle="Failed extractions">
          {failedRecords.length === 0 ? (
            <p className="flex items-center justify-center gap-2 py-6 text-xs font-medium text-ok">
              <CheckCircle2 size={15} /> No failures.
            </p>
          ) : (
            <RecordList>
              {failedRecords.map((r) => (
                <RecordRow
                  key={r.id}
                  onClick={() => open(r.id)}
                  title={r.student_name || r.applicant_id || r.file_name}
                  subtitle={r.error_message || 'Extraction failed. Open to inspect.'}
                  subtitleTone="danger"
                  status={<StatusPill status="failed" />}
                />
              ))}
            </RecordList>
          )}
        </Card>
      </div>

      <Card title="Recent extractions" right={<LinkAll onClick={() => showList('all')} />}>
        {loading && !data ? (
          <ListSkeleton />
        ) : records.length === 0 ? (
          <p className="py-6 text-center text-xs text-muted">No interview PDFs yet. Sync the folder above or upload one.</p>
        ) : (
          <RecordList>
            {records.slice(0, 5).map((r) => (
              <RecordRow
                key={r.id}
                onClick={() => open(r.id)}
                title={r.student_name || r.applicant_id || r.file_name}
                subtitle={`${r.applicant_id || 'No ID'} · ${r.file_name} · ${fmtDate(r.updated_at)}`}
                status={pillStatus(r.status)}
              />
            ))}
          </RecordList>
        )}
      </Card>
    </Page>
  );
}