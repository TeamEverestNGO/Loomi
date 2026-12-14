import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowRight, BookOpen, Clipboard, Plus } from 'lucide-react';
import { SAMPLE_DOCUMENTS } from '../../lib/sampleDocs';

/**
 * Opening screen, in the spirit of the Sketch City hero, but built from the
 * same tokens, font, radii and button styles as Header: a two-line grotesque
 * headline that rises word by word, stats that count up, a serif blurb, and a
 * drawn skyline behind it. Here the skyline is made of receipts standing like
 * buildings, inked in left to right, with a little pointer parallax.
 * All motion stops under prefers-reduced-motion.
 */

const HEADLINE = ['Read every receipt.', 'Know which model wins.'];
const STATS = [
  { value: 3, label: 'models' },
  { value: 20, label: 'receipts per test' },
  { value: 2, label: 'error scores' },
];

/* ------------------------------ the drawing ------------------------------ */

const rng = (seed) => () => {
  seed |= 0;
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

const BASE = 540;
const BACK = [
  [20, 90, 260], [120, 110, 340], [250, 80, 220], [340, 120, 400],
  [470, 95, 300], [580, 130, 460], [720, 100, 340], [830, 120, 280],
];
const FRONT = [
  { x: 60, w: 100, h: 230, r: -1.2 },
  { x: 175, w: 120, h: 310, r: 0.8 },
  { x: 310, w: 105, h: 250, r: -0.6 },
  { x: 430, w: 135, h: 380, r: 1 },
  { x: 580, w: 110, h: 290, r: -1.4 },
  { x: 705, w: 140, h: 430, r: 0.7 },
  { x: 860, w: 100, h: 300, r: -0.8 },
];

const tornTop = (x, top, w) => {
  const n = Math.max(4, Math.floor(w / 10));
  const step = w / n;
  let d = `M${x} ${BASE}L${x} ${top}`;
  for (let i = 1; i <= n; i++) d += `L${(x + i * step).toFixed(1)} ${top + (i % 2 ? 7 : 0)}`;
  return d + `L${x + w} ${BASE}Z`;
};

const BackLayer = () => (
  <svg viewBox="0 0 1000 560" width="100%" aria-hidden="true">
    {BACK.map(([x, w, h], i) => (
      <path key={i} d={tornTop(x, BASE - h, w)} style={{ fill: 'rgb(var(--accent) / 0.10)' }} />
    ))}
  </svg>
);

const FrontLayer = () => {
  const receipts = useMemo(
    () =>
      FRONT.map((b, i) => {
        const rand = rng(i * 97 + 13);
        const top = BASE - b.h;
        const rows = Math.floor((b.h - 70) / 15);
        const lines = Array.from({ length: rows }, (_, k) => ({
          y: top + 28 + k * 15,
          w: (b.w - 26) * (0.45 + rand() * 0.55),
          gap: k % 5 === 4,
        }));
        return { ...b, top, lines, hi: i === 3 || i === 5 ? Math.max(1, rows - 3) : -1 };
      }),
    []
  );
  const ink = { stroke: 'rgb(var(--ink) / 0.85)', strokeWidth: 1.6, strokeLinejoin: 'round', strokeLinecap: 'round' };
  return (
    <svg viewBox="0 0 1000 560" width="100%" aria-hidden="true">
      {receipts.map((b, i) => (
        <g key={i} transform={`rotate(${b.r} ${b.x + b.w / 2} ${BASE})`}>
          <path d={tornTop(b.x, b.top, b.w)} style={{ ...ink, fill: 'rgb(var(--surface))' }} />
          {b.hi >= 0 && (
            <rect
              x={b.x + 8}
              y={b.lines[b.hi].y - 8}
              width={b.w - 16}
              height={13}
              rx={2}
              style={{ fill: 'rgb(var(--marker) / 0.55)' }}
            />
          )}
          {b.lines.map((l, k) =>
            l.gap ? null : (
              <path
                key={k}
                d={`M${b.x + 13} ${l.y}h${l.w.toFixed(1)}`}
                style={{ ...ink, strokeWidth: k === b.hi ? 2.4 : 1.3, opacity: k === b.hi ? 1 : 0.55 }}
              />
            )
          )}
        </g>
      ))}
      <path d="M0 540H1000" style={{ ...ink, strokeWidth: 1.4, opacity: 0.6 }} />
    </svg>
  );
};

/* -------------------------------- styles -------------------------------- */

const css = `
.oh-root{position:relative;flex:1;min-height:0;overflow-y:auto;overflow-x:hidden;background:rgb(var(--canvas));color:rgb(var(--ink));isolation:isolate}
.oh-wrap{position:relative;min-height:100%;display:flex;flex-direction:column}
.oh-stage{position:absolute;right:-3%;bottom:0;width:min(66%,1020px);z-index:0;pointer-events:none;
  -webkit-mask-image:linear-gradient(to right,transparent 0,#000 12%);mask-image:linear-gradient(to right,transparent 0,#000 12%)}
.oh-layer{position:absolute;inset:0;will-change:transform}
.oh-layer.oh-front{position:relative}
.oh-layer svg{display:block;overflow:visible}
.oh-layer>svg,.oh-layer{-webkit-mask-image:linear-gradient(to right,#000 40%,transparent 60%);mask-image:linear-gradient(to right,#000 40%,transparent 60%);-webkit-mask-size:260% 100%;mask-size:260% 100%;-webkit-mask-repeat:no-repeat;mask-repeat:no-repeat}
.oh-back{animation:oh-ink 1.7s cubic-bezier(.45,.05,.25,1) .85s both}
.oh-front{animation:oh-ink 1.7s cubic-bezier(.45,.05,.25,1) .1s both}
@keyframes oh-ink{from{-webkit-mask-position:100% 0;mask-position:100% 0}to{-webkit-mask-position:0 0;mask-position:0 0}}
.oh-copy{position:relative;z-index:1;padding:clamp(36px,9vh,110px) max(24px,6%) 56px;max-width:46rem}
.oh-h1{margin:0;font-family:inherit;font-weight:700;font-size:clamp(38px,5.8vw,84px);line-height:1;letter-spacing:-.035em}
.oh-line{display:block;overflow:hidden;padding:0 .08em .24em;margin:0 -.08em -.24em}
.oh-word{display:inline-block;white-space:pre;animation:oh-rise .9s cubic-bezier(.2,.75,.15,1) both}
@keyframes oh-rise{from{transform:translateY(135%)}to{transform:translateY(0)}}
.oh-fade{animation:oh-up .9s cubic-bezier(.2,.75,.15,1) both}
@keyframes oh-up{from{opacity:0;transform:translateY(14px)}to{opacity:1;transform:none}}
.oh-stats,.oh-blurb{margin:0;font-family:inherit;font-size:clamp(16px,1.4vw,19px);line-height:1.6;max-width:30em}
.oh-stats{margin-top:clamp(20px,3.6vh,34px)}
.oh-blurb{margin-top:6px;color:rgb(var(--muted))}
.oh-num{font-weight:700;display:inline-grid;font-variant-numeric:tabular-nums lining-nums;color:var(--oh-accent)}
.oh-num>span{grid-area:1/1}
.oh-ghost{visibility:hidden}
.oh-cta{display:flex;flex-wrap:wrap;align-items:center;gap:14px;margin-top:clamp(24px,4vh,40px)}
.oh-primary{display:inline-flex;align-items:center;gap:8px;height:42px;padding:0 18px;border-radius:8px;background:var(--oh-accent);color:rgb(var(--accent-ink));font-family:inherit;font-weight:600;font-size:14px;border:0;cursor:pointer;box-shadow:0 1px 2px rgb(0 0 0 / .12);transition:filter .15s,box-shadow .15s,transform .1s}
.oh-primary:hover{filter:brightness(.93);box-shadow:0 0 0 4px rgb(var(--accent) / .12),0 8px 28px -8px rgb(var(--accent) / .45)}
.oh-primary:active{transform:scale(.97)}
.oh-ghost-btn{display:inline-flex;align-items:center;gap:8px;height:42px;padding:0 16px;border-radius:8px;border:1px solid rgb(var(--line));background:rgb(var(--surface));color:rgb(var(--ink));font-family:inherit;font-weight:600;font-size:14px;cursor:pointer;transition:border-color .15s}
.oh-ghost-btn:hover{border-color:var(--oh-accent)}
.oh-hint{display:inline-flex;align-items:center;gap:7px;margin-top:16px;font-size:13px;color:rgb(var(--muted))}
.oh-samples{margin-top:clamp(28px,5vh,52px);display:flex;flex-wrap:wrap;gap:10px}
.oh-sample{display:flex;align-items:center;gap:12px;padding:8px 14px 8px 8px;border-radius:12px;border:1px solid rgb(var(--line));background:rgb(var(--surface));text-align:left;cursor:pointer;transition:border-color .2s,transform .2s cubic-bezier(.2,.7,.2,1)}
.oh-sample:hover{border-color:var(--oh-accent);transform:translateY(-1px)}
.oh-sample img{width:44px;height:44px;object-fit:cover;border-radius:8px;border:1px solid rgb(var(--line));background:rgb(var(--sunk))}
.oh-sample b{display:block;font-family:inherit;font-size:13px;font-weight:600}
.oh-sample span{display:block;font-size:12px;color:rgb(var(--muted))}
.oh-root button:focus-visible{outline:2px solid var(--oh-accent);outline-offset:3px}
@media (max-width:899px){
  .oh-stage{width:125%;right:-12%;opacity:.55}
  .oh-copy{padding-bottom:clamp(180px,38vw,320px)}
}
@media (prefers-reduced-motion:reduce){
  .oh-word,.oh-fade,.oh-layer,.oh-layer>svg{animation:none!important;-webkit-mask-image:none!important;mask-image:none!important}
  .oh-primary,.oh-sample,.oh-ghost-btn{transition:none}
}
`;

const reduced = () =>
  typeof window !== 'undefined' && !!window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

const easeOut = (t) => 1 - Math.pow(1 - Math.min(Math.max(t, 0), 1), 3);

export default function EmptyState({
  onPick,
  onAddSample,
  onOpenFairTest,
  accent = 'rgb(var(--accent))',
  fontHref = null,
}) {
  const rootRef = useRef(null);
  const backRef = useRef(null);
  const frontRef = useRef(null);
  const [counts, setCounts] = useState(() => STATS.map((s) => (reduced() ? s.value : 0)));

  // Stats count up once, after the headline has risen
  useEffect(() => {
    if (reduced()) return;
    let raf = 0;
    const t0 = performance.now() + 700;
    const tick = (now) => {
      const t = (now - t0) / 1500;
      setCounts(STATS.map((s) => Math.round(s.value * easeOut(t))));
      if (t < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, []);

  // Pointer parallax: the pale skyline moves more than the inked receipts
  useEffect(() => {
    const root = rootRef.current;
    if (!root || reduced()) return;
    const target = { x: 0, y: 0 };
    const cur = { x: 0, y: 0 };
    let raf = 0;
    const frame = () => {
      cur.x += (target.x - cur.x) * 0.08;
      cur.y += (target.y - cur.y) * 0.08;
      if (backRef.current) backRef.current.style.transform = `translate3d(${(-cur.x * 14).toFixed(2)}px,${(-cur.y * 5).toFixed(2)}px,0)`;
      if (frontRef.current) frontRef.current.style.transform = `translate3d(${(-cur.x * 5).toFixed(2)}px,${(-cur.y * 3).toFixed(2)}px,0)`;
      const settled = Math.abs(target.x - cur.x) < 0.002 && Math.abs(target.y - cur.y) < 0.002;
      raf = settled ? 0 : requestAnimationFrame(frame);
    };
    const wake = () => {
      if (!raf) raf = requestAnimationFrame(frame);
    };
    const onMove = (e) => {
      if (e.pointerType !== 'mouse') return;
      const r = root.getBoundingClientRect();
      target.x = Math.max(-1, Math.min(1, ((e.clientX - r.left) / r.width - 0.5) * 2));
      target.y = Math.max(-1, Math.min(1, ((e.clientY - r.top) / r.height - 0.5) * 2));
      wake();
    };
    const onLeave = () => {
      target.x = 0;
      target.y = 0;
      wake();
    };
    root.addEventListener('pointermove', onMove);
    root.addEventListener('pointerleave', onLeave);
    return () => {
      cancelAnimationFrame(raf);
      root.removeEventListener('pointermove', onMove);
      root.removeEventListener('pointerleave', onLeave);
    };
  }, []);

  let wi = 0;
  const lines = HEADLINE.map((l) => l.split(/(?<= )/));
  const total = lines.reduce((n, l) => n + l.length, 0);
  const after = 0.12 + total * 0.07;

  return (
    <div ref={rootRef} className="oh-root" style={{ '--oh-accent': accent }}>
      {fontHref && <link rel="stylesheet" href={fontHref} />}
      <style>{css}</style>

      <div className="oh-wrap">
        <div className="oh-stage" aria-hidden="true">
          <div ref={backRef} className="oh-layer oh-back">
            <BackLayer />
          </div>
          <div ref={frontRef} className="oh-layer oh-front">
            <FrontLayer />
          </div>
        </div>

        <div className="oh-copy">
          <h2 className="oh-h1" aria-label={HEADLINE.join(' ')}>
            {lines.map((line, li) => (
              <span key={li} className="oh-line" aria-hidden="true">
                {line.map((w) => {
                  const d = 0.12 + wi++ * 0.07;
                  return (
                    <span key={w + d} className="oh-word" style={{ animationDelay: `${d.toFixed(2)}s` }}>
                      {w}
                    </span>
                  );
                })}
              </span>
            ))}
          </h2>

          <p className="oh-stats oh-fade" style={{ animationDelay: `${after.toFixed(2)}s` }}>
            {STATS.map((s, i) => (
              <Fragment key={s.label}>
                <span className="oh-num">
                  <span className="oh-ghost" aria-hidden="true">{s.value}</span>
                  <span style={{ justifySelf: 'start' }}>{counts[i]}</span>
                </span>{' '}
                {s.label}
                {i < STATS.length - 1 ? ', ' : '.'}
              </Fragment>
            ))}
          </p>
          <p className="oh-blurb oh-fade" style={{ animationDelay: `${(after + 0.1).toFixed(2)}s` }}>
            Upload printed or handwritten receipts, add the correct text once, and see how Chandra 2, dots.mocr and
            Qwen3-VL score on letters, words and numbers.
          </p>

          <div className="oh-cta oh-fade" style={{ animationDelay: `${(after + 0.2).toFixed(2)}s` }}>
            <button type="button" className="oh-primary" onClick={onPick}>
              <Plus size={16} />
              Add receipts
              <kbd style={{ marginLeft: 4, padding: '0 6px', borderRadius: 4, background: 'rgb(var(--accent-ink) / .2)', fontFamily: 'ui-monospace,monospace', fontSize: 10 }}>⌘O</kbd>
            </button>
            <button type="button" className="oh-ghost-btn" onClick={onOpenFairTest}>
              <BookOpen size={14} style={{ color: 'rgb(var(--accent))' }} />
              Fair test guide
            </button>
          </div>

          <p className="oh-hint oh-fade" style={{ animationDelay: `${(after + 0.3).toFixed(2)}s` }}>
            <Clipboard size={13} />
            Drop files anywhere, or paste a screenshot with Ctrl/⌘ V. PNG, JPG, WEBP or PDF.
          </p>

          {SAMPLE_DOCUMENTS.length > 0 && (
            <div className="oh-samples oh-fade" style={{ animationDelay: `${(after + 0.4).toFixed(2)}s` }}>
              {SAMPLE_DOCUMENTS.map((s) => (
                <button key={s.id} type="button" className="oh-sample" onClick={() => onAddSample(s)}>
                  <img src={s.url} alt="" />
                  <span>
                    <b>{s.title}</b>
                    <span>Sample with correct text</span>
                  </span>
                  <ArrowRight size={15} style={{ marginLeft: 4, color: 'rgb(var(--muted))' }} />
                </button>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}