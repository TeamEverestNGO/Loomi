import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  ChevronLeft,
  ChevronRight,
  Clock,
  Copy,
  Crown,
  Download,
  Eye,
  EyeOff,
  FileCheck,
  FileText,
  Loader2,
  Move,
  RotateCcw,
  RotateCw,
  Sparkles,
  Trophy,
  Wand2,
  Zap,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { parseCached } from '../../lib/parse';
import { markWords, scoreCached } from '../../lib/metrics';
import { download } from '../../lib/download';
import { copyToClipboard } from '../../lib/clipboard';

const pct = (x) => (Math.min(Math.max(0, x), 1) * 100).toFixed(1) + '%';
const accNum = (cer) => Math.max(0, 1 - Math.min(cer, 1));
const acc = (cer) => (accNum(cer) * 100).toFixed(1) + '%';

// Colour a metric by how good it is (lower error = better)
const tone = (v, good, ok) =>
  v < good ? 'text-ok bg-ok/15' : v < ok ? 'text-warning bg-warning/15' : 'text-danger bg-danger/15';
const barTone = (a) => (a >= 0.95 ? 'bg-ok' : a >= 0.85 ? 'bg-warning' : 'bg-danger');

function RankBadge({ rank }) {
  const first = rank === 1;
  return (
    <span
      className={`grid h-7 w-7 flex-none place-items-center rounded-full font-mono text-xs font-black ${
        first ? 'bg-accent text-accent-ink shadow-sm' : 'bg-sunk text-muted'
      }`}>
      {first ? <Crown size={14} /> : rank}
    </span>
  );
}

function Chip({ className = '', children, title }) {
  return (
    <span
      title={title}
      className={`inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 font-mono text-[11px] font-semibold ${className}`}>
      {children}
    </span>
  );
}

function IconBtn({ onClick, title, children, disabled }) {
  return (
    <button
      onClick={onClick}
      disabled={disabled}
      title={title}
      aria-label={title}
      className="grid h-8 w-8 place-items-center rounded-full border border-accent/20 bg-white/40 dark:bg-white/10 text-muted backdrop-blur-md transition-colors hover:border-accent hover:text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent disabled:cursor-not-allowed disabled:opacity-40">
      {children}
    </button>
  );
}

function Card({ title, icon, hint, actions, children }) {
  return (
    <section className="hv-glass-card !rounded-[22px]">
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-accent/15 px-5 py-3.5">
        <div className="min-w-0">
          <h3 className="flex items-center gap-2 text-sm font-bold text-ink">
            {icon}
            <span className="truncate">{title}</span>
          </h3>
          {hint && <p className="mt-0.5 text-xs text-muted">{hint}</p>}
        </div>
        {actions}
      </header>
      <div className="p-5">{children}</div>
    </section>
  );
}

export default function CompareView({ job, jobs, models, onReference, onSelectJob, notify }) {
  const [draft, setDraft] = useState(job?.reference || '');
  const [showScan, setShowScan] = useState(true);
  const [zoom, setZoom] = useState(1);
  const [rotation, setRotation] = useState(0);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [diffMode, setDiffMode] = useState(true);
  const drag = useRef(null);

  // Sync draft when the selected receipt changes
  useEffect(() => {
    setDraft(job?.reference || '');
    setPan({ x: 0, y: 0 });
    setZoom(1);
    setRotation(0);
  }, [job?.id, job?.reference]);

  // Debounced save of ground truth
  useEffect(() => {
    const t = setTimeout(() => {
      if (job && draft !== (job.reference || '')) onReference(job.id, draft);
    }, 300);
    return () => clearTimeout(t);
  }, [draft, job, onReference]);

  const modelMap = useMemo(() => {
    const m = {};
    (models || []).forEach((item) => {
      m[item.id] = item.label || item.id;
    });
    return m;
  }, [models]);
  const label = useCallback((id) => modelMap[id] || id, [modelMap]);

  const modelIds = useMemo(() => (job?.runs ? Object.keys(job.runs) : []), [job?.runs]);
  const ref = (draft || '').trim();
  const hasRef = ref.length > 0;

  const draftStats = useMemo(() => {
    if (!ref) return { words: 0, lines: 0, nums: 0 };
    return {
      words: ref.split(/\s+/).filter(Boolean).length,
      lines: ref.split('\n').filter(Boolean).length,
      nums: (ref.match(/\b\d+(?:[.,]\d+)?\b/g) || []).length,
    };
  }, [ref]);

  const rows = useMemo(() => {
    if (!job?.runs) return [];
    return modelIds.map((id) => {
      const run = job.runs[id] || { status: 'queued', text: '' };
      const plain = parseCached(run.text).plain || run.text || '';
      const s = hasRef && run.status === 'done' ? scoreCached(ref, plain) : null;
      const words = s ? markWords(ref, plain) : null;
      return { id, run, plain, s, words, bad: words ? words.filter((w) => w.bad).length : 0 };
    });
  }, [job?.runs, ref, hasRef, modelIds]);

  const ranked = useMemo(() => rows.filter((r) => r.s).sort((a, b) => a.s.cer - b.s.cer), [rows]);
  const best = ranked[0] || null;
  const bestId = best?.id ?? null;
  const rankOf = (id) => ranked.findIndex((r) => r.id === id) + 1;

  // Show ranked models first once scoring is available
  const orderedRows = useMemo(() => {
    if (!ranked.length) return rows;
    const rest = rows.filter((r) => !r.s);
    return [...ranked, ...rest];
  }, [rows, ranked]);

  // Aggregate leaderboard across every receipt that has ground truth
  const leaderboard = useMemo(() => {
    const agg = {};
    const wins = {};
    (jobs || []).forEach((j) => {
      const jRef = (j.reference || '').trim();
      if (!jRef) return;
      let bestModel = null;
      let bestCer = Infinity;
      Object.entries(j.runs || {}).forEach(([mId, r]) => {
        if (r.status !== 'done') return;
        const plain = parseCached(r.text).plain || r.text || '';
        const s = scoreCached(jRef, plain);
        if (s.cer < bestCer) {
          bestCer = s.cer;
          bestModel = mId;
        }
        const cur = (agg[mId] ||= { n: 0, cer: 0, wer: 0, hit: 0, tot: 0, time: 0 });
        cur.n++;
        cur.cer += s.cer;
        cur.wer += s.wer;
        cur.hit += s.numHit;
        cur.tot += s.numTotal;
        cur.time += +r.took || 0;
      });
      if (bestModel) wins[bestModel] = (wins[bestModel] || 0) + 1;
    });
    return Object.entries(agg)
      .map(([mId, c]) => ({
        id: mId,
        label: label(mId),
        n: c.n,
        cer: c.cer / c.n,
        wer: c.wer / c.n,
        hit: c.hit,
        tot: c.tot,
        time: c.time / c.n,
        wins: wins[mId] || 0,
        accuracy: Math.max(0, 1 - c.cer / c.n),
      }))
      .sort((a, b) => a.cer - b.cer);
  }, [jobs, label]);

  const scoredCount = useMemo(() => (jobs || []).filter((j) => (j.reference || '').trim()).length, [jobs]);
  const currentIndex = (jobs || []).findIndex((j) => j.id === job?.id);
  const prevJob = currentIndex > 0 ? jobs[currentIndex - 1] : null;
  const nextJob = currentIndex >= 0 && currentIndex < jobs.length - 1 ? jobs[currentIndex + 1] : null;

  // Keyboard: ← → switch receipt, +/- zoom, R rotate, 0 reset
  useEffect(() => {
    const onKey = (e) => {
      const t = e.target;
      if (t.tagName === 'TEXTAREA' || t.tagName === 'INPUT' || e.metaKey || e.ctrlKey) return;
      if (e.key === 'ArrowLeft' && prevJob) onSelectJob(prevJob.id);
      else if (e.key === 'ArrowRight' && nextJob) onSelectJob(nextJob.id);
      else if (e.key === '+' || e.key === '=') setZoom((z) => Math.min(4, +(z + 0.25).toFixed(2)));
      else if (e.key === '-') setZoom((z) => Math.max(0.5, +(z - 0.25).toFixed(2)));
      else if (e.key.toLowerCase() === 'r') setRotation((r) => (r + 90) % 360);
      else if (e.key === '0') resetView();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [prevJob, nextJob, onSelectJob]);

  const resetView = () => {
    setZoom(1);
    setRotation(0);
    setPan({ x: 0, y: 0 });
  };

  const onPointerDown = (e) => {
    drag.current = { x: e.clientX - pan.x, y: e.clientY - pan.y };
    e.currentTarget.setPointerCapture(e.pointerId);
  };
  const onPointerMove = (e) => {
    if (!drag.current) return;
    setPan({ x: e.clientX - drag.current.x, y: e.clientY - drag.current.y });
  };
  const onPointerUp = () => {
    drag.current = null;
  };
  const onWheel = (e) => {
    if (!e.ctrlKey && !e.metaKey) return;
    e.preventDefault();
    setZoom((z) => Math.min(4, Math.max(0.5, +(z + (e.deltaY < 0 ? 0.15 : -0.15)).toFixed(2))));
  };

  const copy = async (text, msg) => {
    const ok = await copyToClipboard(text);
    if (ok) notify?.(msg);
    else notify?.('Copy failed. Check clipboard permissions.', 'error');
  };

  const cleanDraftWhitespace = () => {
    if (!draft) return;
    const cleaned = draft
      .split('\n')
      .map((l) => l.trim())
      .filter((l, i, arr) => l || (i > 0 && arr[i - 1]))
      .join('\n');
    setDraft(cleaned);
    notify?.('Whitespace cleaned');
  };

  const exportLeaderboard = (format) => {
    if (!leaderboard.length) return;
    if (format === 'csv') {
      const rowsCsv = [
        ['Rank', 'Model', 'Files Scored', 'Receipts Won', 'Character Accuracy', 'CER', 'WER', 'Numbers Matched', 'Total Numbers', 'Avg Latency (s)'],
        ...leaderboard.map((r, i) => [
          i + 1,
          r.label,
          r.n,
          r.wins,
          (r.accuracy * 100).toFixed(2) + '%',
          (r.cer * 100).toFixed(2) + '%',
          (r.wer * 100).toFixed(2) + '%',
          r.hit,
          r.tot,
          r.time.toFixed(2),
        ]),
      ];
      const csv = rowsCsv.map((row) => row.map((c) => `"${c}"`).join(',')).join('\n');
      download('chandra-ocr-benchmark-leaderboard.csv', csv, 'text/csv');
      notify?.('Exported leaderboard as CSV');
    } else if (format === 'json') {
      download('chandra-ocr-benchmark-leaderboard.json', JSON.stringify(leaderboard, null, 2), 'application/json');
      notify?.('Exported leaderboard as JSON');
    } else {
      const lines = [
        '# OCR Model Benchmark Leaderboard',
        '',
        `Generated: ${new Date().toLocaleString()}`,
        `Receipts evaluated: ${leaderboard[0]?.n || 0}`,
        '',
        '| Rank | Model | Scored | Won | Accuracy | CER | WER | Numbers | Avg Speed |',
        '|---|---|---|---|---|---|---|---|---|',
        ...leaderboard.map(
          (r, i) =>
            `| ${i + 1} | **${r.label}** | ${r.n} | ${r.wins} | ${(r.accuracy * 100).toFixed(1)}% | ${(r.cer * 100).toFixed(1)}% | ${(r.wer * 100).toFixed(1)}% | ${r.hit}/${r.tot} (${r.tot > 0 ? Math.round((r.hit / r.tot) * 100) : 100}%) | ${r.time.toFixed(1)}s |`
        ),
      ];
      download('chandra-ocr-benchmark-leaderboard.md', lines.join('\n'), 'text/markdown');
      notify?.('Exported leaderboard as Markdown');
    }
  };

  const doneRuns = rows.filter((r) => r.run.status === 'done');
  const scanOpen = showScan && job?.url;

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-y-auto bg-canvas selection:bg-accent/25">
      {/* Sticky header: identity, receipt rail, navigation */}
      <div className="sticky top-0 z-20 border-b border-line bg-surface/85 backdrop-blur-md">
        <div className="mx-auto flex w-full max-w-7xl flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3 sm:px-6">
          <div className="flex min-w-0 flex-1 items-center gap-3">
            <div className="grid h-10 w-10 flex-none place-items-center rounded-xl bg-accent/15 text-accent">
              <Trophy size={20} />
            </div>
            <div className="min-w-0">
              <h2 className="truncate text-base font-extrabold text-ink">
                {job?.file?.name || 'Untitled document'}
              </h2>
              <p className="text-xs text-muted">
                {modelIds.length} models compared · {scoredCount} of {jobs.length} receipts have ground truth
              </p>
            </div>
          </div>

          {/* Receipt rail: one segment per receipt, filled when scored */}
          <div className="order-last flex w-full items-center gap-1 sm:order-none sm:w-auto sm:max-w-sm sm:flex-1" role="tablist" aria-label="Receipts">
            {jobs.map((j, i) => {
              const scored = (j.reference || '').trim();
              const active = j.id === job?.id;
              return (
                <button
                  key={j.id}
                  role="tab"
                  aria-selected={active}
                  onClick={() => onSelectJob(j.id)}
                  title={`${i + 1}. ${j.file?.name || 'Receipt'}${scored ? ' (scored)' : ''}`}
                  className={`h-2 min-w-[6px] flex-1 rounded-full transition-all ${
                    active ? 'h-3 bg-accent' : scored ? 'bg-ok/60 hover:bg-ok' : 'bg-line hover:bg-muted/50'
                  }`}
                />
              );
            })}
          </div>

          <div className="flex items-center gap-2">
            {job?.url && (
              <button
                onClick={() => setShowScan((s) => !s)}
                className={`inline-flex h-8 items-center gap-1.5 rounded-lg border px-3 text-xs font-semibold transition-colors ${
                  showScan ? 'border-accent bg-accent/10 text-accent' : 'border-line bg-surface text-ink hover:border-accent'
                }`}>
                {showScan ? <EyeOff size={14} /> : <Eye size={14} />}
                {showScan ? 'Hide scan' : 'Show scan'}
              </button>
            )}
            <div className="flex items-center gap-1">
              <IconBtn title="Previous receipt (←)" disabled={!prevJob} onClick={() => prevJob && onSelectJob(prevJob.id)}>
                <ChevronLeft size={15} />
              </IconBtn>
              <span className="w-14 text-center font-mono text-xs font-semibold text-muted">
                {currentIndex + 1} / {jobs.length}
              </span>
              <IconBtn title="Next receipt (→)" disabled={!nextJob} onClick={() => nextJob && onSelectJob(nextJob.id)}>
                <ChevronRight size={15} />
              </IconBtn>
            </div>
          </div>
        </div>
      </div>

      <div className="mx-auto w-full max-w-7xl p-4 sm:p-6">
        <div className={`grid items-start gap-6 ${scanOpen ? 'lg:grid-cols-12' : 'grid-cols-1'}`}>
          {/* Scan viewer: drag to pan, Ctrl+wheel to zoom */}
          {scanOpen && (
            <aside className="flex flex-col overflow-hidden rounded-2xl border border-line bg-surface shadow-sm lg:sticky lg:top-24 lg:col-span-5">
              <div className="flex items-center justify-between border-b border-line bg-sunk/60 px-3.5 py-2">
                <span className="flex items-center gap-1.5 text-xs font-bold text-ink">
                  <FileText size={14} className="text-accent" /> Receipt scan
                </span>
                <div className="flex items-center gap-1">
                  <IconBtn title="Zoom out (-)" onClick={() => setZoom((z) => Math.max(0.5, +(z - 0.25).toFixed(2)))}>
                    <ZoomOut size={14} />
                  </IconBtn>
                  <span className="w-11 text-center font-mono text-[11px] font-semibold text-muted">{Math.round(zoom * 100)}%</span>
                  <IconBtn title="Zoom in (+)" onClick={() => setZoom((z) => Math.min(4, +(z + 0.25).toFixed(2)))}>
                    <ZoomIn size={14} />
                  </IconBtn>
                  <IconBtn title="Rotate 90° (R)" onClick={() => setRotation((r) => (r + 90) % 360)}>
                    <RotateCw size={14} />
                  </IconBtn>
                  <IconBtn title="Reset view (0)" onClick={resetView}>
                    <RotateCcw size={14} />
                  </IconBtn>
                </div>
              </div>

              <div
                className="relative h-[60vh] min-h-[360px] cursor-grab touch-none overflow-hidden bg-sunk/50 active:cursor-grabbing"
                onPointerDown={onPointerDown}
                onPointerMove={onPointerMove}
                onPointerUp={onPointerUp}
                onPointerCancel={onPointerUp}
                onWheel={onWheel}>
                <div className="grid h-full w-full place-items-center p-4">
                  <img
                    src={job.url}
                    alt={job.file?.name || 'Receipt scan'}
                    draggable={false}
                    className="max-h-full max-w-full select-none rounded-lg border border-line bg-surface object-contain shadow-lg"
                    style={{
                      transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom}) rotate(${rotation}deg)`,
                      transition: drag.current ? 'none' : 'transform 150ms ease-out',
                    }}
                  />
                </div>
              </div>

              <div className="flex items-center justify-between border-t border-line px-3.5 py-2 text-[11px] text-muted">
                <span className="inline-flex items-center gap-1.5">
                  <Move size={12} /> Drag to pan. Ctrl + scroll to zoom.
                </span>
                <span className="hidden font-mono sm:inline">← → receipts</span>
              </div>
            </aside>
          )}

          <div className={`${scanOpen ? 'lg:col-span-7' : ''} min-w-0 space-y-6`}>
            {/* Ground truth */}
            <Card
              title="Ground truth"
              icon={<FileCheck size={17} className="text-ok" />}
              hint="Type or paste what this receipt says. Every model is scored against it."
              actions={
                hasRef && (
                  <div className="flex items-center gap-1.5">
                    <Chip className="bg-sunk text-muted">{draftStats.words} words</Chip>
                    <Chip className="bg-sunk text-muted">{draftStats.nums} numbers</Chip>
                    <Chip className="bg-sunk text-muted">{draftStats.lines} lines</Chip>
                  </div>
                )
              }>
              <textarea
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                rows={5}
                placeholder="Paste the exact receipt text, prices and totals here"
                className="w-full resize-y rounded-xl border border-line bg-sunk/40 p-3.5 font-mono text-xs leading-relaxed text-ink shadow-inner transition-colors placeholder:text-muted focus:border-accent focus:bg-surface focus:outline-none"
              />
              <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="mr-1 text-xs font-medium text-muted">Start from</span>
                  {doneRuns.map((r) => (
                    <button
                      key={r.id}
                      onClick={() => {
                        setDraft(r.plain);
                        notify?.(`Ground truth filled from ${label(r.id)}`);
                      }}
                      className="inline-flex items-center gap-1 rounded-lg border border-line bg-sunk px-2.5 py-1 text-[11px] font-semibold text-ink transition-colors hover:border-accent hover:bg-surface">
                      <Zap size={11} className="text-accent" />
                      {label(r.id)}
                    </button>
                  ))}
                  {doneRuns.length === 0 && <span className="text-xs italic text-muted">Waiting for a model to finish</span>}
                </div>
                {draft && (
                  <div className="flex items-center gap-3">
                    <button onClick={cleanDraftWhitespace} className="inline-flex items-center gap-1 text-xs text-muted transition-colors hover:text-ink" title="Trim lines and remove repeated blank lines">
                      <Wand2 size={12} /> Tidy whitespace
                    </button>
                    <button
                      onClick={() => {
                        setDraft('');
                        notify?.('Ground truth cleared');
                      }}
                      className="text-xs text-muted transition-colors hover:text-danger">
                      Clear
                    </button>
                  </div>
                )}
              </div>
            </Card>

            {/* Results for this receipt */}
            {hasRef && ranked.length > 0 ? (
              <Card
                title="Results for this receipt"
                icon={<Sparkles size={16} className="text-accent" />}
                hint="Ranked by character error rate (CER). Lower is better.">
                <ul className="space-y-3">
                  {ranked.map((r, i) => {
                    const a = accNum(r.s.cer);
                    const numAcc = r.s.numTotal > 0 ? Math.round((r.s.numHit / r.s.numTotal) * 100) : 100;
                    const winner = r.id === bestId;
                    return (
                      <li
                        key={r.id}
                        className={`rounded-xl border p-3.5 transition-colors ${
                          winner ? 'border-accent/50 bg-accent/5' : 'border-line bg-surface'
                        }`}>
                        <div className="flex flex-wrap items-center gap-3">
                          <RankBadge rank={i + 1} />
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-2">
                              <span className="truncate text-sm font-bold text-ink">{label(r.id)}</span>
                              {winner && <Chip className="bg-accent/20 text-accent">Best on this receipt</Chip>}
                            </div>
                          </div>
                          <span className="font-mono text-xl font-black text-ink">{acc(r.s.cer)}</span>
                        </div>

                        <div className="mt-3 h-2 overflow-hidden rounded-full bg-sunk" role="img" aria-label={`Accuracy ${acc(r.s.cer)}`}>
                          <div className={`h-full rounded-full ${barTone(a)} transition-all duration-500`} style={{ width: `${a * 100}%` }} />
                        </div>

                        <div className="mt-3 flex flex-wrap items-center gap-1.5">
                          <Chip className={tone(r.s.cer * 100, 5, 15)} title="Character error rate">CER {pct(r.s.cer)}</Chip>
                          <Chip className={tone(r.s.wer * 100, 10, 25)} title="Word error rate">WER {pct(r.s.wer)}</Chip>
                          <Chip className={numAcc >= 95 ? 'bg-ok/15 text-ok' : numAcc >= 80 ? 'bg-warning/15 text-warning' : 'bg-danger/15 text-danger'} title="Numbers found in the ground truth">
                            Numbers {r.s.numHit}/{r.s.numTotal}
                          </Chip>
                          <Chip className="bg-sunk text-muted">
                            <Clock size={11} /> {r.run.took}s
                          </Chip>
                          <Chip className="bg-sunk text-muted">{r.bad} wrong words</Chip>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              </Card>
            ) : (
              <div className="rounded-2xl border border-dashed border-line bg-sunk/30 px-6 py-8 text-center">
                <Sparkles size={22} className="mx-auto text-accent" />
                <p className="mt-2 text-sm font-semibold text-ink">Add ground truth to score the models</p>
                <p className="mx-auto mt-1 max-w-md text-xs text-muted">
                  Type what the receipt says, or pick <strong>Start from</strong> a model above and fix its mistakes. Scores for CER, WER and numbers appear right away.
                </p>
              </div>
            )}

            {/* Aggregate leaderboard */}
            {leaderboard.length > 0 && (
              <Card
                title="Leaderboard across all receipts"
                icon={<Trophy size={17} className="text-marker" />}
                hint={`Based on ${leaderboard[0]?.n || 0} receipt${leaderboard[0]?.n === 1 ? '' : 's'} with ground truth.`}
                actions={
                  <div className="flex items-center gap-1.5">
                    {[
                      ['csv', 'CSV', <Download key="d" size={12} />],
                      ['md', 'Markdown', <FileText key="f" size={12} />],
                      ['json', 'JSON', null],
                    ].map(([fmt, text, icon]) => (
                      <button
                        key={fmt}
                        onClick={() => exportLeaderboard(fmt)}
                        className="inline-flex h-7 items-center gap-1 rounded-lg border border-line bg-surface px-2.5 text-xs font-semibold text-ink transition-colors hover:border-accent">
                        {icon}
                        {text}
                      </button>
                    ))}
                  </div>
                }>
                <div className="overflow-x-auto rounded-xl border border-line">
                  <table className="w-full text-left text-xs">
                    <thead>
                      <tr className="border-b border-line bg-sunk/70 text-muted">
                        <th className="px-3.5 py-2.5 font-bold">Model</th>
                        <th className="px-3.5 py-2.5 font-bold">Accuracy</th>
                        <th className="px-3.5 py-2.5 font-bold">Wins</th>
                        <th className="px-3.5 py-2.5 font-bold">CER</th>
                        <th className="px-3.5 py-2.5 font-bold">WER</th>
                        <th className="px-3.5 py-2.5 font-bold">Numbers</th>
                        <th className="px-3.5 py-2.5 font-bold">Speed</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-line/60">
                      {leaderboard.map((r, i) => {
                        const leading = i === 0 && leaderboard.length > 1;
                        const numPct = r.tot > 0 ? Math.round((r.hit / r.tot) * 100) : 100;
                        return (
                          <tr key={r.id} className={leading ? 'bg-marker/5' : 'hover:bg-sunk/30'}>
                            <td className="px-3.5 py-3">
                              <div className="flex items-center gap-2.5">
                                <RankBadge rank={i + 1} />
                                <span className="font-bold text-ink">{r.label}</span>
                              </div>
                            </td>
                            <td className="min-w-[140px] px-3.5 py-3">
                              <div className="flex items-center gap-2">
                                <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-sunk">
                                  <div className={`h-full rounded-full ${barTone(r.accuracy)}`} style={{ width: `${r.accuracy * 100}%` }} />
                                </div>
                                <span className="w-12 text-right font-mono font-bold text-ink">{pct(r.accuracy)}</span>
                              </div>
                            </td>
                            <td className="px-3.5 py-3 font-mono">
                              <Chip className="bg-accent/15 text-accent">
                                {r.wins}/{r.n} ({Math.round((r.wins / r.n) * 100)}%)
                              </Chip>
                            </td>
                            <td className="px-3.5 py-3 font-mono text-ink">{pct(r.cer)}</td>
                            <td className="px-3.5 py-3 font-mono text-ink">{pct(r.wer)}</td>
                            <td className="px-3.5 py-3 font-mono text-ink">
                              {r.hit}/{r.tot} <span className="text-muted">({numPct}%)</span>
                            </td>
                            <td className="px-3.5 py-3 font-mono text-muted">{r.time.toFixed(1)}s</td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </Card>
            )}

            {/* Transcriptions */}
            <section className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-sm font-bold text-ink">Model transcriptions</h3>
                {hasRef && (
                  <div className="inline-flex rounded-lg border border-line bg-sunk/60 p-0.5 text-xs font-semibold">
                    {[
                      [true, 'Highlight errors'],
                      [false, 'Plain text'],
                    ].map(([val, text]) => (
                      <button
                        key={text}
                        onClick={() => setDiffMode(val)}
                        className={`rounded-md px-2.5 py-1 transition-colors ${
                          diffMode === val ? 'bg-surface text-ink shadow-sm' : 'text-muted hover:text-ink'
                        }`}>
                        {text}
                      </button>
                    ))}
                  </div>
                )}
              </div>

              <div className="grid gap-4" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))' }}>
                {orderedRows.map((r) => {
                  const isDone = r.run.status === 'done';
                  const isRunning = r.run.status === 'running';
                  const isError = r.run.status === 'error';
                  const isBest = r.id === bestId;
                  const rank = rankOf(r.id);

                  return (
                    <article
                      key={r.id}
                      className={`flex flex-col rounded-2xl border bg-surface ${
                        isBest ? 'border-accent shadow-md ring-1 ring-accent/30' : 'border-line shadow-sm'
                      }`}>
                      <header className="flex items-center justify-between gap-2 rounded-t-2xl border-b border-line bg-sunk/40 px-4 py-3">
                        <div className="flex min-w-0 items-center gap-2">
                          {rank > 0 && <RankBadge rank={rank} />}
                          <span className="truncate text-xs font-bold text-ink">{label(r.id)}</span>
                        </div>
                        <div className="flex items-center gap-2 font-mono text-xs">
                          {r.s && (
                            <Chip className={tone(r.s.cer * 100, 5, 15)}>{acc(r.s.cer)}</Chip>
                          )}
                          {isRunning && (
                            <span className="inline-flex items-center gap-1 text-accent">
                              <Loader2 size={12} className="animate-spin" /> {r.run.elapsed}s
                            </span>
                          )}
                          {isDone && (
                            <span className="inline-flex items-center gap-1 font-semibold text-ok">
                              <Check size={12} /> {r.run.took}s
                            </span>
                          )}
                          {isError && (
                            <span className="inline-flex items-center gap-1 text-danger">
                              <AlertTriangle size={12} /> Failed
                            </span>
                          )}
                          {isDone && (
                            <button
                              onClick={() => copy(r.plain, `${label(r.id)} text copied`)}
                              className="rounded p-1 text-muted transition-colors hover:text-ink"
                              title="Copy text"
                              aria-label="Copy text">
                              <Copy size={13} />
                            </button>
                          )}
                        </div>
                      </header>

                      <div className="max-h-[460px] min-h-[160px] flex-1 overflow-y-auto p-4 font-mono text-xs leading-relaxed">
                        {isRunning && (
                          <div className="flex h-36 flex-col items-center justify-center gap-2 text-muted">
                            <Loader2 size={24} className="animate-spin text-accent" />
                            <p>Reading the receipt…</p>
                          </div>
                        )}
                        {r.run.status === 'queued' && (
                          <div className="flex h-36 flex-col items-center justify-center gap-2 text-muted">
                            <Clock size={24} />
                            <p>Waiting in the queue</p>
                          </div>
                        )}
                        {isError && (
                          <div className="rounded-lg border border-danger/30 bg-danger/10 p-3 text-danger">
                            <p className="font-bold">This model failed to run</p>
                            <p className="mt-1">{r.run.error || 'The server returned an error.'}</p>
                          </div>
                        )}
                        {isDone &&
                          (r.words && diffMode ? (
                            <div className="whitespace-pre-wrap break-words">
                              {r.words.map((w, idx) => (
                                <span
                                  key={idx}
                                  className={
                                    w.bad
                                      ? 'mx-0.5 rounded bg-danger/20 px-1 font-bold text-danger underline decoration-danger decoration-wavy'
                                      : 'text-ink'
                                  }>
                                  {w.w}{' '}
                                </span>
                              ))}
                            </div>
                          ) : (
                            <pre className="whitespace-pre-wrap break-words text-ink">{r.plain}</pre>
                          ))}
                      </div>

                      {isDone && (
                        <footer className="flex items-center justify-between rounded-b-2xl border-t border-line/60 bg-sunk/30 px-3.5 py-2">
                          <button
                            onClick={() => {
                              setDraft(r.plain);
                              notify?.(`Using ${label(r.id)} as ground truth`);
                            }}
                            className="flex items-center gap-1 text-[11px] font-semibold text-accent hover:underline">
                            <Zap size={11} /> Use as ground truth
                          </button>
                          <span className="font-mono text-[10px] text-muted">
                            {r.s ? `${r.bad} wrong · ` : ''}
                            {r.plain.length} chars
                          </span>
                        </footer>
                      )}
                    </article>
                  );
                })}
              </div>
            </section>
          </div>
        </div>
      </div>
    </div>
  );
}