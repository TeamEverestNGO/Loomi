// Plain chat answer: Claude-style prose, streaming caret, and a compact sources row.
import { useMemo, useState } from 'react';
import { ChevronDown } from 'lucide-react';
import { MarkdownBody } from './MarkdownBody';
import { CollegeModelCard, parseCollegeModelText } from './CollegeModelCard';
import { focus } from './chatUtils';
import { Pending, cx } from './responseUi';

function normalizeSources(sources = []) {
  const seen = new Set();
  const out = [];
  (sources || []).forEach((s, idx) => {
    const o = typeof s === 'string' ? { url: s } : s || {};
    const url = o.url || o.link || o.href || o.uri || '';
    let host = o.domain || o.source || '';
    try { if (url) host = new URL(url).hostname.replace(/^www\./, ''); } catch { /* keep fallback */ }
    const isMcp = Boolean(o.action || o.tool || /^MCP\s*·/i.test(o.title || ''));
    const rawTitle = o.action ? `${o.title || 'MCP'}${o.detail ? ` — ${o.detail}` : ''}` : (o.title || o.name || host || url);
    const key = isMcp ? `mcp:${rawTitle}:${idx}` : (url || o.title);
    if (!key || seen.has(key)) return;
    seen.add(key);
    out.push({ url, host, title: rawTitle });
  });
  return out;
}

function Favicon({ host, size = 16 }) {
  const [err, setErr] = useState(false);
  if (!host || err) {
    const hue = [...(host || '?')].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 360, 7);
    return (
      <span
        className="grid flex-none place-items-center rounded-[4px] font-bold uppercase text-white"
        style={{ width: size, height: size, fontSize: Math.round(size * 0.58), backgroundColor: `hsl(${hue} 45% 52%)` }}>
        {(host || '?')[0]}
      </span>
    );
  }
  return (
    <img
      src={`https://www.google.com/s2/favicons?domain=${encodeURIComponent(host)}&sz=64`}
      alt=""
      width={size}
      height={size}
      loading="lazy"
      onError={() => setErr(true)}
      className="flex-none rounded-[4px] bg-white"
    />
  );
}

export function SourceChips({ sources }) {
  const list = useMemo(() => normalizeSources(sources), [sources]);
  const [open, setOpen] = useState(false);
  if (!list.length) return null;
  return (
    <div>
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        className={cx('inline-flex items-center gap-2 rounded-full border border-line/70 bg-surface py-1 pl-1.5 pr-2.5 text-[12.5px] font-medium text-ink/80 transition-colors hover:bg-sunk hover:text-ink', focus)}>
        <span className="flex -space-x-1.5">
          {list.slice(0, 4).map((s, i) => (
            <span key={i} className="rounded-[5px] ring-2 ring-surface"><Favicon host={s.host} /></span>
          ))}
        </span>
        {list.length} source{list.length > 1 ? 's' : ''}
        <ChevronDown size={13} className={cx('text-muted transition-transform', open && 'rotate-180')} />
      </button>
      {open && (
        <ol className="cx-fadein mt-2 grid gap-1.5 sm:grid-cols-2">
          {list.map((s, i) => (
            <li key={i}>
              <a
                href={s.url || undefined}
                target="_blank"
                rel="noreferrer noopener"
                className={cx('group/src flex h-full gap-2.5 rounded-xl border border-line/70 bg-surface p-2.5 transition-colors hover:border-line hover:bg-sunk/50', focus)}>
                <span className="mt-0.5 w-4 flex-none text-right font-mono text-[10.5px] text-muted">{i + 1}</span>
                <span className="min-w-0 flex-1">
                  <span className="rx-clamp-2 text-[12.5px] font-medium leading-snug text-ink group-hover/src:underline">{s.title}</span>
                  <span className="mt-1 flex items-center gap-1.5 text-[11.5px] text-muted">
                    <Favicon host={s.host} size={12} />
                    <span className="truncate">{s.host}</span>
                  </span>
                </span>
              </a>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}

export function PreviewStrip({ sources }) {
  const previews = useMemo(
    () => (sources || []).filter((s) => s && typeof s === 'object' && s.preview_url),
    [sources]
  );
  if (!previews.length) return null;
  const latest = previews[previews.length - 1];
  const isDraft = latest.finalize === 'keep_open';
  return (
    <div className="overflow-hidden rounded-2xl border border-line/70 bg-surface/90 shadow-sm">
      <img
        src={latest.preview_url}
        alt="Design preview"
        className="max-h-72 w-full bg-canvas/40 object-contain"
      />
      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line/50 px-3 py-1.5 text-[11.5px]">
        <span className="font-medium text-muted">
          {isDraft ? 'Draft preview (reply “yes” to save to Canva)' : 'Canva design preview'}
        </span>
        {latest.design_url && (
          <a
            href={latest.design_url}
            target="_blank"
            rel="noreferrer noopener"
            className={`font-semibold text-accent hover:underline ${focus}`}
          >
            Open in Canva ↗
          </a>
        )}
      </div>
    </div>
  );
}

export function TextResponse({ text, status, sources, emptyText = 'The model returned an empty answer.' }) {
  const running = status === 'running' || status === 'queued';
  const collegeParsed = useMemo(() => (running ? null : parseCollegeModelText(text)), [running, text]);
  if (running && !text) return <Pending />;
  if (!text) return <p className="text-sm text-muted">{emptyText}</p>;
  return (
    <div className="space-y-3">
      {collegeParsed ? (
        <CollegeModelCard parsed={collegeParsed} />
      ) : (
        <div className="text-[15px] leading-[1.7] text-ink">
          <MarkdownBody text={text} />
          {running && <span className="cx-caret" />}
        </div>
      )}
      {!running && <PreviewStrip sources={sources} />}
      {!running && sources?.length > 0 && <SourceChips sources={sources} />}
    </div>
  );
}