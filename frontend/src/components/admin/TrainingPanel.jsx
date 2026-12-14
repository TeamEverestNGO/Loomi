import { useCallback, useEffect, useState } from 'react';
import {
  Check,
  CheckCircle2,
  Database,
  Download,
  GraduationCap,
  Loader2,
  Pencil,
  Play,
  Plus,
  Trash2,
  X,
} from 'lucide-react';

export default function TrainingPanel({ live, notify }) {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [importing, setImporting] = useState(false);
  const [launching, setLaunching] = useState(false);

  const [baseModel, setBaseModel] = useState('qwen3.6:35b');
  const [outputModel, setOutputModel] = useState('loomi-ft:latest');
  const [epochs, setEpochs] = useState(3);

  const [editing, setEditing] = useState(null); // { id?, prompt, corrected_output, skill_name, approved }
  const [openLogId, setOpenLogId] = useState(null);

  const load = useCallback(async (quiet = false) => {
    if (!quiet) setLoading(true);
    try {
      const res = await fetch('/api/training/examples', { cache: 'no-store' });
      if (res.ok) setData(await res.json());
    } finally {
      if (!quiet) setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);
  useEffect(() => {
    if (!live) return undefined;
    const id = setInterval(() => load(true), 5000);
    return () => clearInterval(id);
  }, [live, load]);

  const handleImport = async () => {
    setImporting(true);
    try {
      const res = await fetch('/api/training/import-extractions', { method: 'POST' });
      const b = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(b.detail || 'Import failed');
      notify?.(`Imported ${b.imported} extraction(s) (${b.skipped} skipped)`);
      await load(true);
    } catch (e) {
      notify?.(e.message, 'error');
    } finally {
      setImporting(false);
    }
  };

  const handleTrain = async () => {
    setLaunching(true);
    try {
      const res = await fetch('/api/training/runs', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          base_model: baseModel,
          output_model_name: outputModel,
          epochs: Number(epochs) || 3,
        }),
      });
      const b = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(b.detail || 'Failed to start training');
      notify?.(`Training run #${b.run?.id} started`);
      await load(true);
    } catch (e) {
      notify?.(e.message, 'error');
    } finally {
      setLaunching(false);
    }
  };

  const handleSaveEdit = async () => {
    if (!editing) return;
    try {
      const isNew = !editing.id;
      const res = await fetch(isNew ? '/api/training/examples' : `/api/training/examples/${editing.id}`, {
        method: isNew ? 'POST' : 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(editing),
      });
      const b = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(b.detail || 'Save failed');
      notify?.(isNew ? 'Added training example' : 'Updated training example');
      setEditing(null);
      await load(true);
    } catch (e) {
      notify?.(e.message, 'error');
    }
  };

  const toggleApprove = async (ex) => {
    const res = await fetch(`/api/training/examples/${ex.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ approved: !ex.approved }),
    });
    if (res.ok) await load(true);
  };

  const handleDelete = async (id) => {
    const res = await fetch(`/api/training/examples/${id}`, { method: 'DELETE' });
    if (res.ok) {
      notify?.('Deleted example');
      await load(true);
    }
  };

  const stats = data?.stats || { total: 0, approved: 0, pending: 0, runs: 0 };
  const examples = data?.examples || [];
  const runs = data?.runs || [];

  return (
    <div className="flex min-w-0 flex-1 flex-col overflow-y-auto bg-white dark:bg-[#121212] p-6 space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <span className="grid h-10 w-10 place-items-center rounded-xl bg-accent/12 text-accent">
            <GraduationCap size={20} />
          </span>
          <div>
            <h2 className="text-base font-bold text-[#18181b] dark:text-[#ededed]">Self-Training Studio</h2>
            <p className="text-xs text-[#71717a] dark:text-[#a1a1aa]">
              Curate corrected OCR &amp; chat outputs, export JSONL, and LoRA fine-tune into Ollama.
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            onClick={() => setEditing({ prompt: '', corrected_output: '', skill_name: '', approved: true })}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#e4e4e7] dark:border-[#2e2e2e] px-3 py-1.5 text-xs font-semibold text-[#18181b] dark:text-[#ededed] hover:bg-[#f4f4f5] dark:hover:bg-[#1f1f1f]"
          >
            <Plus size={13} /> Add Example
          </button>
          <button
            onClick={handleImport}
            disabled={importing}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#e4e4e7] dark:border-[#2e2e2e] px-3 py-1.5 text-xs font-semibold text-[#18181b] dark:text-[#ededed] hover:bg-[#f4f4f5] dark:hover:bg-[#1f1f1f] disabled:opacity-50"
          >
            {importing ? <Loader2 size={13} className="animate-spin" /> : <Database size={13} />} Import from OCR
          </button>
          <a
            href="/api/training/export"
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#e4e4e7] dark:border-[#2e2e2e] px-3 py-1.5 text-xs font-semibold text-[#18181b] dark:text-[#ededed] hover:bg-[#f4f4f5] dark:hover:bg-[#1f1f1f]"
          >
            <Download size={13} /> Export JSONL
          </a>
        </div>
      </div>

      {/* KPIs */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {[
          ['Total Examples', stats.total],
          ['Approved for Train', stats.approved],
          ['Pending Review', stats.pending],
          ['Training Runs', stats.runs],
        ].map(([lbl, val]) => (
          <div key={lbl} className="rounded-xl border border-[#e4e4e7] dark:border-[#262626] bg-[#fafafa] dark:bg-[#171717] p-4">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-[#71717a] dark:text-[#a1a1aa]">{lbl}</p>
            <p className="mt-1 font-mono text-2xl font-bold text-[#18181b] dark:text-[#ededed]">{val}</p>
          </div>
        ))}
      </div>

      {/* Launch LoRA Training */}
      <div className="rounded-xl border border-[#e4e4e7] dark:border-[#262626] bg-[#fafafa] dark:bg-[#171717] p-4 space-y-3">
        <div className="flex flex-wrap items-end gap-3">
          <label className="flex-1 min-w-[160px] text-xs">
            <span className="mb-1 block font-semibold text-[#71717a] dark:text-[#a1a1aa]">Base Ollama Model</span>
            <input
              value={baseModel}
              onChange={(e) => setBaseModel(e.target.value)}
              className="w-full rounded-lg border border-[#d4d4d8] dark:border-[#2e2e2e] bg-white dark:bg-[#121212] px-3 py-1.5 text-xs text-[#18181b] dark:text-[#ededed]"
            />
          </label>
          <label className="flex-1 min-w-[160px] text-xs">
            <span className="mb-1 block font-semibold text-[#71717a] dark:text-[#a1a1aa]">Output Model Name</span>
            <input
              value={outputModel}
              onChange={(e) => setOutputModel(e.target.value)}
              className="w-full rounded-lg border border-[#d4d4d8] dark:border-[#2e2e2e] bg-white dark:bg-[#121212] px-3 py-1.5 text-xs text-[#18181b] dark:text-[#ededed]"
            />
          </label>
          <label className="w-24 text-xs">
            <span className="mb-1 block font-semibold text-[#71717a] dark:text-[#a1a1aa]">Epochs</span>
            <input
              type="number"
              min={1}
              max={20}
              value={epochs}
              onChange={(e) => setEpochs(e.target.value)}
              className="w-full rounded-lg border border-[#d4d4d8] dark:border-[#2e2e2e] bg-white dark:bg-[#121212] px-3 py-1.5 text-xs text-[#18181b] dark:text-[#ededed]"
            />
          </label>
          <button
            onClick={handleTrain}
            disabled={launching || stats.approved === 0}
            className="inline-flex items-center gap-1.5 rounded-lg bg-accent px-4 py-2 text-xs font-bold text-accent-ink hover:opacity-90 disabled:opacity-50"
          >
            {launching ? <Loader2 size={13} className="animate-spin" /> : <Play size={13} />} Start LoRA Train &amp; Deploy
          </button>
        </div>
      </div>

      {/* Editor Modal/Inline */}
      {editing && (
        <div className="rounded-xl border border-accent/40 bg-accent/5 p-4 space-y-3">
          <div className="flex items-center justify-between">
            <p className="text-xs font-bold text-[#18181b] dark:text-[#ededed]">
              {editing.id ? `Edit Example #${editing.id}` : 'New Training Example'}
            </p>
            <button onClick={() => setEditing(null)} className="text-[#71717a] hover:text-[#18181b] dark:hover:text-white"><X size={14} /></button>
          </div>
          <label className="block text-xs">
            <span className="mb-1 block font-semibold text-[#71717a]">Prompt / Instruction</span>
            <textarea
              rows={2}
              value={editing.prompt}
              onChange={(e) => setEditing({ ...editing, prompt: e.target.value })}
              className="w-full rounded-lg border border-[#d4d4d8] dark:border-[#2e2e2e] bg-white dark:bg-[#121212] p-2 text-xs text-[#18181b] dark:text-[#ededed]"
            />
          </label>
          <label className="block text-xs">
            <span className="mb-1 block font-semibold text-[#71717a]">Corrected Target Output</span>
            <textarea
              rows={5}
              value={editing.corrected_output}
              onChange={(e) => setEditing({ ...editing, corrected_output: e.target.value })}
              className="w-full rounded-lg border border-[#d4d4d8] dark:border-[#2e2e2e] bg-white dark:bg-[#121212] p-2 font-mono text-xs text-[#18181b] dark:text-[#ededed]"
            />
          </label>
          <div className="flex justify-end gap-2">
            <button onClick={() => setEditing(null)} className="rounded-lg px-3 py-1.5 text-xs text-[#71717a]">Cancel</button>
            <button onClick={handleSaveEdit} className="rounded-lg bg-accent px-3 py-1.5 text-xs font-bold text-accent-ink">Save</button>
          </div>
        </div>
      )}

      {/* Training Runs */}
      {runs.length > 0 && (
        <div className="space-y-2">
          <h3 className="text-xs font-bold uppercase tracking-wider text-[#71717a]">Training Runs</h3>
          <div className="divide-y divide-[#e4e4e7] dark:divide-[#262626] rounded-xl border border-[#e4e4e7] dark:border-[#262626]">
            {runs.map((r) => (
              <div key={r.id} className="p-3 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <span className="font-mono font-bold text-[#18181b] dark:text-[#ededed]">#{r.id} {r.output_model_name}</span>
                    <span className="ml-2 text-[#71717a]">from {r.base_model} · {r.num_examples} examples · {r.epochs} epochs</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className={`rounded-full px-2 py-0.5 text-[10.5px] font-bold ${
                      r.status === 'done' ? 'bg-emerald-500/15 text-emerald-500'
                        : r.status === 'failed' ? 'bg-rose-500/15 text-rose-500'
                        : 'bg-amber-500/15 text-amber-500'
                    }`}>{r.status}</span>
                    <button onClick={() => setOpenLogId(openLogId === r.id ? null : r.id)} className="text-[11px] text-accent hover:underline">
                      {openLogId === r.id ? 'Hide log' : 'View log'}
                    </button>
                  </div>
                </div>
                {r.error_message && <p className="mt-1.5 text-[11px] text-rose-500">{r.error_message}</p>}
                {openLogId === r.id && r.log_text && (
                  <pre className="mt-2 max-h-48 overflow-auto rounded-lg bg-[#09090b] p-2.5 font-mono text-[11px] text-[#e4e4e7]">{r.log_text}</pre>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Examples Table */}
      <div className="space-y-2">
        <h3 className="text-xs font-bold uppercase tracking-wider text-[#71717a]">Training Examples ({examples.length})</h3>
        {loading && !data ? (
          <p className="text-xs text-[#71717a]">Loading…</p>
        ) : examples.length === 0 ? (
          <p className="rounded-xl border border-dashed border-[#d4d4d8] dark:border-[#2e2e2e] p-6 text-center text-xs text-[#71717a]">
            No training examples yet. Click <strong>Import from OCR</strong> or save/correct a response from Chat.
          </p>
        ) : (
          <div className="divide-y divide-[#e4e4e7] dark:divide-[#262626] rounded-xl border border-[#e4e4e7] dark:border-[#262626]">
            {examples.map((ex) => (
              <div key={ex.id} className="flex items-start justify-between gap-3 p-3 text-xs">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono text-[11px] font-bold text-[#18181b] dark:text-[#ededed]">#{ex.id}</span>
                    {ex.filename && <span className="rounded bg-[#f4f4f5] dark:bg-[#1f1f1f] px-1.5 py-0.5 text-[10.5px] text-[#71717a]">{ex.filename}</span>}
                    <span className="text-[10.5px] text-[#71717a]">{ex.model}</span>
                  </div>
                  <p className="mt-1 truncate font-medium text-[#18181b] dark:text-[#ededed]">{ex.prompt}</p>
                  <p className="mt-0.5 line-clamp-2 font-mono text-[11px] text-[#71717a]">{ex.corrected_output}</p>
                </div>
                <div className="flex flex-none items-center gap-1.5">
                  <button
                    onClick={() => toggleApprove(ex)}
                    title={ex.approved ? 'Approved for training' : 'Click to approve'}
                    className={`rounded-lg border px-2 py-1 text-[11px] font-semibold ${
                      ex.approved ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-500' : 'border-[#d4d4d8] dark:border-[#2e2e2e] text-[#71717a]'
                    }`}
                  >
                    {ex.approved ? <CheckCircle2 size={12} /> : <Check size={12} />}
                  </button>
                  <button onClick={() => setEditing(ex)} className="rounded-lg border border-[#d4d4d8] dark:border-[#2e2e2e] p-1 text-[#71717a] hover:text-[#18181b] dark:hover:text-white">
                    <Pencil size={12} />
                  </button>
                  <button onClick={() => handleDelete(ex.id)} className="rounded-lg border border-[#d4d4d8] dark:border-[#2e2e2e] p-1 text-[#71717a] hover:text-rose-500">
                    <Trash2 size={12} />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
