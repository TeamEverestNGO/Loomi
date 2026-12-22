import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowUpRight,
  CheckCircle2,
  CircleDashed,
  Clock,
  Code2,
  Copy,
  Eye,
  EyeOff,
  FolderSync,
  GraduationCap,
  HeartHandshake,
  Home,
  Landmark,
  Loader2,
  RotateCcw,
  Save,
  ThumbsUp,
  Upload,
  UserCheck,
  Users,
  Wallet,
  XCircle,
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
  LinkAll,
  OutputBlock,
  Page,
  RecordList,
  RecordRow,
  StatusPill,
  downloadCsv,
  fmtDate,
} from './ExtractionKit';
import ExtractionTable, { StatusBadge } from './ExtractionTable';
import ZohoBentoDashboard from './ZohoBentoDashboard';

const DEFAULT_FOLDER_URL =
  'https://workdrive.teameverest.ngo/folder/8vaxica96ba92fb484f57bf1dbece04424bf6';

const STATUS_RANK = { extracting: 0, queued: 1, failed: 2, done: 3 };
const SORTS = {
  queue_first: {
    label: 'Queue & active first',
    fn: (a, b) => {
      const ra = STATUS_RANK[a.status] ?? 2;
      const rb = STATUS_RANK[b.status] ?? 2;
      if (ra !== rb) return ra - rb;
      return String(b.updated_at || '').localeCompare(String(a.updated_at || ''));
    },
  },
  newest: {
    label: 'Recently updated',
    fn: (a, b) => String(b.updated_at || '').localeCompare(String(a.updated_at || '')),
  },
  name: {
    label: 'Student A–Z',
    fn: (a, b) => String(a.student_name || '~').localeCompare(String(b.student_name || '~')),
  },
};

const ZOHO_KEYS = ['student_interview', 'parent_interview', 'family_background', 'volunteer_feedback', 'final_interview'];
const ZOHO_REPORTS = [
  ['student_interview', 'Student interview', 'OCR_View_Student_Interview_Report'],
  ['parent_interview', 'Parent interview', 'OCR_View_All_Parent_Interview_Report'],
  ['family_background', 'Family background', 'OCR_View_All_Family_Background_Report'],
  ['volunteer_feedback', 'Volunteer ratings', 'OCR_View_All_Volunteer_Ratings_Report'],
  ['final_interview', 'Final interview', 'OCR_View_All_Final_Interview_Report'],
];
const zohoSyncedCount = (r) => {
  const m = r.zoho_sync_status || {};
  return ZOHO_KEYS.filter((k) => m[k]?.status === 'done' && m[k]?.recordId).length;
};
const hasZohoIssue = (r) => r.status === 'done' && zohoSyncedCount(r) < 5;
const zohoStepState = (r, k) => {
  const st = r.zoho_sync_status?.[k];
  if (st?.status === 'done' && st?.recordId) return 'ok';
  if (st?.status === 'error') return 'error';
  return 'idle';
};

const FILTERS = {
  done: (r) => r.status === 'done',
  in_progress: (r) => ['queued', 'extracting'].includes(r.status),
  failed: (r) => r.status === 'failed' || hasZohoIssue(r),
  zoho_issues: hasZohoIssue,
};

const filled = (v) => v !== null && v !== undefined && String(v).trim() !== '';
const join = (...parts) => parts.filter(filled).join(' · ');
const pillStatus = (s) => (s === 'done' ? 'completed' : s);
const isYes = (v) => /^(yes|y|true)$/i.test(String(v || '').trim());
const isNo = (v) => /^(no|n|false)$/i.test(String(v || '').trim());

const NUM = { fontVariantNumeric: 'tabular-nums' };
const FOCUS = 'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent';

const EXTRACTION_MAP = {
  done: { tone: 'success', label: 'Extracted' },
  queued: { tone: 'warning', label: 'Queued' },
  extracting: { tone: 'running', label: 'Extracting' },
  failed: { tone: 'danger', label: 'Failed' },
};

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
      className={`group/copy -mx-1 inline-flex max-w-full items-start gap-1.5 rounded-md px-1 text-left transition hover:bg-accent/10 ${FOCUS}`}
    >
      <span className="break-words">{String(value)}</span>
      <Copy size={11} className="mt-0.5 flex-none text-accent opacity-0 transition group-hover/copy:opacity-100 group-focus-visible/copy:opacity-100" aria-hidden="true" />
    </button>
  );
}

function FieldGrid({ items, hideEmpty, notify }) {
  const visible = hideEmpty ? items.filter(([, v]) => filled(v)) : items;
  if (visible.length === 0) {
    return <p className="text-xs italic text-muted">Nothing was answered in this part.</p>;
  }
  return (
    <dl className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
      {visible.map(([label, val]) => (
        <div
          key={label}
          className={`rounded-2xl px-3.5 py-3 transition ${
            filled(val)
              ? 'bg-ink/[0.035] hover:bg-ink/[0.06]'
              : 'border border-dashed border-line/70 bg-transparent'
          }`}
        >
          <dt className="text-xs font-medium text-muted">{label}</dt>
          <dd className="mt-1 break-words text-[13px] font-semibold leading-snug text-ink">
            {filled(val) ? (
              <CopyableValue value={val} label={label} notify={notify} />
            ) : (
              <span className="inline-flex items-center gap-1.5 font-medium text-muted/80">
                <CircleDashed size={12} aria-hidden="true" /> Not answered
              </span>
            )}
          </dd>
        </div>
      ))}
    </dl>
  );
}

function SubHeading({ children }) {
  return (
    <div className="mb-1 mt-6 flex items-center gap-3">
      <p className="m-0 text-[13px] font-semibold text-ink">{children}</p>
      <span className="h-px flex-1 bg-line/70" aria-hidden="true" />
    </div>
  );
}

function MiniTable({ headers, rows }) {
  if (!rows || rows.length === 0) {
    return <p className="mt-2 rounded-2xl border border-dashed border-line/70 px-3 py-3 text-center text-xs italic text-muted">No rows recorded.</p>;
  }
  return (
    <div className="mt-2 overflow-x-auto rounded-2xl border border-line/70">
      <table className="w-full border-collapse text-left text-xs">
        <thead className="bg-ink/[0.04] text-xs font-medium text-muted">
          <tr>
            {headers.map((h) => (
              <th key={h} scope="col" className="whitespace-nowrap border-b border-line/70 px-3 py-2.5 font-medium">{h}</th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-line/50 bg-surface">
          {rows.map((row, idx) => (
            <tr key={idx} className="hover:bg-ink/[0.03]">
              {row.map((cell, ci) => (
                <td key={ci} className="px-3 py-2.5 text-ink">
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

/** "7/12" completeness chip. Colour + icon + number, so it reads without colour. */
function CompletePill({ answered, total }) {
  if (!total) return null;
  const pct = Math.round((answered / total) * 100);
  const full = pct === 100;
  const Icon = full ? CheckCircle2 : pct >= 50 ? Clock : AlertTriangle;
  const cls = full ? 'bg-ok/12 text-ok ring-ok/25' : pct >= 50 ? 'bg-marker/12 text-marker ring-marker/25' : 'bg-danger/12 text-danger ring-danger/25';
  return (
    <span
      className={`inline-flex h-6 items-center gap-1 rounded-full px-2 text-[11px] font-semibold ring-1 ring-inset ${cls}`}
      style={NUM}
      title={`${answered} of ${total} fields answered`}
    >
      <Icon size={12} aria-hidden="true" /> {answered}/{total}
    </span>
  );
}

function SectionCard({ id, icon: Icon, title, subtitle, badge, answered, total, children }) {
  return (
    <div id={id} className="scroll-mt-20">
      <Card
        title={
          <span className="inline-flex flex-wrap items-center gap-2.5">
            {Icon && (
              <span className="grid h-8 w-8 place-items-center rounded-xl bg-accent/12 text-accent">
                <Icon size={15} aria-hidden="true" />
              </span>
            )}
            <span>{title}</span>
            {badge && <Chip tone="accent">{badge}</Chip>}
            <CompletePill answered={answered} total={total} />
          </span>
        }
        subtitle={subtitle}
      >
        {children}
      </Card>
    </div>
  );
}

/** Background extraction progress: done / failed / still running, as one segmented bar. */
function LiveProgressBanner({ kpis }) {
  if (!kpis.in_progress) return null;
  const total = kpis.total || 1;
  const pct = Math.round(((kpis.succeeded + kpis.failed) / total) * 100);
  const w = (n) => `${(n / total) * 100}%`;
  return (
    <div role="status" aria-live="polite" className="overflow-hidden rounded-[24px] border border-line bg-surface/95 shadow-sm backdrop-blur-sm">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 px-5 pt-4">
        <div className="flex items-center gap-3">
          <span className="grid size-9 place-items-center rounded-xl bg-accent/12 text-accent">
            <Loader2 size={17} className="animate-spin motion-reduce:animate-none" aria-hidden="true" />
          </span>
          <div>
            <p className="m-0 text-sm font-semibold text-ink">Reading PDFs in the background</p>
            <p className="m-0 text-xs text-muted" style={NUM}>
              {kpis.succeeded} extracted · {kpis.in_progress} remaining{kpis.failed ? ` · ${kpis.failed} failed` : ''}
            </p>
          </div>
        </div>
        <span className="text-2xl font-semibold tracking-tight text-ink" style={NUM}>{pct}%</span>
      </div>
      <div
        className="mx-5 mb-4 mt-3.5 flex h-2 gap-[3px] overflow-hidden rounded-full"
        role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} aria-label="Extraction progress"
      >
        <div className="rounded-full bg-ok transition-all duration-500" style={{ width: w(kpis.succeeded) }} />
        <div className="rounded-full bg-danger transition-all duration-500" style={{ width: w(kpis.failed) }} />
        <div className="flex-1 rounded-full bg-ink/[0.08]" />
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
      className="relative rounded-[28px]"
    >
      {children}
      {(over || busy) && (
        <div className="pointer-events-none absolute inset-0 z-30 grid place-items-center rounded-[28px] border-2 border-dashed border-accent bg-surface/90 backdrop-blur-sm">
          <span className="inline-flex flex-col items-center gap-2 text-center">
            <span className="grid size-12 place-items-center rounded-2xl bg-accent/12 text-accent">
              {busy ? <Loader2 size={22} className="animate-spin motion-reduce:animate-none" aria-hidden="true" /> : <Upload size={22} aria-hidden="true" />}
            </span>
            <span className="text-sm font-semibold text-ink">{busy ? 'Creating PDF & extracting…' : 'Drop to extract'}</span>
            <span className="text-xs text-muted">{busy ? 'This can take a minute' : 'One PDF, or page images (JPG / PNG)'}</span>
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
        <div key={i} className="h-14 animate-pulse rounded-2xl bg-ink/[0.05] motion-reduce:animate-none" />
      ))}
    </div>
  );
}

/** Five tiny bars, one per Zoho report. Used in table rows. */
function ZohoMeter({ record }) {
  if (record.status !== 'done') return <span className="text-xs text-muted">—</span>;
  const cnt = zohoSyncedCount(record);
  const m = record.zoho_sync_status || {};
  const errs = ZOHO_KEYS.filter((k) => m[k]?.status === 'error').map((k) => `${m[k]?.label || k}: ${m[k]?.error}`);
  const tone = cnt === 5 ? 'text-ok' : errs.length ? 'text-danger' : 'text-marker';
  return (
    <span className="inline-flex items-center gap-2" title={errs.join('\n') || `${cnt}/5 Zoho reports synced`}>
      <span className="flex gap-[3px]" aria-hidden="true">
        {ZOHO_KEYS.map((k) => {
          const s = zohoStepState(record, k);
          return <span key={k} className={`h-4 w-1.5 rounded-full ${s === 'ok' ? 'bg-ok' : s === 'error' ? 'bg-danger' : 'bg-ink/15'}`} />;
        })}
      </span>
      <span className={`text-xs font-semibold ${tone}`} style={NUM}>{cnt}/5</span>
    </span>
  );
}

/** Detail view: the five Zoho Creator reports as a tracked checklist. */
function ZohoSyncPanel({ record }) {
  const cnt = zohoSyncedCount(record);
  const errCount = ZOHO_KEYS.filter((k) => zohoStepState(record, k) === 'error').length;
  const done = cnt === 5;
  return (
    <section aria-label="Zoho Creator sync" className="rounded-3xl border border-line/75 bg-surface/85 p-4 shadow-sm sm:p-5">
      <div className="mb-3.5 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2.5">
          <span className="grid size-8 place-items-center rounded-xl bg-accent/12 text-accent"><FolderSync size={15} aria-hidden="true" /></span>
          <h3 className="m-0 text-sm font-semibold text-ink">Zoho Creator sync</h3>
        </div>
        <StatusBadge
          size="sm"
          tone={done ? 'success' : errCount ? 'danger' : 'warning'}
          label={done ? 'All 5 synced' : errCount ? `${errCount} failed · ${cnt}/5 synced` : `${cnt}/5 synced`}
        />
      </div>
      <ul className="m-0 grid list-none gap-2 p-0 sm:grid-cols-2 lg:grid-cols-5">
        {ZOHO_REPORTS.map(([k, lbl, rpt]) => {
          const st = record.zoho_sync_status?.[k];
          const s = zohoStepState(record, k);
          const Icon = s === 'ok' ? CheckCircle2 : s === 'error' ? XCircle : Clock;
          const tone =
            s === 'ok' ? 'border-ok/30 bg-ok/[0.08] text-ok' : s === 'error' ? 'border-danger/30 bg-danger/[0.08] text-danger' : 'border-line/70 bg-ink/[0.03] text-muted';
          const text = s === 'ok' ? `Record #${String(st.recordId).slice(-6)}` : s === 'error' ? 'Sync failed' : 'Not synced yet';
          return (
            <li key={k}>
              <a
                href={`https://creatorapp.zoho.com/teameverest/iatc-selection-one-app#Report:${rpt}${st?.recordId ? `?ID=${encodeURIComponent(st.recordId)}` : ''}`}
                target="_blank"
                rel="noreferrer"
                title={s === 'error' ? st?.error : s === 'ok' ? `Open Zoho record ${st.recordId || ''}` : 'Not synced yet'}
                className={`group flex h-full flex-col gap-1 rounded-2xl border px-3 py-2.5 transition hover:shadow-sm ${tone} ${FOCUS}`}
              >
                <span className="flex items-center justify-between gap-2">
                  <Icon size={15} aria-hidden="true" />
                  <ArrowUpRight size={13} className="opacity-0 transition group-hover:opacity-70 group-focus-visible:opacity-70" aria-hidden="true" />
                </span>
                <span className="text-[13px] font-semibold text-ink">{lbl}</span>
                <span className="text-xs" style={NUM}>{text}</span>
                {s === 'error' && st?.error && <span className="line-clamp-2 text-[11px] leading-snug text-danger/90">{st.error}</span>}
              </a>
            </li>
          );
        })}
      </ul>
    </section>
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
  const [retrying, setRetrying] = useState(false);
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

  /* scroll-spy for the section nav (listens on the actual overflow-y-auto container, not window) */
  useEffect(() => {
    if (!selected || showRawJson || tab !== 'extractions') return undefined;
    const firstEl = document.getElementById(SECTION_NAV[0][0]);
    let scroller = window;
    let p = firstEl?.parentElement;
    while (p && p !== document.body) {
      const oy = getComputedStyle(p).overflowY;
      if ((oy === 'auto' || oy === 'scroll') && p.scrollHeight > p.clientHeight + 2) {
        scroller = p;
        break;
      }
      p = p.parentElement;
    }
    const onScroll = () => {
      const els = SECTION_NAV.map(([id]) => document.getElementById(id)).filter(Boolean);
      if (!els.length) return;
      const isWin = scroller === window;
      const atBottom = isWin
        ? window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 24
        : scroller.scrollTop + scroller.clientHeight >= scroller.scrollHeight - 24;
      if (atBottom) {
        setActiveSection(els[els.length - 1].id);
        return;
      }
      const topRef = isWin ? 0 : scroller.getBoundingClientRect().top;
      let cur = els[0].id;
      for (const el of els) {
        if (el.getBoundingClientRect().top <= topRef + 140) cur = el.id;
      }
      setActiveSection(cur);
    };
    onScroll();
    scroller.addEventListener('scroll', onScroll, { passive: true });
    return () => scroller.removeEventListener('scroll', onScroll);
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

  const handleRetry = async (recordId) => {
    setRetrying(true);
    try {
      const res = await fetch(`/api/college-model/${recordId}/retry`, { method: 'POST' });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.detail || `Retry failed (${res.status})`);
      notify?.('Extraction re-queued');
      await reload(true);
    } catch (e) {
      notify?.(e.message, 'error');
    } finally {
      setRetrying(false);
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

  const actionControls = null;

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
    const overallPct = totalFields ? Math.round((totalAnswered / totalFields) * 100) : 0;

    const recommend = vf.recommend_student || fin.will_recommend;
    const loans = (fbc.loan_details || []).length;
    const hasLoans = loans > 0 || isYes(fbc.has_loans);

    const jump = (id) => {
      setActiveSection(id);
      document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    };

    const glanceCard = (Icon, label, content, key) => (
      <div key={key} className="min-w-0 rounded-3xl border border-line/75 bg-surface/85 p-4 shadow-sm">
        <div className="flex items-center gap-2 text-xs font-medium text-muted">
          <span className="grid size-6 place-items-center rounded-lg bg-ink/[0.06]"><Icon size={13} aria-hidden="true" /></span>
          {label}
        </div>
        <div className="mt-2.5 min-w-0 text-sm font-semibold text-ink">{content}</div>
      </div>
    );
    const truncated = (v) => <p className="m-0 truncate" title={String(v)}>{v}</p>;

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
              {r.status === 'failed' && (
                <Button size="sm" icon={RotateCcw} loading={retrying} onClick={() => handleRetry(r.id)}>
                  Retry extraction
                </Button>
              )}
              {zohoSyncedCount(r) === 5 ? (
                <StatusBadge tone="success" label="Synced to Zoho" />
              ) : (
                <Button size="sm" icon={FolderSync} loading={pushingZoho} onClick={() => handlePushZoho(r.id)}>
                  {zohoSyncedCount(r) > 0 ? 'Retry Zoho sync' : 'Push to Zoho'}
                </Button>
              )}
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
          footer={r.error_message ? <ErrorBanner>{r.error_message}</ErrorBanner> : null}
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
          <div className="grid gap-5 lg:grid-cols-[210px_minmax(0,1fr)]">
            <nav aria-label="Interview pages" className="hidden self-start lg:sticky lg:top-4 lg:block">
              <ul className="m-0 list-none space-y-0.5 rounded-3xl border border-line/75 bg-surface/85 p-2 shadow-sm">
                {SECTION_NAV.map(([id, label, Icon]) => {
                  const a = count(id);
                  const t = sections[id].length;
                  const on = activeSection === id;
                  const complete = a === t;
                  return (
                    <li key={id}>
                      <button
                        type="button"
                        onClick={() => jump(id)}
                        aria-current={on ? 'true' : undefined}
                        className={`relative w-full rounded-2xl px-3 py-2.5 text-left transition ${FOCUS} ${on ? 'bg-accent/12' : 'hover:bg-ink/[0.04]'}`}
                      >
                        <span className={`flex items-center gap-2 text-[13px] font-semibold ${on ? 'text-accent' : 'text-ink'}`}>
                          <Icon size={14} className="flex-none" aria-hidden="true" />
                          <span className="min-w-0 flex-1 truncate">{label}</span>
                          {complete ? <CheckCircle2 size={13} className="flex-none text-ok" aria-label="Complete" /> : <span className="text-[11px] font-medium text-muted" style={NUM}>{a}/{t}</span>}
                        </span>
                        <span className="mt-2 block h-1 overflow-hidden rounded-full bg-ink/[0.08]" aria-hidden="true">
                          <span className={`block h-full rounded-full transition-all duration-500 ${complete ? 'bg-ok' : 'bg-accent'}`} style={{ width: `${t ? (a / t) * 100 : 0}%` }} />
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
              <p className="mt-3 px-2 text-[11px] leading-relaxed text-muted">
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
                    type="button"
                    onClick={() => jump(id)}
                    className={`flex-none rounded-full border px-3.5 py-1.5 text-xs font-semibold transition ${FOCUS} ${
                      activeSection === id ? 'border-accent bg-accent/12 text-accent' : 'border-line bg-surface text-muted'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>

              {/* at a glance */}
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
                {glanceCard(Users, 'Family type', truncated(fb.family_type || '—'), 'family')}
                {glanceCard(GraduationCap, 'College', truncated(join(inc.college_name_and_city) || r.college_name || '—'), 'college')}
                {glanceCard(Wallet, 'Fees / year', truncated(inc.college_fees_per_year || '—'), 'fees')}
                {glanceCard(
                  Landmark,
                  'Loans',
                  hasLoans
                    ? <StatusBadge size="sm" tone="warning" label={loans ? `${loans} ${loans === 1 ? 'loan' : 'loans'}` : 'Yes'} />
                    : <StatusBadge size="sm" tone="success" label="None" />,
                  'loans',
                )}
                {glanceCard(
                  ThumbsUp,
                  'Recommended',
                  isYes(recommend)
                    ? <StatusBadge size="sm" tone="success" label="Yes" />
                    : isNo(recommend)
                      ? <StatusBadge size="sm" tone="danger" label="No" />
                      : <StatusBadge size="sm" tone="neutral" label={recommend || 'No verdict'} />,
                  'recommend',
                )}
              </div>

              {/* completeness map: one segment per page, click to jump */}
              <section aria-label="Extraction completeness" className="rounded-3xl border border-line/75 bg-surface/85 p-4 shadow-sm sm:p-5">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <h3 className="m-0 text-sm font-semibold text-ink">Extraction completeness</h3>
                  <p className="m-0 text-xs text-muted" style={NUM}>
                    <span className="text-xl font-semibold tracking-tight text-ink">{overallPct}%</span> · {totalAnswered} of {totalFields} fields
                  </p>
                </div>
                <div className="mt-3 flex gap-1.5">
                  {SECTION_NAV.map(([id, label]) => {
                    const a = count(id);
                    const t = sections[id].length;
                    const full = a === t;
                    return (
                      <button
                        key={id}
                        type="button"
                        onClick={() => jump(id)}
                        title={`${label}: ${a}/${t}`}
                        aria-label={`${label}: ${a} of ${t} fields. Jump to section`}
                        style={{ flexGrow: t, flexBasis: 0 }}
                        className={`group relative h-2.5 overflow-hidden rounded-full bg-ink/[0.08] transition-transform hover:scale-y-150 ${FOCUS}`}
                      >
                        <span className={`absolute inset-y-0 left-0 rounded-full transition-all duration-500 ${full ? 'bg-ok' : 'bg-accent'}`} style={{ width: `${t ? (a / t) * 100 : 0}%` }} />
                      </button>
                    );
                  })}
                </div>
              </section>

              <ZohoSyncPanel record={r} />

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
                <SubHeading>Family details (same house)</SubHeading>
                <MiniTable
                  headers={['Member', 'Name', 'Age', 'Education', 'Occupation', 'Monthly income']}
                  rows={(fb.family_members_in_house || []).map((x) => [x.family_member, x.name, x.age, x.education, x.occupation, x.monthly_income])}
                />
                <SubHeading>Sibling data</SubHeading>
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
    // The primary cell falls back to the file name, so give the table a ready-made label.
    const tableRows = view.rows.map((r) => ({ ...r, _name: r.student_name || r.file_name || '—' }));
    const rowTone = (r) =>
      r.status === 'failed' || hasZohoIssue(r)
        ? 'danger'
        : ['queued', 'extracting'].includes(r.status)
          ? 'running'
          : r.status === 'done'
            ? 'success'
            : undefined;

    return (
      <ExtractionTable
        banner={<LiveProgressBanner kpis={kpis} />}
        view={view}
        rows={tableRows}
        placeholder="Search student, applicant ID, token, college…"
        filters={[
          { id: 'all', label: 'All', count: records.length },
          { id: 'done', label: 'Extracted', count: kpis.succeeded, tone: 'success' },
          { id: 'in_progress', label: 'In progress', count: kpis.in_progress, tone: 'running' },
          { id: 'zoho_issues', label: 'Zoho < 5/5', count: records.filter(hasZohoIssue).length, tone: 'warning' },
          { id: 'failed', label: 'Failed', count: records.filter(FILTERS.failed).length, tone: 'danger' },
        ]}
        rowTone={rowTone}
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
            <p className="px-4 py-10 text-center text-sm text-muted">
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
          {
            key: '_name',
            header: 'Student',
            primary: true,
            width: 'minmax(0,1.7fr)',
            sub: (r) => r.applicant_id || r.file_name,
          },
          {
            key: 'college_name',
            header: 'College / course',
            muted: true,
            width: 'minmax(0,1.4fr)',
            render: (r) => {
              const s = join(r.college_name, r.course_name) || '—';
              return <span className="block truncate" title={s}>{s}</span>;
            },
          },
          {
            key: 'interviewer_name',
            header: 'Interviewer',
            muted: true,
            render: (r) => {
              const s = r.interviewer_name || '—';
              return <span className="block truncate" title={s}>{s}</span>;
            },
          },
          {
            key: 'recommend_student',
            header: 'Recommend',
            render: (r) =>
              isYes(r.recommend_student) ? <StatusBadge size="sm" tone="success" label="Yes" />
                : isNo(r.recommend_student) ? <StatusBadge size="sm" tone="danger" label="No" />
                  : <StatusBadge size="sm" tone="neutral" label={r.recommend_student || 'No verdict'} />,
          },
          {
            key: 'status',
            header: 'Extraction',
            render: (r) => {
              const m = EXTRACTION_MAP[r.status];
              return <StatusBadge size="sm" value={r.status} tone={m?.tone} label={m?.label} />;
            },
          },
          { key: 'zoho_sync_status', header: 'Zoho sync', render: (r) => <ZohoMeter record={r} /> },
          { key: 'updated_at', header: 'Updated', muted: true, render: (r) => <span className="whitespace-nowrap">{fmtDate(r.updated_at)}</span> },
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
            <div className="relative flex-1">
              <FolderSync size={15} aria-hidden="true" className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-muted" />
              <input
                id="folder-url"
                type="url"
                value={folderUrl}
                onChange={(e) => setFolderUrl(e.target.value)}
                placeholder="https://workdrive.teameverest.ngo/folder/..."
                className="h-10 w-full rounded-2xl border border-transparent bg-ink/[0.05] pl-10 pr-3 text-[13px] text-ink outline-none transition placeholder:text-muted hover:bg-ink/[0.07] focus:border-accent focus:bg-surface focus:ring-2 focus:ring-accent/20"
              />
            </div>
            <Button
              variant={folderDirty ? 'primary' : 'outline'}
              size="sm"
              icon={folderDirty ? Save : CheckCircle2}
              loading={savingFolder}
              disabled={!folderDirty && !savingFolder}
              onClick={handleSaveFolder}
            >
              {folderDirty ? 'Save link' : 'Saved'}
            </Button>
            {actionControls}
          </div>
        </Card>
      </DropZone>

      <ZohoBentoDashboard
        records={records}
        totalCount={kpis.total}
        successRate={rate}
        issuesCount={kpis.failed}
        totalLabel="Total PDFs"
        subtitle="From College Model WorkDrive"
        okStatuses={['done']}
        badStatuses={['failed']}
        chips={[
          { key: 'done', label: 'Extracted', n: kpis.succeeded, dot: 'bg-ok' },
          { key: 'in_progress', label: 'In progress', n: kpis.in_progress, dot: 'bg-marker' },
          { key: 'failed', label: 'Failed', n: kpis.failed, dot: 'bg-danger' },
        ]}
        treemapTitle="Extraction & Zoho verdicts"
        treemapTabs={[
          {
            id: 'status',
            label: 'Extraction',
            getValue: (r) => (r.status === 'done' ? 'Extracted' : r.status === 'failed' ? 'Invalid' : 'In progress'),
          },
          {
            id: 'recommend',
            label: 'Recommend',
            getValue: (r) => (isYes(r.recommend_student) ? 'Approved' : isNo(r.recommend_student) ? 'Rejected' : 'Review'),
          },
          {
            id: 'zoho',
            label: 'Zoho Sync',
            getValue: (r) => {
              const vals = Object.values(r.zoho_sync_status || {});
              const doneCnt = vals.filter((s) => s?.status === 'done').length;
              if (doneCnt >= 5) return 'Synced';
              if (vals.some((s) => s?.status === 'error')) return 'Review';
              return 'Pending';
            },
          },
        ]}
        groupTitle="Interviews by"
        dims={[
          { label: 'College', getValue: (r) => r.college_name || 'Unspecified' },
          { label: 'Course', getValue: (r) => r.course_name || 'Unspecified' },
          { label: 'Family', getValue: (r) => r.family_type || 'Unspecified' },
        ]}
        onShowList={showList}
      />

      {failedRecords.length > 0 && (
        <Card title="Needs attention" subtitle="Failed extractions">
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
        </Card>
      )}

      <Card title="Recent extractions" right={<LinkAll onClick={() => showList('all')} />}>
        {loading && !data ? (
          <ListSkeleton />
        ) : records.length === 0 ? (
          <p className="py-8 text-center text-sm text-muted">No interview PDFs yet. Sync the folder above or upload one.</p>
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