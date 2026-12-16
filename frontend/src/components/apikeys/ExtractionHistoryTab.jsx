import { ArrowLeft, ChevronLeft, ChevronRight, Clock, Cpu, Download, FileText, Gauge, Inbox, Key, Layers } from 'lucide-react';
import {
  CopyButton, EmptyState, Kbd, SearchBox, Skeleton, Stat, duration, focusRing, formatDateTime,
  modelBar, modelTone, num, paperDoc, pickText, timeAgo,
} from './apiKeyHelpers';

export function ExtractionHistoryList({
  keyList, history, mine, visibleHistory, groups, histSearch, setHistSearch, histKeyFilter, setHistKeyFilter, setSelectedId,
  page = 0, totalPages = 1, pageSize = 25, setPage, canLoadMore, onLoadMore,
}) {
  const pagedRows = groups.flatMap((g) => g.items);

  return (
    <div className="space-y-4">
      {keyList.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => setHistKeyFilter('all')}
            className={`rounded-full border px-2.5 py-1 text-[11px] font-semibold transition ${
              histKeyFilter === 'all' ? 'border-accent bg-accent/15 text-accent' : 'border-line bg-surface text-muted hover:text-ink'
            }`}>
            All keys ({mine.length})
          </button>
          {keyList.map((k) => {
            const cnt = mine.filter((r) => String(r.api_key_id || '') === String(k.id)).length;
            return (
              <button
                key={k.id}
                type="button"
                onClick={() => setHistKeyFilter(String(k.id))}
                className={`rounded-full border px-2.5 py-1 text-[11px] font-semibold transition ${
                  histKeyFilter === String(k.id) ? 'border-accent bg-accent/15 text-accent' : 'border-line bg-surface text-muted hover:text-ink'
                }`}>
                {k.name} ({cnt})
              </button>
            );
          })}
        </div>
      )}

      <div className="space-y-2.5">
        <div className="flex items-center justify-between gap-3">
          <h4 className="text-xs font-bold text-ink">API extraction table ({num(visibleHistory.length)})</h4>
          <div className="w-56"><SearchBox value={histSearch} onChange={setHistSearch} placeholder="Search files, keys, models…" /></div>
        </div>

        {history === null ? (
          <div className="space-y-2"><Skeleton className="h-14" /><Skeleton className="h-14" /></div>
        ) : mine.length === 0 ? (
          <EmptyState icon={Inbox} title="You have no API extractions yet">Run an OCR job using one of your API keys and it will show up here.</EmptyState>
        ) : visibleHistory.length === 0 ? (
          <p className="rounded-xl border border-dashed border-line px-6 py-8 text-center text-xs text-muted">Nothing matches &ldquo;{histSearch}&rdquo;.</p>
        ) : (
          <div className="space-y-3">
            <div className="overflow-x-auto rounded-xl border border-line bg-surface/85 shadow-sm backdrop-blur-md">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-line/70 bg-sunk/60 text-[10.5px] uppercase tracking-wider text-muted">
                  <tr>
                    <th className="px-3.5 py-2.5 font-semibold">ID</th>
                    <th className="px-3.5 py-2.5 font-semibold">File &amp; Preview</th>
                    <th className="px-3.5 py-2.5 font-semibold">API Key</th>
                    <th className="px-3.5 py-2.5 font-semibold">Model</th>
                    <th className="px-3.5 py-2.5 text-right font-semibold">Tokens</th>
                    <th className="px-3.5 py-2.5 text-right font-semibold">Time</th>
                    <th className="px-3.5 py-2.5 font-semibold">When</th>
                    <th className="w-8 px-2 py-2.5" />
                  </tr>
                </thead>
                <tbody className="divide-y divide-line/60">
                  {pagedRows.map((h) => {
                    const sec = Number(h.took_seconds) || 0;
                    const speedCls = sec >= 30 ? 'bg-danger/10 text-danger' : sec > 0 && sec <= 5 ? 'bg-ok/10 text-ok' : 'bg-sunk text-muted';
                    return (
                      <tr
                        key={h.id}
                        onClick={() => setSelectedId(h.id)}
                        className="group cursor-pointer transition-colors hover:bg-accent/5">
                        <td className="px-3.5 py-3 font-mono text-[11px] text-muted">#{h.id}</td>
                        <td className="max-w-[260px] px-3.5 py-3">
                          <p className="truncate font-semibold text-ink group-hover:text-accent">{h.filename}</p>
                          {h.preview && <p className="mt-0.5 truncate text-[11px] text-muted">{h.preview}</p>}
                        </td>
                        <td className="whitespace-nowrap px-3.5 py-3">
                          {h.api_key_name ? (
                            <span className="inline-flex items-center gap-1 rounded-md border border-line/70 bg-sunk/80 px-2 py-0.5 text-[11px] font-medium text-ink">
                              <Key size={10} className="text-accent" />{h.api_key_name}
                            </span>
                          ) : '—'}
                        </td>
                        <td className="whitespace-nowrap px-3.5 py-3">
                          <span className={`rounded-md px-2 py-0.5 font-mono text-[10.5px] font-bold ${modelTone(h.model)}`}>{h.model}</span>
                        </td>
                        <td className="whitespace-nowrap px-3.5 py-3 text-right font-mono tabular-nums text-ink">{num(h.total_tokens)}</td>
                        <td className="whitespace-nowrap px-3.5 py-3 text-right">
                          <span className={`inline-block rounded-md px-2 py-0.5 font-mono text-[11px] font-semibold tabular-nums ${speedCls}`}>
                            {duration(h.took_seconds)}
                          </span>
                        </td>
                        <td className="whitespace-nowrap px-3.5 py-3 text-[11px] text-muted" title={formatDateTime(h.created_at)}>
                          {timeAgo(h.created_at)}
                        </td>
                        <td className="px-2 py-3 text-right text-muted transition-transform group-hover:translate-x-0.5 group-hover:text-accent"><ChevronRight size={14} /></td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-line bg-surface/85 px-3.5 py-2.5 text-xs backdrop-blur-md">
              <span className="font-mono text-[11px] text-muted tabular-nums">
                Showing {page * pageSize + 1}–{Math.min(visibleHistory.length, (page + 1) * pageSize)} of {num(visibleHistory.length)}
              </span>
              <div className="flex items-center gap-1.5">
                {canLoadMore && (
                  <button
                    type="button"
                    onClick={onLoadMore}
                    className="mr-2 rounded-lg border border-line px-2.5 py-1 text-[11px] font-semibold text-accent transition hover:border-accent">
                    Load older
                  </button>
                )}
                <button
                  type="button"
                  disabled={page <= 0}
                  onClick={() => setPage?.((p) => Math.max(0, p - 1))}
                  className="inline-flex h-7 items-center gap-1 rounded-lg border border-line px-2.5 font-semibold text-ink transition hover:border-accent disabled:cursor-not-allowed disabled:opacity-40">
                  <ChevronLeft size={13} /> Prev
                </button>
                <span className="px-2 font-mono text-[11px] text-muted tabular-nums">
                  Page <strong className="text-ink">{page + 1}</strong> / {totalPages}
                </span>
                <button
                  type="button"
                  disabled={page + 1 >= totalPages}
                  onClick={() => setPage?.((p) => Math.min(totalPages - 1, p + 1))}
                  className="inline-flex h-7 items-center gap-1 rounded-lg border border-line px-2.5 font-semibold text-ink transition hover:border-accent disabled:cursor-not-allowed disabled:opacity-40">
                  Next <ChevronRight size={13} />
                </button>
              </div>
            </div>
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
