import { ArrowLeft, ChevronLeft, ChevronRight, Clock, Cpu, Download, FileText, Gauge, Inbox, Key, Layers } from 'lucide-react';
import {
  CopyButton, EmptyState, Kbd, SearchBox, Skeleton, Stat, duration, focusRing, formatDateTime,
  modelBar, modelTone, num, paperDoc, pickText, timeAgo,
} from './apiKeyHelpers';

export function ExtractionHistoryList({
  stats, keyList, history, mine, visibleHistory, groups, maxHistTokens, histSearch, setHistSearch, setSelectedId,
}) {
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
        {stats ? (
          <>
            <Stat icon={FileText} label="Extractions" value={num(stats.extractions_count)} />
            <Stat icon={Layers} label="Tokens logged" value={num(stats.total_tokens)} tone="text-accent" />
            <Stat icon={Key} label="Active keys" value={num(stats.active_api_keys ?? keyList.length)} tone="text-ok" />
          </>
        ) : (
          <><Skeleton className="h-16" /><Skeleton className="h-16" /><Skeleton className="h-16" /></>
        )}
      </div>

      <div className="space-y-2.5">
        <div className="flex items-center justify-between gap-3">
          <h4 className="text-xs font-bold text-ink">Your recent extractions</h4>
          <div className="w-52"><SearchBox value={histSearch} onChange={setHistSearch} placeholder="Search files, models…" /></div>
        </div>

        {history === null ? (
          <div className="space-y-2"><Skeleton className="h-14" /><Skeleton className="h-14" /></div>
        ) : mine.length === 0 ? (
          <EmptyState icon={Inbox} title="You have no extractions yet">Run an OCR job from the app or the API and it will show up here.</EmptyState>
        ) : visibleHistory.length === 0 ? (
          <p className="rounded-xl border border-dashed border-line px-6 py-8 text-center text-xs text-muted">Nothing matches &ldquo;{histSearch}&rdquo;.</p>
        ) : (
          <div className="space-y-4">
            {groups.map((g) => (
              <div key={g.label}>
                <p className="mb-1.5 px-1 text-xs font-semibold text-muted">{g.label}</p>
                <ul className="divide-y divide-line/70 overflow-hidden rounded-xl border border-line">
                  {g.items.map((h) => (
                    <li key={h.id}>
                      <button
                        onClick={() => setSelectedId(h.id)}
                        className="group flex w-full items-center gap-3 border-l-[3px] border-transparent px-3.5 py-3 text-left transition-colors hover:border-accent hover:bg-accent/5 focus-visible:border-accent focus-visible:bg-accent/5 focus-visible:outline-none">
                        <div className={`grid h-9 w-9 flex-none place-items-center rounded-lg ${modelTone(h.model)}`}><FileText size={15} /></div>
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-xs font-semibold text-ink">{h.filename}</p>
                          <p className="mt-0.5 flex flex-wrap items-center gap-x-2 text-[11px] text-muted">
                            <span className={`rounded px-1.5 py-px font-mono text-[10px] font-bold ${modelTone(h.model)}`}>{h.model}</span>
                            <span>#{h.id}</span>
                            <span title={formatDateTime(h.created_at)}>{timeAgo(h.created_at)}</span>
                          </p>
                          <span className="mt-1.5 block h-[3px] overflow-hidden rounded-full bg-sunk">
                            <span className={`block h-full rounded-full ${modelBar(h.model)}`} style={{ width: `${Math.max(4, ((Number(h.total_tokens) || 0) / maxHistTokens) * 100)}%` }} />
                          </span>
                        </div>
                        <div className="hidden flex-none text-right text-[11px] text-muted sm:block">
                          <p className="font-mono font-bold tabular-nums text-ink">{num(h.total_tokens)} tokens</p>
                          <p className={`font-mono tabular-nums ${Number(h.took_seconds) >= 60 ? 'font-bold text-marker' : ''}`}>{duration(h.took_seconds)}</p>
                        </div>
                        <ChevronRight size={16} className="flex-none text-muted transition-transform group-hover:translate-x-0.5 group-hover:text-accent" />
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

export function ExtractionHistoryDetail({
  rec, detail, detailIndex, visibleHistory, setSelectedId, stepDetail, viewMode, setViewMode, copiedId, copy, downloadText,
}) {
  const text = pickText(rec);
  const isHtml = text.includes('<') && (text.includes('data-bbox') || text.includes('<table') || text.includes('<p'));
  const tokensPerSec = rec && rec.took_seconds > 0 && rec.total_tokens ? (rec.total_tokens / rec.took_seconds).toFixed(1) : null;
  const seg = (id, label) => (
    <button onClick={() => setViewMode(id)} aria-pressed={viewMode === id}
      className={`rounded px-1.5 py-0.5 transition ${viewMode === id ? 'bg-accent text-accent-ink' : 'text-muted hover:text-ink'}`}>
      {label}
    </button>
  );

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <button onClick={() => setSelectedId(null)} className={`inline-flex items-center gap-1.5 rounded text-xs font-semibold text-muted transition-colors hover:text-accent ${focusRing}`}>
          <ArrowLeft size={14} /> All extractions
        </button>
        {detailIndex >= 0 && (
          <div className="flex items-center gap-1.5">
            <span className="mr-1 hidden items-center gap-1 text-[11px] text-muted sm:inline-flex"><Kbd>j</Kbd><Kbd>k</Kbd></span>
            <span className="mr-1 font-mono text-[11px] text-muted">{detailIndex + 1} of {visibleHistory.length}</span>
            <button onClick={() => stepDetail(-1)} disabled={detailIndex <= 0} aria-label="Newer extraction"
              className={`grid h-7 w-7 place-items-center rounded-lg border border-line text-muted transition-colors hover:border-accent hover:text-ink disabled:opacity-40 ${focusRing}`}>
              <ChevronLeft size={14} />
            </button>
            <button onClick={() => stepDetail(1)} disabled={detailIndex >= visibleHistory.length - 1} aria-label="Older extraction"
              className={`grid h-7 w-7 place-items-center rounded-lg border border-line text-muted transition-colors hover:border-accent hover:text-ink disabled:opacity-40 ${focusRing}`}>
              <ChevronRight size={14} />
            </button>
          </div>
        )}
      </div>

      {!rec ? (
        <Skeleton className="h-40" />
      ) : (
        <>
          <div className="flex items-start gap-3">
            <div className="grid h-11 w-11 flex-none place-items-center rounded-xl bg-accent/15 text-accent"><FileText size={20} /></div>
            <div className="min-w-0">
              <h4 className="truncate text-sm font-bold text-ink" title={rec.filename}>{rec.filename}</h4>
              <p className="text-xs text-muted">Extraction #{rec.id} on {formatDateTime(rec.created_at)}</p>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
            <Stat icon={Cpu} label="Model" value={rec.model || '—'} />
            <Stat icon={Layers} label="Tokens" value={num(rec.total_tokens)} tone="text-accent" />
            <Stat icon={Clock} label="Time taken" value={rec.took_seconds != null ? duration(rec.took_seconds) : '—'} />
            <Stat icon={Gauge} label="Speed" value={tokensPerSec ? `${tokensPerSec} tok/s` : '—'} />
          </div>

          {(rec.prompt_tokens != null || rec.completion_tokens != null || rec.api_key_name) && (
            <dl className="grid grid-cols-1 gap-x-6 gap-y-1.5 rounded-xl border border-line bg-sunk/30 px-4 py-3 text-xs sm:grid-cols-3">
              {rec.prompt_tokens != null && <div className="flex justify-between gap-2 sm:block"><dt className="text-muted">Prompt tokens</dt><dd className="font-mono font-bold text-ink">{num(rec.prompt_tokens)}</dd></div>}
              {rec.completion_tokens != null && <div className="flex justify-between gap-2 sm:block"><dt className="text-muted">Output tokens</dt><dd className="font-mono font-bold text-ink">{num(rec.completion_tokens)}</dd></div>}
              {rec.api_key_name && <div className="flex justify-between gap-2 sm:block"><dt className="text-muted">Called with</dt><dd className="font-bold text-ink">{rec.api_key_name}</dd></div>}
            </dl>
          )}

          <div className="overflow-hidden rounded-xl border border-line">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line bg-sunk/60 px-3 py-2">
              <div className="flex items-center gap-2 text-xs font-bold text-ink">
                <span>Extracted text</span>
                {isHtml && (
                  <div className="flex items-center rounded-md border border-line bg-surface p-0.5 text-[10px] font-semibold">
                    {seg('raw', 'Raw text')}
                    {seg('formatted', 'Rendered')}
                  </div>
                )}
                {text && <span className="font-mono text-[10px] font-normal text-muted">{text.split('\n').length} lines, {text.length.toLocaleString()} chars</span>}
              </div>
              {text && (
                <div className="flex items-center gap-1.5">
                  <CopyButton copied={copiedId === `text-${rec.id}`} onClick={() => copy(text, `text-${rec.id}`, 'extracted text')} />
                  <button onClick={() => downloadText(rec)} className={`inline-flex items-center gap-1.5 rounded-lg border border-line bg-surface px-2.5 py-1 text-[11px] font-semibold text-ink transition-colors hover:border-accent hover:text-accent ${focusRing}`}>
                    <Download size={12} /> Download
                  </button>
                </div>
              )}
            </div>

            {detail.status === 'loading' && !text ? (
              <div className="space-y-2 p-4"><Skeleton className="h-3 w-11/12" /><Skeleton className="h-3 w-9/12" /><Skeleton className="h-3 w-10/12" /><Skeleton className="h-3 w-7/12" /></div>
            ) : text ? (
              viewMode === 'formatted' && isHtml ? (
                <iframe title="Rendered extraction" sandbox="" srcDoc={paperDoc(text)} className="h-80 w-full border-0 bg-white" />
              ) : (
                <pre className="max-h-80 select-text overflow-auto whitespace-pre-wrap break-words p-4 font-mono text-xs leading-relaxed text-ink">{text}</pre>
              )
            ) : (
              <div className="px-4 py-8 text-center">
                <p className="text-sm font-semibold text-ink">No text saved for this record</p>
                <p className="mx-auto mt-1 max-w-sm text-xs text-muted">The server returned only the summary above. Store the OCR output with each extraction to see it here.</p>
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
}
