import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  BookOpen, Check, Copy, FileText, Globe, Plug, Plus, Search, Sparkles, Trash2, Upload, Users, X,
} from 'lucide-react';
import { ConfirmDialog } from '../ui/Modal';
import {
  Button, Chip, EmptyState, Field, ToggleCard, fieldCls, focusRing, useArmed, useUnsavedGuard,
} from '../ui/kit';

const FALLBACK_MODEL = 'qwen3.6:35b';
const MAX_FILE_BYTES = 1024 * 1024; // 1 MB per uploaded file
const KB_SOFT_LIMIT = 50000; // characters; longer text slows every answer
const PROMPT_SOFT_LIMIT = 4000;
const SEARCH_THRESHOLD = 4; // show list search once there are more skills than this

const STARTERS = [
  { label: 'Short answers', text: 'Answer briefly in short bullet points. Skip long introductions.' },
  { label: 'Step by step', text: 'Explain things step by step in plain language. Use simple examples.' },
  { label: 'Formal tone', text: 'Use a polite, professional tone. Avoid slang and emojis.' },
];

const SPRING = 'cubic-bezier(0.34, 1.45, 0.64, 1)';
const SMOOTH = 'cubic-bezier(0.22, 1, 0.36, 1)';

const MOTION_CSS = `
@keyframes sk-in   { from { opacity: 0; transform: translateY(8px); } to { opacity: 1; transform: none; } }
@keyframes sk-pop  { 0% { transform: scale(.4); opacity: 0; } 60% { transform: scale(1.25); opacity: 1; } 100% { transform: scale(1); } }
@keyframes sk-fade { from { opacity: 0; } to { opacity: 1; } }
@keyframes sk-pulse{ 0%,100% { box-shadow: 0 0 0 0 rgb(245 158 11 / .55); } 50% { box-shadow: 0 0 0 5px rgb(245 158 11 / 0); } }
@keyframes sk-chip { from { opacity: 0; transform: scale(.85); } to { opacity: 1; transform: none; } }

.sk-in    { animation: sk-in .4s ${SMOOTH} both; }
.sk-pop   { animation: sk-pop .45s ${SPRING} both; }
.sk-fade  { animation: sk-fade .2s ease both; }
.sk-pulse { animation: sk-pulse 1.8s ease-in-out infinite; }
.sk-chip  { animation: sk-chip .3s ${SPRING} both; }

@media (prefers-reduced-motion: reduce) {
  .sk-in, .sk-pop, .sk-fade, .sk-pulse, .sk-chip { animation: none !important; }
}
`;

const blank = (base_model) => ({
  id: null,
  name: '',
  base_model,
  system_prompt: '',
  knowledge_base: '',
  web_search_default: false,
  mcp_connector_ids: [],
  is_shared: false,
  shared_with_text: '',
});

const fromSkill = (s) => ({
  id: s.id,
  name: s.name,
  base_model: s.base_model,
  system_prompt: s.system_prompt || '',
  knowledge_base: s.knowledge_base || '',
  web_search_default: !!s.web_search_default,
  mcp_connector_ids: Array.isArray(s.mcp_connector_ids) ? s.mcp_connector_ids : [],
  is_shared: !!s.is_shared,
  shared_with_text: Array.isArray(s.shared_with) ? s.shared_with.join(', ') : '',
});

const sig = (f) => JSON.stringify([
  f.name,
  f.base_model,
  f.system_prompt,
  f.knowledge_base,
  f.web_search_default,
  [...(f.mcp_connector_ids || [])].sort((a, b) => a - b),
  !!f.is_shared,
  f.shared_with_text || '',
]);

const isMac = typeof navigator !== 'undefined' && /mac/i.test(navigator.platform || '');

// A settings-page row: short explanation on the left, the controls on the right.
function Section({ title, desc, children }) {
  return (
    <section className="grid gap-4 border-b border-line py-7 last:border-b-0 md:grid-cols-[200px_minmax(0,1fr)] md:gap-10">
      <div>
        <h2 className="text-sm font-semibold text-ink">{title}</h2>
        {desc && <p className="mt-1 text-xs leading-relaxed text-muted">{desc}</p>}
      </div>
      <div className="min-w-0 space-y-4">{children}</div>
    </section>
  );
}

export default function SkillsPage({ onClose, textModels = [], onChanged, notify }) {
  const defaultModel = textModels[0]?.id || FALLBACK_MODEL;
  const defaultRef = useRef(defaultModel);
  defaultRef.current = defaultModel;

  const [skills, setSkills] = useState([]);
  const [mcpList, setMcpList] = useState([]);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState(() => blank(defaultModel));
  const [saved, setSaved] = useState(() => blank(defaultModel));
  const [files, setFiles] = useState([]); // attached files: { key, name, chars, segment }
  const [dropping, setDropping] = useState(false);
  const [query, setQuery] = useState('');
  const [touched, setTouched] = useState(false);
  const [justSaved, setJustSaved] = useState(0);

  const nameRef = useRef(null);
  const formRef = useRef(null);
  const scrollRef = useRef(null);
  const dragDepth = useRef(0);

  const dirty = useMemo(() => sig(form) !== sig(saved), [form, saved]);
  const { guard, dialog, reset: resetGuard } = useUnsavedGuard(dirty);
  const { armed: confirmId, arm: armDelete, clear: clearDelete } = useArmed();

  const kbLen = form.knowledge_base.length;
  const promptLen = form.system_prompt.length;
  const kbPct = Math.min(100, (kbLen / KB_SOFT_LIMIT) * 100);

  const nameTrim = form.name.trim();
  const nameClash = useMemo(
    () => !!nameTrim && skills.some((s) => s.id !== form.id && s.name.trim().toLowerCase() === nameTrim.toLowerCase()),
    [skills, nameTrim, form.id],
  );
  const nameError = touched && !nameTrim ? 'Give this model a name.' : '';

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return skills;
    return skills.filter((s) => `${s.name} ${s.base_model}`.toLowerCase().includes(q));
  }, [skills, query]);

  const load = async () => {
    setLoading(true);
    try {
      const [skRes, mcpRes] = await Promise.all([fetch('/api/skills'), fetch('/api/mcp')]);
      if (skRes.ok) setSkills(await skRes.json());
      if (mcpRes.ok) setMcpList(await mcpRes.json());
    } catch {}
    finally { setLoading(false); }
  };

  const loadForm = (f) => {
    setForm(f);
    setSaved(f);
    setFiles([]);
    setTouched(false);
    scrollRef.current?.scrollTo({ top: 0 });
  };

  const startNew = () => {
    loadForm(blank(defaultRef.current));
    setTimeout(() => nameRef.current?.focus(), 0);
  };

  const discard = () => {
    setForm(saved);
    setFiles([]);
    setTouched(false);
  };

  const requestClose = () => guard('Your changes have not been saved. Leave anyway?', 'Leave without saving', () => onClose?.());

  // Load data once when the page mounts.
  useEffect(() => {
    load();
    loadForm(blank(defaultRef.current));
    setQuery('');
    resetGuard();
    clearDelete();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Ctrl/Cmd+S saves while no confirm dialog is covering the page.
  useEffect(() => {
    const onKey = (e) => {
      if (dialog.open) return;
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        formRef.current?.requestSubmit();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [dialog.open]);

  const readFile = useCallback(async (file) => {
    if (!file) return;
    if (file.size > MAX_FILE_BYTES) {
      notify?.(`“${file.name}” is over 1 MB. Trim it or split it into smaller files.`, 'error');
      return;
    }
    try {
      const text = await file.text();
      const segment = `--- ${file.name} ---\n${text}`;
      setForm((f) => ({ ...f, knowledge_base: f.knowledge_base ? `${f.knowledge_base}\n\n${segment}` : segment }));
      setFiles((arr) => [...arr, { key: `${file.name}-${Date.now()}-${Math.random()}`, name: file.name, chars: text.length, segment }]);
      notify?.(`Added “${file.name}” to the knowledge base`);
    } catch {
      notify?.(`Could not read “${file.name}”. Use a text, Markdown, CSV or JSON file.`, 'error');
    }
  }, [notify]);

  const removeFile = (item) => {
    if (!form.knowledge_base.includes(item.segment)) {
      notify?.(`“${item.name}” was edited in the text box. Remove its text there instead.`, 'error');
      setFiles((arr) => arr.filter((x) => x.key !== item.key));
      return;
    }
    setForm((f) => ({
      ...f,
      knowledge_base: f.knowledge_base.replace(item.segment, '').replace(/\n{3,}/g, '\n\n').trim(),
    }));
    setFiles((arr) => arr.filter((x) => x.key !== item.key));
  };

  const onPick = (e) => {
    const picked = Array.from(e.target.files || []);
    e.target.value = '';
    picked.forEach(readFile);
  };

  const onDrop = (e) => {
    e.preventDefault();
    dragDepth.current = 0;
    setDropping(false);
    Array.from(e.dataTransfer.files || []).forEach(readFile);
  };
  const onDragEnter = (e) => { e.preventDefault(); dragDepth.current += 1; setDropping(true); };
  const onDragLeave = () => { dragDepth.current = Math.max(0, dragDepth.current - 1); if (!dragDepth.current) setDropping(false); };

  const choose = (s) => {
    if (s.id === form.id) return;
    guard('Switching will discard your unsaved changes.', 'Discard changes', () => loadForm(fromSkill(s)));
  };

  const duplicate = (s) => {
    guard('Duplicating will discard your unsaved changes.', 'Discard changes', () => {
      const f = { ...fromSkill(s), id: null, name: `${s.name} copy` };
      setForm(f);
      setSaved(blank(defaultRef.current)); // marks the copy as unsaved
      setFiles([]);
      setTouched(false);
      scrollRef.current?.scrollTo({ top: 0 });
      setTimeout(() => { nameRef.current?.focus(); nameRef.current?.select(); }, 0);
    });
  };

  const handleSave = async (e) => {
    e.preventDefault();
    setTouched(true);
    if (!nameTrim || saving) { if (!nameTrim) nameRef.current?.focus(); return; }
    setSaving(true);
    try {
      const res = await fetch(form.id ? `/api/skills/${form.id}` : '/api/skills', {
        method: form.id ? 'PUT' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: nameTrim,
          base_model: form.base_model || defaultRef.current,
          system_prompt: form.system_prompt,
          knowledge_base: form.knowledge_base,
          web_search_default: form.web_search_default,
          mcp_connector_ids: form.mcp_connector_ids || [],
          is_shared: !!form.is_shared,
          shared_with: (form.shared_with_text || '')
            .split(/[\s,;]+/)
            .map((x) => x.trim().toLowerCase())
            .filter(Boolean),
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.detail || 'Could not save this skilled model. Try again.');
      notify?.(form.id ? `Updated “${data.name}”` : `Created “${data.name}”`);
      // stay on the saved model so it can be tweaked further
      const f = data?.id != null ? fromSkill({ ...form, ...data }) : blank(defaultRef.current);
      setForm(f);
      setSaved(f);
      setJustSaved((n) => n + 1);
      await load();
      onChanged?.();
    } catch (err) {
      notify?.(err.message, 'error');
    } finally {
      setSaving(false);
    }
  };

  // Two-step delete: first click arms it, second click inside 4 seconds confirms.
  const handleDelete = async (s) => {
    if (confirmId !== s.id) {
      armDelete(s.id);
      return;
    }
    clearDelete();
    try {
      const res = await fetch(`/api/skills/${s.id}`, { method: 'DELETE' });
      if (!res.ok) throw new Error(`Could not delete “${s.name}”. Try again.`);
      if (form.id === s.id) startNew();
      notify?.(`Deleted “${s.name}”`);
      await load();
      onChanged?.();
    } catch (err) {
      notify?.(err.message, 'error');
    }
  };

  const addStarter = (text) => {
    setForm((f) => ({ ...f, system_prompt: f.system_prompt.trim() ? `${f.system_prompt.trim()}\n${text}` : text }));
  };

  const modelOptions = textModels.some((m) => m.id === form.base_model)
    ? textModels
    : [{ id: form.base_model, label: form.base_model }, ...textModels];

  const kbBar = kbLen > KB_SOFT_LIMIT ? 'bg-danger' : kbPct > 70 ? 'bg-amber-500' : 'bg-accent';
  const canSave = !saving && !!nameTrim && !nameClash && (!form.id || dirty);

  /* ---------- Left: models list ---------- */
  const list = (
    <aside className="flex max-h-64 min-h-0 flex-none flex-col border-b border-line bg-sunk/30 lg:max-h-none lg:w-80 lg:border-b-0 lg:border-r">
      <div className="flex flex-none items-center justify-between px-4 pb-2 pt-4">
        <h2 className="text-sm font-semibold text-ink">
          Your models <span className="font-normal text-muted">({skills.length})</span>
        </h2>
        <Button
          variant="soft"
          size="sm"
          icon={Plus}
          onClick={() => guard('Starting a new model will discard your unsaved changes.', 'Discard changes', startNew)}>
          New
        </Button>
      </div>

      {skills.length > SEARCH_THRESHOLD && (
        <div className="relative flex-none px-3 pb-2">
          <Search size={14} className="pointer-events-none absolute left-6 top-1/2 -translate-y-[60%] text-muted" />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search models"
            aria-label="Search models"
            className={`${fieldCls} h-9 pl-8 text-xs`}
          />
        </div>
      )}

      <div className="min-h-0 flex-1 overflow-y-auto px-3 pb-4">
        {loading && skills.length === 0 ? (
          <div className="space-y-2" role="status" aria-label="Loading skilled models">
            {[0, 1, 2].map((i) => <div key={i} className="skeleton h-[72px]" />)}
          </div>
        ) : skills.length === 0 ? (
          <EmptyState icon={Sparkles} title="No skilled models yet" className="sk-in">
            Fill in the form and choose Create model. It will then show up in the model picker.
          </EmptyState>
        ) : filtered.length === 0 ? (
          <p className="sk-fade px-1 py-6 text-center text-xs text-muted">No models match “{query}”.</p>
        ) : (
          <ul className="space-y-2">
            {filtered.map((s, i) => {
              const on = form.id === s.id;
              const armed = confirmId === s.id;
              return (
                <li key={s.id} className="sk-in group relative" style={{ animationDelay: `${Math.min(i, 8) * 40}ms` }}>
                  <button
                    type="button"
                    onClick={() => choose(s)}
                    aria-current={on ? 'true' : undefined}
                    className={`relative block w-full overflow-hidden rounded-xl border p-3 pr-[4.5rem] text-left transition-[border-color,background-color,box-shadow] duration-200 ${focusRing} ${
                      on
                        ? 'border-accent/70 bg-accent/12 shadow-sm'
                        : 'border-line bg-surface/70 hover:border-accent/50 hover:bg-surface'
                    }`}>
                    <span
                      aria-hidden="true"
                      className={`absolute inset-y-3 left-0 w-[3px] rounded-r-full bg-accent transition-transform duration-300 origin-center ${on ? 'scale-y-100' : 'scale-y-0'}`}
                    />
                    <span className="block truncate text-sm font-semibold text-ink">{s.name}</span>
                    <span className="mt-0.5 block truncate font-mono text-[11px] text-muted">{s.base_model}</span>
                    <span className="mt-2 flex flex-wrap gap-1.5 text-[11px] text-muted">
                      {s.knowledge_base && (
                        <span className="inline-flex items-center gap-1 rounded-md bg-sunk px-1.5 py-0.5">
                          <BookOpen size={10} /> {s.knowledge_base.length.toLocaleString()} chars
                        </span>
                      )}
                      {!!s.web_search_default && (
                        <span className="inline-flex items-center gap-1 rounded-md bg-accent/12 px-1.5 py-0.5 text-accent">
                          <Globe size={10} /> Web search
                        </span>
                      )}
                      {(!!s.is_shared || (s.shared_with && s.shared_with.length > 0)) && (
                        <span className="inline-flex items-center gap-1 rounded-md bg-ok/12 px-1.5 py-0.5 text-ok">
                          <Users size={10} /> {s.is_owner === false && s.username ? `Shared by ${s.username}` : 'Shared'}
                        </span>
                      )}
                    </span>
                  </button>

                  <div className="absolute right-2 top-2 flex items-center gap-1">
                    {!armed && (
                      <button
                        type="button"
                        onClick={() => duplicate(s)}
                        aria-label={`Duplicate ${s.name}`}
                        title="Duplicate"
                        className={`grid h-8 w-8 place-items-center rounded-lg text-muted opacity-100 transition-[opacity,background-color,color] duration-200 hover:bg-accent/10 hover:text-accent md:opacity-0 md:group-hover:opacity-100 md:focus-visible:opacity-100 ${focusRing}`}>
                        <Copy size={13} />
                      </button>
                    )}
                    {s.is_owner !== false && (
                      <button
                        type="button"
                        onClick={() => handleDelete(s)}
                        aria-label={armed ? `Confirm delete ${s.name}` : `Delete ${s.name}`}
                        title={armed ? 'Click again to delete' : 'Delete'}
                        className={`grid h-8 place-items-center rounded-lg text-xs font-semibold transition-[background-color,color,padding,width] duration-200 ${focusRing} ${
                          armed ? 'sk-pop bg-danger px-2.5 text-white' : 'w-8 text-muted hover:bg-danger/10 hover:text-danger'
                        }`}>
                        {armed ? 'Delete?' : <Trash2 size={14} />}
                      </button>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </aside>
  );

  /* ---------- Right: editor ---------- */
  const statusNote = dirty ? (
    <span className="inline-flex items-center gap-1.5 text-xs font-medium text-muted">
      <span className="sk-pulse h-2 w-2 rounded-full bg-amber-500" /> You have unsaved changes
    </span>
  ) : form.id ? (
    <span key={justSaved} className="inline-flex items-center gap-1 text-xs text-muted">
      <Check size={12} className={`text-ok ${justSaved ? 'sk-pop' : ''}`} /> All changes saved
    </span>
  ) : (
    <span className="text-xs text-muted">Not saved yet</span>
  );

  const editor = (
    <main className="flex min-h-0 min-w-0 flex-1 flex-col">
      <form ref={formRef} onSubmit={handleSave} noValidate className="flex min-h-0 flex-1 flex-col">
        <div ref={scrollRef} className="min-h-0 flex-1 overflow-y-auto">
          <div className="mx-auto w-full max-w-4xl px-4 pb-10 pt-6 sm:px-8">
            <div className="border-b border-line pb-5">
              <h2 className="truncate font-display text-xl font-bold tracking-tight text-ink">
                {form.id ? `Edit “${saved.name || form.name}”` : 'New skilled model'}
              </h2>
              <p className="mt-1 text-sm text-muted">
                {form.id
                  ? 'Changes apply to new chats that use this model.'
                  : 'Name it, tell it how to behave, and add any reference material.'}
              </p>
            </div>

            <Section title="Basics" desc="How this model appears in the model picker.">
              <div className="grid gap-3 sm:grid-cols-2">
                <Field
                  label="Name"
                  htmlFor="sk-name"
                  error={nameError || (nameClash ? 'Another model already uses this name.' : '')}
                  reserve>
                  <input
                    id="sk-name"
                    ref={nameRef}
                    required
                    value={form.name}
                    maxLength={60}
                    aria-invalid={!!nameError || nameClash}
                    aria-describedby="sk-name-msg"
                    onBlur={() => setTouched(true)}
                    onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
                    placeholder="e.g. Menu analyst"
                    className={`${fieldCls} h-10 ${nameError || nameClash ? '!border-danger focus:!ring-danger/15' : ''}`}
                  />
                </Field>
                <Field label="Base model" htmlFor="sk-model">
                  <select
                    id="sk-model"
                    value={form.base_model}
                    onChange={(e) => setForm((f) => ({ ...f, base_model: e.target.value }))}
                    className={`${fieldCls} h-10 font-mono text-xs`}>
                    {modelOptions.map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}
                  </select>
                </Field>
              </div>
            </Section>

            <Section title="Instructions" desc="Tell the model how to behave in every chat.">
              <Field
                label="Instructions"
                htmlFor="sk-prompt"
                right={(
                  <span className={`text-[11px] tabular-nums ${promptLen > PROMPT_SOFT_LIMIT ? 'text-danger' : 'text-muted'}`}>
                    {promptLen.toLocaleString()}
                  </span>
                )}>
                <textarea
                  id="sk-prompt"
                  rows={6}
                  value={form.system_prompt}
                  onChange={(e) => setForm((f) => ({ ...f, system_prompt: e.target.value }))}
                  placeholder="How should this model behave? For example: answer in short bullet points and always show prices in ₹."
                  className={`${fieldCls} resize-y py-2.5 leading-relaxed`}
                />
                <div className="mt-2 flex flex-wrap items-center gap-1.5">
                  <span className="text-[11px] text-muted">Quick add:</span>
                  {STARTERS.map((s) => (
                    <Chip key={s.label} on={false} onClick={() => addStarter(s.text)} className="text-[11px]">
                      + {s.label}
                    </Chip>
                  ))}
                </div>
              </Field>
            </Section>

            <Section title="Knowledge base" desc="Reference facts the model can use when it answers. Optional.">
              <Field
                label="Reference text"
                htmlFor="sk-kb"
                optional
                right={(
                  <div className="flex items-center gap-1">
                    {kbLen > 0 && (
                      <button
                        type="button"
                        onClick={() => { setForm((f) => ({ ...f, knowledge_base: '' })); setFiles([]); }}
                        className={`rounded-lg px-2 py-1 text-[11px] font-semibold text-muted transition-colors hover:text-danger ${focusRing}`}>
                        Clear
                      </button>
                    )}
                    <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-full border border-line bg-surface px-2.5 py-1 text-[11px] font-semibold text-ink transition-[border-color,transform] duration-200 hover:border-accent focus-within:border-accent active:scale-95">
                      <Upload size={11} /> Add files
                      <input type="file" multiple accept=".txt,.md,.csv,.json,.log" className="sr-only" onChange={onPick} />
                    </label>
                  </div>
                )}>
                {files.length > 0 && (
                  <ul className="mb-2 flex flex-wrap gap-1.5" aria-label="Attached files">
                    {files.map((f) => (
                      <li key={f.key} className="sk-chip inline-flex max-w-full items-center gap-1.5 rounded-lg border border-line bg-sunk/60 py-1 pl-2 pr-1 text-[11px] text-ink">
                        <FileText size={11} className="flex-none text-accent" />
                        <span className="truncate font-medium">{f.name}</span>
                        <span className="flex-none text-muted">{f.chars.toLocaleString()}</span>
                        <button
                          type="button"
                          onClick={() => removeFile(f)}
                          aria-label={`Remove ${f.name}`}
                          className={`grid h-5 w-5 flex-none place-items-center rounded-md text-muted transition-colors hover:bg-danger/10 hover:text-danger ${focusRing}`}>
                          <X size={11} />
                        </button>
                      </li>
                    ))}
                  </ul>
                )}

                <div
                  className="relative"
                  onDragEnter={onDragEnter}
                  onDragOver={(e) => e.preventDefault()}
                  onDragLeave={onDragLeave}
                  onDrop={onDrop}>
                  <textarea
                    id="sk-kb"
                    rows={10}
                    value={form.knowledge_base}
                    onChange={(e) => setForm((f) => ({ ...f, knowledge_base: e.target.value }))}
                    placeholder="Paste price lists, policies or reference facts, or drop .txt, .md, .csv and .json files here."
                    className={`${fieldCls} resize-y py-2.5 font-mono text-xs leading-relaxed ${dropping ? '!border-accent' : ''}`}
                  />
                  {dropping && (
                    <div className="sk-fade pointer-events-none absolute inset-0 grid place-items-center rounded-xl border-2 border-dashed border-accent bg-accent/10 backdrop-blur-[1px]">
                      <span className="inline-flex items-center gap-2 text-sm font-semibold text-accent">
                        <Upload size={16} /> Drop files to add them
                      </span>
                    </div>
                  )}
                </div>

                <div className="mt-2 h-1 overflow-hidden rounded-full bg-line/70" role="presentation">
                  <div
                    className={`h-full rounded-full transition-[width,background-color] duration-500 ${kbBar}`}
                    style={{ width: `${kbPct}%`, transitionTimingFunction: SMOOTH }}
                  />
                </div>
                <p className={`mt-1 text-[11px] ${kbLen > KB_SOFT_LIMIT ? 'text-danger' : 'text-muted'}`}>
                  {kbLen.toLocaleString()} / {KB_SOFT_LIMIT.toLocaleString()} characters
                  {kbLen > KB_SOFT_LIMIT && '. This is long and will slow every answer. Keep only what the model needs.'}
                </p>
              </Field>
            </Section>

            <Section title="Tools" desc="Extra abilities the model can use while answering.">
              <ToggleCard
                icon={Globe}
                title="Search the web by default"
                desc="Answers can use live results. You can still switch it off per chat."
                checked={form.web_search_default}
                onChange={(val) => setForm((f) => ({ ...f, web_search_default: val }))}
              />

              {mcpList.length > 0 && (
                <div>
                  <div className="mb-2 flex items-center gap-2">
                    <Plug size={14} className="text-accent" />
                    <span className="text-xs font-semibold text-ink">
                      MCP connectors <span className="font-normal text-muted">(optional)</span>
                    </span>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {mcpList.map((c) => {
                      const on = (form.mcp_connector_ids || []).includes(c.id);
                      return (
                        <Chip
                          key={c.id}
                          on={on}
                          onClick={() => setForm((f) => {
                            const cur = f.mcp_connector_ids || [];
                            return { ...f, mcp_connector_ids: cur.includes(c.id) ? cur.filter((x) => x !== c.id) : [...cur, c.id] };
                          })}>
                          {c.name}
                        </Chip>
                      );
                    })}
                  </div>
                </div>
              )}
            </Section>

            <Section title="Sharing" desc="Choose who else can use this model.">
              <ToggleCard
                icon={Users}
                title="Share with everyone on Team Everest"
                desc="All signed-in teammates can use this skill in chat and duplicate it."
                checked={!!form.is_shared}
                onChange={(val) => setForm((f) => ({ ...f, is_shared: val }))}
              />
              {!form.is_shared && (
                <div>
                  <label htmlFor="sk-shared-emails" className="block text-[11px] font-semibold text-muted">
                    Or share with specific teammates (optional emails)
                  </label>
                  <input
                    id="sk-shared-emails"
                    type="text"
                    value={form.shared_with_text || ''}
                    onChange={(e) => setForm((f) => ({ ...f, shared_with_text: e.target.value }))}
                    placeholder="sneha@teameverest.ngo, abhishek.nair@teameverest.ngo"
                    className={`${fieldCls} mt-1 h-10 text-xs`}
                  />
                </div>
              )}
            </Section>
          </div>
        </div>

        {/* Sticky action bar */}
        <div className="flex-none border-t border-line bg-surface/95 backdrop-blur-sm">
          <div className="mx-auto flex w-full max-w-4xl items-center justify-between gap-3 px-4 py-3 sm:px-8">
            <div className="min-w-0 truncate">{statusNote}</div>
            <div className="flex flex-none items-center gap-2">
              {dirty && (
                <Button variant="ghost" onClick={discard} disabled={saving}>
                  {form.id ? 'Discard changes' : 'Clear form'}
                </Button>
              )}
              <Button
                type="submit"
                variant="primary"
                loading={saving}
                disabled={!canSave}
                title={`Save (${isMac ? '⌘' : 'Ctrl'}+S)`}
                className="min-w-[8.5rem]">
                {saving ? 'Saving…' : form.id ? 'Save changes' : 'Create model'}
              </Button>
            </div>
          </div>
        </div>
      </form>
    </main>
  );

  return (
    <div className="flex h-full min-h-0 flex-1 flex-col overflow-hidden bg-surface/90 backdrop-blur-sm">
      <style>{MOTION_CSS}</style>

      <header className="flex flex-none items-center gap-3 border-b border-line px-4 py-3 sm:px-8">
        <span className="grid h-9 w-9 flex-none place-items-center rounded-xl bg-accent/12 text-accent">
          <Sparkles size={17} />
        </span>
        <div className="min-w-0">
          <h1 className="truncate font-display text-lg font-bold tracking-tight text-ink">Skilled models</h1>
          <p className="truncate text-xs text-muted">Give a model its own instructions and reference documents.</p>
        </div>
      </header>

      <div className="flex min-h-0 flex-1 flex-col lg:flex-row">
        {list}
        {editor}
      </div>

      <ConfirmDialog {...dialog} />
    </div>
  );
}