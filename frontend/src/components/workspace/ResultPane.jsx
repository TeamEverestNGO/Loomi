import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  ChevronDown,
  ChevronUp,
  Code2,
  Copy,
  Download,
  FileCode,
  FileJson,
  FileText,
  Globe,
  Layers,
  Loader2,
  Printer,
  RotateCcw,
  Search,
  Sparkles,
  Table as TableIcon,
  WrapText,
  X,
} from 'lucide-react';
import {
  getCategoryMeta,
  prettyLabel,
  toCsv,
  toMarkdownTable,
  toStructuredJson,
  toTsv,
} from '../../lib/parse';
import { download } from '../../lib/download';
import { copyToClipboard as writeClipboard } from '../../lib/clipboard';

/* -------------------------------------------------------------------------- */
/*  Helpers                                                                   */
/* -------------------------------------------------------------------------- */

const escapeRegExp = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// Wraps every match of `q` inside the text nodes of an HTML string with <mark>.
// Works on the DOM, so tags and attributes are never touched.
function highlightHtml(html, q) {
  const needle = q?.trim();
  if (!needle || !html) return html;
  const doc = new DOMParser().parseFromString(`<body>${html}</body>`, 'text/html');
  const re = new RegExp(escapeRegExp(needle), 'gi');
  const walker = doc.createTreeWalker(doc.body, NodeFilter.SHOW_TEXT);
  const nodes = [];
  while (walker.nextNode()) nodes.push(walker.currentNode);

  nodes.forEach((node) => {
    const text = node.nodeValue;
    re.lastIndex = 0;
    if (!re.test(text)) return;
    re.lastIndex = 0;
    const frag = doc.createDocumentFragment();
    let last = 0;
    let m;
    while ((m = re.exec(text))) {
      if (m.index > last) frag.appendChild(doc.createTextNode(text.slice(last, m.index)));
      const mark = doc.createElement('mark');
      mark.className = 'rounded-sm bg-marker/50 px-0.5 text-ink';
      mark.textContent = m[0];
      frag.appendChild(mark);
      last = m.index + m[0].length;
    }
    if (last < text.length) frag.appendChild(doc.createTextNode(text.slice(last)));
    node.parentNode.replaceChild(frag, node);
  });
  return doc.body.innerHTML;
}

const baseName = (job) => (job.file?.name || 'document').replace(/\.[^.]+$/, '');

const JSON_TOKEN = /("(?:\\.|[^"\\])*")(\s*:)?|\b(true|false|null)\b|(-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)/g;

function JsonLine({ line }) {
  const out = [];
  let last = 0;
  let m;
  JSON_TOKEN.lastIndex = 0;
  while ((m = JSON_TOKEN.exec(line))) {
    if (m.index > last) out.push(line.slice(last, m.index));
    if (m[1] && m[2]) {
      out.push(<span key={m.index} className="text-accent">{m[1]}</span>);
      out.push(m[2]);
    } else if (m[1]) {
      out.push(<span key={m.index} className="text-ok">{m[1]}</span>);
    } else if (m[3]) {
      out.push(<span key={m.index} className="text-danger">{m[3]}</span>);
    } else {
      out.push(<span key={m.index} className="text-cyan">{m[4]}</span>);
    }
    last = m.index + m[0].length;
  }
  if (last < line.length) out.push(line.slice(last));
  return <>{out}</>;
}

/* -------------------------------------------------------------------------- */
/*  Small building blocks                                                     */
/* -------------------------------------------------------------------------- */

function Kbd({ children }) {
  return (
    <kbd className="hidden rounded border border-line bg-sunk px-1 font-mono text-[10px] font-medium text-muted lg:inline">
      {children}
    </kbd>
  );
}

function ToolButton({ icon: Icon, children, onClick, primary, title, className = '' }) {
  return (
    <button
      type="button"
      onClick={onClick}
      title={title}
      className={`inline-flex h-8 items-center gap-1.5 rounded-lg px-3 text-xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/50 ${
        primary
          ? 'bg-accent text-accent-ink shadow-sm hover:bg-accent-hover'
          : 'border border-line bg-surface text-ink hover:border-accent/70 hover:text-accent'
      } ${className}`}>
      {Icon && <Icon size={13} />}
      {children}
    </button>
  );
}

function Toolbar({ stats, children }) {
  return (
    <div className="mb-4 flex flex-wrap items-center justify-between gap-2 border-b border-line pb-3">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted">{stats}</div>
      <div className="flex items-center gap-1.5">{children}</div>
    </div>
  );
}

function Stat({ value, label }) {
  return (
    <span>
      <span className="font-semibold tabular-nums text-ink">{value}</span> {label}
    </span>
  );
}

function BusyState({ job }) {
  const isQueued = job.status === 'queued';

  return (
    <div className="mx-auto flex w-full max-w-2xl flex-1 flex-col justify-center gap-8 py-6 animate-fadeIn">
      <div className="flex items-center gap-4">
        <div className="relative grid h-12 w-12 shrink-0 place-items-center rounded-xl border border-accent/40 bg-surface shadow-md">
          <Loader2 size={22} className={`text-accent ${isQueued ? '' : 'animate-spin'}`} />
        </div>
        <div className="min-w-0">
          <p className="text-base font-semibold text-ink">
            {isQueued ? 'Waiting for its turn' : 'Reading your document'}
          </p>
          <p className="text-sm text-muted">
            {isQueued
              ? 'Another file is being processed. This one starts automatically next.'
              : 'Chandra OCR 2 is extracting layout, text and tables.'}
          </p>
        </div>
        {!isQueued && (
          <span className="ml-auto font-mono text-2xl font-semibold tabular-nums text-ink">
            {job.elapsed}s
          </span>
        )}
      </div>

      {!isQueued && (
        <div className="h-1 w-full overflow-hidden rounded-full bg-line/80">
          <div className="h-full w-1/3 animate-slide rounded-full bg-gradient-to-r from-accent to-cyan" />
        </div>
      )}

      {/* Skeleton preview of the page being built */}
      <div className="space-y-3 rounded-xl border border-line/70 bg-surface p-5" aria-hidden="true">
        {[
          'w-2/5 h-4',
          'w-full h-2.5',
          'w-11/12 h-2.5',
          'w-4/5 h-2.5',
          'w-full h-16 mt-4',
          'w-full h-2.5',
          'w-3/5 h-2.5',
        ].map((cls, i) => (
          <div
            key={i}
            className={`animate-pulse rounded bg-sunk ${cls}`}
            style={{ animationDelay: `${i * 120}ms` }}
          />
        ))}
      </div>
    </div>
  );
}

function ErrorState({ job, onRetry }) {
  return (
    <div className="m-auto w-full max-w-md rounded-2xl border border-danger/30 bg-danger/5 p-6 animate-fadeIn">
      <div className="flex items-start gap-3">
        <div className="grid h-10 w-10 shrink-0 place-items-center rounded-lg bg-danger/15 text-danger">
          <AlertTriangle size={20} />
        </div>
        <div className="min-w-0">
          <h3 className="text-base font-semibold text-ink">This document couldn’t be processed</h3>
          <p className="mt-1 text-sm leading-relaxed text-muted">
            Check that the Chandra OCR backend (vLLM on port 8100) is running, then try again.
          </p>
        </div>
      </div>
      <pre className="mt-4 max-h-32 overflow-auto whitespace-pre-wrap break-words rounded-lg border border-line bg-surface p-3 font-mono text-xs text-muted">
        {job.error || 'Failed to process document'}
      </pre>
      {onRetry && (
        <div className="mt-4 flex justify-end">
          <ToolButton icon={RotateCcw} onClick={onRetry} primary>
            Try again
          </ToolButton>
        </div>
      )}
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/*  Document blocks                                                           */
/* -------------------------------------------------------------------------- */

function BlockCard({ b, on, isMatch, isCurrent, innerRef, setActive, notify, searchQuery }) {
  const meta = getCategoryMeta(b.label);
  const [copied, setCopied] = useState(false);

  const html = useMemo(() => highlightHtml(b.html, searchQuery), [b.html, searchQuery]);

  const copyBlock = async (e) => {
    e.stopPropagation();
    if (await writeClipboard(b.plain || b.html)) {
      setCopied(true);
      notify('Block text copied');
      setTimeout(() => setCopied(false), 1500);
    }
  };

  const state = on
    ? 'border-accent/70 bg-accent/5 shadow-sm'
    : isCurrent
    ? 'border-marker bg-marker/10'
    : isMatch
    ? 'border-marker/50 bg-marker/5'
    : 'border-transparent hover:border-line hover:bg-surface';

  return (
    <article
      ref={innerRef}
      onMouseEnter={() => setActive(b.idx, 'doc')}
      onMouseLeave={() => setActive(null)}
      className={`group relative rounded-xl border px-4 py-3 transition-colors duration-150 ${state}`}>
      <div className="mb-1.5 flex h-5 items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span
            className={`inline-flex items-center rounded-md border px-1.5 py-px text-[11px] font-semibold ${meta.badgeBg}`}>
            {meta.name}
          </span>
          {b.box && (
            <span className="hidden font-mono text-[10px] text-muted group-hover:inline">
              [{b.box.join(', ')}]
            </span>
          )}
        </div>

        <button
          type="button"
          onClick={copyBlock}
          className="inline-flex items-center gap-1 rounded-md border border-line bg-surface px-1.5 py-0.5 text-[11px] font-medium text-muted opacity-0 transition-opacity hover:border-accent hover:text-ink focus-visible:opacity-100 group-hover:opacity-100">
          {copied ? <Check size={11} className="text-ok" /> : <Copy size={11} />}
          {copied ? 'Copied' : 'Copy'}
        </button>
      </div>

      <div className="doc" dangerouslySetInnerHTML={{ __html: html }} />
    </article>
  );
}

/* -------------------------------------------------------------------------- */
/*  Code-like views                                                           */
/* -------------------------------------------------------------------------- */

function CodeView({ text, query, wrap, json }) {
  const lines = useMemo(() => text.split('\n'), [text]);
  const q = query?.trim().toLowerCase();
  const colorize = json && lines.length < 4000;

  return (
    <div className="overflow-auto rounded-xl border border-line bg-sunk/50">
      <pre
        className={`min-w-full p-3 font-mono text-xs leading-relaxed text-ink selection:bg-accent/25 ${
          wrap ? 'whitespace-pre-wrap break-words' : 'whitespace-pre'
        }`}>
        {lines.map((line, i) => {
          const hit = q && line.toLowerCase().includes(q);
          return (
            <div key={i} className={`flex gap-3 ${hit ? 'rounded bg-marker/25' : ''}`}>
              <span className="w-8 shrink-0 select-none text-right tabular-nums text-muted/60">
                {i + 1}
              </span>
              <span className="min-w-0 flex-1">
                {colorize ? <JsonLine line={line} /> : line || ' '}
              </span>
            </div>
          );
        })}
      </pre>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/*  Export menu                                                               */
/* -------------------------------------------------------------------------- */

function ExportMenu({ items }) {
  const [open, setOpen] = useState(false);
  const ref = useRef(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e) => {
      if (ref.current && !ref.current.contains(e.target)) setOpen(false);
    };
    const onEsc = (e) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onEsc);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onEsc);
    };
  }, [open]);

  return (
    <div ref={ref} className="relative">
      <ToolButton icon={Download} onClick={() => setOpen((o) => !o)}>
        Export
        <ChevronDown size={12} className={`transition-transform ${open ? 'rotate-180' : ''}`} />
      </ToolButton>

      {open && (
        <div
          role="menu"
          className="absolute right-0 z-20 mt-1.5 w-60 overflow-hidden rounded-xl border border-line bg-surface p-1 shadow-xl animate-fadeIn">
          {items.map((item) => {
            const Icon = item.icon;
            return (
              <button
                key={item.label}
                role="menuitem"
                type="button"
                onClick={() => {
                  item.run();
                  setOpen(false);
                }}
                className="flex w-full items-center gap-3 rounded-lg px-2.5 py-2 text-left transition-colors hover:bg-accent/10 focus-visible:bg-accent/10 focus-visible:outline-none">
                <span className="grid h-7 w-7 place-items-center rounded-md bg-sunk text-muted">
                  <Icon size={14} />
                </span>
                <span className="min-w-0">
                  <span className="block text-xs font-semibold text-ink">{item.label}</span>
                  <span className="block truncate text-[11px] text-muted">{item.hint}</span>
                </span>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/*  Main component                                                            */
/* -------------------------------------------------------------------------- */

export default function ResultPane({
  job,
  parsed,
  active,
  source,
  setActive,
  onRetry,
  notify,
}) {
  const [tab, setTab] = useState('document');
  const [searchQuery, setSearchQuery] = useState('');
  const [filter, setFilter] = useState(null);
  const [wrap, setWrap] = useState(true);
  const [cursor, setCursor] = useState(0);
  const refs = useRef({});
  const searchRef = useRef(null);

  const done = job.status === 'done';

  const tabs = useMemo(
    () =>
      [
        { id: 'document', label: 'Document', icon: Layers, count: parsed.blocks.length },
        { id: 'markdown', label: 'Markdown', icon: FileCode },
        {
          id: 'tables',
          label: 'Tables',
          icon: TableIcon,
          count: parsed.tables.length,
          hide: parsed.tables.length === 0,
        },
        { id: 'text', label: 'Plain text', icon: FileText },
        { id: 'json', label: 'JSON', icon: Code2 },
        { id: 'raw', label: 'Raw output', icon: Sparkles },
      ].filter((t) => !t.hide),
    [parsed.blocks.length, parsed.tables.length]
  );

  // If the selected tab disappears (e.g. new job without tables), fall back.
  useEffect(() => {
    if (!tabs.some((t) => t.id === tab)) setTab('document');
  }, [tabs, tab]);

  // Keyboard: 1-6 switch tabs, "/" focuses search.
  useEffect(() => {
    const onKey = (e) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const tag = e.target.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA') return;
      if (e.key === '/') {
        e.preventDefault();
        searchRef.current?.focus();
        return;
      }
      const n = Number(e.key);
      if (n >= 1 && n <= tabs.length) setTab(tabs[n - 1].id);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [tabs]);

  // Scroll a block into view when its box is hovered in the scan pane.
  useEffect(() => {
    if (source === 'scan' && active !== null) {
      refs.current[active]?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    }
  }, [active, source]);

  /* ----- derived data ----- */

  const q = searchQuery.trim().toLowerCase();

  const categories = useMemo(() => {
    const map = new Map();
    parsed.blocks.forEach((b) => map.set(b.label, (map.get(b.label) || 0) + 1));
    return [...map.entries()].map(([label, count]) => ({ label, count }));
  }, [parsed.blocks]);

  const visibleBlocks = useMemo(
    () => (filter ? parsed.blocks.filter((b) => b.label === filter) : parsed.blocks),
    [parsed.blocks, filter]
  );

  const matchIdxs = useMemo(() => {
    if (!q || !done) return [];
    return visibleBlocks.filter((b) => b.plain?.toLowerCase().includes(q)).map((b) => b.idx);
  }, [q, done, visibleBlocks]);

  const matchSet = useMemo(() => new Set(matchIdxs), [matchIdxs]);
  const currentIdx = matchIdxs.length ? matchIdxs[cursor % matchIdxs.length] : null;

  // Count for non-document tabs (line-level)
  const textMatchCount = useMemo(() => {
    if (!q || !done || tab === 'document') return 0;
    const src =
      tab === 'markdown' ? parsed.markdown : tab === 'text' ? parsed.plain : tab === 'raw' ? job.text : '';
    return src ? src.split('\n').filter((l) => l.toLowerCase().includes(q)).length : 0;
  }, [q, done, tab, parsed.markdown, parsed.plain, job.text]);

  const matchCount = tab === 'document' ? matchIdxs.length : textMatchCount;
  const searchable = done && ['document', 'markdown', 'text', 'raw', 'json'].includes(tab);

  useEffect(() => setCursor(0), [q, filter]);

  useEffect(() => {
    if (tab === 'document' && currentIdx !== null) {
      refs.current[currentIdx]?.scrollIntoView({ block: 'center', behavior: 'smooth' });
    }
  }, [currentIdx, tab]);

  const step = useCallback(
    (dir) => {
      if (!matchIdxs.length) return;
      setCursor((c) => (c + dir + matchIdxs.length) % matchIdxs.length);
    },
    [matchIdxs.length]
  );

  const jsonString = useMemo(() => (done ? toStructuredJson(job, parsed) : ''), [done, job, parsed]);

  const copy = async (text, msg) => {
    if (await writeClipboard(text)) notify(msg);
    else notify('Copy failed — clipboard unavailable');
  };

  const name = baseName(job);

  const exportItems = [
    {
      label: 'Markdown',
      hint: `${name}.md`,
      icon: FileCode,
      run: () => download(`${name}.md`, parsed.markdown, 'text/markdown'),
    },
    {
      label: 'Plain text',
      hint: `${name}.txt`,
      icon: FileText,
      run: () => download(`${name}.txt`, parsed.plain, 'text/plain'),
    },
    {
      label: 'HTML page',
      hint: `${name}.html`,
      icon: Globe,
      run: () =>
        download(
          `${name}.html`,
          `<meta charset="utf-8"><style>body{font:15px/1.5 system-ui,sans-serif;max-width:800px;margin:2rem auto;padding:1rem;color:#0f172a}table{border-collapse:collapse;width:100%;margin:1rem 0}td,th{border:1px solid #cbd5e1;padding:8px 12px;text-align:left}th{background:#f1f5f9}</style>${parsed.html}`,
          'text/html'
        ),
    },
    {
      label: 'JSON with boxes',
      hint: `${name}.json`,
      icon: FileJson,
      run: () => download(`${name}.json`, jsonString, 'application/json'),
    },
    {
      label: 'Print or save as PDF',
      hint: 'Opens the print dialog',
      icon: Printer,
      run: () => window.print(),
    },
  ];

  const copyCurrent = () => {
    if (tab === 'markdown') copy(parsed.markdown, 'Markdown copied');
    else if (tab === 'json') copy(jsonString, 'JSON copied');
    else if (tab === 'raw') copy(job.text, 'Raw output copied');
    else copy(parsed.plain, 'Text copied');
  };

  const copyLabel =
    tab === 'markdown' ? 'Copy Markdown' : tab === 'json' ? 'Copy JSON' : tab === 'raw' ? 'Copy raw' : 'Copy text';

  const docStats = (
    <>
      <Stat value={parsed.stats.words} label="words" />
      <Stat value={parsed.blocks.length} label="blocks" />
      {parsed.tables.length > 0 && <Stat value={parsed.tables.length} label="tables" />}
      <Stat value={`~${parsed.stats.readingTimeMin} min`} label="read" />
    </>
  );

  /* ----- render ----- */

  return (
    <section className="flex min-h-[340px] min-w-0 flex-col bg-transparent">
      {/* Tabs + search */}
      <div className="hv-chrome-bar !rounded-none !shadow-none flex flex-wrap items-center justify-between gap-x-3 border-b border-accent/15 px-3">
        <div role="tablist" className="-mb-px flex gap-0.5 overflow-x-auto">
          {tabs.map((t, i) => {
            const Icon = t.icon;
            const selected = tab === t.id;
            return (
              <button
                key={t.id}
                role="tab"
                aria-selected={selected}
                onClick={() => setTab(t.id)}
                title={`${t.label} (${i + 1})`}
                className={`flex shrink-0 items-center gap-1.5 border-b-2 px-3 py-3 text-xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent/50 ${
                  selected
                    ? 'border-accent text-accent'
                    : 'border-transparent text-muted hover:text-ink'
                }`}>
                <Icon size={14} />
                <span>{t.label}</span>
                {t.count !== undefined && (
                  <span
                    className={`rounded-full px-1.5 font-mono text-[10px] leading-4 ${
                      selected ? 'bg-accent/15 text-accent' : 'bg-sunk text-muted'
                    }`}>
                    {t.count}
                  </span>
                )}
              </button>
            );
          })}
        </div>

        {searchable && (
          <div className="my-1.5 flex items-center gap-1">
            <div className="relative flex items-center">
              <Search size={13} className="pointer-events-none absolute left-2.5 text-muted" />
              <input
                ref={searchRef}
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    step(e.shiftKey ? -1 : 1);
                  }
                  if (e.key === 'Escape') {
                    setSearchQuery('');
                    e.currentTarget.blur();
                  }
                }}
                placeholder="Find in document"
                aria-label="Find in document"
                className="h-8 w-40 rounded-lg border border-line bg-sunk/70 py-1 pl-8 pr-16 text-xs text-ink placeholder:text-muted focus:border-accent focus:bg-surface focus:outline-none focus:ring-2 focus:ring-accent/20 sm:w-52"
              />
              <div className="absolute right-1.5 flex items-center gap-1">
                {searchQuery ? (
                  <>
                    <span
                      className={`font-mono text-[10px] tabular-nums ${
                        matchCount ? 'text-muted' : 'text-danger'
                      }`}>
                      {tab === 'document' && matchCount
                        ? `${(cursor % matchCount) + 1}/${matchCount}`
                        : matchCount}
                    </span>
                    <button
                      type="button"
                      aria-label="Clear search"
                      onClick={() => setSearchQuery('')}
                      className="grid h-5 w-5 place-items-center rounded text-muted hover:bg-sunk hover:text-ink">
                      <X size={11} />
                    </button>
                  </>
                ) : (
                  <Kbd>/</Kbd>
                )}
              </div>
            </div>

            {tab === 'document' && searchQuery && (
              <>
                <button
                  type="button"
                  aria-label="Previous match"
                  disabled={!matchCount}
                  onClick={() => step(-1)}
                  className="grid h-8 w-7 place-items-center rounded-lg border border-line bg-surface text-muted hover:border-accent hover:text-ink disabled:opacity-40">
                  <ChevronUp size={13} />
                </button>
                <button
                  type="button"
                  aria-label="Next match"
                  disabled={!matchCount}
                  onClick={() => step(1)}
                  className="grid h-8 w-7 place-items-center rounded-lg border border-line bg-surface text-muted hover:border-accent hover:text-ink disabled:opacity-40">
                  <ChevronDown size={13} />
                </button>
              </>
            )}
          </div>
        )}
      </div>

      {/* Content */}
      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto p-5">
        {(job.status === 'queued' || job.status === 'running') && <BusyState job={job} />}
        {job.status === 'error' && <ErrorState job={job} onRetry={onRetry} />}

        {/* Document */}
        {done && tab === 'document' && (
          <div className="mx-auto w-full max-w-3xl">
            <Toolbar stats={docStats}>
              <ToolButton icon={Copy} onClick={copyCurrent} primary>
                {copyLabel}
              </ToolButton>
              <ExportMenu items={exportItems} />
            </Toolbar>

            {categories.length > 1 && (
              <div className="mb-4 flex flex-wrap gap-1.5" role="group" aria-label="Filter blocks by type">
                <button
                  type="button"
                  onClick={() => setFilter(null)}
                  className={`rounded-full border px-2.5 py-1 text-[11px] font-semibold transition-colors ${
                    filter === null
                      ? 'border-accent bg-accent/10 text-accent'
                      : 'border-line text-muted hover:border-accent/60 hover:text-ink'
                  }`}>
                  All <span className="font-mono">{parsed.blocks.length}</span>
                </button>
                {categories.map(({ label, count }) => (
                  <button
                    key={label}
                    type="button"
                    onClick={() => setFilter(filter === label ? null : label)}
                    className={`rounded-full border px-2.5 py-1 text-[11px] font-semibold transition-colors ${
                      filter === label
                        ? 'border-accent bg-accent/10 text-accent'
                        : 'border-line text-muted hover:border-accent/60 hover:text-ink'
                    }`}>
                    {prettyLabel(label)} <span className="font-mono">{count}</span>
                  </button>
                ))}
              </div>
            )}

            {parsed.blocks.length === 0 && (
              <div className="rounded-xl border border-dashed border-line p-10 text-center">
                <p className="text-sm font-semibold text-ink">No text found</p>
                <p className="mt-1 text-sm text-muted">
                  The model didn’t detect any content. Try a higher-resolution scan.
                </p>
              </div>
            )}

            {q && matchCount === 0 && parsed.blocks.length > 0 && (
              <p className="mb-3 rounded-lg bg-sunk/70 px-3 py-2 text-xs text-muted">
                No blocks contain “{searchQuery.trim()}”.
              </p>
            )}

            <div className="space-y-1">
              {visibleBlocks.map((b) => (
                <BlockCard
                  key={b.idx}
                  b={b}
                  on={active === b.idx}
                  isMatch={matchSet.has(b.idx)}
                  isCurrent={currentIdx === b.idx}
                  setActive={setActive}
                  notify={notify}
                  searchQuery={searchQuery}
                  innerRef={(el) => {
                    refs.current[b.idx] = el;
                  }}
                />
              ))}
            </div>
          </div>
        )}

        {/* Markdown */}
        {done && tab === 'markdown' && (
          <div className="mx-auto w-full max-w-3xl">
            <Toolbar stats={docStats}>
              <ToolButton icon={WrapText} onClick={() => setWrap((w) => !w)} title="Toggle line wrap">
                {wrap ? 'Wrap on' : 'Wrap off'}
              </ToolButton>
              <ToolButton icon={Copy} onClick={copyCurrent} primary>
                {copyLabel}
              </ToolButton>
              <ExportMenu items={exportItems} />
            </Toolbar>
            <CodeView text={parsed.markdown} query={searchQuery} wrap={wrap} />
          </div>
        )}

        {/* Tables */}
        {done && tab === 'tables' && (
          <div className="mx-auto w-full max-w-3xl">
            <Toolbar
              stats={
                <>
                  <Stat value={parsed.tables.length} label={parsed.tables.length === 1 ? 'table' : 'tables'} />
                  <span>detected in this document</span>
                </>
              }>
              <ExportMenu items={exportItems} />
            </Toolbar>

            <div className="space-y-6">
              {parsed.tables.map((t, i) => {
                const cols = t.rows[0]?.length || 0;
                return (
                  <div
                    key={i}
                    className="overflow-hidden rounded-xl border border-line bg-surface shadow-sm">
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line bg-sunk/50 px-4 py-2.5">
                      <div className="flex items-baseline gap-2">
                        <h3 className="text-sm font-semibold text-ink">Table {i + 1}</h3>
                        <span className="text-xs text-muted">
                          {t.rows.length} rows × {cols} columns
                        </span>
                      </div>

                      <div className="flex items-center gap-1.5">
                        <ToolButton icon={Copy} onClick={() => copy(toTsv(t.rows), 'Copied — paste into Excel or Sheets')} title="Tab-separated, pastes cleanly into spreadsheets">
                          Sheets
                        </ToolButton>
                        <ToolButton icon={Copy} onClick={() => copy(toCsv(t.rows), 'Table CSV copied')}>
                          CSV
                        </ToolButton>
                        <ToolButton icon={FileCode} onClick={() => copy(toMarkdownTable(t.rows), 'Markdown table copied')}>
                          Markdown
                        </ToolButton>
                        <ToolButton
                          icon={Download}
                          onClick={() => download(`${name}-table-${i + 1}.csv`, toCsv(t.rows), 'text/csv')}
                          title="Download as .csv">
                          .csv
                        </ToolButton>
                      </div>
                    </div>

                    <div className="max-h-[480px] overflow-auto">
                      <table className="w-full border-collapse text-xs">
                        <tbody>
                          {t.rows.map((row, r) => (
                            <tr
                              key={r}
                              className={
                                r === 0
                                  ? 'sticky top-0 z-10 bg-sunk font-semibold'
                                  : 'odd:bg-transparent even:bg-sunk/30 hover:bg-accent/5'
                              }>
                              <td className="w-8 select-none border-b border-r border-line px-2 py-2 text-right font-mono text-[10px] tabular-nums text-muted/70">
                                {r === 0 ? '' : r}
                              </td>
                              {row.map((cell, c) => (
                                <td
                                  key={c}
                                  className="border-b border-line px-3 py-2 text-left align-top text-ink">
                                  {cell}
                                </td>
                              ))}
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* Plain text */}
        {done && tab === 'text' && (
          <div className="mx-auto w-full max-w-3xl">
            <Toolbar
              stats={
                <>
                  <Stat value={parsed.stats.words} label="words" />
                  <Stat value={parsed.stats.chars} label="characters" />
                </>
              }>
              <ToolButton icon={WrapText} onClick={() => setWrap((w) => !w)} title="Toggle line wrap">
                {wrap ? 'Wrap on' : 'Wrap off'}
              </ToolButton>
              <ToolButton icon={Copy} onClick={copyCurrent} primary>
                {copyLabel}
              </ToolButton>
              <ExportMenu items={exportItems} />
            </Toolbar>
            <CodeView text={parsed.plain} query={searchQuery} wrap={wrap} />
          </div>
        )}

        {/* JSON */}
        {done && tab === 'json' && (
          <div className="mx-auto w-full max-w-3xl">
            <Toolbar stats={<span>Layout tree with normalized bounding boxes</span>}>
              <ToolButton icon={WrapText} onClick={() => setWrap((w) => !w)} title="Toggle line wrap">
                {wrap ? 'Wrap on' : 'Wrap off'}
              </ToolButton>
              <ToolButton icon={Copy} onClick={copyCurrent} primary>
                {copyLabel}
              </ToolButton>
              <ExportMenu items={exportItems} />
            </Toolbar>
            <div className="max-h-[calc(100vh-18rem)] min-h-[200px] overflow-auto rounded-xl">
              <CodeView text={jsonString} query={searchQuery} wrap={wrap} json />
            </div>
          </div>
        )}

        {/* Raw */}
        {done && tab === 'raw' && (
          <div className="mx-auto w-full max-w-3xl">
            <Toolbar stats={<span>Unprocessed model response</span>}>
              <ToolButton icon={WrapText} onClick={() => setWrap((w) => !w)} title="Toggle line wrap">
                {wrap ? 'Wrap on' : 'Wrap off'}
              </ToolButton>
              <ToolButton icon={Copy} onClick={copyCurrent} primary>
                {copyLabel}
              </ToolButton>
              <ExportMenu items={exportItems} />
            </Toolbar>
            <CodeView text={job.text || ''} query={searchQuery} wrap={wrap} />
          </div>
        )}
      </div>
    </section>
  );
}