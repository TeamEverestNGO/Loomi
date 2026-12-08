import { useMemo, useState } from 'react';
import { Braces, Check, ChevronLeft, ChevronRight, Clock, Copy, Cpu, Download, FileText, Trash2, Users, WrapText, X, Zap } from 'lucide-react';
import { Kbd, duration, focus, longDate, n } from './adminHelpers';

export default function ExtractionPanel({ rec, index, total, copied, q, onPrev, onNext, onClose, onDelete, onCopy, onCopyJson, onDownload }) {
  const [wrap, setWrap] = useState(true);
  const prompt = Number(rec.prompt_tokens) || 0;
  const completion = Number(rec.completion_tokens) || 0;
  const sum = prompt + completion;
  const promptPct = sum ? Math.round((prompt / sum) * 100) : 0;
  const speed = rec.took_seconds > 0 && rec.total_tokens ? (rec.total_tokens / rec.took_seconds).toFixed(1) : null;
  const text = rec.text || '';

  const meta = [
    { icon: Users, label: 'User', value: rec.username || '—' },
    { icon: Cpu, label: 'Model', value: rec.model || '—' },
    { icon: Clock, label: 'Time taken', value: rec.took_seconds != null ? duration(rec.took_seconds) : '—' },
    { icon: Zap, label: 'Speed', value: speed ? `${speed} tok/s` : '—' },
  ];

  const matches = useMemo(() => (!q || !text ? 0 : text.toLowerCase().split(q).length - 1), [q, text]);
  const body = useMemo(() => {
    if (!q || !matches) return text;
    const parts = [];
    const lower = text.toLowerCase();
    let from = 0;
    let i;
    while ((i = lower.indexOf(q, from)) >= 0 && parts.length < 400) {
      parts.push(text.slice(from, i), <mark key={i} className="rounded-sm bg-marker/40 text-inherit">{text.slice(i, i + q.length)}</mark>);
      from = i + q.length;
    }
    parts.push(text.slice(from));
    return parts;
  }, [q, text, matches]);

  const action = `inline-flex items-center gap-1.5 rounded-lg border border-line bg-surface px-2.5 py-1 text-[11px] font-semibold text-ink transition hover:border-accent hover:text-accent ${focus}`;

  return (
    <aside aria-label={`Extraction ${rec.id}`} className="relative flex h-full w-full max-w-xl flex-col border-l border-line bg-surface shadow-2xl lg:w-[30rem] lg:max-w-none lg:shadow-none">
      <div className="flex flex-none items-start justify-between gap-3 border-b border-line px-5 py-4">
        <div className="flex min-w-0 items-start gap-3">
          <div className="grid h-10 w-10 flex-none place-items-center rounded-xl bg-accent/15 text-accent"><FileText size={18} /></div>
          <div className="min-w-0">
            <h3 className="truncate text-sm font-bold text-ink" title={rec.filename}>{rec.filename}</h3>
            <p className="text-xs text-muted">Extraction #{rec.id}, {longDate(rec.created_at)}</p>
          </div>
        </div>
        <div className="flex flex-none items-center gap-1.5">
          <button onClick={onDelete} title="Delete this extraction" aria-label="Delete extraction" className={`grid h-8 w-8 place-items-center rounded-lg border border-line text-muted transition hover:border-danger hover:bg-danger/10 hover:text-danger ${focus}`}>
            <Trash2 size={14} />
          </button>
          <button onClick={onCopyJson} title="Copy the whole record as JSON" aria-label="Copy record as JSON" className={`grid h-8 w-8 place-items-center rounded-lg border border-line text-muted transition hover:border-accent hover:text-ink ${focus}`}>
            {copied === 'record' ? <Check size={14} className="text-ok" /> : <Braces size={14} />}
          </button>
          <button onClick={onClose} aria-label="Close details" className={`grid h-8 w-8 place-items-center rounded-lg border border-line text-muted transition hover:border-accent hover:text-ink ${focus}`}>
            <X size={15} />
          </button>
        </div>
      </div>

      <div className="flex-1 space-y-4 overflow-y-auto px-5 py-4">
        <div className="grid grid-cols-2 gap-2.5">
          {meta.map((m) => {
            const Icon = m.icon;
            return (
              <div key={m.label} className="flex items-center gap-2.5 rounded-xl border border-line bg-sunk/40 px-3 py-2.5">
                <Icon size={14} className="flex-none text-muted" />
                <div className="min-w-0">
                  <p className="text-[11px] text-muted">{m.label}</p>
                  <p className="truncate font-mono text-xs font-bold text-ink" title={String(m.value)}>{m.value}</p>
                </div>
              </div>
            );
          })}
        </div>

        <div className="space-y-2.5 rounded-xl border border-line px-4 py-3">
          <div className="flex items-baseline justify-between">
            <span className="text-xs font-bold text-ink">Tokens</span>
            <span className="font-mono text-sm font-bold tabular-nums text-accent">{n(rec.total_tokens)}</span>
          </div>
          {sum > 0 && (
            <>
              <div className="flex h-2 overflow-hidden rounded-full bg-sunk">
                <div className="bg-accent/60" style={{ width: `${promptPct}%` }} />
                <div className="bg-accent" style={{ width: `${100 - promptPct}%` }} />
              </div>
              <div className="flex justify-between font-mono text-[11px] text-muted">
                <span className="inline-flex items-center gap-1.5"><span className="h-2 w-2 rounded-full bg-accent/60" />Prompt {n(prompt)}</span>
                <span className="inline-flex items-center gap-1.5"><span className="h-2 w-2 rounded-full bg-accent" />Output {n(completion)}</span>
              </div>
            </>
          )}
          {rec.method && (
            <p className="text-[11px] text-muted">Method <span className="ml-1 rounded bg-sunk px-1.5 py-0.5 font-mono text-ink">{rec.method}</span></p>
          )}
        </div>

        <div className="overflow-hidden rounded-xl border border-line">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line bg-sunk/60 px-3 py-2">
            <div className="text-xs font-bold text-ink">
              Extracted text
              {text && (
                <span className="ml-2 font-mono text-[10px] font-normal text-muted">
                  {text.split('\n').length} lines, {text.length.toLocaleString()} chars
                  {q && matches > 0 && `, ${matches} match${matches === 1 ? '' : 'es'}`}
                </span>
              )}
            </div>
            {text && (
              <div className="flex items-center gap-1.5">
                <button onClick={() => setWrap((w) => !w)} aria-pressed={wrap} title="Toggle line wrap" aria-label="Toggle line wrap" className={`${action} !px-2 ${wrap ? '!border-accent/50 !text-accent' : ''}`}>
                  <WrapText size={12} />
                </button>
                <button onClick={onCopy} className={action}>
                  {copied === 'text' ? <Check size={12} className="text-ok" /> : <Copy size={12} />}
                  {copied === 'text' ? 'Copied' : 'Copy'}
                </button>
                <button onClick={onDownload} className={action}><Download size={12} /> .md</button>
              </div>
            )}
          </div>
          {text ? (
            <pre className={`max-h-[50vh] select-text overflow-auto bg-canvas/40 p-4 font-mono text-xs leading-relaxed text-ink ${wrap ? 'whitespace-pre-wrap break-words' : 'whitespace-pre'}`}>
              {body}
            </pre>
          ) : (
            <p className="px-4 py-8 text-center text-xs text-muted">No text was saved for this extraction.</p>
          )}
        </div>
      </div>

      <div className="flex flex-none items-center justify-between border-t border-line bg-sunk/20 px-5 py-2.5">
        <span className="font-mono text-[11px] text-muted">{index + 1} of {total}</span>
        <div className="flex items-center gap-2">
          <span className="hidden items-center gap-1 text-[11px] text-muted sm:inline-flex"><Kbd>j</Kbd><Kbd>k</Kbd> to move</span>
          <button onClick={onPrev} disabled={index <= 0} aria-label="Previous extraction" className={`grid h-8 w-8 place-items-center rounded-lg border border-line text-muted transition hover:border-accent hover:text-ink disabled:opacity-40 ${focus}`}>
            <ChevronLeft size={15} />
          </button>
          <button onClick={onNext} disabled={index >= total - 1} aria-label="Next extraction" className={`grid h-8 w-8 place-items-center rounded-lg border border-line text-muted transition hover:border-accent hover:text-ink disabled:opacity-40 ${focus}`}>
            <ChevronRight size={15} />
          </button>
        </div>
      </div>
    </aside>
  );
}
