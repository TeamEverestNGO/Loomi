import { useEffect, useState } from 'react';
import {
  ArrowLeft, ArrowRight, Bot, CheckCircle2, FileUp, Loader2, Plus, Sparkles, Trash2, Wrench,
} from 'lucide-react';
import { Button } from '../ui/kit';

const WIZARD_STEPS = [
  { id: 1, title: 'Prompt & Identity' },
  { id: 2, title: 'Sample Extraction' },
  { id: 3, title: 'Source & Subagents' },
  { id: 4, title: 'Zoho Output Fields' },
];

export default function PipelineBuilderModal({ onClose, initialKind = 'skill', editing = null, onSaved, notify }) {
  const [step, setStep] = useState(1);
  const [skills, setSkills] = useState([]);
  const [name, setName] = useState('');
  const [kind, setKind] = useState(initialKind);
  const [description, setDescription] = useState('');
  const [zohoApp, setZohoApp] = useState('iatc-selection-one-app');
  const [sourceReport, setSourceReport] = useState('');
  const [pushToZoho, setPushToZoho] = useState(false);
  const [targetForm, setTargetForm] = useState('');
  const [targetReport, setTargetReport] = useState('');
  const [steps, setSteps] = useState([]);
  const [fieldMappings, setFieldMappings] = useState([]);

  const [sampleFile, setSampleFile] = useState(null);
  const [sampleSkillId, setSampleSkillId] = useState('');
  const [sampleRunning, setSampleRunning] = useState(false);
  const [sampleMarkdown, setSampleMarkdown] = useState('');
  const [sampleJson, setSampleJson] = useState({});
  const [saving, setSaving] = useState(false);

  // Zoho Creator cascading dropdown state
  const [zohoApps, setZohoApps] = useState([]);
  const [zohoReports, setZohoReports] = useState([]);
  const [zohoForms, setZohoForms] = useState([]);
  const [sourceReportFields, setSourceReportFields] = useState([]);
  const [targetFields, setTargetFields] = useState([]);
  const [loadingMeta, setLoadingMeta] = useState(false);
  const [customAppMode, setCustomAppMode] = useState(false);

  useEffect(() => {
    fetch('/api/skills')
      .then((r) => (r.ok ? r.json() : []))
      .then((list) => setSkills(Array.isArray(list) ? list : []))
      .catch(() => {});

    fetch('/api/pipelines/zoho/apps')
      .then((r) => (r.ok ? r.json() : { apps: [] }))
      .then((d) => setZohoApps(Array.isArray(d.apps) ? d.apps : []))
      .catch(() => {});

    setStep(1);
    if (editing) {
      setName(editing.name || '');
      setKind(editing.kind || 'skill');
      setDescription(editing.description || '');
      setZohoApp(editing.zoho_app || 'iatc-selection-one-app');
      setSourceReport(editing.source_report || '');
      setPushToZoho(!!editing.push_to_zoho);
      setTargetForm(editing.target_form || '');
      setTargetReport(editing.target_report || '');
      setSteps(Array.isArray(editing.steps) ? editing.steps : []);
      setSampleMarkdown(editing.sample_markdown || '');
      const sch = editing.schema || {};
      setSampleJson(sch);
      setFieldMappings(Array.isArray(sch.field_mappings) ? sch.field_mappings : []);
    } else {
      setName('');
      setKind(initialKind);
      setDescription('');
      setZohoApp('iatc-scholarship');
      setSourceReport('');
      setPushToZoho(false);
      setTargetForm('');
      setTargetReport('');
      setSteps([{ label: 'Document 1', zoho_field: '', field_type: 'creator_file', skill_id: '', prompt: '' }]);
      setSampleMarkdown('');
      setSampleJson({});
      setFieldMappings([]);
    }
    setSampleFile(null);
  }, [editing, initialKind]);

  // Fetch reports & forms whenever selected Zoho App changes
  useEffect(() => {
    const app = (zohoApp || '').trim();
    if (!app) {
      setZohoReports([]);
      setZohoForms([]);
      return;
    }
    let cancelled = false;
    setLoadingMeta(true);
    Promise.all([
      fetch(`/api/pipelines/zoho/reports?app=${encodeURIComponent(app)}`).then((r) => (r.ok ? r.json() : { reports: [] })).catch(() => ({ reports: [] })),
      fetch(`/api/pipelines/zoho/forms?app=${encodeURIComponent(app)}`).then((r) => (r.ok ? r.json() : { forms: [] })).catch(() => ({ forms: [] })),
    ]).then(([repData, formData]) => {
      if (cancelled) return;
      setZohoReports(Array.isArray(repData.reports) ? repData.reports : []);
      setZohoForms(Array.isArray(formData.forms) ? formData.forms : []);
      setLoadingMeta(false);
    });
    return () => { cancelled = true; };
  }, [zohoApp]);

  // Fetch fields for Source Report (Step 3)
  useEffect(() => {
    const app = (zohoApp || '').trim();
    const rep = (sourceReport || '').trim();
    if (!app || !rep) {
      setSourceReportFields([]);
      return;
    }
    let cancelled = false;
    fetch(`/api/pipelines/zoho/fields?app=${encodeURIComponent(app)}&report=${encodeURIComponent(rep)}`)
      .then((r) => (r.ok ? r.json() : { report_fields: [] }))
      .then((d) => { if (!cancelled) setSourceReportFields(Array.isArray(d.report_fields) ? d.report_fields : []); })
      .catch(() => { if (!cancelled) setSourceReportFields([]); });
    return () => { cancelled = true; };
  }, [zohoApp, sourceReport]);

  // Fetch fields for Target Form / Report (Step 4)
  useEffect(() => {
    const app = (zohoApp || '').trim();
    const form = (targetForm || '').trim();
    const rep = (targetReport || '').trim();
    if (!app || (!form && !rep)) {
      setTargetFields([]);
      return;
    }
    let cancelled = false;
    const qs = new URLSearchParams({ app });
    if (form) qs.set('form', form);
    if (rep) qs.set('report', rep);
    fetch(`/api/pipelines/zoho/fields?${qs.toString()}`)
      .then((r) => (r.ok ? r.json() : { form_fields: [], report_fields: [] }))
      .then((d) => {
        if (cancelled) return;
        const merged = new Map();
        (d.form_fields || []).forEach((f) => merged.set(f.link_name, f));
        (d.report_fields || []).forEach((f) => {
          if (!merged.has(f.link_name)) merged.set(f.link_name, { ...f, kind: 'text' });
        });
        setTargetFields(Array.from(merged.values()));
      })
      .catch(() => { if (!cancelled) setTargetFields([]); });
    return () => { cancelled = true; };
  }, [zohoApp, targetForm, targetReport]);

  const sampleFieldNames = Object.keys(sampleJson || {}).filter((k) => k && k !== 'field_mappings');

  const runSample = async () => {
    if (!sampleFile) {
      notify?.('Upload a sample PDF or image first', 'error');
      return;
    }
    setSampleRunning(true);
    try {
      const fd = new FormData();
      fd.append('file', sampleFile);
      fd.append('description', description);
      if (sampleSkillId) fd.append('skill_id', sampleSkillId);
      const res = await fetch('/api/pipelines/sample-extract', { method: 'POST', body: fd });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.detail || `Sample extraction failed (${res.status})`);
      setSampleMarkdown(body.sample_markdown || '');
      const sj = body.sample_json || {};
      setSampleJson(sj);
      if (!fieldMappings.length && Object.keys(sj).length) {
        setFieldMappings(
          Object.keys(sj).map((k) => ({
            extracted_field: k,
            zoho_field: k.replace(/(^|_)([a-z])/g, (_, p, c) => (p ? '_' : '') + c.toUpperCase()),
            kind: Array.isArray(sj[k]) ? 'list' : 'text',
          })),
        );
      }
      notify?.('Sample extraction completed');
    } catch (e) {
      notify?.(e.message || 'Sample extraction failed', 'error');
    } finally {
      setSampleRunning(false);
    }
  };

  const handleSave = async (e) => {
    e?.preventDefault();
    if (!name.trim()) {
      notify?.('Pipeline name is required', 'error');
      setStep(1);
      return;
    }
    setSaving(true);
    try {
      const payload = {
        name: name.trim(),
        kind,
        description,
        zoho_app: zohoApp.trim(),
        source_report: sourceReport.trim(),
        target_form: targetForm.trim(),
        target_report: targetReport.trim(),
        push_to_zoho: pushToZoho,
        steps,
        schema: { ...sampleJson, field_mappings: fieldMappings },
        sample_markdown: sampleMarkdown,
      };
      const url = editing ? `/api/pipelines/${encodeURIComponent(editing.slug)}` : '/api/pipelines';
      const method = editing ? 'PUT' : 'POST';
      const res = await fetch(url, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.detail || `Save failed (${res.status})`);
      notify?.(`${editing ? 'Updated' : 'Created'} ${body.name}`);
      onSaved?.(body);
      onClose();
    } catch (e) {
      notify?.(e.message || 'Could not save pipeline', 'error');
    } finally {
      setSaving(false);
    }
  };

  const addStep = () => setSteps((s) => [...s, { label: `Subagent ${s.length + 1}`, zoho_field: '', field_type: 'creator_file', skill_id: '', prompt: '' }]);
  const updateStep = (idx, patch) => setSteps((s) => s.map((item, i) => (i === idx ? { ...item, ...patch } : item)));
  const removeStep = (idx) => setSteps((s) => s.filter((_, i) => i !== idx));

  const addMapping = () => setFieldMappings((m) => [...m, { extracted_field: '', zoho_field: '', kind: 'text' }]);
  const updateMapping = (idx, patch) => setFieldMappings((m) => m.map((item, i) => (i === idx ? { ...item, ...patch } : item)));
  const removeMapping = (idx) => setFieldMappings((m) => m.filter((_, i) => i !== idx));

  return (
    <div className="mx-auto w-full max-w-5xl space-y-5 p-5 sm:p-7">
      {/* Top Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-line/80 bg-surface/90 p-4 shadow-sm">
        <div className="flex items-center gap-3">
          <Button type="button" variant="outline" size="sm" icon={ArrowLeft} onClick={onClose}>Back</Button>
          <div>
            <h2 className="text-base font-bold text-ink">
              {editing ? `Edit ${editing.name}` : `Create New ${kind === 'agent' ? 'Agent' : 'Skill'} Pipeline`}
            </h2>
            <p className="text-xs text-muted">Step {step} of 4 · {WIZARD_STEPS[step - 1].title}</p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <Button type="button" variant="ghost" size="sm" onClick={onClose}>Cancel</Button>
          <Button type="button" size="sm" loading={saving} onClick={handleSave}>
            {editing ? 'Save Changes' : 'Create & Connect'}
          </Button>
        </div>
      </div>

      {/* Stepper */}
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {WIZARD_STEPS.map((s) => {
          const active = step === s.id;
          const done = step > s.id;
          return (
            <button
              key={s.id}
              type="button"
              onClick={() => setStep(s.id)}
              className={`flex items-center gap-2.5 rounded-xl border px-3 py-2.5 text-left text-xs font-semibold transition ${
                active
                  ? 'border-accent bg-surface text-ink shadow-sm ring-1 ring-accent/25'
                  : done
                    ? 'border-ok/35 bg-ok/5 text-ok'
                    : 'border-line/70 bg-surface/60 text-muted hover:text-ink'
              }`}
            >
              <span className={`grid h-6 w-6 flex-none place-items-center rounded-full font-mono text-[11px] font-bold ${
                active ? 'bg-accent text-accent-ink' : done ? 'bg-ok text-white' : 'bg-sunk text-muted'
              }`}>
                {done ? '✓' : s.id}
              </span>
              <span className="truncate">{s.title}</span>
            </button>
          );
        })}
      </div>

      {/* Step 1: Prompt & Identity */}
      {step === 1 && (
        <section className="rounded-2xl border border-line/80 bg-surface/85 p-5 shadow-sm space-y-4">
          <h3 className="text-sm font-bold text-ink">Step 1 — Prompt &amp; Identity</h3>
          <div className="grid gap-3 sm:grid-cols-3">
            <label className="sm:col-span-2 block space-y-1">
              <span className="text-xs font-semibold text-ink">Name</span>
              <input value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Fee Request" className="h-9 w-full rounded-xl border border-line bg-surface px-3 text-xs text-ink focus:border-accent focus:outline-none" />
            </label>
            <label className="block space-y-1">
              <span className="text-xs font-semibold text-ink">Type</span>
              <div className="flex h-9 rounded-xl border border-line bg-canvas p-0.5 text-xs">
                <button type="button" onClick={() => setKind('skill')} className={`flex-1 rounded-lg font-semibold ${kind === 'skill' ? 'bg-accent text-accent-ink' : 'text-muted'}`}>
                  <Sparkles size={11} className="mr-1 inline" />Skill
                </button>
                <button type="button" onClick={() => setKind('agent')} className={`flex-1 rounded-lg font-semibold ${kind === 'agent' ? 'bg-violet text-white' : 'text-muted'}`}>
                  <Bot size={11} className="mr-1 inline" />Agent
                </button>
              </div>
            </label>
          </div>
          <label className="block space-y-1">
            <span className="text-xs font-semibold text-ink">Description &amp; Extraction Prompt</span>
            <textarea
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              rows={5}
              placeholder="Describe what this skill or agent should extract and how it should format the data..."
              className="w-full rounded-xl border border-line bg-surface p-3 text-xs leading-relaxed text-ink focus:border-accent focus:outline-none"
            />
          </label>
        </section>
      )}

      {/* Step 2: Sample Extraction */}
      {step === 2 && (
        <section className="rounded-2xl border border-accent/30 bg-surface/85 p-5 shadow-sm space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-bold text-ink">Step 2 — Sample Extraction Test</h3>
              <p className="text-xs text-muted">Upload a sample PDF/image to test the prompt and auto-detect extracted fields.</p>
            </div>
            <Button type="button" size="sm" icon={sampleRunning ? Loader2 : Wrench} loading={sampleRunning} onClick={runSample}>
              Run Sample Extraction
            </Button>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="flex cursor-pointer items-center gap-2 rounded-xl border border-dashed border-line bg-canvas/60 px-3 py-2.5 text-xs text-ink hover:border-accent">
              <FileUp size={15} className="text-accent" />
              <span className="truncate">{sampleFile ? sampleFile.name : 'Choose sample PDF or image…'}</span>
              <input type="file" accept=".pdf,image/*" hidden onChange={(e) => setSampleFile(e.target.files?.[0] || null)} />
            </label>
            <select value={sampleSkillId} onChange={(e) => setSampleSkillId(e.target.value)} className="h-10 rounded-xl border border-line bg-canvas/60 px-3 text-xs text-ink">
              <option value="">Use description prompt directly (Vision)</option>
              {skills.map((s) => <option key={s.id} value={s.id}>Use Skill: {s.name}</option>)}
            </select>
          </div>
          {sampleMarkdown && (
            <div className="space-y-2 pt-1">
              <p className="flex items-center gap-1.5 text-xs font-bold text-ok"><CheckCircle2 size={13} /> Sample Extraction Preview</p>
              <pre className="max-h-80 overflow-auto whitespace-pre-wrap rounded-xl border border-line bg-canvas p-4 font-mono text-xs leading-relaxed text-ink">{sampleMarkdown}</pre>
            </div>
          )}
        </section>
      )}

      {/* Step 3: Source Report & Input Subagents */}
      {step === 3 && (
        <section className="rounded-2xl border border-line/80 bg-surface/85 p-5 shadow-sm space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-bold text-ink">Step 3 — Source Zoho Report &amp; Input Subagents</h3>
            {loadingMeta && <span className="inline-flex items-center gap-1.5 text-[11px] text-muted"><Loader2 size={12} className="animate-spin" /> Loading Zoho Creator…</span>}
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block space-y-1">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-muted">Zoho App</span>
                <button type="button" onClick={() => setCustomAppMode((m) => !m)} className="text-[11px] font-semibold text-accent hover:underline">
                  {customAppMode ? 'Use dropdown' : 'Type custom'}
                </button>
              </div>
              {customAppMode ? (
                <input value={zohoApp} onChange={(e) => setZohoApp(e.target.value)} placeholder="e.g. iatc-selection-one-app" className="h-9 w-full rounded-xl border border-line bg-surface px-3 font-mono text-xs text-ink" />
              ) : (
                <select
                  value={zohoApp}
                  onChange={(e) => { setZohoApp(e.target.value); setSourceReport(''); setTargetForm(''); setTargetReport(''); }}
                  className="h-9 w-full rounded-xl border border-line bg-surface px-3 text-xs text-ink">
                  <option value="">Select a Zoho Creator App…</option>
                  {zohoApps.map((a) => (
                    <option key={a.link_name} value={a.link_name}>{a.display_name} ({a.link_name})</option>
                  ))}
                  {zohoApp && !zohoApps.some((a) => a.link_name === zohoApp) && (
                    <option value={zohoApp}>{zohoApp}</option>
                  )}
                </select>
              )}
            </label>
            <label className="block space-y-1">
              <span className="text-xs font-semibold text-muted">Source Report</span>
              {zohoReports.length > 0 ? (
                <select
                  value={sourceReport}
                  onChange={(e) => setSourceReport(e.target.value)}
                  className="h-9 w-full rounded-xl border border-line bg-surface px-3 text-xs text-ink">
                  <option value="">Select a Source Report…</option>
                  {zohoReports.map((r) => (
                    <option key={r.link_name} value={r.link_name}>{r.display_name} ({r.link_name})</option>
                  ))}
                  {sourceReport && !zohoReports.some((r) => r.link_name === sourceReport) && (
                    <option value={sourceReport}>{sourceReport}</option>
                  )}
                </select>
              ) : (
                <input value={sourceReport} onChange={(e) => setSourceReport(e.target.value)} placeholder="e.g. OCR_Active_Scholar_Fee_Request_Signup_Report" className="h-9 w-full rounded-xl border border-line bg-surface px-3 font-mono text-xs text-ink" />
              )}
            </label>
          </div>

          <div className="space-y-2.5 pt-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold text-muted">Source Attachment Field → Skill / Subagent ({steps.length})</span>
              <Button type="button" variant="soft" size="sm" icon={Plus} onClick={addStep}>Add Field / Subagent</Button>
            </div>
            {steps.map((st, idx) => (
              <div key={idx} className="grid gap-2 rounded-xl border border-line/70 bg-canvas/50 p-3 sm:grid-cols-12">
                <input value={st.label || ''} onChange={(e) => updateStep(idx, { label: e.target.value })} placeholder="Label" className="sm:col-span-3 h-8 rounded-lg border border-line bg-surface px-2 text-xs text-ink" />
                {sourceReportFields.length > 0 ? (
                  <select
                    value={st.zoho_field || ''}
                    onChange={(e) => updateStep(idx, { zoho_field: e.target.value })}
                    className="sm:col-span-4 h-8 rounded-lg border border-line bg-surface px-2 font-mono text-xs text-ink">
                    <option value="">Select Report Field…</option>
                    {sourceReportFields.map((f) => (
                      <option key={f.link_name} value={f.link_name}>{f.link_name}</option>
                    ))}
                    {st.zoho_field && !sourceReportFields.some((f) => f.link_name === st.zoho_field) && (
                      <option value={st.zoho_field}>{st.zoho_field}</option>
                    )}
                  </select>
                ) : (
                  <input value={st.zoho_field || ''} onChange={(e) => updateStep(idx, { zoho_field: e.target.value })} placeholder="Zoho Field Link Name" className="sm:col-span-4 h-8 rounded-lg border border-line bg-surface px-2 font-mono text-xs text-ink" />
                )}
                <select value={st.field_type || 'creator_file'} onChange={(e) => updateStep(idx, { field_type: e.target.value })} className="sm:col-span-2 h-8 rounded-lg border border-line bg-surface px-2 text-xs text-ink">
                  <option value="creator_file">Creator File</option>
                  <option value="creator_file_list">File List</option>
                  <option value="workdrive_link">WorkDrive URL</option>
                </select>
                <select value={st.skill_id || ''} onChange={(e) => updateStep(idx, { skill_id: e.target.value ? Number(e.target.value) : '' })} className="sm:col-span-2 h-8 rounded-lg border border-line bg-surface px-2 text-xs text-ink">
                  <option value="">Prompt only</option>
                  {skills.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                </select>
                <button type="button" onClick={() => removeStep(idx)} className="sm:col-span-1 grid h-8 w-8 place-items-center rounded-lg text-muted hover:bg-danger/10 hover:text-danger"><Trash2 size={13} /></button>
                <input value={st.prompt || ''} onChange={(e) => updateStep(idx, { prompt: e.target.value })} placeholder="Extraction prompt for this field / subagent…" className="sm:col-span-12 h-8 rounded-lg border border-line bg-surface px-2.5 text-xs text-ink" />
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Step 4: Output Field Mapping to Zoho Creator */}
      {step === 4 && (
        <section className="rounded-2xl border border-line/80 bg-surface/85 p-5 shadow-sm space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-bold text-ink">Step 4 — Output Field Mapping (Loomi DB → Zoho Creator Form)</h3>
              <p className="text-xs text-muted">All extracted fields stored in Loomi DB and pushed to Zoho Creator ({fieldMappings.length} mapped fields).</p>
            </div>
            <Button type="button" variant="soft" size="sm" icon={Plus} onClick={addMapping}>Add Output Field</Button>
          </div>

          <label className="flex items-center gap-2 text-xs font-medium text-ink">
            <input type="checkbox" checked={pushToZoho} onChange={(e) => setPushToZoho(e.target.checked)} />
            Also push extracted data back to a Zoho Form
          </label>
          {pushToZoho && (
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="block space-y-1">
                <span className="text-[11px] font-semibold text-muted">Target Zoho Form</span>
                {zohoForms.length > 0 ? (
                  <select value={targetForm} onChange={(e) => setTargetForm(e.target.value)} className="h-9 w-full rounded-xl border border-line bg-surface px-3 text-xs text-ink">
                    <option value="">Select Target Form…</option>
                    {zohoForms.map((f) => (
                      <option key={f.link_name} value={f.link_name}>{f.display_name} ({f.link_name})</option>
                    ))}
                    {targetForm && !zohoForms.some((f) => f.link_name === targetForm) && (
                      <option value={targetForm}>{targetForm}</option>
                    )}
                  </select>
                ) : (
                  <input value={targetForm} onChange={(e) => setTargetForm(e.target.value)} placeholder="Target Form Link Name" className="h-9 w-full rounded-xl border border-line bg-surface px-3 font-mono text-xs text-ink" />
                )}
              </label>
              <label className="block space-y-1">
                <span className="text-[11px] font-semibold text-muted">Target Zoho Report</span>
                {zohoReports.length > 0 ? (
                  <select value={targetReport} onChange={(e) => setTargetReport(e.target.value)} className="h-9 w-full rounded-xl border border-line bg-surface px-3 text-xs text-ink">
                    <option value="">Select Target Report…</option>
                    {zohoReports.map((r) => (
                      <option key={r.link_name} value={r.link_name}>{r.display_name} ({r.link_name})</option>
                    ))}
                    {targetReport && !zohoReports.some((r) => r.link_name === targetReport) && (
                      <option value={targetReport}>{targetReport}</option>
                    )}
                  </select>
                ) : (
                  <input value={targetReport} onChange={(e) => setTargetReport(e.target.value)} placeholder="Target Report Link Name" className="h-9 w-full rounded-xl border border-line bg-surface px-3 font-mono text-xs text-ink" />
                )}
              </label>
            </div>
          )}

          {fieldMappings.length === 0 ? (
            <p className="rounded-xl border border-dashed border-line bg-canvas/50 p-6 text-center text-xs text-muted">
              No Zoho output field mappings yet (results are stored in Loomi DB). Click <strong>Add Output Field</strong> to map fields to a Zoho Form.
            </p>
          ) : (
            <div className="overflow-hidden rounded-xl border border-line/70 bg-canvas/50">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-line bg-sunk/60 text-[11px] text-muted">
                  <tr>
                    <th className="px-3 py-2">#</th>
                    <th className="px-3 py-2">Loomi Extracted Field</th>
                    <th className="px-3 py-2">Zoho Creator Field Link Name</th>
                    <th className="px-3 py-2">Type</th>
                    <th className="w-10 px-2 py-2" />
                  </tr>
                </thead>
                <tbody>
                  {fieldMappings.map((fm, idx) => (
                    <tr key={idx} className="border-t border-line/40">
                      <td className="px-3 py-2 font-mono text-muted">{idx + 1}</td>
                      <td className="px-3 py-1.5">
                        {sampleFieldNames.length > 0 ? (
                          <select
                            value={fm.extracted_field || ''}
                            onChange={(e) => updateMapping(idx, { extracted_field: e.target.value })}
                            className="h-8 w-full rounded-lg border border-line bg-surface px-2 font-mono text-xs text-ink">
                            <option value="">Select Sample Field…</option>
                            {sampleFieldNames.map((fn) => (
                              <option key={fn} value={fn}>{fn}</option>
                            ))}
                            {fm.extracted_field && !sampleFieldNames.includes(fm.extracted_field) && (
                              <option value={fm.extracted_field}>{fm.extracted_field}</option>
                            )}
                          </select>
                        ) : (
                          <input value={fm.extracted_field || ''} onChange={(e) => updateMapping(idx, { extracted_field: e.target.value })} placeholder="extracted_field" className="h-8 w-full rounded-lg border border-line bg-surface px-2 font-mono text-xs text-ink" />
                        )}
                      </td>
                      <td className="px-3 py-1.5">
                        {targetFields.length > 0 ? (
                          <select
                            value={fm.zoho_field || ''}
                            onChange={(e) => {
                              const picked = targetFields.find((tf) => tf.link_name === e.target.value);
                              updateMapping(idx, {
                                zoho_field: e.target.value,
                                ...(picked?.kind ? { kind: picked.kind } : {}),
                              });
                            }}
                            className="h-8 w-full rounded-lg border border-line bg-surface px-2 font-mono text-xs text-ink">
                            <option value="">Select Zoho Field…</option>
                            {targetFields.map((tf) => (
                              <option key={tf.link_name} value={tf.link_name}>
                                {tf.display_name && tf.display_name !== tf.link_name ? `${tf.display_name} (${tf.link_name})` : tf.link_name}
                              </option>
                            ))}
                            {fm.zoho_field && !targetFields.some((tf) => tf.link_name === fm.zoho_field) && (
                              <option value={fm.zoho_field}>{fm.zoho_field}</option>
                            )}
                          </select>
                        ) : (
                          <input value={fm.zoho_field || ''} onChange={(e) => updateMapping(idx, { zoho_field: e.target.value })} placeholder="Zoho_Field_Link_Name" className="h-8 w-full rounded-lg border border-line bg-surface px-2 font-mono text-xs text-ink" />
                        )}
                      </td>
                      <td className="px-3 py-1.5">
                        <select value={fm.kind || 'text'} onChange={(e) => updateMapping(idx, { kind: e.target.value })} className="h-8 rounded-lg border border-line bg-surface px-2 text-xs text-ink">
                          <option value="text">Text</option>
                          <option value="number">Number</option>
                          <option value="date">Date</option>
                          <option value="list">Multi-select</option>
                          <option value="lookup">Lookup ID</option>
                          <option value="subform">Subform</option>
                        </select>
                      </td>
                      <td className="px-2 py-1.5">
                        <button type="button" onClick={() => removeMapping(idx)} className="grid h-7 w-7 place-items-center rounded-lg text-muted hover:bg-danger/10 hover:text-danger"><Trash2 size={13} /></button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}

      {/* Step Footer Navigation */}
      <div className="flex items-center justify-between pt-1">
        <Button type="button" variant="outline" size="sm" icon={ArrowLeft} disabled={step === 1} onClick={() => setStep((s) => Math.max(1, s - 1))}>
          Previous
        </Button>
        <div className="flex items-center gap-2">
          {step < 4 ? (
            <Button type="button" size="sm" onClick={() => setStep((s) => Math.min(4, s + 1))}>
              Next <ArrowRight size={13} />
            </Button>
          ) : (
            <Button type="button" size="sm" loading={saving} onClick={handleSave}>
              {editing ? 'Save Changes' : 'Create & Connect'}
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}
