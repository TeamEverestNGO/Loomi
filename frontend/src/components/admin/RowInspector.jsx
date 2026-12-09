import { useState } from 'react';
import { Check, Copy, Trash2, X } from 'lucide-react';
import { copyToClipboard } from '../../lib/clipboard';

const isLong = (v) => typeof v === 'string' && (v.length > 80 || v.includes('\n'));

/* Generic, crash-proof detail drawer for one row of any table. Only reads the fields the row really has. */
export default function RowInspector({ table, row, columns = [], onClose, onDelete, notify }) {
  const [copied, setCopied] = useState(false);
  if (!row) return null;

  const names = columns.length ? columns.map((c) => c.name) : Object.keys(row).filter((k) => !k.startsWith('_'));
  const typeOf = Object.fromEntries(columns.map((c) => [c.name, c.type]));
  const clean = Object.fromEntries(names.map((k) => [k, row[k]]));
  const pretty = (v) => (v !== null && typeof v === 'object' ? JSON.stringify(v, null, 2) : String(v));

  return (
    <aside className="flex w-[420px] max-w-[45vw] flex-none flex-col border-l border-[#e4e4e7] dark:border-[#262626] bg-[#f8f9fa] dark:bg-[#171717]">
      <div className="flex items-center justify-between gap-2 border-b border-[#e4e4e7] dark:border-[#262626] px-4 py-3">
        <span className="min-w-0 truncate font-mono text-xs font-semibold text-[#18181b] dark:text-white">{table} · #{row.id ?? row._rowid ?? '—'}</span>
        <span className="flex flex-none items-center gap-1">
          <button
            onClick={async () => { await copyToClipboard(JSON.stringify(clean, null, 2)); setCopied(true); setTimeout(() => setCopied(false), 1200); notify?.('Row copied as JSON'); }}
            className="inline-flex items-center gap-1 rounded px-1.5 py-1 text-[11px] text-[#a1a1aa] dark:text-[#52525b] dark:text-[#a1a1aa] hover:bg-[#e4e4e7] dark:bg-[#262626] hover:text-[#18181b] dark:hover:text-white"
          >
            {copied ? <Check size={12} /> : <Copy size={12} />}{copied ? 'Copied' : 'Copy JSON'}
          </button>
          {onDelete && (
            <button onClick={onDelete} aria-label="Delete row" className="grid h-6 w-6 place-items-center rounded text-[#71717a] dark:text-[#737373] hover:bg-[#ef4444]/15 hover:text-[#dc2626] dark:text-[#fca5a5]"><Trash2 size={13} /></button>
          )}
          <button onClick={onClose} aria-label="Close" className="rounded p-1 text-[#71717a] dark:text-[#737373] hover:bg-[#e4e4e7] dark:bg-[#262626] hover:text-[#18181b] dark:hover:text-white"><X size={14} /></button>
        </span>
      </div>

      <dl className="min-h-0 flex-1 space-y-3 overflow-y-auto p-4 text-xs">
        {names.map((k) => {
          const v = row[k];
          return (
            <div key={k}>
              <dt className="mb-1 flex items-center gap-2 font-mono">
                <span className="font-semibold text-[#18181b] dark:text-[#ededed]">{k}</span>
                {typeOf[k] && <span className="text-[10.5px] text-[#71717a] dark:text-[#737373]">{String(typeOf[k]).toLowerCase()}</span>}
              </dt>
              <dd>
                {v === null || v === undefined ? (
                  <span className="font-mono text-[#a1a1aa] dark:text-[#52525b]">NULL</span>
                ) : isLong(v) || typeof v === 'object' ? (
                  <pre className="max-h-64 overflow-auto whitespace-pre-wrap break-words rounded border border-[#e4e4e7] dark:border-[#262626] bg-white dark:bg-[#121212] p-2.5 font-mono text-[11px] leading-relaxed text-[#3f3f46] dark:text-[#d4d4d8]">{pretty(v)}</pre>
                ) : (
                  <span className="break-all font-mono text-[#3f3f46] dark:text-[#d4d4d8]">{String(v)}</span>
                )}
              </dd>
            </div>
          );
        })}
      </dl>
    </aside>
  );
}