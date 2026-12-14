import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import GlyphMoundVoiceInput from '../voice/GlyphMoundVoiceInput';
import { focus } from './chatUtils';

const EASE = 'cubic-bezier(0.23,1,0.32,1)';
const LONG_WAIT_AT = 40;

const STEP_PLANS = {
  extraction: [
    [0, 'Looking at the image'],
    [3, 'Reading the text'],
    [8, 'Finding tables, totals and key fields'],
    [16, 'Checking numbers and dates'],
    [26, 'Formatting the response'],
  ],
  multi: [
    [0, 'Opening the files'],
    [3, 'Reading the text in each one'],
    [10, 'Finding tables, totals and key fields'],
    [22, 'Lining up rows from every file'],
    [34, 'Checking numbers and dates'],
    [46, 'Formatting the response'],
  ],
  audio: [
    [0, 'Listening to the audio'],
    [4, 'Transcribing speech'],
    [12, 'Adding punctuation and paragraphs'],
    [20, 'Formatting the transcript'],
  ],
  chat: [
    [0, 'Reading your question'],
    [2, 'Thinking it through'],
    [9, 'Writing the response'],
  ],
  web: [
    [0, 'Reading your question'],
    [2, 'Searching the web'],
    [6, 'Reading web sources'],
    [10, 'Thinking it through'],
    [14, 'Writing the response'],
  ],
};

const TOOL_GLYPHS = {
  read: (
    <>
      <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
      <path d="M14 2v6h6" />
    </>
  ),
  edit: <path d="M17 3a2.8 2.8 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5z" />,
  run: <path d="M4 17l6-5-6-5M12 19h8" />,
  search: (
    <>
      <circle cx="11" cy="11" r="7" />
      <path d="M21 21l-4.3-4.3" />
    </>
  ),
};

const LEGACY_TOOL_MAP = {
  'search-designs': { primary: 'Searching existing certificates', kind: 'search' },
  'search-folders': { primary: 'Checking Canva folders', kind: 'search' },
  'read-design': { primary: 'Reading other certificate', kind: 'read' },
  'get-design-pages': { primary: 'Inspecting certificate pages', kind: 'read' },
  'get-design-thumbnails': { primary: 'Previewing certificate layout', kind: 'read' },
  'copy-design': { primary: 'Copying certificate template', kind: 'edit' },
  'create-design': { primary: 'Creating your certificate', kind: 'edit' },
  'edit-design': { primary: 'Editing your certificate', kind: 'edit' },
  'resize-design': { primary: 'Resizing your certificate', kind: 'edit' },
  'merge-designs': { primary: 'Merging certificate pages', kind: 'edit' },
  'get-export-formats': { primary: 'Checking export formats', kind: 'read' },
  'export-design': { primary: 'Exporting your certificate', kind: 'run' },
  'create-upload-url': { primary: 'Preparing certificate artwork', kind: 'run' },
  'generate-image': { primary: 'Preparing certificate artwork', kind: 'run' },
  'get-generate-image-job': { primary: 'Preparing certificate artwork', kind: 'run' },
  'get-logged-in-account-details': { primary: 'Checking connected Canva account', kind: 'read' },
};

const clock = (s) => {
  const n = Math.max(0, Math.floor(Number(s) || 0));
  return n < 60 ? `${n}s` : `${Math.floor(n / 60)}m ${n % 60}s`;
};

const planFor = (kind, fileCount, web) =>
  kind === 'audio'
    ? STEP_PLANS.audio
    : kind === 'chat'
      ? web
        ? STEP_PLANS.web
        : STEP_PLANS.chat
      : fileCount > 1
        ? STEP_PLANS.multi
        : STEP_PLANS.extraction;

function parseSnippetTitle(snippet) {
  if (!snippet || typeof snippet !== 'string') return '';
  const m = snippet.match(/"title"\s*:\s*"([^"]{2,64})"/);
  return m ? m[1].trim() : '';
}

function rowsFromSources(sources = []) {
  if (!Array.isArray(sources) || !sources.length) return [];
  const rows = [];
  for (const s of sources) {
    if (!s || typeof s !== 'object') continue;
    const title = String(s.title || '');
    const isMcp = Boolean(s.action || s.tool || /^MCP\s*·/i.test(title));
    if (!isMcp) continue;
    if (s.action) {
      rows.push({
        primary: String(s.action),
        secondary: s.detail ? String(s.detail) : '',
        kind: s.kind || 'run',
        isMcp: true,
      });
      continue;
    }
    const m = title.match(/^MCP\s*·\s*([^:]+):\s*(.+)$/i);
    const conn = m ? m[1].trim() : 'MCP';
    const rawTool = (s.tool || (m ? m[2] : title)).trim();
    const mapped = LEGACY_TOOL_MAP[rawTool.toLowerCase()];
    const discoveredTitle = parseSnippetTitle(s.snippet);
    rows.push({
      primary: mapped?.primary || `Running ${rawTool.replace(/[-_]+/g, ' ')}`,
      secondary: discoveredTitle || conn,
      kind: mapped?.kind || 'run',
      isMcp: true,
    });
  }
  return rows;
}

function normalizeRows(sec, { kind, fileCount, noun, web, real, sources }) {
  if (Array.isArray(real) && real.length) {
    return real
      .map((s) => {
        if (typeof s === 'string') return { primary: s };
        const primary = String(s?.primary || s?.text || s?.label || '').trim();
        if (!primary) return null;
        return {
          primary,
          secondary: s?.secondary ? String(s.secondary) : s?.detail ? String(s.detail) : '',
          mono: !!s?.mono,
          kind: s?.kind,
          isMcp: Boolean(s?.kind === 'search' || s?.kind === 'edit' || s?.kind === 'run' || s?.secondary),
        };
      })
      .filter(Boolean);
  }

  const mcpRows = rowsFromSources(sources);
  if (mcpRows.length) return mcpRows;

  const out = planFor(kind, fileCount, web)
    .filter(([t]) => sec >= t)
    .map(([, label]) => ({ primary: label }));
  if (kind === 'multi' && out.length) out[0] = { primary: `Opening ${fileCount} ${noun}` };
  if (kind === 'extraction' && out.length && noun !== 'images') out[0] = { primary: 'Looking at the file' };
  return out;
}

function Shimmer({ children }) {
  const mask = {
    WebkitMaskImage: 'linear-gradient(90deg, transparent 35%, #000 50%, transparent 65%)',
    maskImage: 'linear-gradient(90deg, transparent 35%, #000 50%, transparent 65%)',
    WebkitMaskSize: '200% 100%',
    maskSize: '200% 100%',
    animation: 'ts-shimmer 1.4s linear infinite',
  };
  return (
    <span className="relative inline-grid whitespace-nowrap">
      <span className="col-start-1 row-start-1 text-muted">{children}</span>
      <span aria-hidden="true" className="col-start-1 row-start-1 text-ink" style={mask}>
        {children}
      </span>
    </span>
  );
}

function Icon({ children, size = 14, sw = 2, className = '' }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={sw}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={`shrink-0 ${className}`}
    >
      {children}
    </svg>
  );
}

function settledTitle(kind, fileCount, noun, web, t, rows, mcpSources) {
  const mcpCount = mcpSources.length || rows.filter((r) => ['edit', 'run', 'search'].includes(r.kind) || /certificate|canva|mcp/i.test(r.primary)).length;
  if (mcpCount > 0) {
    return `Completed ${mcpCount} MCP step${mcpCount > 1 ? 's' : ''} in ${t}`;
  }
  if (kind === 'audio') return `Transcribed in ${t}`;
  if (kind === 'chat') return web ? `Searched and thought for ${t}` : `Thought for ${t}`;
  return fileCount > 1 ? `Read ${fileCount} ${noun} in ${t}` : `Read the ${noun === 'images' ? 'image' : 'file'} in ${t}`;
}

export default function ThinkingBlock({
  status,
  writing = false,
  elapsed,
  took,
  kind = 'extraction',
  fileCount = 1,
  noun = 'files',
  web = false,
  steps: real,
  sources,
}) {
  const live = status === 'queued' || status === 'running';
  const queued = status === 'queued';
  const [local, setLocal] = useState(0);
  const [userOpen, setUserOpen] = useState(null);
  const bodyId = useRef(`cx-think-${Math.random().toString(36).slice(2)}`).current;
  const traceRef = useRef(null);
  const [railHeight, setRailHeight] = useState(0);

  useEffect(() => {
    if (!live) return undefined;
    const t = setInterval(() => setLocal((n) => n + 1), 1000);
    return () => clearInterval(t);
  }, [live]);

  const serverSec = elapsed != null && elapsed !== '' && !isNaN(Number(elapsed)) ? Number(elapsed) : null;
  const sec = live ? (serverSec ?? local) : Number(took) || 0;

  const mcpSources = useMemo(() => rowsFromSources(sources), [sources]);

  const rows = useMemo(() => {
    if (queued) return [{ primary: 'Waiting in queue' }];
    const base = normalizeRows(sec, {
      kind: kind === 'extraction' && fileCount > 1 ? 'multi' : kind,
      fileCount,
      noun,
      web,
      real,
      sources,
    });
    if (live && writing && base[base.length - 1]?.primary !== 'Writing the response') {
      return [...base, { primary: 'Writing the response', kind: 'read' }];
    }
    return base;
  }, [queued, sec, kind, fileCount, noun, web, real, sources, live, writing]);

  const current = rows[rows.length - 1]?.primary || 'Thinking';
  const open = userOpen ?? (live && !writing);
  const title = live
    ? current
    : settledTitle(kind, fileCount, noun, web, clock(sec), rows, mcpSources);

  useLayoutEffect(() => {
    if (traceRef.current) {
      setRailHeight(traceRef.current.offsetHeight);
    }
  }, [rows, open, kind, live]);

  return (
    <div className="cx-fadein flex w-full max-w-[460px] flex-col text-ink">
      <button
        type="button"
        onClick={() => setUserOpen((c) => !(c ?? open))}
        aria-expanded={open}
        aria-controls={bodyId}
        className={`-mx-1.5 flex w-fit max-w-full items-center gap-2 rounded-lg !border-0 !bg-transparent px-1.5 py-1 text-left transition-colors duration-100 hover:bg-sunk/60 ${focus}`}
      >
        <span
          className={`flex shrink-0 transition-colors duration-200 ${live ? 'text-ink/75' : 'text-muted'}`}
          aria-hidden="true"
        >
          <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
            <path d="M12 2l2.4 7.2L22 12l-7.6 2.8L12 22l-2.4-7.2L2 12l7.6-2.8z" />
          </svg>
        </span>

        <span
          key={live ? `live-${current}` : title}
          role={live ? 'status' : undefined}
          aria-live={live ? 'polite' : undefined}
          className="min-w-0 truncate text-[13px] font-medium"
        >
          {live ? (
            <Shimmer>{current}</Shimmer>
          ) : (
            <span className="whitespace-nowrap text-muted" style={{ animation: 'ts-fade 350ms ease-out both' }}>
              {title}
            </span>
          )}
        </span>

        {live && !queued && (
          <span className="shrink-0 font-mono text-[11px] tabular-nums text-muted/80">{clock(sec)}</span>
        )}

        <Icon size={14} sw={2.2} className="text-muted">
          <path
            d="M6 9l6 6 6-6"
            style={{
              transformOrigin: 'center',
              transform: open ? 'rotate(180deg)' : 'none',
              transition: `transform 300ms ${EASE}`,
            }}
          />
        </Icon>
      </button>

      <div
        id={bodyId}
        className="grid transition-[grid-template-rows,opacity] duration-300"
        style={{ gridTemplateRows: open ? '1fr' : '0fr', opacity: open ? 1 : 0, transitionTimingFunction: EASE }}
        aria-hidden={!open}
      >
        <div className="min-h-0 overflow-hidden">
          {kind === 'audio' && live && !queued && (
            <div className="mt-2">
              <GlyphMoundVoiceInput mode="status" externalPhase="thinking" externalSeconds={sec} placeholder={`${current}…`} compact />
            </div>
          )}

          <div className="relative ml-[5px] mt-1 pl-4">
            <span
              aria-hidden="true"
              className="absolute left-[3px] w-px bg-line/80"
              style={{ top: -6, height: railHeight ? railHeight - 2 : 0, transition: `height 500ms ${EASE}` }}
            />

            <div ref={traceRef} className="flex flex-col gap-1 py-1">
              {rows.map((row, i) => {
                const isCurrent = live && i === rows.length - 1;
                const glyph = row.kind && TOOL_GLYPHS[row.kind];
                return (
                  <div
                    key={`${row.primary}-${i}`}
                    className="flex min-h-7 w-full items-center gap-2 rounded-md px-1.5 py-0.5 text-left"
                    style={{ animation: `ts-up 320ms ${EASE} ${Math.min(i, 6) * 75}ms both` }}
                  >
                    {isCurrent ? (
                      <span
                        aria-hidden="true"
                        className="size-3 shrink-0 rounded-full border-[1.5px] border-line border-t-ink/75"
                        style={{ animation: 'ts-spin 700ms linear infinite' }}
                      />
                    ) : glyph ? (
                      <Icon size={13} sw={2} className="text-muted">
                        {glyph}
                      </Icon>
                    ) : (
                      <Icon size={14} sw={2.4} className="text-muted">
                        <path d="M20 6L9 17l-5-5" />
                      </Icon>
                    )}

                    <span className="min-w-0 truncate text-[12.5px] font-medium text-ink">
                      {row.primary}
                    </span>

                    {row.secondary && (
                      <span
                        title={row.secondary}
                        className={`min-w-0 shrink truncate text-[11.5px] text-muted ${row.mono ? 'font-mono' : ''}`}
                      >
                        {row.secondary}
                      </span>
                    )}
                  </div>
                );
              })}

              {live && !queued && kind !== 'chat' && sec >= LONG_WAIT_AT && (
                <p className="px-1.5 text-[11.5px] leading-snug text-muted/85" style={{ animation: 'ts-fade 300ms ease-out both' }}>
                  Large or handwritten files can take a minute. You can switch chats and come back.
                </p>
              )}

              {!live && (
                <div className="flex min-h-6 items-center gap-2 px-1.5 text-[12px] text-muted" style={{ animation: 'ts-fade 300ms ease-out both' }}>
                  <Icon size={13} sw={2.4} className="text-ok">
                    <path d="M20 6L9 17l-5-5" />
                  </Icon>
                  <span>Done in {clock(sec)}</span>
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
