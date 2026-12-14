import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle, CalendarDays, CheckCircle2, ClipboardList, Clock, Copy, Download, ExternalLink, Eye, EyeOff, GraduationCap, HeartPulse, Home,
  Send, Trash2, Users, Wallet,
} from 'lucide-react';
import { Button } from '../ui/kit';
import Modal, { ModalBody, ModalFooter, isModalOpen } from '../ui/Modal';
import { ago, parseDate } from '../admin/adminHelpers';
import { useExtractionData, useListView } from './useExtractionData';
import { HeroSummary } from './ExtractionKit';
import {
  Avatar, BarList, Card, DailyChart, DataTable, DetailHeader, EmptyState, ErrorBanner, ExternalLinkChip, Field, FieldGrid,
  KpiCard, KpiGrid, LinkAll, ListToolbar, OutputBlock, Page, RecordList, RecordRow, SectionCard, SelectionBar, Skeleton,
  StatusBreakdown, StatusPill, SubTable, YesNoPill, countBy, downloadCsv, fmtDate, yes, STATUS,
} from './ExtractionKit';

const ts = (s) => parseDate(s)?.getTime() || 0;
const SORTS = {
  newest: { label: 'Recently updated', fn: (a, b) => ts(b.updated_at) - ts(a.updated_at) },
  oldest: { label: 'Oldest first', fn: (a, b) => ts(a.updated_at) - ts(b.updated_at) },
  name: { label: 'Student A–Z', fn: (a, b) => String(a.student_full_name || '~').localeCompare(String(b.student_full_name || '~')) },
  visit: { label: 'Visit date', fn: (a, b) => String(b.date_of_visit || '').localeCompare(String(a.date_of_visit || '')) },
};
const FILTERS = {
  synced: (r) => r.status === 'synced',
  in_progress: (r) => ['queued', 'processing', 'extracted'].includes(r.status),
  error: (r) => r.status === 'error',
};
const CSV_COLS = ['display_applicant_id', 'applicant_id', 'student_full_name', 'gender', 'volunteer_name', 'date_of_visit', 'house_ownership', 'electricity_bill', 'recommend_student', 'status', 'zoho_record_id', 'updated_at'];
const SECTIONS = [['profile', 'Profile & visit', ClipboardList], ['family', 'Family', Users], ['housing', 'Housing', Home], ['finance', 'Financial', Wallet], ['health', 'Health & notes', HeartPulse]];
const STEPS = [['queued', 'Queued'], ['processing', 'Extracting'], ['extracted', 'Extracted'], ['synced', 'Synced to Zoho']];

/* Fields that count toward each section's completeness. */
const SECTION_KEYS = {
  profile: ['display_applicant_id', 'student_full_name', 'gender', 'volunteer_name', 'co_volunteer_name', 'date_of_visit'],
  family: ['family_status', 'photo_kept_at_home', 'govt_id_verified'],
  housing: ['house_ownership', 'rent_amount', 'type_of_home', 'type_of_ceiling', 'num_bedrooms', 'bedroom_type', 'bathroom_type', 'kitchen_type'],
  finance: ['assets_at_home', 'electricity_bill', 'has_other_assets', 'has_other_income', 'income_type', 'has_loans', 'college_fee', 'fee_without_scholarship', 'fee_management_plan'],
  health: ['has_health_issues', 'study_3_years_commitment', 'can_attend_training_15km', 'parent_ready_skill_classes', 'recommend_student', 'health_issues', 'other_scholarships_details', 'volunteer_opinion', 'additional_comments'],
};

const filled = (v) => v !== null && v !== undefined && String(v).trim() !== '';
const name = (r) => r.student_full_name || r.display_applicant_id || r.applicant_id;
const isNo = (v) => String(v || '').trim().toLowerCase() === 'no';
const progressOf = (rec, id) => {
  const keys = SECTION_KEYS[id];
  return [keys.filter((k) => filled(rec[k])).length, keys.length];
};

/** Field that can hide itself when empty. */
function F({ hide, value, ...rest }) {
  if (hide && !filled(value)) return null;
  return <Field value={value} {...rest} />;
}

function StatusSteps({ status }) {
  const idx = STEPS.findIndex(([k]) => k === status);
  const failed = status === 'error';
  return (
    <ol aria-label="Pipeline progress" className="flex flex-wrap items-center gap-x-2 gap-y-1.5 text-[11px] font-semibold">
      {STEPS.map(([k, label], i) => {
        const done = !failed && i <= idx;
        const current = !failed && i === idx && status !== 'synced';
        return (
          <li key={k} className="flex items-center gap-2" aria-current={current ? 'step' : undefined}>
            <span className={`inline-flex items-center gap-1.5 ${done ? 'text-ok' : 'text-muted'}`}>
              <span className={`grid h-4 w-4 place-items-center rounded-full border text-[9px] ${done ? 'border-ok bg-ok text-white' : 'border-line bg-surface'} ${current ? 'ring-2 ring-ok/30' : ''}`}>{done && '✓'}</span>{label}
            </span>
            {i < STEPS.length - 1 && <span className={`h-px w-6 ${done && i < idx ? 'bg-ok' : 'bg-line'}`} />}
          </li>
        );
      })}
      {failed && <li><StatusPill status="error" /></li>}
    </ol>
  );
}

function Progress({ rec, id }) {
  const [a, t] = progressOf(rec, id);
  return (
    <div className="mb-3 flex items-center gap-2.5 text-[11px] text-muted">
      <div className="h-1 w-24 overflow-hidden rounded-full bg-sunk">
        <div className={`h-full rounded-full ${a === t ? 'bg-ok' : 'bg-accent'}`} style={{ width: `${t ? (a / t) * 100 : 0}%` }} />
      </div>
      <span className="font-mono">{a} of {t} answered</span>
    </div>
  );
}

function CopyId({ value, notify }) {
  if (!value) return null;
  return (
    <button
      type="button"
      title="Copy applicant ID"
      aria-label="Copy applicant ID"
      onClick={async () => {
        try { await navigator.clipboard.writeText(String(value)); notify?.(`Copied ${value}`); }
        catch { notify?.('Copy is not available in this browser', 'error'); }
      }}
      className="inline-grid h-5 w-5 place-items-center rounded-md text-muted transition hover:bg-accent/10 hover:text-accent"
    >
      <Copy size={11} />
    </button>
  );
}

/* ───────────────────────── detail ───────────────────────── */
function RecordDetail({ rec, onBack, onResync, onDelete, resyncing, notify, nav }) {
  const [view, setView] = useState('structured');
  const [active, setActive] = useState('profile');
  const [hideEmpty, setHideEmpty] = useState(false);

  useEffect(() => {
    if (view !== 'structured') return undefined;
    const els = SECTIONS.map(([id]) => document.getElementById(id)).filter(Boolean);
    const io = new IntersectionObserver((entries) => {
      const vis = entries.filter((e) => e.isIntersecting).sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top)[0];
      if (vis) setActive(vis.target.id);
    }, { rootMargin: '-10% 0px -70% 0px' });
    els.forEach((el) => io.observe(el));
    return () => io.disconnect();
  }, [view, rec.applicant_id]);

  const jump = (id) => document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' });

  const glance = [
    ['Family members', rec.family_members?.length ?? 0, ''],
    ['Other income', rec.other_income_sources?.length ?? 0, ''],
    ['Loans', rec.loan_details?.length ?? 0, rec.loan_details?.length ? 'text-marker' : ''],
    ['Health issues', rec.has_health_issues || '—', yes(rec.has_health_issues) ? 'text-danger' : ''],
    ['Recommended', rec.recommend_student || '—', yes(rec.recommend_student) ? 'text-ok' : isNo(rec.recommend_student) ? 'text-danger' : ''],
  ];

  // Things a reviewer should see before reading anything else.
  const flags = [];
  if (isNo(rec.recommend_student)) flags.push(['danger', 'Volunteer does not recommend this student']);
  if (yes(rec.has_health_issues)) flags.push(['danger', 'Health issues reported']);
  if (rec.loan_details?.length) flags.push(['marker', `${rec.loan_details.length} loan${rec.loan_details.length === 1 ? '' : 's'} recorded`]);
  if (!filled(rec.recommend_student)) flags.push(['marker', 'No recommendation extracted']);

  const urls = rec.zoho_urls;
  const displayId = rec.display_applicant_id || rec.applicant_id;

  return (
    <Page className="!max-w-6xl !p-4 sm:!p-6">
      <DetailHeader onBack={onBack} nav={nav}
        avatar={<Avatar name={rec.student_full_name} fallback={rec.applicant_id} size="lg" />}
        title={name(rec)} badge={<StatusPill status={rec.status} />}
        meta={<>
          <span className="inline-flex items-center gap-1 font-mono">ID <span className="font-semibold text-ink">{displayId}</span><CopyId value={displayId} notify={notify} /></span>
          {rec.gender && <span>{rec.gender}</span>}
          {rec.volunteer_name && <span className="inline-flex items-center gap-1"><Users size={12} />{rec.volunteer_name}{rec.co_volunteer_name ? ` + ${rec.co_volunteer_name}` : ''}</span>}
          {rec.date_of_visit && <span className="inline-flex items-center gap-1"><CalendarDays size={12} />{rec.date_of_visit}</span>}
          <span className="inline-flex items-center gap-1"><Clock size={12} />Updated {fmtDate(rec.updated_at)}</span>
        </>}
        actions={<>
          <Button variant="outline" size="sm" icon={Send} loading={resyncing} onClick={() => onResync(rec.applicant_id)}>{rec.zoho_record_id ? 'Re-sync to Zoho' : 'Push to Zoho'}</Button>
          <Button variant="danger" size="sm" icon={Trash2} onClick={() => onDelete(rec)}>Delete</Button>
        </>}
        footer={<>
          <StatusSteps status={rec.status} />
          {urls && <div className="flex flex-wrap gap-1.5">
            <ExternalLinkChip primary href={urls.target_report}>Home Visit Report <ExternalLink size={11} /></ExternalLinkChip>
            <ExternalLinkChip href={urls.source_report}>Source Report <ExternalLink size={11} /></ExternalLinkChip>
            <ExternalLinkChip href={urls.student_signup}>Student Signup <ExternalLink size={11} /></ExternalLinkChip>
          </div>}
        </>} />

      {rec.sync_error && <ErrorBanner>{rec.sync_error}</ErrorBanner>}

      {flags.length > 0 && (
        <ul aria-label="Review flags" className="flex flex-wrap gap-1.5 text-[11px] font-semibold">
          {flags.map(([tone, text]) => (
            <li key={text} className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 ${tone === 'danger' ? 'border-danger/30 bg-danger/10 text-danger' : 'border-marker/30 bg-marker/10 text-marker'}`}>
              <AlertTriangle size={11} />{text}
            </li>
          ))}
        </ul>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2">
        <div role="tablist" aria-label="View" className="flex w-fit rounded-xl border border-line bg-canvas/70 p-0.5 text-xs">
          {[['structured', 'Structured form'], ['markdown', 'Raw markdown']].map(([id, label]) => (
            <button key={id} role="tab" aria-selected={view === id} onClick={() => setView(id)} className={`rounded-lg px-3 py-1.5 font-semibold transition ${view === id ? 'bg-accent text-accent-ink shadow-sm' : 'text-muted hover:text-ink'}`}>{label}</button>
          ))}
        </div>
        {view === 'structured' && (
          <Button variant="outline" size="sm" icon={hideEmpty ? Eye : EyeOff} onClick={() => setHideEmpty((v) => !v)}>
            {hideEmpty ? 'Show empty fields' : 'Hide empty fields'}
          </Button>
        )}
      </div>

      {view === 'markdown' ? (
        <OutputBlock title="Extracted markdown" badge="Home visit skill" text={rec.full_markdown} emptyText="(No markdown extracted yet)" notify={notify} maxH="max-h-[70vh]" />
      ) : (
        <div className="grid gap-5 lg:grid-cols-[190px_minmax(0,1fr)]">
          <nav aria-label="Sections" className="hidden self-start lg:sticky lg:top-4 lg:block">
            <ul className="space-y-0.5 rounded-2xl border border-line/75 bg-surface/85 p-2 shadow-sm">
              {SECTIONS.map(([id, label, Icon]) => {
                const [a, t] = progressOf(rec, id);
                return (
                  <li key={id}>
                    <button onClick={() => jump(id)} aria-current={active === id ? 'true' : undefined}
                      className={`flex w-full items-center gap-2 rounded-xl px-2.5 py-2 text-left text-xs font-semibold transition ${active === id ? 'bg-accent/12 text-accent' : 'text-muted hover:bg-sunk/60 hover:text-ink'}`}>
                      <Icon size={14} className="flex-none" />
                      <span className="min-w-0 flex-1 truncate">{label}</span>
                      <span className={`font-mono text-[10px] ${a === t ? 'text-ok' : 'text-muted'}`}>{a}/{t}</span>
                    </button>
                  </li>
                );
              })}
            </ul>
            <p className="mt-3 px-2 text-[10.5px] leading-relaxed text-muted">
              <kbd className="rounded border border-line px-1 font-mono">←</kbd> <kbd className="rounded border border-line px-1 font-mono">→</kbd> switch student · <kbd className="rounded border border-line px-1 font-mono">Esc</kbd> close
            </p>
          </nav>

          <div className="min-w-0 space-y-5">
            <div className="-mx-1 flex gap-1.5 overflow-x-auto px-1 pb-1 lg:hidden">
              {SECTIONS.map(([id, label]) => (
                <button key={id} onClick={() => jump(id)} className={`flex-none rounded-full border px-3 py-1 text-[11px] font-bold transition ${active === id ? 'border-accent bg-accent/12 text-accent' : 'border-line bg-surface text-muted'}`}>{label}</button>
              ))}
            </div>

            <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
              {glance.map(([label, value, tone]) => (
                <div key={label} className="rounded-2xl border border-line/75 bg-surface/85 px-4 py-3 shadow-sm">
                  <p className="text-[11px] font-medium text-muted">{label}</p>
                  <p className={`mt-1 truncate font-mono text-lg font-bold tabular-nums ${tone || 'text-ink'}`} title={String(value)}>{value}</p>
                </div>
              ))}
            </div>

            <SectionCard id="profile" icon={ClipboardList} title="Section 1 — Student profile & visit">
              <Progress rec={rec} id="profile" />
              <FieldGrid>
                <F hide={hideEmpty} label="Application ID" value={rec.display_applicant_id || rec.applicant_id} />
                <F hide={hideEmpty} label="Student Full Name" value={rec.student_full_name} />
                <F hide={hideEmpty} label="Gender" value={rec.gender} />
                <F hide={hideEmpty} label="Volunteer Name" value={rec.volunteer_name} />
                <F hide={hideEmpty} label="Co-Volunteer Name" value={rec.co_volunteer_name} />
                <F hide={hideEmpty} label="Date of Visit" value={rec.date_of_visit} />
              </FieldGrid>
            </SectionCard>

            <SectionCard id="family" icon={Users} title="Section 2 — Family background">
              <Progress rec={rec} id="family" />
              <FieldGrid>
                <F hide={hideEmpty} label="2.1 Family Status" value={rec.family_status} />
                <F hide={hideEmpty} label="2.3 Father/Mother Photo Kept" value={rec.photo_kept_at_home} />
                <F hide={hideEmpty} label="2.4 Govt ID Verified" value={rec.govt_id_verified} />
              </FieldGrid>
              <SubTable title="2.2 Relationship Details" rows={rec.relationship_details} columns={[{ key: 'year_of_death_separation', header: 'Year of Death / Separation' }, { key: 'reason', header: 'Reason' }]} />
              <SubTable title="2.5 Family Members" rows={rec.family_members} columns={[{ key: 'name', header: 'Name' }, { key: 'age', header: 'Age' }, { key: 'education', header: 'Education' }, { key: 'occupation', header: 'Occupation' }, { key: 'annual_income', header: 'Annual Income' }]} />
            </SectionCard>

            <SectionCard id="housing" icon={Home} title="Section 3 — Housing condition">
              <Progress rec={rec} id="housing" />
              <FieldGrid cols={4}>
                <F hide={hideEmpty} label="3.1 House Ownership" value={rec.house_ownership} />
                <F hide={hideEmpty} label="3.1.1 Rent Amount" value={rec.rent_amount} />
                <F hide={hideEmpty} label="3.2 Type of Home" value={rec.type_of_home} />
                <F hide={hideEmpty} label="3.3 Type of Ceiling" value={rec.type_of_ceiling} />
                <F hide={hideEmpty} label="3.4 Number of Bedrooms" value={rec.num_bedrooms} />
                <F hide={hideEmpty} label="3.4.1 Bedroom Type" value={rec.bedroom_type} />
                <F hide={hideEmpty} label="3.5 Bathroom" value={rec.bathroom_type} />
                <F hide={hideEmpty} label="3.6 Kitchen Type" value={rec.kitchen_type} />
              </FieldGrid>
            </SectionCard>

            <SectionCard id="finance" icon={Wallet} title="Section 4 — Financial background">
              <Progress rec={rec} id="finance" />
              <FieldGrid>
                <F hide={hideEmpty} label="4.1 Assets at Home" value={rec.assets_at_home} />
                <F hide={hideEmpty} label="4.2 Last Electricity Bill" value={rec.electricity_bill} />
                <F hide={hideEmpty} label="4.3 Other Assets Owned" value={rec.has_other_assets} />
                <F hide={hideEmpty} label="4.4 Other Income Source" value={rec.has_other_income} />
                <F hide={hideEmpty} label="4.5 Income Type" value={rec.income_type} />
                <F hide={hideEmpty} label="4.6 Any Loans" value={rec.has_loans} />
                <F hide={hideEmpty} label="4.7 College Fee" value={rec.college_fee} />
                <F hide={hideEmpty} label="4.9 Fee Without Scholarship" value={rec.fee_without_scholarship} />
                <F hide={hideEmpty} label="4.8 If Fee Higher, How Manage" value={rec.fee_management_plan} wide />
              </FieldGrid>
              <SubTable title="4.3.1 Other Properties" rows={rec.other_assets} columns={[{ key: 'property_description', header: 'Property' }, { key: 'owner_name', header: 'Owner' }, { key: 'approximate_value', header: 'Approx. Value' }]} />
              <SubTable title="4.4.1 Other Sources of Income" rows={rec.other_income_sources} columns={[{ key: 'source_of_income', header: 'Source' }, { key: 'amount', header: 'Amount' }]} />
              <SubTable title="4.6.1 Loan Details" rows={rec.loan_details} columns={[{ key: 'sr_no', header: 'Sr. No.' }, { key: 'loan_purpose', header: 'Purpose' }, { key: 'loan_amount_taken', header: 'Taken' }, { key: 'pending_loan_amount', header: 'Pending' }]} />
            </SectionCard>

            <SectionCard id="health" icon={HeartPulse} title="Sections 5–8 — Health, commitment & observation">
              <Progress rec={rec} id="health" />
              <FieldGrid>
                <F hide={hideEmpty} label="5.1 Health Issues?" value={rec.has_health_issues} />
                <F hide={hideEmpty} label="6.1 Study 3 Years Commitment" value={rec.study_3_years_commitment} />
                <F hide={hideEmpty} label="6.2 Training within 15 km" value={rec.can_attend_training_15km} />
                <F hide={hideEmpty} label="6.3 Sunday Skill Classes" value={rec.parent_ready_skill_classes} />
                <F hide={hideEmpty} label="8.2 Recommend Student" value={rec.recommend_student} />
                <F hide={hideEmpty} label="5.2 Health Details" value={rec.health_issues} wide />
                <F hide={hideEmpty} label="7.1 Other Scholarships" value={rec.other_scholarships_details} wide />
                <F hide={hideEmpty} label="8.1 Volunteer Opinion" value={rec.volunteer_opinion} wide />
                <F hide={hideEmpty} label="8.3 Additional Comments" value={rec.additional_comments} wide />
              </FieldGrid>
            </SectionCard>
          </div>
        </div>
      )}
    </Page>
  );
}

/* ───────────────────────── panel ───────────────────────── */
export default function HomeVisitPanel({ tab = 'dashboard', setTab, notify }) {
  const { data, loading, error, reload } = useExtractionData('/api/home-visits');
  const [selectedId, setSelectedId] = useState(null);
  const [resyncingId, setResyncingId] = useState(null);
  const [checked, setChecked] = useState(() => new Set());
  const [bulkBusy, setBulkBusy] = useState(false);
  const [toDelete, setToDelete] = useState(null);
  const [deleting, setDeleting] = useState(false);

  const records = data?.records || [];
  const stats = data?.stats || { total: 0, synced: 0, in_progress: 0, error: 0, success_rate: 0 };
  const view = useListView(records, {
    searchKeys: ['display_applicant_id', 'applicant_id', 'student_full_name', 'volunteer_name', 'zoho_record_id', 'zoho_source_record_id'],
    filterFns: FILTERS, sorts: SORTS, defaultSort: 'newest',
  });

  const selected = useMemo(() => (selectedId ? records.find((r) => r.applicant_id === selectedId) || null : null), [records, selectedId]);
  const selIdx = selected ? view.all.findIndex((r) => r.applicant_id === selected.applicant_id) : -1;
  const nav = {
    index: selIdx, total: view.total,
    prev: selIdx > 0 ? view.all[selIdx - 1].applicant_id : null,
    next: selIdx >= 0 && selIdx < view.total - 1 ? view.all[selIdx + 1].applicant_id : null,
    go: setSelectedId,
  };

  // Esc = close record, ← / → = previous / next record
  useEffect(() => {
    if (!selectedId) return undefined;
    const onKey = (e) => {
      if (isModalOpen() || e.metaKey || e.ctrlKey || e.altKey || ['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName)) return;
      if (e.key === 'Escape') setSelectedId(null);
      else if (e.key === 'ArrowLeft' && nav.prev) setSelectedId(nav.prev);
      else if (e.key === 'ArrowRight' && nav.next) setSelectedId(nav.next);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [selectedId, nav.prev, nav.next]);

  // Scroll to the top when switching students so the header is always visible.
  useEffect(() => { if (selectedId) window.scrollTo?.({ top: 0 }); }, [selectedId]);

  const open = (id) => { setTab?.('extractions'); setSelectedId(id); };
  const showList = (f) => { view.setFilter(f); setSelectedId(null); setTab?.('extractions'); };

  const resyncOne = async (id) => {
    const res = await fetch(`/api/home-visits/${encodeURIComponent(id)}/resync`, { method: 'POST' });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(body.detail || `Sync failed (${res.status})`);
    return body;
  };
  const handleResync = async (id) => {
    setResyncingId(id);
    try { const b = await resyncOne(id); notify?.(`Synced ${id} to Zoho (ID: ${b.zoho_record_id || 'OK'})`); }
    catch (e) { notify?.(e.message || 'Zoho sync failed', 'error'); }
    finally { setResyncingId(null); await reload(true); }
  };
  const bulkPush = async () => {
    setBulkBusy(true);
    let ok = 0; let failed = 0;
    for (const id of checked) { try { await resyncOne(id); ok += 1; } catch { failed += 1; } }
    notify?.(`Pushed ${ok} record${ok === 1 ? '' : 's'} to Zoho${failed ? ` · ${failed} failed` : ''}`, failed ? 'error' : undefined);
    setBulkBusy(false); setChecked(new Set()); await reload(true);
  };
  const confirmDelete = async () => {
    if (!toDelete) return;
    setDeleting(true);
    try {
      const id = toDelete.applicant_id;
      const res = await fetch(`/api/home-visits/${encodeURIComponent(id)}`, { method: 'DELETE' });
      if (!res.ok) throw new Error(`Delete failed (${res.status})`);
      notify?.(`Deleted ${toDelete.display_applicant_id || id}`);
      if (selectedId === id) setSelectedId(nav.next || nav.prev || null);
      setToDelete(null); await reload(true);
    } catch (e) { notify?.(e.message || 'Delete failed', 'error'); } finally { setDeleting(false); }
  };

  const emptyState = <EmptyState letter="L" title="No home visits yet" text="Trigger a record from Zoho Creator and it appears here as soon as it is extracted and synced." />;
  const deleteModal = (
    <Modal open={!!toDelete} onClose={() => !deleting && setToDelete(null)} title="Delete this extraction?" size="sm">
      <ModalBody><p className="text-xs text-muted"><strong className="text-ink">{toDelete && name(toDelete)}</strong> will be removed from Loomi. The record in Zoho is not changed.</p></ModalBody>
      <ModalFooter>
        <Button variant="ghost" size="sm" disabled={deleting} onClick={() => setToDelete(null)}>Cancel</Button>
        <Button variant="danger" size="sm" loading={deleting} onClick={confirmDelete}>Delete extraction</Button>
      </ModalFooter>
    </Modal>
  );

  if (loading && !data) {
    return <Page><KpiGrid>{Array.from({ length: 4 }, (_, i) => <Skeleton key={i} className="h-24 rounded-2xl" />)}</KpiGrid><Skeleton className="h-56 rounded-2xl" /><Skeleton className="h-40 rounded-2xl" /></Page>;
  }

  /* ── detail ── */
  if (tab === 'extractions' && selected) {
    return (
      <>
        <RecordDetail key={selected.applicant_id} rec={selected} nav={nav} notify={notify} onBack={() => setSelectedId(null)}
          onResync={handleResync} onDelete={setToDelete} resyncing={resyncingId === selected.applicant_id} />
        {deleteModal}
      </>
    );
  }

  /* ── extractions list ── */
  if (tab === 'extractions') {
    return (
      <Page>
        <ListToolbar view={view} placeholder="Search student, ID, volunteer, Zoho…"
          onExport={() => downloadCsv('home_visit_extractions.csv', CSV_COLS, view.all)}
          filters={[
            { id: 'all', label: 'All', count: stats.total },
            { id: 'synced', label: 'Synced', count: stats.synced },
            { id: 'in_progress', label: 'In progress', count: stats.in_progress },
            { id: 'error', label: 'Failed', count: stats.error },
          ]} />
        <ErrorBanner>{error}</ErrorBanner>
        <SelectionBar count={checked.size} onClear={() => setChecked(new Set())}>
          <Button variant="outline" size="sm" icon={Send} loading={bulkBusy} onClick={bulkPush}>Push {checked.size} to Zoho</Button>
          <Button variant="outline" size="sm" icon={Download} onClick={() => downloadCsv('home_visit_extractions.csv', CSV_COLS, records.filter((r) => checked.has(r.applicant_id)))}>Export selected</Button>
        </SelectionBar>
        <DataTable rows={view.rows} rowKey={(r) => r.applicant_id} view={view} loading={loading}
          selectable selected={checked} onSelectedChange={setChecked} onRowClick={(r) => setSelectedId(r.applicant_id)}
          empty={records.length ? <p className="px-4 py-10 text-center text-xs text-muted">Nothing matches your search or filter. Clear the filter to see all {records.length} extractions.</p> : emptyState}
          columns={[
            { key: 'student_full_name', header: 'Student', primary: true },
            { key: 'applicant_id', header: 'Applicant ID', mono: true, render: (r) => r.display_applicant_id || r.applicant_id },
            { key: 'volunteer_name', header: 'Volunteer', muted: true },
            { key: 'date_of_visit', header: 'Visit date', mono: true, muted: true },
            { key: 'recommend_student', header: 'Recommend', render: (r) => <YesNoPill value={r.recommend_student} /> },
            { key: 'zoho_record_id', header: 'Zoho target', mono: true, muted: true, render: (r) => r.zoho_record_id ? (
              <a href={r.zoho_urls?.target_report} target="_blank" rel="noreferrer" onClick={(e) => e.stopPropagation()} className="inline-flex items-center gap-1 text-accent hover:underline">{r.zoho_record_id} <ExternalLink size={11} /></a>
            ) : '—' },
            { key: 'status', header: 'Status', render: (r) => <StatusPill status={r.status} /> },
            { key: 'updated_at', header: 'Updated', muted: true, render: (r) => ago(r.updated_at, Date.now()) },
          ]} />
        {deleteModal}
      </Page>
    );
  }

  /* ── dashboard ── */
  if (!records.length) return <Page>{emptyState}</Page>;
  const now = Date.now();
  const recs = countBy(records, (r) => r.recommend_student);
  const housing = countBy(records, (r) => r.house_ownership).slice(0, 3).map(([k, v]) => [`Ownership · ${k}`, v]);
  const homes = countBy(records, (r) => r.type_of_home).slice(0, 3).map(([k, v]) => [`Home · ${k}`, v]);
  const volunteers = countBy(records, (r) => r.volunteer_name).slice(0, 5);
  const attention = records.filter((r) => r.status === 'error' || (r.status === 'extracted' && !r.zoho_record_id)).slice(0, 5);
  const attentionTotal = records.filter((r) => r.status === 'error' || (r.status === 'extracted' && !r.zoho_record_id)).length;
  const withLoans = records.filter((r) => yes(r.has_loans)).length;
  const healthYes = records.filter((r) => yes(r.has_health_issues)).length;
  const breakdown = Object.keys(STATUS).filter((k) => ['synced', 'extracted', 'processing', 'queued', 'error'].includes(k))
    .map((k) => ({ key: k, label: STATUS[k].short || STATUS[k].label, tone: STATUS[k].tone, count: records.filter((r) => r.status === k).length }));
  const filterOf = { synced: 'synced', extracted: 'in_progress', processing: 'in_progress', queued: 'in_progress', error: 'error' };

  return (
    <Page>
      <ErrorBanner>{error}</ErrorBanner>

      {attentionTotal > 0 && (
        <div role="status" className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-marker/30 bg-marker/10 px-4 py-3 text-xs">
          <span className="inline-flex items-center gap-2 font-bold text-ink"><AlertTriangle size={15} className="text-marker" />{attentionTotal} visit{attentionTotal === 1 ? '' : 's'} need{attentionTotal === 1 ? 's' : ''} your attention</span>
          <button onClick={() => showList('error')} className="font-bold text-accent hover:underline">Review failed</button>
        </div>
      )}

      <HeroSummary title="Home Visit overview" rate={stats.success_rate}
        subtitle={`${stats.total} visits extracted · ${stats.synced} synced to Zoho`}
        stats={[{ label: 'synced', value: stats.synced, tone: 'ok' }, { label: 'in progress', value: stats.in_progress, tone: 'marker' }, { label: 'failed', value: stats.error, tone: 'danger' }]} />
      <KpiGrid>
        <KpiCard label="Total triggered" value={stats.total} icon={GraduationCap} hint="Via Zoho Creator webhook" onClick={() => showList('all')} />
        <KpiCard label="Synced to Zoho" value={stats.synced} icon={CheckCircle2} tone="ok" progress={stats.success_rate || 0} hint={`${stats.success_rate}% success rate`} onClick={() => showList('synced')} />
        <KpiCard label="In progress" value={stats.in_progress} icon={Clock} tone="marker" hint="Queued or extracting PDF" onClick={() => showList('in_progress')} />
        <KpiCard label="Failed" value={stats.error} icon={AlertTriangle} tone="danger" hint="Open a row to inspect and retry" onClick={() => showList('error')} />
      </KpiGrid>

      <div className="grid gap-5 lg:grid-cols-3">
        <Card title="Extractions per day" hint="Last 14 days · red = failed" className="lg:col-span-2"><DailyChart items={records} /></Card>
        <Card title="Pipeline" hint="Where every record is right now"><StatusBreakdown rows={breakdown} onSelect={(k) => showList(filterOf[k])} /></Card>
      </div>

      <div className="grid gap-5 lg:grid-cols-3">
        <Card title="Recommendation" hint="Volunteer verdict (8.2)">
          <BarList rows={recs} max={records.length} tone={(k) => (k.toLowerCase() === 'yes' ? 'ok' : k.toLowerCase() === 'no' ? 'danger' : 'marker')} empty="No answers extracted yet." />
          <div className="mt-4 flex flex-wrap gap-1.5 border-t border-line/50 pt-3 text-[11px] font-semibold">
            <span className="rounded-full border border-marker/30 bg-marker/10 px-2.5 py-0.5 text-marker">Has loans: {withLoans}</span>
            <span className="rounded-full border border-danger/30 bg-danger/10 px-2.5 py-0.5 text-danger">Health issues: {healthYes}</span>
          </div>
        </Card>
        <Card title="Housing" hint="Ownership and type of home"><BarList rows={[...housing, ...homes]} max={records.length} empty="No housing answers extracted yet." /></Card>
        <Card title="Top volunteers" hint="Home visits submitted"><BarList rows={volunteers} max={volunteers[0]?.[1] || 1} tone="ok" empty="No volunteer names extracted yet." /></Card>
      </div>

      <div className="grid gap-5 lg:grid-cols-2">
        <Card title="Needs attention" hint="Failed, or extracted but not pushed to Zoho">
          <RecordList empty={<p className="flex items-center justify-center gap-2 py-6 text-xs font-medium text-ok"><CheckCircle2 size={15} />Everything is synced.</p>}>
            {attention.map((r) => (
              <RecordRow key={r.applicant_id} title={name(r)} avatarTone={r.status === 'error' ? 'danger' : 'accent'} onClick={() => open(r.applicant_id)}
                subtitle={r.status === 'error' ? (r.sync_error || 'Failed') : 'Extracted · waiting for Zoho'} subtitleTone={r.status === 'error' ? 'danger' : undefined}
                action={<Button variant="outline" size="sm" icon={Send} loading={resyncingId === r.applicant_id} onClick={() => handleResync(r.applicant_id)}>{r.status === 'error' ? 'Retry' : 'Push'}</Button>} />
            ))}
          </RecordList>
        </Card>
        <Card title="Recent activity" right={<LinkAll onClick={() => showList('all')} />}>
          <RecordList>
            {records.slice(0, 6).map((r) => <RecordRow key={r.applicant_id} title={name(r)} subtitle={ago(r.updated_at, now)} status={r.status} onClick={() => open(r.applicant_id)} />)}
          </RecordList>
        </Card>
      </div>
      {deleteModal}
    </Page>
  );
}