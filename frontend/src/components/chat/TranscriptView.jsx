// Audio / video transcript response: inline card + side panel with synced playback.
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlignLeft, ChevronDown, ChevronRight, ChevronUp, Clock, Crosshair, FileText, List, Maximize2, Mic, Minimize2,
  Pause, Pencil, Play, RefreshCw, RotateCcw, RotateCw, Search, Video, X,
} from 'lucide-react';
import { downloadBlob, focus, metaLine, reducedMotion } from './chatUtils';
import {
  activityBuckets, clock, countHits, groupParagraphs, humanDuration, isVideoName, parseTranscript, reflowTranscript,
  segmentAt, splitHits, toMarkdown, toPlainText, toSrt, toVtt,
} from './transcript';
import {
  CopyMenu, Equalizer, IconBtn, Segmented, SkeletonLines, cx, fmtNum, panelFrame, useElementWidth, useEscape,
} from './responseUi';

const RATES = [1, 1.25, 1.5, 2, 0.75];
const clamp = (n, a, b) => Math.min(b, Math.max(a, n));

// ─── Activity waveform (speech density over time) ────────────────────────────

export function Waveform({ segments, speakers = [], duration = 0, time = null, onSeek, height = 28, label = 'Seek', className = '', bar = 3, gap = 2 }) {
  const [ref, width] = useElementWidth();
  const count = width ? clamp(Math.floor((width + gap) / (bar + gap)), 12, 220) : 0;
  const buckets = useMemo(() => (count ? activityBuckets(segments || [], duration, count) : []), [segments, duration, count]);
  const drag = useRef(false);
  const [hover, setHover] = useState(null);
  const colorOf = useMemo(() => Object.fromEntries(speakers.map((s) => [s.id, s.color])), [speakers]);
  const multi = speakers.length > 1;
  const interactive = !!onSeek && duration > 0;
  const long = duration >= 3600;

  const timeAt = (clientX) => {
    const r = ref.current.getBoundingClientRect();
    return clamp((clientX - r.left) / r.width, 0, 1) * duration;
  };
  const handlers = interactive
    ? {
        onPointerDown: (e) => {
          if (e.button !== 0) return;
          e.preventDefault();
          drag.current = true;
          e.currentTarget.setPointerCapture?.(e.pointerId);
          onSeek(timeAt(e.clientX), 'start');
        },
        onPointerMove: (e) => {
          const t = timeAt(e.clientX);
          setHover(t);
          if (drag.current) onSeek(t, 'drag');
        },
        onPointerUp: (e) => {
          if (drag.current) onSeek(timeAt(e.clientX), 'end');
          drag.current = false;
        },
        onPointerLeave: () => { if (!drag.current) setHover(null); },
        onKeyDown: (e) => {
          const base = time ?? 0;
          const step = e.shiftKey ? 30 : 5;
          const map = { ArrowLeft: base - step, ArrowRight: base + step, Home: 0, End: duration - 0.5 };
          if (e.key in map) { e.preventDefault(); onSeek(clamp(map[e.key], 0, duration), 'key'); }
        },
      }
    : {};

  return (
    <div
      ref={ref}
      role={interactive ? 'slider' : undefined}
      tabIndex={interactive ? 0 : undefined}
      aria-label={interactive ? label : undefined}
      aria-valuemin={interactive ? 0 : undefined}
      aria-valuemax={interactive ? Math.round(duration) : undefined}
      aria-valuenow={interactive ? Math.round(time ?? 0) : undefined}
      aria-valuetext={interactive ? clock(time ?? 0, long) : undefined}
      aria-hidden={interactive ? undefined : true}
      className={cx('relative flex touch-none select-none items-center justify-between', interactive && 'cursor-pointer rounded-md', interactive && focus, className)}
      style={{ height }}
      {...handlers}>
      {buckets.map((b, k) => {
        const played = time != null && b.start < time;
        const color = multi && b.speaker ? colorOf[b.speaker] : null;
        return (
          <span
            key={k}
            className={cx(
              'flex-none rounded-full transition-[opacity,background-color] duration-150',
              !color && (time == null ? 'bg-ink/25' : played ? 'bg-ink/80' : 'bg-ink/[0.16]'),
            )}
            style={{
              width: bar,
              height: `${Math.round(b.v * 100)}%`,
              backgroundColor: color || undefined,
              opacity: color ? (time == null ? 0.6 : played ? 1 : 0.3) : undefined,
            }}
          />
        );
      })}
      {interactive && time != null && (
        <span aria-hidden className="pointer-events-none absolute -inset-y-0.5 w-[2px] -translate-x-1/2 rounded-full bg-accent" style={{ left: `${clamp(time / duration, 0, 1) * 100}%` }} />
      )}
      {interactive && hover != null && (
        <>
          <span aria-hidden className="pointer-events-none absolute inset-y-0 w-px bg-ink/30" style={{ left: `${(hover / duration) * 100}%` }} />
          <span
            aria-hidden
            className="pointer-events-none absolute -top-7 -translate-x-1/2 whitespace-nowrap rounded-md bg-ink px-1.5 py-0.5 font-mono text-[10.5px] font-medium text-canvas shadow"
            style={{ left: `${clamp(hover / duration, 0.04, 0.96) * 100}%` }}>
            {clock(hover, long)}
          </span>
        </>
      )}
    </div>
  );
}

function MediaTile({ video, running, className = 'h-11 w-11 rounded-xl', size = 18 }) {
  return (
    <div className={cx('grid flex-none place-items-center border border-line/60 bg-sunk text-ink/70', className)}>
      {running ? <Equalizer className="text-accent" /> : video ? <Video size={size} /> : <Mic size={size} />}
    </div>
  );
}

const Dot = ({ color, className = 'h-2 w-2' }) => <span aria-hidden className={cx('inline-block flex-none rounded-full', className)} style={{ backgroundColor: color }} />;

// ─── Inline card in the chat stream ──────────────────────────────────────────

export function TranscriptCard({ art, body, open, onOpen }) {
  const parsed = useMemo(() => parseTranscript(body), [body]);
  const paras = useMemo(() => groupParagraphs(parsed.segments), [parsed]);
  const colors = useMemo(() => Object.fromEntries(parsed.speakers.map((s) => [s.id, s.color])), [parsed.speakers]);
  const video = isVideoName(art.mediaName || '');
  const running = art.status === 'running' || art.status === 'queued';
  const long = parsed.duration >= 3600;
  const preview = paras.slice(0, 2);
  const clipped = paras.length > 2 || preview.reduce((n, p) => n + p.words, 0) > 60;

  const meta = [
    running ? 'Transcribing…' : 'Transcript',
    parsed.duration ? clock(parsed.duration, long) : null,
    parsed.words ? `${fmtNum(parsed.words)} words` : null,
    parsed.speakers.length > 1 ? `${parsed.speakers.length} speakers` : null,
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
      aria-label={`Open transcript: ${art.title}`}
      aria-expanded={!!open}
      onClick={activate}
      onKeyDown={activate}
      className={cx(
        'group/card w-full cursor-pointer overflow-hidden rounded-2xl border bg-surface text-left transition-[border-color,box-shadow] duration-200',
        open ? 'border-accent/50 shadow-[0_0_0_3px_rgba(217,119,87,0.12)]' : 'border-line/70 hover:border-line hover:shadow-[0_8px_28px_-14px_rgba(0,0,0,0.22)]',
        focus,
      )}>
      <div className="flex items-center gap-3 px-3.5 pb-3 pt-3.5">
        <MediaTile video={video} running={running} />
        <div className="min-w-0 flex-1">
          <div className="truncate text-[14.5px] font-semibold leading-snug text-ink">{art.title}</div>
          <div className="mt-0.5 flex flex-wrap items-center gap-x-1.5 text-[12.5px] text-muted">
            {meta.map((m, i) => (
              <span key={i} className="inline-flex items-center gap-1.5">
                {i > 0 && <span className="text-muted/40">·</span>}
                {m}
              </span>
            ))}
          </div>
        </div>
        <span className={cx(
          'hidden flex-none items-center gap-0.5 rounded-lg px-2 py-1 text-xs font-medium transition-colors sm:inline-flex',
          open ? 'text-accent' : 'text-muted group-hover/card:bg-sunk group-hover/card:text-ink',
        )}>
          {open ? 'Viewing' : 'Open'}
          <ChevronRight size={14} />
        </span>
      </div>

      {parsed.hasTimestamps && parsed.duration > 0 && (
        <div className="px-4 pb-3">
          <Waveform segments={parsed.segments} speakers={parsed.speakers} duration={parsed.duration} height={20} />
        </div>
      )}

      {running && !preview.length && (
        <div className="border-t border-line/60 px-4 py-4"><SkeletonLines lines={3} /></div>
      )}

      {preview.length > 0 && (
        <div className="relative max-h-[8.75rem] overflow-hidden border-t border-line/60 px-4 py-3">
          {preview.map((p) => (
            <div key={p.id} className="flex gap-3 py-1">
              {p.start != null && (
                <span className="mt-[3px] w-10 flex-none font-mono text-[11px] tabular-nums text-muted">{clock(p.start, long)}</span>
              )}
              <p className="min-w-0 text-[13.5px] leading-relaxed text-ink/80">
                {p.speaker && (
                  <span className="mr-1.5 font-semibold" style={{ color: colors[p.speaker] }}>{p.speaker}</span>
                )}
                {p.segs.map((i) => parsed.segments[i].text).join(' ')}
              </p>
            </div>
          ))}
          {clipped && <div className="pointer-events-none absolute inset-x-0 bottom-0 h-14 bg-gradient-to-t from-surface via-surface/85 to-transparent" />}
        </div>
      )}
    </div>
  );
}

// ─── Transcript body (memoised so playback ticks don't re-render every word) ──

function Hits({ text, q, base, current }) {
  if (!q) return text;
  let k = base;
  return splitHits(text, q).map((r, j) => {
    if (!r.hit) return r.text;
    const g = k;
    k += 1;
    return <mark key={j} className="rx-hit" data-hit={g} data-current={g === current || undefined}>{r.text}</mark>;
  });
}

function Stamp({ t, long, onClick, active, range }) {
  const label = range ? `${clock(t, long)} – ${clock(range, long)}` : clock(t, long);
  const cls = cx('font-mono text-[11.5px] tabular-nums', active ? 'font-semibold text-accent' : 'text-muted');
  if (!onClick) return <span className={cls}>{label}</span>;
  return (
    <button
      type="button"
      data-stamp
      onClick={onClick}
      title={`Play from ${clock(t, long)}`}
      className={cx(cls, '-mx-1 rounded-md px-1 py-0.5 transition-colors hover:bg-sunk hover:text-ink', focus)}>
      {label}
    </button>
  );
}

const TranscriptBody = memo(function TranscriptBody({ parsed, paras, view, activeIdx, q, hitStarts, hitIdx, onSeg, interactive, focusSpk, flash, long }) {
  const colors = useMemo(() => Object.fromEntries(parsed.speakers.map((s) => [s.id, s.color])), [parsed.speakers]);
  const { segments } = parsed;

  if (view === 'segments') {
    return (
      <div className="space-y-px">
        {segments.map((s) => {
          const on = s.i === activeIdx;
          const dim = focusSpk && s.speaker !== focusSpk;
          return (
            <div
              key={s.i}
              data-seg={s.i}
              className={cx(
                'grid grid-cols-[auto_minmax(0,1fr)] items-baseline gap-x-4 rounded-lg px-2.5 py-1.5 transition-colors',
                on ? 'bg-accent/10' : 'hover:bg-sunk/70',
                dim && 'opacity-35',
                flash === s.i && 'rx-flash',
              )}>
              {s.start != null ? (
                <Stamp t={s.start} range={s.end} long={long} active={on} onClick={interactive ? () => onSeg(s.i) : null} />
              ) : <span />}
              <div className="text-[14px] leading-relaxed text-ink/90">
                {s.speaker && (
                  <span className="mr-2 inline-flex items-center gap-1.5 text-[12px] font-semibold" style={{ color: colors[s.speaker] }}>
                    {s.speaker}
                  </span>
                )}
                <Hits text={s.text} q={q} base={hitStarts[s.i]} current={hitIdx} />
              </div>
            </div>
          );
        })}
      </div>
    );
  }

  return (
    <div className="space-y-1">
      {paras.map((p) => {
        const dim = focusSpk && p.speaker !== focusSpk;
        const live = activeIdx >= p.segs[0] && activeIdx <= p.segs[p.segs.length - 1];
        return (
          <section
            key={p.id}
            className={cx(
              'grid gap-x-3 py-2 transition-opacity duration-200',
              parsed.hasTimestamps ? 'grid-cols-[3.25rem_minmax(0,1fr)] sm:grid-cols-[4rem_minmax(0,1fr)]' : 'grid-cols-1',
              p.turn && p.id > 0 && p.speaker && 'mt-2',
              dim && 'opacity-30',
            )}>
            {parsed.hasTimestamps && (
              <div className={p.speaker && p.turn ? 'pt-[26px]' : 'pt-[4px]'}>
                {p.start != null && <Stamp t={p.start} long={long} active={live} onClick={interactive ? () => onSeg(p.segs[0]) : null} />}
              </div>
            )}
            <div className="min-w-0">
              {p.speaker && p.turn && (
                <div className="mb-1 flex items-center gap-2 text-[12.5px] font-semibold leading-[18px] tracking-[0.01em]" style={{ color: colors[p.speaker] }}>
                  <Dot color={colors[p.speaker]} />
                  {p.speaker}
                </div>
              )}
              <p className="text-[15px] leading-[1.8] text-ink/90">
                {p.segs.map((i) => {
                  const on = i === activeIdx;
                  return (
                    <span key={i}>
                      <span
                        data-seg={i}
                        onClick={interactive ? () => onSeg(i) : undefined}
                        className={cx(
                          'rx-seg',
                          on ? 'bg-accent/[0.16] text-ink' : interactive && 'cursor-pointer hover:bg-sunk',
                          flash === i && 'rx-flash',
                        )}>
                        <Hits text={segments[i].text} q={q} base={hitStarts[i]} current={hitIdx} />
                      </span>{' '}
                    </span>
                  );
                })}
              </p>
            </div>
          </section>
        );
      })}
    </div>
  );
});

// ─── Side panel ──────────────────────────────────────────────────────────────

export function TranscriptPanel({
  art, body = '', isEdited, onEdit, onReset, copied, onCopyText, expanded, onToggleExpand, style, onClose, onRetry,
  notify, escEnabled = true, models, activeModelId, onModel,
}) {
  const parsed = useMemo(() => parseTranscript(body), [body]);
  const paras = useMemo(() => groupParagraphs(parsed.segments), [parsed]);
  const { segments, speakers, hasTimestamps } = parsed;
  const video = isVideoName(art.mediaName || '');
  const running = art.status === 'running' || art.status === 'queued';

  const [view, setView] = useState('read');
  const [searchOpen, setSearchOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [hitIdx, setHitIdx] = useState(0);
  const [focusSpk, setFocusSpk] = useState(null);
  const [flash, setFlash] = useState(-1);

  const mediaRef = useRef(null);
  const bodyRef = useRef(null);
  const searchRef = useRef(null);
  const [mediaErr, setMediaErr] = useState(false);
  const [time, setTime] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [rate, setRate] = useState(1);
  const [mediaDur, setMediaDur] = useState(0);
  const [follow, setFollow] = useState(true);
  const [showVideo, setShowVideo] = useState(true);
  const [frameRef, width] = useElementWidth();
  const narrow = width > 0 && width < 560;
  const compact = width > 0 && width < 480;

  const hasMedia = !!art.mediaUrl && !mediaErr;
  const duration = mediaDur || parsed.duration;
  const long = duration >= 3600;
  const activeIdx = hasMedia && (playing || time > 0) ? segmentAt(segments, time) : -1;

  // Smooth playhead while playing (timeupdate alone is ~4 Hz).
  useEffect(() => {
    if (!playing) return undefined;
    let raf;
    let last = 0;
    const tick = (ts) => {
      if (ts - last > 100) { last = ts; setTime(mediaRef.current?.currentTime || 0); }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [playing]);

  useEffect(() => { setMediaErr(false); setTime(0); setPlaying(false); setMediaDur(0); }, [art.mediaUrl]);

  const flashSeg = (i) => {
    setFlash(-1);
    requestAnimationFrame(() => setFlash(i));
    setTimeout(() => setFlash((f) => (f === i ? -1 : f)), 1500);
  };

  const scrollToSeg = (i, behavior = 'smooth') => {
    const el = bodyRef.current?.querySelector(`[data-seg="${i}"]`);
    el?.scrollIntoView({ block: 'center', behavior: reducedMotion() ? 'auto' : behavior });
  };

  const seek = useCallback((t, play = true) => {
    const m = mediaRef.current;
    if (!m || !hasMedia) {
      const i = Math.max(0, segmentAt(segments, t));
      if (view === 'edit') setView('read');
      requestAnimationFrame(() => { scrollToSeg(i); flashSeg(i); });
      return;
    }
    const to = clamp(t, 0, Number.isFinite(m.duration) ? m.duration - 0.05 : t);
    m.currentTime = to;
    setTime(to);
    setFollow(true);
    if (play && m.paused) m.play().catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hasMedia, segments, view]);

  const onSeg = useCallback((i) => seek(segments[i]?.start ?? 0, true), [seek, segments]);

  const togglePlay = () => {
    const m = mediaRef.current;
    if (!m) return;
    if (m.paused) m.play().catch(() => notify?.('Could not start playback', 'error'));
    else m.pause();
  };
  const skip = (d) => {
    const m = mediaRef.current;
    if (m) seek((m.currentTime || 0) + d, !m.paused);
  };
  const cycleRate = () => {
    const next = RATES[(RATES.indexOf(rate) + 1) % RATES.length];
    setRate(next);
    if (mediaRef.current) mediaRef.current.playbackRate = next;
  };
  const onScrub = (t, phase) => {
    if (!hasMedia) { if (phase !== 'drag') seek(t); return; }
    const m = mediaRef.current;
    if (!m) return;
    m.currentTime = t;
    setTime(t);
    setFollow(true);
  };

  // Keep the playing line in view, unless the reader scrolled away.
  useEffect(() => {
    if (!follow || !playing || activeIdx < 0 || view === 'edit') return;
    const box = bodyRef.current;
    const el = box?.querySelector(`[data-seg="${activeIdx}"]`);
    if (!el) return;
    const c = box.getBoundingClientRect();
    const r = el.getBoundingClientRect();
    if (r.top < c.top + c.height * 0.15 || r.bottom > c.top + c.height * 0.72) {
      el.scrollIntoView({ block: 'center', behavior: reducedMotion() ? 'auto' : 'smooth' });
    }
  }, [activeIdx, follow, playing, view]);
  const userScrolled = () => { if (playing) setFollow(false); };

  // Search
  const q = searchOpen ? query.trim() : '';
  const { hitStarts, total } = useMemo(() => {
    const starts = new Array(segments.length);
    let n = 0;
    segments.forEach((s, i) => { starts[i] = n; n += q ? countHits(s.text, q) : 0; });
    return { hitStarts: starts, total: n };
  }, [segments, q]);
  useEffect(() => { setHitIdx(0); }, [q]);
  useEffect(() => {
    if (!q || !total) return;
    const el = bodyRef.current?.querySelector(`[data-hit="${hitIdx}"]`);
    el?.scrollIntoView({ block: 'center', behavior: reducedMotion() ? 'auto' : 'smooth' });
    setFollow(false);
  }, [hitIdx, q, total, view]);
  const openSearch = () => {
    if (view === 'edit') setView('read');
    setSearchOpen(true);
    requestAnimationFrame(() => { searchRef.current?.focus(); searchRef.current?.select(); });
  };
  const closeSearch = () => { setSearchOpen(false); setQuery(''); };
  const step = (d) => total && setHitIdx((i) => (i + d + total) % total);

  useEscape(escEnabled, () => {
    if (searchOpen) closeSearch();
    else onClose?.();
  });

  const onKeyDown = (e) => {
    const el = e.target;
    const typing = el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable;
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'f' && view !== 'edit') { e.preventDefault(); openSearch(); return; }
    if (typing || !hasMedia || e.metaKey || e.ctrlKey || e.altKey) return;
    const onButton = el.tagName === 'BUTTON' && !el.dataset.stamp;
    if ((e.key === ' ' && !onButton) || e.key === 'k') { e.preventDefault(); togglePlay(); }
    else if (e.key === 'j') skip(-10);
    else if (e.key === 'l') skip(10);
  };

  // Copy / download
  const base = art.filename || 'transcript';
  const save = (text, ext, mime, what) => {
    downloadBlob(text, `${base}.${ext}`, mime);
    notify?.(`Downloaded ${what}`);
  };
  const copyItems = [
    { section: 'Copy' },
    { label: 'Text only', icon: AlignLeft, onSelect: () => onCopyText(toPlainText(parsed)) },
    { label: 'With timestamps', icon: Clock, disabled: !hasTimestamps, onSelect: () => onCopyText(toPlainText(parsed, { timestamps: true })) },
    { label: 'Raw model output', icon: FileText, onSelect: () => onCopyText(body) },
    { divider: true },
    { section: 'Download' },
    { label: 'Plain text', hint: '.txt', icon: AlignLeft, onSelect: () => save(toPlainText(parsed, { timestamps: hasTimestamps }), 'txt', 'text/plain;charset=utf-8', 'text') },
    { label: 'Markdown', hint: '.md', icon: FileText, onSelect: () => save(toMarkdown(parsed, art.title), 'md', 'text/markdown;charset=utf-8', 'Markdown') },
    { label: 'Subtitles', hint: '.srt', icon: List, disabled: !hasTimestamps, onSelect: () => save(toSrt(parsed), 'srt', 'application/x-subrip;charset=utf-8', 'subtitles') },
    { label: 'Web captions', hint: '.vtt', icon: List, disabled: !hasTimestamps, onSelect: () => save(toVtt(parsed), 'vtt', 'text/vtt;charset=utf-8', 'captions') },
  ];

  const views = [
    { value: 'read', label: 'Paragraphs', icon: AlignLeft },
    { value: 'segments', label: 'Segments', icon: List, hidden: !hasTimestamps },
    { value: 'edit', label: 'Edit', icon: Pencil },
  ];
  const editValue = isEdited ? body : reflowTranscript(body);
  const showPlayer = hasMedia || (hasTimestamps && duration > 0);

  const searchBtn = (
    <IconBtn label="Find in transcript (Ctrl+F)" active={searchOpen} onClick={() => (searchOpen ? closeSearch() : openSearch())}>
      <Search size={16} />
    </IconBtn>
  );

  return (
    <aside
      ref={frameRef}
      aria-label={`Transcript: ${art.title}`}
      style={style}
      onKeyDown={onKeyDown}
      className={cx(panelFrame({ expanded, style }), 'flex min-h-0 min-w-0 flex-col overflow-hidden bg-surface')}>
      {/* Header */}
      <header className="flex flex-none items-center gap-2 border-b border-line/70 py-2.5 pl-3.5 pr-2.5">
        <MediaTile video={video} running={running} className="h-8 w-8 rounded-lg" size={15} />
        <div className="flex min-w-0 flex-1 items-baseline gap-1.5">
          <h2 className="truncate text-[14px] font-semibold text-ink" title={art.title}>{art.title}</h2>
          {!narrow && <span className="flex-none text-[12.5px] text-muted">· Transcript{isEdited ? ' · Edited' : ''}</span>}
        </div>
        {!compact && <Segmented value={view} onChange={setView} options={views} label="Transcript view" />}
        {!compact && searchBtn}
        <CopyMenu copied={copied} onCopy={() => onCopyText(toPlainText(parsed))} items={copyItems} compact={narrow} />
        {onToggleExpand && (style || expanded) ? (
          <IconBtn label={expanded ? 'Exit full width' : 'Full width'} onClick={onToggleExpand}>
            {expanded ? <Minimize2 size={15} /> : <Maximize2 size={15} />}
          </IconBtn>
        ) : null}
        <IconBtn label="Close (Esc)" onClick={onClose}><X size={17} /></IconBtn>
      </header>

      {compact && (
        <div className="flex flex-none items-center gap-2 border-b border-line/70 px-3 py-1.5">
          <Segmented value={view} onChange={setView} options={views} label="Transcript view" showLabels />
          <span className="ml-auto" />
          {searchBtn}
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

      {/* Find bar */}
      {searchOpen && (
        <div className="flex flex-none items-center gap-2 border-b border-line/70 bg-sunk/30 py-1.5 pl-3.5 pr-2">
          <Search size={14} className="flex-none text-muted" />
          <input
            ref={searchRef}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') { e.preventDefault(); step(e.shiftKey ? -1 : 1); }
              else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeSearch(); }
            }}
            placeholder="Find in transcript"
            aria-label="Find in transcript"
            className="h-7 min-w-0 flex-1 bg-transparent text-[13.5px] text-ink outline-none placeholder:text-muted/70"
          />
          <span className="flex-none font-mono text-[11.5px] tabular-nums text-muted" aria-live="polite">
            {q ? (total ? `${hitIdx + 1} / ${total}` : 'No matches') : ''}
          </span>
          <IconBtn size="sm" label="Previous match (Shift+Enter)" disabled={!total} onClick={() => step(-1)}><ChevronUp size={15} /></IconBtn>
          <IconBtn size="sm" label="Next match (Enter)" disabled={!total} onClick={() => step(1)}><ChevronDown size={15} /></IconBtn>
          <IconBtn size="sm" label="Close find" onClick={closeSearch}><X size={14} /></IconBtn>
        </div>
      )}

      {/* Player / timeline */}
      {art.mediaUrl && !mediaErr && video && (
        <div className={cx('flex-none bg-black', !showVideo && 'hidden')}>
          <video
            ref={mediaRef}
            src={art.mediaUrl}
            preload="metadata"
            playsInline
            onClick={togglePlay}
            onPlay={() => setPlaying(true)}
            onPause={() => setPlaying(false)}
            onEnded={() => setPlaying(false)}
            onTimeUpdate={(e) => !playing && setTime(e.currentTarget.currentTime)}
            onLoadedMetadata={(e) => setMediaDur(Number.isFinite(e.currentTarget.duration) ? e.currentTarget.duration : 0)}
            onError={() => setMediaErr(true)}
            className="mx-auto block max-h-[32vh] w-full cursor-pointer object-contain"
          />
        </div>
      )}
      {art.mediaUrl && !mediaErr && !video && (
        <audio
          ref={mediaRef}
          src={art.mediaUrl}
          preload="metadata"
          onPlay={() => setPlaying(true)}
          onPause={() => setPlaying(false)}
          onEnded={() => setPlaying(false)}
          onTimeUpdate={(e) => !playing && setTime(e.currentTarget.currentTime)}
          onLoadedMetadata={(e) => setMediaDur(Number.isFinite(e.currentTarget.duration) ? e.currentTarget.duration : 0)}
          onError={() => setMediaErr(true)}
          className="hidden"
        />
      )}
      {showPlayer && (
        <div className="flex flex-none items-center gap-2 border-b border-line/70 px-3.5 py-2.5">
          {hasMedia && (
            <>
              <button
                type="button"
                onClick={togglePlay}
                aria-label={playing ? 'Pause (Space)' : 'Play (Space)'}
                title={playing ? 'Pause (Space)' : 'Play (Space)'}
                className={cx('grid h-9 w-9 flex-none place-items-center rounded-full bg-ink text-canvas shadow-sm transition-transform hover:scale-105 active:scale-95', focus)}>
                {playing ? <Pause size={15} fill="currentColor" strokeWidth={0} /> : <Play size={15} fill="currentColor" strokeWidth={0} className="translate-x-[1px]" />}
              </button>
              {!narrow && (
                <>
                  <IconBtn label="Back 10 seconds (J)" onClick={() => skip(-10)}><RotateCcw size={15} /></IconBtn>
                  <IconBtn label="Forward 10 seconds (L)" onClick={() => skip(10)}><RotateCw size={15} /></IconBtn>
                </>
              )}
            </>
          )}
          {!hasMedia && <span className="flex-none text-[11px] font-semibold uppercase tracking-[0.08em] text-muted/80">Timeline</span>}
          <span className="w-12 flex-none text-right font-mono text-[11.5px] tabular-nums text-ink/80">{clock(hasMedia ? time : 0, long)}</span>
          <Waveform
            className="mx-1 min-w-0 flex-1"
            segments={segments}
            speakers={speakers}
            duration={duration}
            time={hasMedia ? time : null}
            onSeek={onScrub}
            label={hasMedia ? 'Seek' : 'Jump to time in transcript'}
            height={30}
          />
          <span className="w-12 flex-none font-mono text-[11.5px] tabular-nums text-muted">{clock(duration, long)}</span>
          {hasMedia && (
            <button
              type="button"
              onClick={cycleRate}
              title="Playback speed"
              aria-label={`Playback speed ${rate}x`}
              className={cx('h-7 min-w-[2.75rem] flex-none rounded-md border border-line/70 px-1.5 font-mono text-[11.5px] font-semibold text-ink/80 transition-colors hover:bg-sunk', focus)}>
              {rate}×
            </button>
          )}
          {hasMedia && video && (
            <IconBtn label={showVideo ? 'Hide video' : 'Show video'} active={showVideo} onClick={() => setShowVideo((v) => !v)}>
              <Video size={15} />
            </IconBtn>
          )}
        </div>
      )}

      {/* Body */}
      <div className="relative min-h-0 flex-1">
        <div
          ref={bodyRef}
          onWheel={userScrolled}
          onTouchMove={userScrolled}
          className="rx-scroll h-full overflow-y-auto">
          <div className={cx('mx-auto w-full px-4 pb-10 pt-4 sm:px-6', expanded ? 'max-w-3xl' : 'max-w-[52rem]')}>
            {view !== 'edit' && (
              <div className="mb-3 flex flex-wrap items-center gap-x-2.5 gap-y-2 text-[12px] text-muted">
                {duration > 0 && <span>{humanDuration(duration)}</span>}
                {duration > 0 && <span className="text-muted/40">·</span>}
                <span>{fmtNum(parsed.words)} words</span>
                {hasTimestamps && <><span className="text-muted/40">·</span><span>{fmtNum(segments.length)} segments</span></>}
                {speakers.length > 1 && (
                  <div className="flex flex-wrap items-center gap-1.5 sm:ml-auto">
                    {speakers.map((s) => {
                      const on = focusSpk === s.id;
                      const pct = parsed.words ? Math.round((s.words / parsed.words) * 100) : 0;
                      return (
                        <button
                          key={s.id}
                          type="button"
                          aria-pressed={on}
                          title={on ? 'Show everyone' : `Highlight only ${s.label}`}
                          onClick={() => setFocusSpk(on ? null : s.id)}
                          className={cx(
                            'inline-flex items-center gap-1.5 rounded-full border py-0.5 pl-1.5 pr-2 text-[11.5px] font-medium transition-colors',
                            on ? 'border-transparent bg-ink text-canvas' : 'border-line/70 text-ink/80 hover:bg-sunk',
                            focus,
                          )}>
                          <Dot color={s.color} className="h-2 w-2" />
                          {s.label}
                          <span className={on ? 'text-canvas/70' : 'text-muted'}>{pct}%</span>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            )}

            {art.mediaUrl && mediaErr && view !== 'edit' && (
              <div className="mb-3 rounded-xl border border-line/70 bg-sunk/40 px-3 py-2 text-[12.5px] text-muted">
                Playback isn’t available for this file anymore. Timestamps still jump to the right place in the text.
              </div>
            )}

            {view === 'edit' ? (
              <div className="flex flex-col gap-3">
                <div className="flex items-center gap-2 rounded-xl border border-line/70 bg-sunk/40 px-3 py-2 text-[12.5px] text-muted">
                  <Pencil size={13} className="flex-none" />
                  <span className="min-w-0 flex-1">Edit the transcript. Keep the <code className="font-mono text-[11.5px] text-ink/80">[00:00 - 00:00]</code> stamps so playback stays in sync.</span>
                  {isEdited && (
                    <button type="button" onClick={onReset} className={cx('flex-none rounded-md px-1.5 py-0.5 font-semibold text-accent hover:bg-accent/10', focus)}>
                      Reset
                    </button>
                  )}
                </div>
                <textarea
                  value={editValue}
                  onChange={(e) => onEdit?.(e.target.value)}
                  spellCheck
                  aria-label="Transcript text"
                  className="rx-scroll min-h-[62vh] w-full resize-y rounded-xl border border-line/70 bg-canvas/40 p-4 font-mono text-[13px] leading-[1.75] text-ink outline-none transition-colors focus:border-accent/50"
                />
              </div>
            ) : running && !segments.length ? (
              <div className="pt-2"><SkeletonLines lines={8} /></div>
            ) : !segments.length ? (
              <div className="grid place-items-center py-16 text-center">
                <div className="mb-3 grid h-11 w-11 place-items-center rounded-xl bg-sunk text-muted"><Mic size={18} /></div>
                <p className="text-sm font-medium text-ink">No speech detected</p>
                <p className="mt-1 text-[13px] text-muted">The model didn’t return any words for this file.</p>
              </div>
            ) : (
              <>
                {parsed.preamble && <p className="mb-3 whitespace-pre-wrap text-[13.5px] text-muted">{parsed.preamble}</p>}
                <TranscriptBody
                  parsed={parsed}
                  paras={paras}
                  view={view}
                  activeIdx={activeIdx}
                  q={q}
                  hitStarts={hitStarts}
                  hitIdx={hitIdx}
                  onSeg={onSeg}
                  interactive={hasTimestamps}
                  focusSpk={focusSpk}
                  flash={flash}
                  long={long}
                />
              </>
            )}
          </div>
        </div>

        {playing && !follow && view !== 'edit' && (
          <button
            type="button"
            onClick={() => { setFollow(true); scrollToSeg(activeIdx); }}
            className={cx('rx-pop absolute bottom-4 left-1/2 inline-flex -translate-x-1/2 items-center gap-1.5 rounded-full border border-line/80 bg-surface px-3 py-1.5 text-[12.5px] font-medium text-ink shadow-[0_8px_24px_-8px_rgba(0,0,0,0.3)] hover:bg-sunk', focus)}>
            <Crosshair size={13} className="text-accent" />
            Back to playing line
          </button>
        )}
      </div>

      {/* Footer */}
      <footer className="flex flex-none items-center gap-3 border-t border-line/70 px-4 py-2 text-[11.5px] text-muted">
        <span className="min-w-0 truncate font-mono">{metaLine(art.model, art.tokens, art.took)}</span>
        {hasMedia && !narrow && <span className="ml-auto hidden flex-none lg:inline">Space play · J / L skip 10s · Ctrl+F find</span>}
        {onRetry && (
          <button type="button" onClick={onRetry} className={cx('flex-none inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 font-medium hover:bg-sunk hover:text-ink', !(hasMedia && !narrow) && 'ml-auto', focus)}>
            <RefreshCw size={12} /> Retry
          </button>
        )}
      </footer>
    </aside>
  );
}