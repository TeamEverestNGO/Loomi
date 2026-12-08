// Image / PDF extraction response: inline card, inline block for short results,
// and a side panel with Text · Side by side · Table · Edit views.
// ExtractionPanel takes the same props as ArtifactPanel, so it is a drop-in.
import { useMemo, useRef, useState } from 'react';
import {
  ChevronRight, Columns, Copy, Eye, FileText, Link2, Maximize2, Minimize2, Pencil, RefreshCw, Table, WrapText, X, ZoomIn,
} from 'lucide-react';
import { MarkdownBody } from './MarkdownBody';
import { parseTableData } from './tableParser';
import { focus, metaLine } from './chatUtils';
import { CopyMenu, IconBtn, Segmented, cx, fmtNum, panelFrame, useElementWidth, useEscape } from './responseUi';

// ─── helpers ─────────────────────────────────────────────────────────────────

export function docStats(md = '', plain = '') {
  const src = plain || md || '';
  const words = (src.match(/[\p{L}\p{N}][\p{L}\p{N}'’.,-]*/gu) || []).length;
  const mdTables = (md.match(/^[ \t]*\|?[ \t]*:?-{3,}:?[ \t]*(?:\|[ \t]*:?-{3,}:?[ \t]*)+\|?[ \t]*$/gm) || []).length;
  const htmlTables = (md.match(/<table[\s>]/gi) || []).length;
  return { words, chars: src.length, tables: mdTables + htmlTables };
}

function previewText(s = '', max = 320) {
  const t = s
    .replace(/<[^>]+>/g, ' ')
    .replace(/^[ \t]*\|?[ \t]*:?-{3,}.*$/gm, ' ')
    .replace(/[#>*_`|]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return t.length > max ? `${t.slice(0, max).trimEnd()}…` : t;
}

const rowCells = (r, headers) => (Array.isArray(r) ? r : headers.map((h) => r?.[h] ?? ''));
const NUMERIC = /^[-+(]?\s?[$€£₹¥]?\s?\d[\d,.\s]*%?\)?$/;

function useTable(art, body, isEdited) {
  return useMemo(() => {
    try {
      const t = parseTableData(isEdited ? '' : art.text || '', body || '');
      const headers = t?.headers || [];
      const tidy = (c) => (c == null ? '' : String(c).replace(/\*\*|__/g, '').trim());
      const rows = (t?.rows || []).map((r) => rowCells(r, headers).map(tidy));
      return { headers: headers.map(tidy), rows };
    } catch {
      return { headers: [], rows: [] };
    }
  }, [art.text, body, isEdited]);
}

function PageStack({ images }) {
  const n = images.length;
  if (!n) {
    return (
      <div aria-hidden className="relative h-[4.5rem] w-14 flex-none rounded-lg border border-line/70 bg-surface p-2 shadow-[0_1px_2px_rgba(0,0,0,0.05)]">
        <div className="mb-1.5 h-[4px] w-3/5 rounded-full bg-ink/25" />
        <div className="space-y-[5px]">
          {[92, 74, 86, 58, 80, 66].map((w, i) => <div key={i} className="h-[3px] rounded-full bg-ink/[0.12]" style={{ width: `${w}%` }} />)}
        </div>
      </div>
    );
  }
  return (
    <div className="relative h-[4.5rem] w-14 flex-none">
      {n > 2 && <div aria-hidden className="absolute inset-0 translate-x-[7px] -translate-y-[3px] rotate-[7deg] rounded-lg border border-line/70 bg-surface" />}
      {n > 1 && <div aria-hidden className="absolute inset-0 translate-x-[3px] -translate-y-[1px] rotate-[3.5deg] rounded-lg border border-line/70 bg-surface" />}
      <img src={images[0]} alt="" className="relative h-full w-full rounded-lg border border-line/70 bg-white object-cover object-top shadow-[0_2px_8px_-3px_rgba(0,0,0,0.2)]" />
      {n > 1 && (
        <span className="absolute -bottom-1.5 -right-2 rounded-full border-2 border-surface bg-ink px-1.5 text-[10px] font-semibold leading-4 text-canvas">{n}</span>
      )}
    </div>
  );
}

function MiniTable({ headers, rows }) {
  const cols = Math.min(4, Math.max(headers.length, rows[0]?.length || 0));
  return (
    <div className="mt-2.5 overflow-hidden rounded-lg border border-line/70">
      <table className="w-full table-fixed border-collapse text-[11.5px]">
        {headers.length > 0 && (
          <thead className="bg-sunk/70">
            <tr>{headers.slice(0, cols).map((h, i) => <th key={i} className="truncate px-2 py-1 text-left font-semibold text-ink/80">{h}</th>)}</tr>
          </thead>
        )}
        <tbody>
          {rows.slice(0, 3).map((r, ri) => (
            <tr key={ri} className="border-t border-line/50">
              {r.slice(0, cols).map((c, ci) => <td key={ci} className="truncate px-2 py-1 text-ink/70">{c}</td>)}
            </tr>
          ))}
        </tbody>
      </table>
      {(rows.length > 3 || (headers.length || rows[0]?.length || 0) > cols) && (
        <div className="border-t border-line/50 bg-sunk/30 px-2 py-0.5 text-[10.5px] text-muted">
          {fmtNum(rows.length)} rows × {headers.length || rows[0]?.length} columns
        </div>
      )}
    </div>
  );
}

// ─── Inline card (long extraction) ───────────────────────────────────────────

export function ExtractionCard({ art, body, open, onOpen }) {
  const stats = useMemo(() => docStats(art.text || '', body), [art.text, body]);
  const table = useTable(art, body, false);
  const images = art.images || [];
  const pages = images.length;
  const meta = [
    art.kind,
    pages > 1 ? `${pages} images` : null,
    `${fmtNum(stats.words)} words`,
    stats.tables ? `${stats.tables} table${stats.tables > 1 ? 's' : ''}` : null,
  ].filter(Boolean);
  const activate = (e) => {
    if (e.type === 'keydown' && e.key !== 'Enter' && e.key !== ' ') return;
    e.preventDefault();
    onOpen?.();
  };
  return (
    <div
      role="button"
      tabIndex={0}
      aria-label={`Open ${art.title}`}
      aria-expanded={!!open}
      onClick={activate}
      onKeyDown={activate}
      className={cx(
        'group/card w-full cursor-pointer overflow-hidden rounded-2xl border bg-surface text-left transition-[border-color,box-shadow] duration-200',
        open ? 'border-accent/50 shadow-[0_0_0_3px_rgba(217,119,87,0.12)]' : 'border-line/70 hover:border-line hover:shadow-[0_8px_28px_-14px_rgba(0,0,0,0.22)]',
        focus,
      )}>
      <div className="flex gap-4 p-3.5 pr-3">
        <PageStack images={images} />
        <div className="min-w-0 flex-1 py-0.5">
          <div className="flex items-start gap-2">
            <div className="min-w-0 flex-1">
              <div className="truncate text-[14.5px] font-semibold leading-snug text-ink">{art.title}</div>
              <div className="mt-0.5 flex flex-wrap items-center gap-x-1.5 text-[12.5px] text-muted">
                {meta.map((m, i) => (
                  <span key={i} className="inline-flex items-center gap-1.5">{i > 0 && <span className="text-muted/40">·</span>}{m}</span>
                ))}
              </div>
            </div>
            <span className={cx(
              'hidden flex-none items-center gap-0.5 rounded-lg px-2 py-1 text-xs font-medium transition-colors sm:inline-flex',
              open ? 'text-accent' : 'text-muted group-hover/card:bg-sunk group-hover/card:text-ink',
            )}>
              {open ? 'Viewing' : 'Open'}<ChevronRight size={14} />
            </span>
          </div>
          {table.rows.length > 1 ? (
            <MiniTable headers={table.headers} rows={table.rows} />
          ) : (
            <p className="rx-clamp-2 mt-2 text-[13px] leading-relaxed text-ink/70">{previewText(body)}</p>
          )}
        </div>
      </div>
    </div>
  );
}

// ─── Inline block (short extraction) ─────────────────────────────────────────

export function ExtractionInline({ text, plain, running, onOpen }) {
  const stats = useMemo(() => docStats(text || '', plain), [text, plain]);
  return (
    <div className="overflow-hidden rounded-2xl border border-line/70 bg-surface">
      <div className="flex items-center gap-2 border-b border-line/60 bg-sunk/30 py-1.5 pl-3.5 pr-1.5">
        <FileText size={13} className="flex-none text-muted" />
        <span className="text-[12px] font-semibold text-ink/80">Extracted text</span>
        <span className="text-[12px] text-muted">· {fmtNum(stats.words)} words</span>
        {onOpen && (
          <button type="button" onClick={onOpen} className={cx('ml-auto inline-flex items-center gap-1 rounded-md px-2 py-1 text-[12px] font-medium text-muted transition-colors hover:bg-sunk hover:text-ink', focus)}>
            <Maximize2 size={12} /> Open
          </button>
        )}
      </div>
      <div className="px-4 py-3">
        <MarkdownBody text={text} />
        {running && <span className="cx-caret" />}
      </div>
    </div>
  );
}

// ─── Side panel ──────────────────────────────────────────────────────────────

function DataGrid({ headers, rows }) {
  const cols = Math.max(headers.length, ...rows.map((r) => r.length));
  const heads = Array.from({ length: cols }, (_, i) => headers[i] ?? `Column ${i + 1}`);
  const numeric = useMemo(
    () => heads.map((_, c) => {
      const vals = rows.map((r) => (r[c] || '').trim()).filter(Boolean);
      return vals.length > 0 && vals.filter((v) => NUMERIC.test(v)).length / vals.length >= 0.6;
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [rows, cols],
  );
  return (
    <table className="min-w-full border-separate border-spacing-0 text-[13px]">
      <thead>
        <tr>
          <th className="sticky left-0 top-0 z-20 w-10 border-b border-r border-line/70 bg-surface px-2 py-2 text-right font-mono text-[10.5px] font-medium text-muted">#</th>
          {heads.map((h, i) => (
            <th key={i} className={cx('sticky top-0 z-10 whitespace-nowrap border-b border-line/70 bg-surface px-3 py-2 font-semibold text-ink', numeric[i] ? 'text-right' : 'text-left')}>
              {h}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows.map((r, ri) => (
          <tr key={ri} className="group/row">
            <td className="sticky left-0 border-b border-r border-line/50 bg-surface px-2 py-1.5 text-right font-mono text-[10.5px] text-muted group-hover/row:bg-sunk">{ri + 1}</td>
            {heads.map((_, ci) => (
              <td key={ci} className={cx('max-w-[22rem] border-b border-line/50 px-3 py-1.5 align-top text-ink/90 group-hover/row:bg-sunk/60', numeric[ci] && 'text-right font-mono text-[12.5px] tabular-nums')}>
                {r[ci] ?? ''}
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function SourcePages({ images, onImage, compact }) {
  return (
    <div className={cx(compact ? 'flex gap-3 p-3' : 'space-y-5 p-5')}>
      {images.map((src, i) => (
        <figure key={i} className={cx(compact && 'w-36 flex-none')}>
          <button
            type="button"
            onClick={() => onImage?.(src)}
            aria-label={`Zoom image ${i + 1}`}
            className={cx('group/img relative block w-full overflow-hidden rounded-lg border border-line/70 bg-white shadow-[0_2px_10px_-4px_rgba(0,0,0,0.2)]', focus)}>
            <img src={src} alt={`Source ${i + 1}`} className="block w-full" loading="lazy" />
            <span className="absolute right-2 top-2 grid h-7 w-7 place-items-center rounded-lg bg-black/55 text-white opacity-0 backdrop-blur transition-opacity group-hover/img:opacity-100">
              <ZoomIn size={14} />
            </span>
          </button>
          {images.length > 1 && (
            <figcaption className="mt-1.5 text-center font-mono text-[10.5px] text-muted">{i + 1} / {images.length}</figcaption>
          )}
        </figure>
      ))}
    </div>
  );
}

export function ExtractionPanel({
  art, body = '', isEdited, view, onView, onEdit, onReset, wrap, onWrap, copied, onCopy, onCopyCsv, onDownload, onDownloadCsv,
  expanded, onToggleExpand, style, onRetry, onClose, models, activeModelId, onModel, onImage, escEnabled = true,
}) {
  const images = art.images || [];
  const md = isEdited ? body : art.text || body;
  const stats = useMemo(() => docStats(md, body), [md, body]);
  const table = useTable(art, body, isEdited);
  const hasTable = table.rows.length > 0;
  const [frameRef, width] = useElementWidth();
  const narrow = width > 0 && width < 640;
  const compact = width > 0 && width < 480;
  const [sync, setSync] = useState(true);
  const leftRef = useRef(null);
  const rightRef = useRef(null);
  const lock = useRef(null);
  const lockTimer = useRef(null);

  const valid = ['preview', 'split', 'table', 'edit'];
  const v = !valid.includes(view) || (view === 'split' && !images.length) || (view === 'table' && !hasTable) ? 'preview' : view;

  useEscape(escEnabled, () => onClose?.());

  const syncScroll = (from) => () => {
    if (!sync) return;
    if (lock.current && lock.current !== from) return;
    lock.current = from;
    clearTimeout(lockTimer.current);
    lockTimer.current = setTimeout(() => { lock.current = null; }, 90);
    const a = (from === 'left' ? leftRef : rightRef).current;
    const b = (from === 'left' ? rightRef : leftRef).current;
    if (!a || !b) return;
    const ratio = a.scrollTop / Math.max(1, a.scrollHeight - a.clientHeight);
    b.scrollTop = ratio * (b.scrollHeight - b.clientHeight);
  };

  const views = [
    { value: 'preview', label: 'Text', icon: Eye },
    { value: 'split', label: 'Side by side', icon: Columns, hidden: !images.length },
    { value: 'table', label: 'Table', icon: Table, hidden: !hasTable },
    { value: 'edit', label: 'Edit', icon: Pencil },
  ];
  const copyItems = [
    { section: 'Copy' },
    { label: 'Text', icon: Copy, onSelect: onCopy },
    { label: 'Table as CSV', icon: Table, disabled: !hasTable, onSelect: onCopyCsv },
    { divider: true },
    { section: 'Download' },
    { label: 'Markdown', hint: '.md', icon: FileText, onSelect: onDownload },
    { label: 'Spreadsheet', hint: '.csv', icon: Table, disabled: !hasTable, onSelect: onDownloadCsv },
  ];
  const footStats = [
    `${fmtNum(stats.words)} words`,
    stats.tables ? `${stats.tables} table${stats.tables > 1 ? 's' : ''}` : null,
    images.length > 1 ? `${images.length} images` : null,
  ].filter(Boolean).join(' · ');

  return (
    <aside
      ref={frameRef}
      aria-label={art.title}
      style={style}
      className={cx(panelFrame({ expanded, style }), 'flex min-h-0 min-w-0 flex-col overflow-hidden bg-surface')}>
      <header className="flex flex-none items-center gap-2 border-b border-line/70 py-2.5 pl-3.5 pr-2.5">
        {images.length ? (
          <img src={images[0]} alt="" className="h-8 w-8 flex-none rounded-lg border border-line/70 bg-white object-cover object-top" />
        ) : (
          <div className="grid h-8 w-8 flex-none place-items-center rounded-lg border border-line/60 bg-sunk text-ink/70"><FileText size={15} /></div>
        )}
        <div className="flex min-w-0 flex-1 items-baseline gap-1.5">
          <h2 className="truncate text-[14px] font-semibold text-ink" title={art.title}>{art.title}</h2>
          {!narrow && <span className="flex-none text-[12.5px] text-muted">· {art.kind}{isEdited ? ' · Edited' : ''}</span>}
        </div>
        {!compact && <Segmented value={v} onChange={onView} options={views} label="Document view" />}
        <CopyMenu copied={copied} onCopy={onCopy} items={copyItems} compact={narrow} />
        {onToggleExpand && (style || expanded) ? (
          <IconBtn label={expanded ? 'Exit full width' : 'Full width'} onClick={onToggleExpand}>
            {expanded ? <Minimize2 size={15} /> : <Maximize2 size={15} />}
          </IconBtn>
        ) : null}
        <IconBtn label="Close (Esc)" onClick={onClose}><X size={17} /></IconBtn>
      </header>

      {compact && (
        <div className="flex flex-none items-center border-b border-line/70 px-3 py-1.5">
          <Segmented value={v} onChange={onView} options={views} label="Document view" showLabels />
        </div>
      )}

      {models?.length > 1 && (
        <div className="flex flex-none gap-1 overflow-x-auto border-b border-line/70 px-3 py-1.5">
          {models.map((m) => (
            <button
              key={m.id}
              type="button"
              onClick={() => onModel?.(m.id)}
              className={cx('whitespace-nowrap rounded-lg px-2.5 py-1 text-xs font-medium transition-colors', m.id === activeModelId ? 'bg-sunk text-ink' : 'text-muted hover:text-ink', focus)}>
              {m.label}
            </button>
          ))}
        </div>
      )}

      <div className="relative min-h-0 flex-1">
        {v === 'preview' && (
          <div className="rx-scroll h-full overflow-y-auto">
            <div className={cx('mx-auto w-full px-5 pb-10 pt-4 sm:px-7', expanded ? 'max-w-3xl' : 'max-w-[52rem]')}>
              {images.length > 0 && (
                <div className="mb-5 flex items-center gap-2 overflow-x-auto pb-1">
                  {images.map((src, i) => (
                    <button
                      key={i}
                      type="button"
                      onClick={() => onImage?.(src)}
                      aria-label={`View source image ${i + 1}`}
                      className={cx('h-14 w-11 flex-none overflow-hidden rounded-md border border-line/70 bg-white transition hover:-translate-y-0.5 hover:shadow-md', focus)}>
                      <img src={src} alt="" className="h-full w-full object-cover object-top" />
                    </button>
                  ))}
                  <button
                    type="button"
                    onClick={() => onView('split')}
                    className={cx('ml-1 inline-flex flex-none items-center gap-1.5 rounded-lg px-2 py-1 text-[12px] font-medium text-muted transition-colors hover:bg-sunk hover:text-ink', focus)}>
                    <Columns size={13} /> Compare with source
                  </button>
                </div>
              )}
              <MarkdownBody text={md} />
            </div>
          </div>
        )}

        {v === 'split' && (
          <div className={cx('h-full', narrow ? 'flex flex-col' : 'grid grid-cols-2')}>
            <div
              ref={leftRef}
              onScroll={syncScroll('left')}
              className={cx('rx-scroll relative bg-sunk/50', narrow ? 'max-h-[42%] flex-none overflow-x-auto border-b border-line/70' : 'overflow-y-auto border-r border-line/70')}>
              {!narrow && (
                <div className="sticky top-0 z-10 flex h-9 items-center justify-between bg-sunk/80 px-5 backdrop-blur">
                  <span className="text-[11px] font-semibold uppercase tracking-[0.08em] text-muted">Source</span>
                  <button
                    type="button"
                    aria-pressed={sync}
                    onClick={() => setSync((s) => !s)}
                    title="Scroll both sides together"
                    className={cx('inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11.5px] font-medium transition-colors', sync ? 'text-accent' : 'text-muted hover:text-ink', focus)}>
                    <Link2 size={12} /> {sync ? 'Synced' : 'Sync scroll'}
                  </button>
                </div>
              )}
              <SourcePages images={images} onImage={onImage} compact={narrow} />
            </div>
            <div ref={rightRef} onScroll={narrow ? undefined : syncScroll('right')} className="rx-scroll min-h-0 flex-1 overflow-y-auto">
              {!narrow && (
                <div className="sticky top-0 z-10 flex h-9 items-center bg-surface/90 px-6 backdrop-blur">
                  <span className="text-[11px] font-semibold uppercase tracking-[0.08em] text-muted">Extracted</span>
                </div>
              )}
              <div className="px-6 pb-10 pt-2"><MarkdownBody text={md} /></div>
            </div>
          </div>
        )}

        {v === 'table' && (
          <div className="flex h-full flex-col">
            <div className="flex flex-none items-center gap-2 border-b border-line/70 px-4 py-2 text-[12px] text-muted">
              <Table size={13} />
              <span>{fmtNum(table.rows.length)} rows × {Math.max(table.headers.length, ...table.rows.map((r) => r.length))} columns</span>
              <div className="ml-auto flex items-center gap-1">
                <button type="button" onClick={onCopyCsv} className={cx('rounded-md px-2 py-1 font-medium hover:bg-sunk hover:text-ink', focus)}>Copy CSV</button>
                <button type="button" onClick={onDownloadCsv} className={cx('rounded-md px-2 py-1 font-medium hover:bg-sunk hover:text-ink', focus)}>Download .csv</button>
              </div>
            </div>
            <div className="rx-scroll min-h-0 flex-1 overflow-auto">
              <DataGrid headers={table.headers} rows={table.rows} />
            </div>
          </div>
        )}

        {v === 'edit' && (
          <div className="flex h-full flex-col gap-2.5 p-4">
            <div className="flex flex-none items-center gap-2 text-[12.5px] text-muted">
              <Pencil size={13} />
              <span>Editing · {fmtNum(stats.words)} words</span>
              <div className="ml-auto flex items-center gap-1">
                {isEdited && (
                  <button type="button" onClick={onReset} className={cx('rounded-md px-2 py-1 font-semibold text-accent hover:bg-accent/10', focus)}>Reset</button>
                )}
                <IconBtn size="sm" label={wrap ? 'Turn off line wrap' : 'Wrap long lines'} active={wrap} onClick={onWrap}><WrapText size={14} /></IconBtn>
              </div>
            </div>
            <textarea
              value={body}
              wrap={wrap ? 'soft' : 'off'}
              onChange={(e) => onEdit?.(e.target.value)}
              spellCheck
              aria-label="Extracted text"
              className="rx-scroll min-h-0 w-full flex-1 resize-none rounded-xl border border-line/70 bg-canvas/40 p-4 font-mono text-[13px] leading-[1.7] text-ink outline-none transition-colors focus:border-accent/50"
            />
          </div>
        )}
      </div>

      <footer className="flex flex-none items-center gap-3 border-t border-line/70 px-4 py-2 text-[11.5px] text-muted">
        <span className="flex-none">{footStats}</span>
        <span className="min-w-0 truncate font-mono text-muted/80">{metaLine(art.model, art.tokens, art.took)}</span>
        {onRetry && (
          <button type="button" onClick={onRetry} className={cx('ml-auto inline-flex flex-none items-center gap-1 rounded-md px-1.5 py-0.5 font-medium hover:bg-sunk hover:text-ink', focus)}>
            <RefreshCw size={12} /> Retry
          </button>
        )}
      </footer>
    </aside>
  );
}