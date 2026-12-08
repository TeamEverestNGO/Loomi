import { useEffect, useRef, useState } from 'react';
import {
  Check, ChevronDown, ChevronRight, Copy, Download, Eye, Image as ImageIcon, Loader2, Maximize2, Minimize2, Minus, Pencil, Plus, RotateCw, Table2, Undo2, WrapText, X,
} from 'lucide-react';
import { ArtifactDoc } from './MarkdownBody';
import { ModelTabs, Sources } from './MessageParts';
import TablePreview from './TablePreview';
import { duration, focus, hasTable, iconBtn, isTyping, kindIcon, num, pillBtn, wordCount } from './chatUtils';

export function Lightbox({ src, alt, onClose }) {
  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={alt}
      onClick={onClose}
      className="fixed inset-0 z-50 grid cursor-zoom-out place-items-center bg-black/75 p-4 backdrop-blur-md cx-fadein">
      <button onClick={onClose} aria-label="Close preview" className={`absolute right-5 top-5 grid h-10 w-10 place-items-center rounded-full bg-surface text-ink shadow-xl ${focus}`}>
        <X size={18} />
      </button>
      <img src={src} alt={alt} onClick={(e) => e.stopPropagation()} className="max-h-[90vh] max-w-[92vw] cursor-default rounded-2xl bg-white object-contain shadow-2xl" />
    </div>
  );
}

function OriginalView({ srcs, alt, onExpand }) {
  const [idx, setIdx] = useState(0);
  const [zoom, setZoom] = useState(1);
  const src = srcs[Math.min(idx, srcs.length - 1)];
  const step = (d) => setZoom((z) => Math.min(3, Math.max(1, +(z + d).toFixed(2))));
  return (
    <div className="flex h-full flex-col">
      <div className="flex items-center justify-between gap-2 border-b border-line/50 px-3 py-1.5">
        <div className="flex min-w-0 items-center gap-1 overflow-x-auto">
          {srcs.length > 1 &&
            srcs.map((s, i) => (
              <button
                key={i}
                type="button"
                onClick={() => setIdx(i)}
                aria-label={`Image ${i + 1}`}
                aria-pressed={i === idx}
                className={`h-8 w-8 flex-none overflow-hidden rounded-md border transition ${i === idx ? 'border-accent ring-1 ring-accent/40' : 'border-line/70 opacity-70 hover:opacity-100'} ${focus}`}>
                <img src={s} alt="" className="h-full w-full object-cover" />
              </button>
            ))}
        </div>
        <div className="flex flex-none items-center gap-0.5">
          <button onClick={() => step(-0.5)} disabled={zoom <= 1} aria-label="Zoom out" className={iconBtn}><Minus size={13} /></button>
          <span className="w-10 text-center font-mono text-[11px] tabular-nums text-muted">{Math.round(zoom * 100)}%</span>
          <button onClick={() => step(0.5)} disabled={zoom >= 3} aria-label="Zoom in" className={iconBtn}><Plus size={13} /></button>
        </div>
      </div>
      <div className="min-h-0 flex-1 overflow-auto bg-sunk/30 p-4">
        <img
          src={src}
          alt={alt}
          onClick={() => onExpand(src)}
          title="Open full screen"
          className="mx-auto block cursor-zoom-in rounded-lg border border-line/60 bg-white"
          style={{ width: `${zoom * 100}%`, maxWidth: zoom > 1 ? 'none' : '100%' }}
        />
      </div>
    </div>
  );
}

export function ArtifactCard({ art, body, open, onOpen }) {
  const running = art.status === 'running' || art.status === 'queued';
  const Icon = kindIcon(art.kind);
  return (
    <button
      type="button"
      onClick={onOpen}
      aria-pressed={open}
      className={`flex w-full max-w-md items-center gap-3 rounded-xl border bg-surface p-2.5 pr-3 text-left transition hover:border-line hover:shadow-sm ${
        open ? 'border-accent/50 ring-1 ring-accent/25' : 'border-line/70'
      } ${focus}`}>
      <span className="grid h-11 w-11 flex-none place-items-center rounded-lg border border-line/60 bg-sunk/60 text-muted">
        {running ? <Loader2 size={16} className="animate-spin" /> : <Icon size={17} />}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-semibold text-ink">{art.title}</span>
        <span className="block truncate text-xs text-muted">
          {running ? 'Writing…' : `${art.kind} · ${wordCount(body).toLocaleString()} words`}
          {open ? ' · Open' : ' · Click to open'}
        </span>
      </span>
      <ChevronRight size={15} className="flex-none text-muted" />
    </button>
  );
}

const PANEL_TABS = [
  { id: 'preview', label: 'Preview', icon: Eye },
  { id: 'table', label: 'Table', icon: Table2 },
  { id: 'edit', label: 'Edit', icon: Pencil },
  { id: 'original', label: 'Original image', icon: ImageIcon },
];

function CopyMenu({ copied, onCopy, items }) {
  const [open, setOpen] = useState(false);
  const ref = useRef(null);
  useEffect(() => {
    if (!open) return undefined;
    ref.current?.querySelector('[role="menuitem"]')?.focus();
    const down = (e) => { if (!ref.current?.contains(e.target)) setOpen(false); };
    const key = (e) => {
      if (e.key === 'Escape') { e.stopPropagation(); setOpen(false); }
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        const list = Array.from(ref.current?.querySelectorAll('[role="menuitem"]') || []);
        const i = list.indexOf(document.activeElement);
        list[(i + (e.key === 'ArrowDown' ? 1 : -1) + list.length) % list.length]?.focus();
      }
    };
    document.addEventListener('mousedown', down);
    document.addEventListener('keydown', key, true);
    return () => {
      document.removeEventListener('mousedown', down);
      document.removeEventListener('keydown', key, true);
    };
  }, [open]);

  return (
    <div ref={ref} className="relative flex flex-none items-center rounded-lg border border-line/70">
      <button
        type="button"
        onClick={onCopy}
        className={`inline-flex h-7 items-center gap-1.5 rounded-l-[7px] !border-0 !bg-transparent pl-2.5 pr-2 text-xs font-medium text-ink transition hover:!bg-sunk ${focus}`}>
        {copied ? <Check size={13} className="text-ok" /> : <Copy size={13} />}
        {copied ? 'Copied' : 'Copy'}
      </button>
      <span className="h-4 w-px bg-line/70" aria-hidden="true" />
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-label="More copy and download options"
        aria-haspopup="menu"
        aria-expanded={open}
        className={`grid h-7 w-6 place-items-center rounded-r-[7px] !border-0 !bg-transparent text-muted transition hover:!bg-sunk hover:text-ink ${focus}`}>
        <ChevronDown size={13} />
      </button>
      {open && (
        <div role="menu" className="cx-fadein absolute right-0 top-full z-30 mt-1.5 w-52 rounded-xl border border-line/70 bg-surface p-1 shadow-xl">
          {items.map((it) => {
            const ItemIcon = it.icon;
            return (
              <button
                key={it.label}
                role="menuitem"
                tabIndex={-1}
                onClick={() => { setOpen(false); it.onClick(); }}
                className="flex w-full items-center gap-2.5 rounded-lg !border-0 !bg-transparent px-2.5 py-1.5 text-left text-[13px] text-ink hover:!bg-sunk focus-visible:!bg-sunk focus-visible:outline-none">
                <ItemIcon size={14} className="text-muted" />
                {it.label}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

export default function ArtifactPanel({
  art, body, isEdited, view, onView, onEdit, onReset, wrap, onWrap, copied, onCopy, onCopyCsv, onDownload, onDownloadCsv,
  onRetry, onClose, expanded, onToggleExpand, style, models, activeModelId, onModel, onImage, notify, escEnabled,
}) {
  const streaming = art.status === 'running' || art.status === 'queued';
  const tabs = PANEL_TABS.filter((t) => t.id !== 'original' || art.images.length > 0);
  const current = tabs.some((t) => t.id === view) ? view : 'preview';
  const mdSource = isEdited ? body : art.text || body;
  const tableLike = art.kind === 'Table' || hasTable(art.text || body);
  const meta = [
    art.model,
    `${wordCount(body).toLocaleString()} words`,
    art.status === 'done' && art.took != null && art.took !== '' ? duration(art.took) : null,
    art.tokens > 0 ? `${num(art.tokens)} tok` : null,
  ].filter(Boolean).join(' · ');

  useEffect(() => {
    if (!escEnabled) return undefined;
    const onKey = (e) => {
      if (e.key !== 'Escape' || e.defaultPrevented || isTyping(e.target)) return;
      if (expanded) onToggleExpand();
      else onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [escEnabled, expanded, onClose, onToggleExpand]);

  const menuItems = [
    ...(tableLike ? [{ label: 'Copy as CSV', icon: Table2, onClick: onCopyCsv }] : []),
    { label: 'Download as .md', icon: Download, onClick: onDownload },
    ...(tableLike ? [{ label: 'Download as .csv', icon: Download, onClick: onDownloadCsv }] : []),
    ...(onRetry ? [{ label: 'Run extraction again', icon: RotateCw, onClick: onRetry }] : []),
  ];

  return (
    <aside
      aria-label={`${art.title} (${art.kind.toLowerCase()})`}
      style={style}
      className={`cx-panel cx-artifact fixed inset-0 z-40 flex flex-col overflow-hidden bg-surface lg:static lg:z-auto lg:my-2 lg:mr-2 lg:min-w-0 lg:rounded-2xl lg:border lg:border-line/70 lg:shadow-[0_1px_2px_rgb(0_0_0/0.04),0_12px_32px_-16px_rgb(0_0_0/0.22)] ${
        expanded ? 'lg:ml-2 lg:flex-1' : 'lg:flex-none'
      }`}>
      <div className="flex h-12 flex-none items-center gap-2 border-b border-line/60 pl-4 pr-2">
        <div className="flex min-w-0 flex-1 items-center gap-1.5" title={meta}>
          {streaming && <Loader2 size={14} className="flex-none animate-spin text-accent" />}
          <h2 className="truncate text-[14px] font-semibold text-ink">{art.title}</h2>
          <span className="flex-none text-[13px] text-muted">· {art.kind}</span>
          {isEdited && <span className="flex-none rounded-md bg-accent/10 px-1.5 py-px text-[10.5px] font-semibold text-accent">Edited</span>}
        </div>

        <div role="group" aria-label="View" className="flex flex-none items-center gap-0.5 rounded-lg border border-line/70 p-0.5">
          {tabs.map((t) => {
            const on = current === t.id;
            const TabIcon = t.icon;
            const disabled = streaming && (t.id === 'table' || t.id === 'edit');
            return (
              <button
                key={t.id}
                type="button"
                aria-pressed={on}
                aria-label={t.label}
                title={t.label}
                disabled={disabled}
                onClick={() => onView(t.id)}
                className={`grid h-6 w-7 place-items-center rounded-md !border-0 transition disabled:opacity-40 ${focus} ${
                  on ? '!bg-sunk !text-ink' : '!bg-transparent text-muted hover:!bg-sunk/60 hover:text-ink'
                }`}>
                <TabIcon size={14} />
              </button>
            );
          })}
        </div>

        <CopyMenu copied={copied} onCopy={onCopy} items={menuItems} />

        <button onClick={onToggleExpand} aria-label={expanded ? 'Exit full width' : 'Full width'} title={expanded ? 'Exit full width' : 'Full width'} className={`${iconBtn} hidden lg:grid`}>
          {expanded ? <Minimize2 size={15} /> : <Maximize2 size={15} />}
        </button>
        <button onClick={onClose} aria-label="Close panel" title="Close (Esc)" className={iconBtn}><X size={16} /></button>
      </div>

      {models?.length > 1 && (
        <div className="flex-none border-b border-line/50 px-3 py-1.5">
          <ModelTabs results={models} activeId={activeModelId} onSelect={onModel} />
        </div>
      )}

      <div className="min-h-0 flex-1 overflow-y-auto">
        {current === 'preview' && (
          <div className="px-5 py-4 sm:px-6">
            {body ? <ArtifactDoc text={mdSource} /> : <p className="text-sm text-muted">Nothing here yet.</p>}
            {streaming && <span className="cx-caret" />}
            <Sources sources={art.sources} className="mt-6 border-t border-line/50 pt-4" />
            {!streaming && body && <p className="mt-5 font-mono text-[11px] text-muted/70">{meta}</p>}
          </div>
        )}
        {current === 'table' && <TablePreview rawHtml={isEdited ? '' : art.text} plainText={body} filename={art.filename} notify={notify} />}
        {current === 'edit' && (
          <div className="flex h-full flex-col">
            <div className="flex flex-none items-center justify-between gap-2 border-b border-line/50 px-3 py-1.5">
              <span className="text-[11px] text-muted">{isEdited ? 'Edited copy' : 'Type to edit'}</span>
              <div className="flex items-center gap-1">
                {isEdited && <button onClick={onReset} className={pillBtn}><Undo2 size={12} /> Reset</button>}
                <button onClick={onWrap} aria-pressed={wrap} className={`${pillBtn} ${wrap ? 'text-accent' : ''}`}><WrapText size={12} /> Wrap</button>
              </div>
            </div>
            <textarea
              value={body}
              onChange={(e) => onEdit(e.target.value)}
              spellCheck={false}
              aria-label="Edit text"
              wrap={wrap ? 'soft' : 'off'}
              className={`block min-h-[240px] w-full flex-1 resize-none bg-transparent p-5 font-mono text-xs leading-relaxed text-ink focus:outline-none ${
                wrap ? 'whitespace-pre-wrap break-words' : 'overflow-x-auto whitespace-pre'
              }`}
            />
          </div>
        )}
        {current === 'original' && <OriginalView srcs={art.images} alt={art.title} onExpand={onImage} />}
      </div>
    </aside>
  );
}
