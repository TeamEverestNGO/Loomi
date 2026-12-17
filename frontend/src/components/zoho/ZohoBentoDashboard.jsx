import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { countBy } from './ExtractionKit';

/**
 * ZohoBentoDashboard: AnalyticsBento-inspired 4-card dashboard for all Zoho Extractions.
 * SVG only, no chart library. Uses Loomi theme tokens (surface, ink, muted, line)
 * with gradient SVG strokes, masked area fills, Fourier radar, TileIcon treemap, and summary rows.
 */

const fmt = (n) => Math.round(n).toLocaleString('en-US');
const ease = (t) => 1 - Math.pow(1 - t, 3);
const FOCUS = 'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent';
const MONO = { fontVariantNumeric: 'tabular-nums', letterSpacing: '-0.04em' };
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function useReducedMotion() {
  const [r, setR] = useState(false);
  useEffect(() => {
    const m = window.matchMedia('(prefers-reduced-motion: reduce)');
    setR(m.matches);
    const on = () => setR(m.matches);
    m.addEventListener('change', on);
    return () => m.removeEventListener('change', on);
  }, []);
  return r;
}

function useSize() {
  const ref = useRef(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof ResizeObserver === 'undefined') return undefined;
    const ro = new ResizeObserver(([e]) => {
      const w = Math.round(e.contentRect.width);
      const h = Math.round(e.contentRect.height);
      setSize((p) => (p.w === w && p.h === h ? p : { w, h }));
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, size];
}

function smooth(P) {
  const n = P.length;
  if (n < 2) return '';
  const g = (i) => P[Math.max(0, Math.min(n - 1, i))];
  let d = `M${P[0][0]},${P[0][1]}`;
  for (let i = 0; i < n - 1; i++) {
    const p0 = g(i - 1), p1 = g(i), p2 = g(i + 1), p3 = g(i + 2), k = 0.18;
    d += `C${p1[0] + (p2[0] - p0[0]) * k},${p1[1] + (p2[1] - p0[1]) * k} ${p2[0] - (p3[0] - p1[0]) * k},${p2[1] - (p3[1] - p1[1]) * k} ${p2[0]},${p2[1]}`;
  }
  return d;
}

function CountUp({ value, prefix = '', suffix = '', duration = 1000 }) {
  const ref = useRef(null);
  const from = useRef(0);
  const reduce = useReducedMotion();
  useEffect(() => {
    const el = ref.current;
    if (!el) return undefined;
    if (reduce) { el.textContent = prefix + fmt(value) + suffix; from.current = value; return undefined; }
    const a = from.current, t0 = performance.now();
    let raf = 0;
    const f = (now) => {
      const t = Math.min(1, (now - t0) / duration), v = a + (value - a) * ease(t);
      el.textContent = prefix + fmt(v) + suffix;
      from.current = v;
      if (t < 1) raf = requestAnimationFrame(f);
    };
    raf = requestAnimationFrame(f);
    return () => cancelAnimationFrame(raf);
  }, [value, prefix, suffix, duration, reduce]);
  return <span ref={ref}>{prefix}0{suffix}</span>;
}

function buildDays(records, okStatuses, badStatuses, n = 14) {
  const key = (d) => `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const days = Array.from({ length: n }, (_, i) => {
    const d = new Date(today);
    d.setDate(today.getDate() - (n - 1 - i));
    return { key: key(d), label: d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }), total: 0, ok: 0, bad: 0 };
  });
  const index = new Map(days.map((x, i) => [x.key, i]));
  records.forEach((r) => {
    const t = new Date(r.updated_at || r.created_at);
    if (Number.isNaN(t.getTime())) return;
    const i = index.get(key(t));
    if (i === undefined) return;
    days[i].total += 1;
    const st = String(r.status || '').toLowerCase();
    if (okStatuses.includes(st)) days[i].ok += 1;
    else if (badStatuses.includes(st)) days[i].bad += 1;
  });
  return days;
}

function buildMonthlyRadar(records) {
  const counts = new Array(12).fill(0);
  records.forEach((r) => {
    const t = new Date(r.updated_at || r.created_at);
    if (!Number.isNaN(t.getTime())) counts[t.getMonth()] += 1;
  });
  return counts;
}

export const defaultToneOf = (label) => {
  const s = String(label || '').trim();
  if (/^Extracted |Approved|^done$|^completed$|^synced$|^yes$/i.test(s)) return 'ok';
  if (/Invalid|Rejected|^error$|^failed$|^no$/i.test(s)) return 'danger';
  if (/Review|^partial$|queued|running|extracting|pending/i.test(s)) return 'review';
  return 'neutral';
};

const TILE = {
  ok: { box: 'bg-ok text-white', dot: 'bg-ok', color: '#12b863', name: 'Verified' },
  danger: { box: 'bg-danger text-white', dot: 'bg-danger', color: '#ef4444', name: 'Failed / Rejected' },
  review: { box: 'bg-marker text-ink', dot: 'bg-marker', color: '#f59e0b', name: 'Needs review' },
  neutral: { box: 'bg-ink/15 text-ink', dot: 'bg-muted', color: '#94a3b8', name: 'Other' },
};

function Tooltip({ api }) {
  const [tip, setTip] = useState(null);
  const [pos, setPos] = useState({ l: 0, t: 0 });
  const box = useRef(null);
  useEffect(() => {
    api.current = { show: (x, y, t) => setTip({ ...t, x, y }), hide: () => setTip(null) };
    return () => { api.current = null; };
  }, [api]);
  useLayoutEffect(() => {
    if (!tip || !box.current) return;
    const r = box.current.getBoundingClientRect();
    let l = tip.x + 14, t = tip.y - r.height - 12;
    if (l + r.width > window.innerWidth - 8) l = tip.x - r.width - 14;
    if (t < 8) t = tip.y + 16;
    setPos({ l, t });
  }, [tip]);
  return (
    <div ref={box} role="tooltip" style={{ left: pos.l, top: pos.t }}
      className={`pointer-events-none fixed z-50 whitespace-nowrap rounded-xl border border-line bg-surface/95 px-2.5 py-2 text-xs text-ink shadow-lg backdrop-blur-md transition-opacity duration-150 ${tip ? 'opacity-100' : 'opacity-0'}`}>
      {tip && (
        <>
          <div className="mb-1 text-muted">{tip.title}</div>
          {tip.rows.map((r) => (
            <div key={r.label} className="flex items-center justify-between gap-4">
              <span className="inline-flex items-center gap-1.5 text-muted">
                {r.color
                  ? <i className="inline-block size-2 rounded-[2px]" style={{ background: r.color }} />
                  : r.dot && <i className={`inline-block size-2 rounded-[2px] ${r.dot}`} />}
                {r.label}
              </span>
              <b className="font-mono font-medium" style={MONO}>{r.value}</b>
            </div>
          ))}
        </>
      )}
    </div>
  );
}

const Arrow = ({ down }) => (
  <svg viewBox="0 0 12 12" className={`size-[11px] ${down ? 'rotate-180' : ''}`} aria-hidden="true">
    <path d="M6 10.5V1.5M2 5.5l4-4 4 4" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
);
const Delta = ({ delta, className = '' }) => {
  if (!delta) return null;
  return (
    <span className={`inline-flex items-center gap-[3px] font-semibold tracking-[-0.02em] ${delta.down ? 'text-danger' : 'text-emerald-600 dark:text-emerald-400'} ${className}`}>
      <Arrow down={delta.down} />{delta.text}
    </span>
  );
};

const Card = ({ className = '', children, ...rest }) => (
  <section className={`relative min-w-0 overflow-hidden rounded-[28px] border border-line bg-surface/90 p-5 shadow-sm backdrop-blur-sm sm:p-6 ${className}`} {...rest}>{children}</section>
);

function Segmented({ items, value, onChange, label }) {
  const refs = useRef([]);
  const [thumb, setThumb] = useState({ x: 0, w: 0 });
  useLayoutEffect(() => {
    const b = refs.current[value];
    if (b) setThumb({ x: b.offsetLeft, w: b.offsetWidth });
  }, [value, items]);
  return (
    <div role="tablist" aria-label={label} className="relative inline-grid h-[30px] auto-cols-fr grid-flow-col rounded-[10px] bg-ink/[0.06] p-[2px]">
      <div className="absolute bottom-[2px] top-[2px] rounded-[8px] bg-surface shadow-sm ring-1 ring-line transition-[transform,width] duration-300 [transition-timing-function:cubic-bezier(.2,.9,.25,1)] motion-reduce:transition-none"
        style={{ width: thumb.w, transform: `translateX(${thumb.x - 2}px)`, left: 2 }} />
      {items.map((it, i) => (
        <button key={it} ref={(el) => { refs.current[i] = el; }} role="tab" type="button" aria-selected={i === value} onClick={() => onChange(i)}
          className={`relative z-10 rounded-[8px] px-3 text-xs font-medium tracking-[-0.01em] transition-colors ${FOCUS} ${i === value ? 'text-ink' : 'text-muted'}`}>
          {it}
        </button>
      ))}
    </div>
  );
}

/* ---------------- A: volume line with mask ---------------- */

function VolumeChart({ days, tip }) {
  const [ref, { w: W, h: H }] = useSize();
  const reduce = useReducedMotion();
  const [drawn, setDrawn] = useState(false);
  const [hover, setHover] = useState(null);
  const id = useRef(`v${Math.random().toString(36).slice(2, 8)}`).current;
  useEffect(() => {
    if (!W) return undefined;
    const r = requestAnimationFrame(() => requestAnimationFrame(() => setDrawn(true)));
    return () => cancelAnimationFrame(r);
  }, [W]);

  const n = days.length;
  const vals = days.map((d) => d.total);
  const hi = Math.max(1, ...vals);
  const mx = hi <= 4 ? 4 : Math.ceil(hi / 4) * 4;
  const top = 28, bot = 20, left = 12, right = 42;
  const Y = (v) => top + (1 - v / mx) * (H - top - bot);
  const X = (i) => left + (i / (n - 1)) * (W - left - right);
  const P = vals.map((v, i) => [X(i), Y(v)]);
  const d = W ? smooth(P) : '';
  const last = P[n - 1];

  const move = (e) => {
    const r = e.currentTarget.ownerSVGElement.getBoundingClientRect();
    const i = Math.max(0, Math.min(n - 1, Math.round(((e.clientX - r.left - left) / (W - left - right)) * (n - 1))));
    setHover(i);
    tip.current?.show(r.left + P[i][0], r.top + P[i][1], {
      title: days[i].label,
      rows: [
        { label: 'Total', value: fmt(days[i].total), color: '#3BF08C' },
        { label: 'Completed', value: fmt(days[i].ok), color: '#12b863' },
        { label: 'Issues', value: fmt(days[i].bad), color: '#FF3DA5' },
      ],
    });
  };

  return (
    <div ref={ref} className="relative min-h-[155px] flex-1 self-stretch overflow-hidden rounded-[18px] border border-line bg-ink/[0.03]">
      <div className="pointer-events-none absolute left-3 top-2.5 text-[11px] tracking-[-0.01em] text-muted">Per day · last {n} days</div>
      {W > 0 && (
        <svg width={W} height={H} className="block" role="img" aria-label={`Extractions per day over the last ${n} days`}>
          <defs>
            <linearGradient id={`${id}l`} x1="0" x2="1" y1="0" y2="0">
              <stop offset="0" stopColor="#22D3EE" />
              <stop offset="1" stopColor="#12b863" />
            </linearGradient>
            <linearGradient id={`${id}a`} x1="0" x2="0" y1="0" y2="1">
              <stop offset="0" stopColor="#12b863" stopOpacity="0.22" />
              <stop offset="1" stopColor="#12b863" stopOpacity="0" />
            </linearGradient>
            <linearGradient id={`${id}m`} x1="0" x2="1" y1="0" y2="0">
              <stop offset="0" stopColor="#fff" stopOpacity="0.2" />
              <stop offset="1" stopColor="#fff" stopOpacity="1" />
            </linearGradient>
            <mask id={`${id}k`}><rect width={W} height={H} fill={`url(#${id}m)`} /></mask>
          </defs>
          {[1, 2, 3, 4].map((k) => (
            <g key={k}>
              <line x1={0} x2={W} y1={Y((mx * k) / 4)} y2={Y((mx * k) / 4)} className="stroke-line" strokeWidth={1} />
              <text x={W - 10} y={Y((mx * k) / 4) - 5} textAnchor="end" fontSize={10} className="fill-muted font-mono">{(mx * k) / 4}</text>
            </g>
          ))}
          <text x={left} y={H - 5} fontSize={10} className="fill-muted">{days[0].label}</text>
          <text x={W - right} y={H - 5} fontSize={10} textAnchor="end" className="fill-muted">{days[n - 1].label}</text>
          <path d={`${d}L${last[0]},${H - bot}L${P[0][0]},${H - bot}Z`} fill={`url(#${id}a)`} mask={`url(#${id}k)`}
            style={{ opacity: drawn || reduce ? 1 : 0, transition: reduce ? 'none' : 'opacity 1.2s ease .5s' }} />
          <path d={d} pathLength={1} fill="none" stroke={`url(#${id}l)`} strokeWidth={2.5} strokeLinecap="round"
            style={{ strokeDasharray: 1, strokeDashoffset: drawn || reduce ? 0 : 1, transition: reduce ? 'none' : 'stroke-dashoffset 1.4s cubic-bezier(.3,.8,.2,1) .2s' }} />
          <circle cx={last[0]} cy={last[1]} r={4.5} fill="#12b863" className="stroke-surface" strokeWidth={2} />
          {hover !== null && (
            <>
              <line x1={P[hover][0]} x2={P[hover][0]} y1={0} y2={H} className="stroke-muted/50" strokeWidth={1} />
              <circle cx={P[hover][0]} cy={P[hover][1]} r={4.5} fill="#12b863" className="stroke-surface" strokeWidth={2} />
            </>
          )}
          <rect width={W} height={H} fill="transparent" onPointerMove={move} onPointerLeave={() => { setHover(null); tip.current?.hide(); }} />
        </svg>
      )}
    </div>
  );
}

/* ---------------- B: breathing dual waves ---------------- */

function WaveChart({ days, tip }) {
  const [ref, { w: W, h: H }] = useSize();
  const reduce = useReducedMotion();
  const id = useRef(`w${Math.random().toString(36).slice(2, 8)}`).current;
  const upRef = useRef(null);
  const downRef = useRef(null);
  const [hover, setHover] = useState(null);

  const n = days.length;
  const pad = 18, mid = H / 2, amp = Math.max(0, H / 2 - 18);
  const max = Math.max(1, ...days.flatMap((d) => [d.ok, d.bad]));
  const X = (i) => pad + 6 + (i / (n - 1)) * (W - 2 * pad - 12);

  useEffect(() => {
    if (!W || !H) return undefined;
    let raf = 0;
    const t0 = performance.now();
    const frame = (now) => {
      const t = (now - t0) / 1000;
      const grow = reduce ? 1 : ease(Math.min(1, t / 1.2));
      const breatheUp = reduce ? 1 : 1 + Math.sin(t * 1.2) * 0.035;
      const breatheDn = reduce ? 1 : 1 + Math.sin(t * 1.2 + 0.9) * 0.035;
      const up = days.map((d, i) => [X(i), mid - 3 - (d.ok / max) * amp * grow * breatheUp]);
      const dn = days.map((d, i) => [X(i), mid + 3 + (d.bad / max) * amp * grow * breatheDn]);
      upRef.current?.setAttribute('d', smooth(up));
      downRef.current?.setAttribute('d', smooth(dn));
      if (!reduce) raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(raf);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [W, H, days, reduce, max]);

  const move = (e) => {
    const r = e.currentTarget.ownerSVGElement.getBoundingClientRect();
    const i = Math.max(0, Math.min(n - 1, Math.round(((e.clientX - r.left - pad - 6) / (W - 2 * pad - 12)) * (n - 1))));
    setHover(i);
    tip.current?.show(r.left + X(i), r.top + 12, {
      title: days[i].label,
      rows: [
        { label: 'Completed', value: fmt(days[i].ok), color: '#22D3EE' },
        { label: 'Issues', value: fmt(days[i].bad), color: '#FF3DA5' },
      ],
    });
  };

  return (
    <div ref={ref} className="relative min-h-[165px] flex-1 self-stretch overflow-hidden rounded-[18px] border border-line bg-ink/[0.03]">
      <div className="pointer-events-none absolute left-3 top-2 text-[11px] text-cyan-600 dark:text-cyan-400">Completed</div>
      <div className="pointer-events-none absolute bottom-2 left-3 text-[11px] text-pink-600 dark:text-pink-400">Issues</div>
      {W > 0 && (
        <svg width={W} height={H} className="block" role="img" aria-label="Completed and failed extractions per day">
          <defs>
            <linearGradient id={`${id}d`} x1="0" x2="1" y1="0" y2="0">
              <stop offset=".1" stopColor="#22D3EE" />
              <stop offset=".9" stopColor="#3c2cff" />
            </linearGradient>
            <linearGradient id={`${id}m`} x1="0" x2="1" y1="0" y2="0">
              <stop offset=".15" stopColor="#FFB800" />
              <stop offset=".85" stopColor="#FF3DA5" />
            </linearGradient>
          </defs>
          {Array.from({ length: 9 }, (_, i) => 10 + ((H - 20) * i) / 8).map((y) => (
            <g key={y} className="stroke-muted/40">
              <line x1={8} x2={14} y1={y} y2={y} strokeWidth={1} />
              <line x1={W - 14} x2={W - 8} y1={y} y2={y} strokeWidth={1} />
            </g>
          ))}
          <line x1={pad + 6} x2={W - pad - 6} y1={mid} y2={mid} className="stroke-line" strokeWidth={1} />
          <path ref={upRef} fill="none" stroke={`url(#${id}d)`} strokeWidth={2.5} strokeLinecap="round" />
          <path ref={downRef} fill="none" stroke={`url(#${id}m)`} strokeWidth={2.5} strokeLinecap="round" />
          {hover !== null && <line x1={X(hover)} x2={X(hover)} y1={4} y2={H - 4} className="stroke-muted/60" strokeWidth={1} />}
          <rect width={W} height={H} fill="transparent" onPointerMove={move} onPointerLeave={() => { setHover(null); tip.current?.hide(); }} />
        </svg>
      )}
    </div>
  );
}

/* ---------------- C: treemap ---------------- */

const TileIcon = () => (
  <svg viewBox="0 0 14 14" className="size-3.5 shrink-0" aria-hidden="true">
    <rect x="1" y="1" width="12" height="12" rx="4" fill="currentColor" opacity=".9" />
    <path d="M7 3.6l1 2.4 2.4 1-2.4 1L7 10.4 6 8 3.6 7 6 6z" fill="var(--tile-bg, #000)" />
  </svg>
);

function squarify(items, x, y, w, h) {
  const total = items.reduce((a, b) => a + b.v, 0) || 1;
  const scale = (w * h) / total;
  const out = [];
  let rest = items.map((i) => ({ ...i, a: i.v * scale }));
  const worst = (row, len) => {
    const s = row.reduce((a, b) => a + b.a, 0);
    const mx = Math.max(...row.map((r) => r.a));
    const mn = Math.min(...row.map((r) => r.a));
    return Math.max((len * len * mx) / (s * s), (s * s) / (len * len * mn));
  };
  while (rest.length) {
    const len = Math.min(w, h);
    const row = [rest[0]];
    let i = 1;
    while (i < rest.length && worst([...row, rest[i]], len) <= worst(row, len)) row.push(rest[i++]);
    rest = rest.slice(i);
    const s = row.reduce((a, b) => a + b.a, 0);
    if (w >= h) {
      const cw = s / h; let cy = y;
      for (const r of row) { const rh = r.a / cw; out.push({ ...r, x, y: cy, w: cw, h: rh }); cy += rh; }
      x += cw; w -= cw;
    } else {
      const rh = s / w; let cx = x;
      for (const r of row) { const rw = r.a / rh; out.push({ ...r, x: cx, y, w: rw, h: rh }); cx += rw; }
      y += rh; h -= rh;
    }
  }
  return out;
}

function Treemap({ items, label, tip }) {
  const [ref, { w: W, h: H }] = useSize();
  const [placed, setPlaced] = useState(false);
  useEffect(() => {
    if (!W) return undefined;
    const r = requestAnimationFrame(() => requestAnimationFrame(() => setPlaced(true)));
    return () => cancelAnimationFrame(r);
  }, [W]);
  const G = 6;
  const total = items.reduce((a, b) => a + b.v, 0) || 1;
  const rects = W && items.length ? squarify(items, 0, 0, W + G, H + G) : [];

  return (
    <div ref={ref} className="relative mt-1.5 h-[250px] sm:h-[290px]" role="img" aria-label={label}>
      {!items.length && <p className="absolute inset-0 grid place-items-center text-sm text-muted">No data yet</p>}
      {rects.map((r) => {
        const t = TILE[r.tone] || TILE.neutral;
        const w = r.w - G, h = r.h - G;
        const share = `${((r.v / total) * 100).toFixed(1).replace(/\.0$/, '')}%`;
        const chars = fmt(r.v).length;
        let fs = Math.min(30, (w - 24 - 58) / (chars * 0.62)), showPct = w >= 145 && h >= 56;
        if (fs < 16) { showPct = false; fs = Math.min(30, (w - 24) / (chars * 0.62)); }
        const tiny = fs < 12 || h < 54 || w < 60;
        const showName = h >= 76 && w >= 92;
        return (
          <div key={r.name}
            className={`absolute flex flex-col justify-between overflow-hidden rounded-[14px] p-3 transition-[left,top,width,height,filter] duration-700 [transition-timing-function:cubic-bezier(.2,.9,.25,1)] hover:brightness-110 motion-reduce:transition-none ${t.box}`}
            style={{
              left: placed ? r.x : W / 2, top: placed ? r.y : H / 2, width: placed ? w : 0, height: placed ? h : 0,
              '--tile-bg': t.color,
            }}
            onPointerMove={(e) => tip.current?.show(e.clientX, e.clientY, { title: `${label} · ${t.name}`, rows: [{ label: r.name, value: fmt(r.v), color: t.color }, { label: 'Share', value: share }] })}
            onPointerLeave={() => tip.current?.hide()}>
            <div className="flex items-center gap-1.5 text-[10.5px] font-semibold uppercase tracking-[0.04em]">
              <TileIcon />
              {showName && <span className="truncate">{r.name}</span>}
            </div>
            {!tiny && (
              <div className="flex items-end justify-between gap-1.5">
                <span className="font-mono font-medium leading-[.9]" style={{ ...MONO, fontSize: fs }}><CountUp value={r.v} duration={800} /></span>
                {showPct && <span className="rounded-md bg-black/80 px-[5px] py-[3px] font-mono text-[10px] font-medium text-white">{share}</span>}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

/* ---------------- D: Fourier radar ---------------- */

function Radar({ values, axis = MONTHS, color = '#12b863', tip }) {
  const [ref, { w }] = useSize();
  const reduce = useReducedMotion();
  const line = useRef(null);
  const cur = useRef(null);
  const [hover, setHover] = useState(null);
  const N = values.length, S = Math.min(w || 280, 320), R = S / 2 - 30, C = S / 2;
  const ang = (i) => -Math.PI / 2 + (i / N) * Math.PI * 2;

  const norm = (v) => { const lo = Math.min(...v), hi = Math.max(...v); return v.map((x) => 0.36 + ((x - lo) / (hi - lo || 1)) * 0.64); };
  const fit = (v) => {
    const K = Math.min(5, Math.floor(N / 2)), co = [];
    for (let k = 0; k <= K; k++) {
      let a = 0, b = 0;
      v.forEach((x, i) => { const th = (i / N) * Math.PI * 2; a += x * Math.cos(k * th); b += x * Math.sin(k * th); });
      co.push([(a * (k ? 2 : 1)) / N, (b * (k ? 2 : 1)) / N]);
    }
    return (th) => co.reduce((r, [a, b], k) => r + a * Math.cos(k * th) + b * Math.sin(k * th), 0);
  };
  const at = (f, th) => {
    const v = Math.max(0.05, f(th)), a = -Math.PI / 2 + th;
    return [C + Math.cos(a) * (R * 0.2 + v * R * 0.8), C + Math.sin(a) * (R * 0.2 + v * R * 0.8)];
  };
  const shape = (v) => { const f = fit(norm(v)); let d = ''; for (let j = 0; j <= 180; j++) { const p = at(f, (j / 180) * Math.PI * 2); d += (j ? 'L' : 'M') + p[0].toFixed(2) + ',' + p[1].toFixed(2); } return `${d}Z`; };
  const point = (v, i) => at(fit(norm(v)), (i / N) * Math.PI * 2);

  useEffect(() => {
    if (!S) return undefined;
    const from = cur.current ?? values.map(() => 0.5), to = values, t0 = performance.now();
    let raf = 0;
    const step = (now) => {
      const t = reduce ? 1 : ease(Math.min(1, (now - t0) / 900));
      cur.current = from.map((v, i) => v + (to[i] - v) * t);
      line.current?.setAttribute('d', shape(cur.current));
      if (t < 1) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [values, S, reduce]);

  const move = (e) => {
    const r = e.currentTarget.ownerSVGElement.getBoundingClientRect(), x = e.clientX - r.left - C, y = e.clientY - r.top - C;
    if (Math.hypot(x, y) < R * 0.2) { setHover(null); tip.current?.hide(); return; }
    let a = Math.atan2(y, x) + Math.PI / 2; if (a < 0) a += Math.PI * 2;
    const i = Math.round((a / (Math.PI * 2)) * N) % N, p = point(values, i);
    setHover(i);
    tip.current?.show(r.left + p[0], r.top + p[1], { title: axis[i], rows: [{ label: 'Extractions', value: fmt(values[i]), color }] });
  };
  const hp = hover !== null ? point(values, hover) : null;

  return (
    <div ref={ref} className="mx-auto mt-1.5 w-full max-w-[320px]" style={{ height: S || 260 }}>
      {S > 0 && (
        <svg width={S} height={S} className="mx-auto block" role="img" aria-label="Extractions by month">
          {[0.33, 0.66, 1].map((k) => <circle key={k} cx={C} cy={C} r={R * k} fill="none" className="stroke-line" strokeWidth={1} />)}
          {axis.map((m, i) => (
            <g key={m}>
              <line x1={C + Math.cos(ang(i)) * R * 0.2} y1={C + Math.sin(ang(i)) * R * 0.2} x2={C + Math.cos(ang(i)) * R} y2={C + Math.sin(ang(i)) * R} className="stroke-line" strokeWidth={1} />
              <text x={C + Math.cos(ang(i)) * (R + 16)} y={C + Math.sin(ang(i)) * (R + 16)} textAnchor="middle" dominantBaseline="central" fontSize={10.5} className="fill-muted font-mono">{m}</text>
            </g>
          ))}
          <path ref={line} fill={color} fillOpacity="0.1" stroke={color} strokeWidth={2.5} strokeLinejoin="round" />
          <circle cx={C} cy={C} r={R * 0.2} className="fill-surface stroke-line" strokeWidth={1} />
          <g transform={`translate(${C - 11} ${C - 11})`} fill="none" className="stroke-muted" strokeWidth={1.4} strokeLinejoin="round">
            <path d="M11 1.5l8.5 5v9L11 20.5l-8.5-5v-9z M11 1.5v19 M2.5 6.5L19.5 15.5 M19.5 6.5L2.5 15.5" />
          </g>
          {hp && <circle cx={hp[0]} cy={hp[1]} r={4.5} className="stroke-surface" strokeWidth={2} fill={color} />}
          <rect width={S} height={S} fill="transparent" onPointerMove={move} onPointerLeave={() => { setHover(null); tip.current?.hide(); }} />
        </svg>
      )}
    </div>
  );
}

/* ---------------- the bento ---------------- */

export default function ZohoBentoDashboard({
  records = [],
  totalCount = 0,
  successRate = 0,
  issuesCount = 0,
  totalLabel = 'Total extractions',
  subtitle = 'Triggered via Zoho',
  okStatuses = ['completed', 'done', 'synced'],
  badStatuses = ['error', 'partial', 'failed'],
  chips = [],
  treemapTitle = 'Status & verdicts',
  treemapTabs = [],
  groupTitle = 'Breakdown by',
  dims = [],
  onShowList,
}) {
  const tip = useRef(null);
  const [doc, setDoc] = useState(0);
  const [dim, setDim] = useState(0);
  const [shown, setShown] = useState(false);
  useEffect(() => {
    const r = requestAnimationFrame(() => setShown(true));
    return () => cancelAnimationFrame(r);
  }, []);

  const days = useMemo(() => buildDays(records, okStatuses, badStatuses), [records, okStatuses, badStatuses]);
  const half = Math.floor(days.length / 2);
  const recent = days.slice(half).reduce((a, d) => a + d.total, 0);
  const before = days.slice(0, half).reduce((a, d) => a + d.total, 0);
  const delta = before === 0
    ? (recent > 0 ? { text: `+${recent}`, down: false } : null)
    : recent === before ? null
      : { text: `${Math.abs(Math.round(((recent - before) / before) * 100))}%`, down: recent < before };

  const docStats = useMemo(() => (treemapTabs || []).map((t) => {
    const counts = new Map();
    records.forEach((r) => {
      const v = String(t.getValue(r) || 'Pending').trim() || 'Pending';
      counts.set(v, (counts.get(v) || 0) + 1);
    });
    const items = [...counts.entries()]
      .map(([name, v]) => ({ name, v, tone: (t.toneOf || defaultToneOf)(name) }))
      .sort((a, b) => b.v - a.v);
    const ok = items.filter((i) => i.tone === 'ok').reduce((a, b) => a + b.v, 0);
    return { ...t, items, ok, pct: records.length ? Math.round((ok / records.length) * 100) : 0 };
  }), [records, treemapTabs]);

  const activeDoc = docStats[doc] || docStats[0];

  const monthly = useMemo(() => buildMonthlyRadar(records), [records]);
  const peakMonthIdx = monthly.indexOf(Math.max(...monthly));
  const curMonthIdx = new Date().getMonth();

  const segItems = useMemo(() => ['Radar', ...dims.map((d) => d.label)], [dims]);
  const activeDim = dim > 0 ? dims[dim - 1] : null;
  const rows = useMemo(
    () => (activeDim ? countBy(records, activeDim.getValue).slice(0, 5) : []),
    [records, activeDim],
  );
  const maxRow = Math.max(1, ...rows.map((r) => r[1]));

  const enter = (i) =>
    `transition-[opacity,transform] duration-1000 [transition-timing-function:cubic-bezier(.2,.9,.25,1)] motion-reduce:transition-none ${shown ? 'translate-y-0 opacity-100' : 'translate-y-3.5 opacity-0'} ${['', 'delay-75', 'delay-150', 'delay-200'][i]}`;

  return (
    <div className="grid grid-cols-12 gap-4">
      {/* A: Total + Volume line */}
      <Card className={`col-span-12 flex flex-col lg:col-span-5 ${enter(0)}`} aria-label={totalLabel}>
        <div className="flex flex-1 flex-col gap-5 sm:flex-row">
          <div className="shrink-0">
            <div className="text-[13px] tracking-[-0.01em] text-muted">{totalLabel}</div>
            <div className="mt-2.5 font-mono text-[38px] font-medium leading-none text-ink sm:text-[44px]" style={MONO}>
              <CountUp value={totalCount || 0} />
              <Delta delta={delta} className="ml-2.5 align-[6px] font-sans text-sm" />
            </div>
            <div className="mt-2 text-[13px] tracking-[-0.01em] text-muted">
              {delta ? `vs the ${half} days before` : subtitle}
            </div>
          </div>
          <VolumeChart days={days} tip={tip} />
        </div>
      </Card>

      {/* B: Success rate + Breathing mirrored waves */}
      <Card className={`col-span-12 flex flex-col lg:col-span-7 ${enter(1)}`} aria-label="Success rate">
        <div className="flex flex-1 flex-col gap-5 sm:flex-row">
          <div className="shrink-0 sm:w-56">
            <div className="text-[13px] tracking-[-0.01em] text-muted">Success rate</div>
            <div className="mt-2.5 font-mono text-[38px] font-medium leading-none text-ink sm:text-[44px]" style={MONO}>
              <CountUp value={successRate || 0} suffix="%" />
            </div>
            <div className="mt-2 text-[13px] tracking-[-0.01em] text-muted">
              {issuesCount > 0 ? `${issuesCount} ${issuesCount === 1 ? 'record needs' : 'records need'} attention` : 'Everything extracted cleanly'}
            </div>
            <div className="mt-3.5 flex flex-wrap gap-1.5">
              {chips.map((c) => (
                <button key={c.key} type="button" onClick={() => onShowList?.(c.key)}
                  className={`inline-flex items-center gap-1.5 rounded-full border border-line px-2.5 py-1 text-xs text-muted transition-colors hover:bg-ink/5 hover:text-ink ${FOCUS}`}>
                  <i className={`size-2 rounded-full ${c.dot}`} />{c.label}
                  <b className="font-mono font-semibold text-ink" style={MONO}>{c.n}</b>
                </button>
              ))}
            </div>
          </div>
          <WaveChart days={days} tip={tip} />
        </div>
      </Card>

      {/* C: Treemap + summary table */}
      {docStats.length > 0 && (
        <Card className={`col-span-12 lg:col-span-7 ${enter(2)}`} aria-label={treemapTitle}>
          <div className="flex flex-col items-start justify-between gap-2 sm:flex-row sm:items-center">
            <h2 className="m-0 text-[17px] font-semibold tracking-[-0.02em] text-ink">{treemapTitle}</h2>
            <div className="flex flex-wrap gap-x-3.5 gap-y-1.5 text-xs tracking-[-0.01em] text-muted">
              {['ok', 'review', 'danger', 'neutral'].map((k) => (
                <span key={k} className="inline-flex items-center gap-1.5"><i className="size-2 rounded-[2px]" style={{ background: TILE[k].color }} />{TILE[k].name}</span>
              ))}
            </div>
          </div>
          <div className={`my-[18px] grid grid-cols-2 gap-1.5 sm:gap-3 ${docStats.length <= 2 ? 'sm:grid-cols-2' : docStats.length === 3 ? 'sm:grid-cols-3' : 'sm:grid-cols-4'}`}>
            {docStats.map((d, i) => (
              <button key={d.id} type="button" aria-pressed={i === doc} onClick={() => setDoc(i)}
                className={`-m-2.5 rounded-[14px] p-2.5 text-left transition-colors hover:bg-ink/5 ${FOCUS}`}>
                <div className="flex items-center gap-1.5 text-[13px] font-semibold tracking-[-0.01em] text-ink">
                  <i className={`size-1.5 rounded-full transition-colors ${i === doc ? 'bg-emerald-500 dark:bg-emerald-400' : 'bg-muted/60'}`} />{d.label}
                </div>
                <div className="mt-1.5 font-mono text-2xl font-medium leading-none text-ink sm:text-[28px]" style={MONO}>
                  <CountUp value={d.ok} /><span className="ml-1 text-sm text-muted">/ {records.length}</span>
                </div>
                <div className="mt-1.5 text-xs tracking-[-0.01em] text-muted">{d.pct}% verified</div>
              </button>
            ))}
          </div>
          {activeDoc && (
            <>
              <Treemap key={activeDoc.id} items={activeDoc.items} label={activeDoc.label} tip={tip} />
              {activeDoc.items.length > 0 && (
                <table className="mt-4 w-full border-collapse text-sm">
                  <thead>
                    <tr>
                      <th className="pb-2 text-left text-xs font-medium tracking-[-0.01em] text-muted">{activeDoc.label}</th>
                      <th className="pb-2 text-right text-xs font-medium tracking-[-0.01em] text-muted">Records</th>
                      <th className="pb-2 text-right text-xs font-medium tracking-[-0.01em] text-muted">Share</th>
                    </tr>
                  </thead>
                  <tbody>
                    {activeDoc.items.slice(0, 4).map((it) => (
                      <tr key={it.name} className="border-t border-line">
                        <td className="py-2.5 text-left tracking-[-0.01em] text-muted">{it.name}</td>
                        <td className="py-2.5 text-right font-mono text-ink" style={MONO}>{fmt(it.v)}</td>
                        <td className="py-2.5 text-right font-mono text-muted" style={MONO}>
                          {records.length ? `${Math.round((it.v / records.length) * 100)}%` : '0%'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </>
          )}
        </Card>
      )}

      {/* D: Seasonality Radar / Breakdown bars */}
      <Card className={`col-span-12 ${docStats.length > 0 ? 'lg:col-span-5' : ''} ${enter(3)}`} aria-label={groupTitle}>
        <div className="flex flex-col items-start justify-between gap-3 sm:flex-row sm:items-center">
          <h2 className="m-0 text-[17px] font-semibold tracking-[-0.02em] text-ink">{dim === 0 ? 'Monthly activity' : groupTitle}</h2>
          <Segmented label="View" items={segItems} value={dim} onChange={setDim} />
        </div>

        {dim === 0 ? (
          <>
            <Radar values={monthly} axis={MONTHS} tip={tip} />
            <div className="mt-2 grid grid-cols-2 gap-3">
              <div>
                <div className="text-[13px] tracking-[-0.01em] text-muted">Peak month</div>
                <div className="mt-1.5 font-mono text-[26px] font-medium leading-none text-ink sm:text-[30px]" style={MONO}>
                  <CountUp value={monthly[peakMonthIdx] || 0} />
                </div>
                <div className="mt-1.5 text-xs text-muted">{MONTHS[peakMonthIdx]}</div>
              </div>
              <div>
                <div className="text-[13px] tracking-[-0.01em] text-muted">This month</div>
                <div className="mt-1.5 font-mono text-[26px] font-medium leading-none text-ink sm:text-[30px]" style={MONO}>
                  <CountUp value={monthly[curMonthIdx] || 0} />
                </div>
                <div className="mt-1.5 text-xs text-muted">{MONTHS[curMonthIdx]}</div>
              </div>
            </div>
            <div className="mt-3.5">
              <div className="flex justify-between border-t border-line py-2.5 text-sm">
                <span className="tracking-[-0.01em] text-muted">14-day activity</span>
                <span className="font-mono text-ink" style={MONO}>{fmt(recent + before)}</span>
              </div>
              <div className="flex justify-between border-t border-line py-2.5 text-sm">
                <span className="tracking-[-0.01em] text-muted">All-time records</span>
                <span className="font-mono text-ink" style={MONO}>{fmt(totalCount || records.length)}</span>
              </div>
            </div>
          </>
        ) : (
          <>
            <ul className="mt-5 space-y-4">
              {rows.length === 0 && <li className="py-8 text-center text-sm text-muted">No data yet</li>}
              {rows.map(([name, count]) => (
                <li key={`${dim}-${name}`}>
                  <div className="mb-1.5 flex items-baseline justify-between gap-3 text-sm">
                    <span className="min-w-0 truncate font-medium text-ink">{name}</span>
                    <span className="font-mono text-ink" style={MONO}><CountUp value={count} duration={700} /></span>
                  </div>
                  <div className="h-2.5 overflow-hidden rounded-full bg-ink/10">
                    <div className="h-full rounded-full bg-gradient-to-r from-[#22D3EE] to-[#12b863] transition-[width] duration-700 [transition-timing-function:cubic-bezier(.2,.9,.25,1)] motion-reduce:transition-none"
                      style={{ width: shown ? `${(count / maxRow) * 100}%` : '0%' }} />
                  </div>
                </li>
              ))}
            </ul>
            <p className="mt-5 text-xs text-muted">Bars are scaled to the most common {activeDim?.label?.toLowerCase() || 'group'}.</p>
          </>
        )}
      </Card>

      <Tooltip api={tip} />
    </div>
  );
}
