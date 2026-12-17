import { useEffect, useMemo, useState } from 'react';
import { Check, Copy, Edit3, Loader2, Trash2, X } from 'lucide-react';
import { copyToClipboard } from '../../lib/clipboard';
import { isNumType, shortType } from './AdminTableView';

function toInputVal(v) {
  if (v === null || v === undefined) return '';
  if (typeof v === 'object') return JSON.stringify(v, null, 2);
  return String(v);
}

function coerceVal(raw, col, isNull) {
  if (isNull) return null;
  const t = String(col?.type || '').toUpperCase();
  if (/BOOL/.test(t)) {
    const low = String(raw).trim().toLowerCase();
    if (low === 'true' || low === '1') return true;
    if (low === 'false' || low === '0') return false;
  }
  if (isNumType(t)) {
    if (String(raw).trim() === '') return null;
    const n = Number(raw);
    return Number.isNaN(n) ? raw : n;
  }
  return raw;
}

/* Supabase-style slide-over row editor drawer: Required & Optional field groups, FK hints, Save (⌘↵). */
export default function RowInspector({ table, row, columns = [], fkMap = {}, onClose, onDelete, onSaved, notify }) {
  const [copied, setCopied] = useState(false);
  const [draft, setDraft] = useState({});
  const [nulls, setNulls] = useState({});
  const [expanded, setExpanded] = useState({});
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState('');

  const cols = useMemo(() => (
    columns.length
      ? columns
      : Object.keys(row || {}).filter((k) => !k.startsWith('_')).map((name) => ({ name, type: 'text', notnull: false, pk: name === 'id' ? 1 : 0 }))
  ), [columns, row]);

  useEffect(() => {
    if (!row) return;
    const d = {};
    const nl = {};
    cols.forEach((c) => {
      const v = row[c.name];
      d[c.name] = toInputVal(v);
      nl[c.name] = v === null || v === undefined;
    });
    setDraft(d);
    setNulls(nl);
    setExpanded({});
    setErr('');
  }, [row, cols]);

  if (!row) return null;

  const rowId = row.id ?? row._rowid;
  const clean = Object.fromEntries(cols.map((c) => [c.name, row[c.name]]));
  const requiredCols = cols.filter((c) => c.pk > 0 || c.notnull);
  const optionalCols = cols.filter((c) => !c.pk && !c.notnull);

  const handleSave = async () => {
    if (rowId == null || saving) return;
    const values = {};
    cols.forEach((c) => {
      if (c.pk > 0) return;
      const next = coerceVal(draft[c.name] ?? '', c, !!nulls[c.name]);
      const prev = row[c.name] === undefined ? null : row[c.name];
      if (JSON.stringify(next) !== JSON.stringify(prev)) values[c.name] = next;
    });
    if (!Object.keys(values).length) {
      onClose?.();
      return;
    }
    setSaving(true);
    setErr('');
    try {
      const res = await fetch(`/api/admin/tables/${encodeURIComponent(table)}/rows/${encodeURIComponent(rowId)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ values }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.detail || `Save failed (${res.status})`);
      notify?.('Row updated');
      onSaved?.({ ...row, ...values });
    } catch (e) {
      setErr(e.message || 'Save failed');
    } finally {
      setSaving(false);
    }
  };

  const renderField = (c) => {
    const k = c.name;
    const fk = fkMap[k];
    const isPk = c.pk > 0;
    const isNull = !!nulls[k];
    const val = draft[k] ?? '';
    const isText = /TEXT|CHAR|JSON|VARCHAR/i.test(c.type || 'text') && !isPk;
    const isExp = !!expanded[k];

    return (
      <div key={k} className="grid grid-cols-[135px_minmax(0,1fr)] items-start gap-3">
        <div className="pt-1.5 font-mono">
          <div className="break-all text-xs font-medium text-[#18181b] dark:text-[#ededed]">{k}</div>
          <div className="mt-0.5 text-[10.5px] text-[#71717a] dark:text-[#737373]">{shortType(c.type)}</div>
        </div>
        <div className="min-w-0">
          {isPk ? (
            <input
              readOnly
              value={val}
              className="h-9 w-full rounded-md border border-emerald-500/70 bg-white px-3 font-mono text-xs text-[#18181b] outline-none dark:bg-[#121212] dark:text-[#ededed]"
            />
          ) : isText ? (
            <div className="relative">
              <textarea
                rows={isExp ? 8 : 3}
                value={isNull ? '' : val}
                placeholder={isNull ? 'NULL' : ''}
                onChange={(e) => {
                  const v = e.target.value;
                  setNulls((p) => ({ ...p, [k]: false }));
                  setDraft((p) => ({ ...p, [k]: v }));
                }}
                onKeyDown={(e) => { if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') { e.preventDefault(); handleSave(); } }}
                className="w-full resize-y rounded-md border border-[#e4e4e7] bg-white px-3 py-2 pr-8 font-mono text-xs leading-relaxed text-[#18181b] placeholder:italic placeholder:text-[#a1a1aa] focus:border-emerald-500 focus:outline-none dark:border-[#2a2a2a] dark:bg-[#121212] dark:text-[#ededed] dark:placeholder:text-[#52525b]"
              />
              <button
                type="button"
                onClick={() => setExpanded((p) => ({ ...p, [k]: !p[k] }))}
                title={isExp ? 'Collapse' : 'Expand'}
                className="absolute bottom-2 right-2 grid h-6 w-6 place-items-center rounded border border-[#e4e4e7] bg-[#f4f4f5] text-[#71717a] hover:text-[#18181b] dark:border-[#2a2a2a] dark:bg-[#1c1c1c] dark:text-[#a1a1aa] dark:hover:text-white"
              >
                <Edit3 size={11} />
              </button>
            </div>
          ) : (
            <div className="relative">
              <input
                value={isNull ? '' : val}
                placeholder={isNull ? 'NULL' : ''}
                onChange={(e) => {
                  const v = e.target.value;
                  setNulls((p) => ({ ...p, [k]: false }));
                  setDraft((p) => ({ ...p, [k]: v }));
                }}
                onKeyDown={(e) => { if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') { e.preventDefault(); handleSave(); } }}
                className="h-9 w-full rounded-md border border-[#e4e4e7] bg-white px-3 pr-14 font-mono text-xs text-[#18181b] placeholder:italic placeholder:text-[#a1a1aa] focus:border-emerald-500 focus:outline-none dark:border-[#2a2a2a] dark:bg-[#121212] dark:text-[#ededed] dark:placeholder:text-[#52525b]"
              />
              {!c.notnull && (
                <button
                  type="button"
                  onClick={() => setNulls((p) => ({ ...p, [k]: !p[k] }))}
                  className={`absolute right-1.5 top-1/2 -translate-y-1/2 rounded px-1.5 py-0.5 font-mono text-[10px] ${
                    isNull ? 'bg-emerald-500/20 text-emerald-400' : 'text-[#71717a] hover:bg-[#e4e4e7] dark:text-[#737373] dark:hover:bg-[#262626]'
                  }`}
                >
                  NULL
                </button>
              )}
            </div>
          )}
          {fk && (
            <p className="mt-1 text-[10.5px] text-[#71717a] dark:text-[#737373]">
              Has a foreign key relation to <code className="font-mono text-[#a1a1aa]">public.{fk.table}.{fk.to}</code>
            </p>
          )}
        </div>
      </div>
    );
  };

  return (
    <aside className="flex w-[480px] max-w-[50vw] flex-none flex-col border-l border-[#e4e4e7] bg-[#f8f9fa] dark:border-[#262626] dark:bg-[#171717]">
      <div className="flex items-center justify-between gap-2 border-b border-[#e4e4e7] px-5 py-3.5 dark:border-[#262626]">
        <div className="flex min-w-0 items-center gap-2 text-xs font-semibold text-[#18181b] dark:text-white">
          <span>Update row from</span>
          <code className="truncate rounded border border-[#e4e4e7] bg-white px-2 py-0.5 font-mono text-[11px] dark:border-[#2e2e2e] dark:bg-[#222]">{table}</code>
        </div>
        <span className="flex flex-none items-center gap-1">
          <button
            onClick={async () => { await copyToClipboard(JSON.stringify(clean, null, 2)); setCopied(true); setTimeout(() => setCopied(false), 1200); notify?.('Row copied as JSON'); }}
            className="inline-flex items-center gap-1 rounded px-1.5 py-1 text-[11px] text-[#71717a] hover:bg-[#e4e4e7] hover:text-[#18181b] dark:text-[#a1a1aa] dark:hover:bg-[#262626] dark:hover:text-white"
          >
            {copied ? <Check size={12} /> : <Copy size={12} />}{copied ? 'Copied' : 'Copy'}
          </button>
          {onDelete && (
            <button onClick={onDelete} aria-label="Delete row" className="grid h-6 w-6 place-items-center rounded text-[#71717a] hover:bg-[#ef4444]/15 hover:text-[#dc2626] dark:text-[#737373] dark:hover:text-[#fca5a5]"><Trash2 size={13} /></button>
          )}
          <button onClick={onClose} aria-label="Close" className="rounded p-1 text-[#71717a] hover:bg-[#e4e4e7] hover:text-[#18181b] dark:text-[#737373] dark:hover:bg-[#262626] dark:hover:text-white"><X size={14} /></button>
        </span>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4 text-xs">
        <div className="space-y-4">
          {requiredCols.map(renderField)}
        </div>
        {optionalCols.length > 0 && (
          <div className="mt-6 border-t border-[#e4e4e7] pt-5 dark:border-[#262626]">
            <h4 className="text-xs font-semibold text-[#18181b] dark:text-[#ededed]">Optional Fields</h4>
            <p className="mt-0.5 text-[11px] text-[#71717a] dark:text-[#737373]">These are columns that do not need any value</p>
            <div className="mt-4 space-y-4">
              {optionalCols.map(renderField)}
            </div>
          </div>
        )}
      </div>

      <div className="border-t border-[#e4e4e7] bg-white/60 px-5 py-3 dark:border-[#262626] dark:bg-[#141414]">
        {err && <p className="mb-2 text-[11px] text-[#dc2626] dark:text-[#fca5a5]">{err}</p>}
        <div className="flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="h-8 rounded-md border border-[#e4e4e7] bg-white px-3 text-xs font-medium text-[#3f3f46] hover:bg-[#f4f4f5] dark:border-[#2e2e2e] dark:bg-[#1c1c1c] dark:text-[#d4d4d8] dark:hover:bg-[#262626]"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={saving}
            onClick={handleSave}
            className="inline-flex h-8 items-center gap-1.5 rounded-md bg-[#1c1c1c] px-3 text-xs font-medium text-white hover:bg-[#2e2e2e] disabled:opacity-50 dark:bg-[#262626] dark:hover:bg-[#333]"
          >
            {saving && <Loader2 size={12} className="animate-spin" />}
            Save <kbd className="ml-0.5 font-mono text-[10px] text-[#a1a1aa]">⌘↵</kbd>
          </button>
        </div>
      </div>
    </aside>
  );
}
