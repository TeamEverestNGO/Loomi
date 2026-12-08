/** Canvas rendering & particle physics engine for GlyphMoundVoiceInput. */

export const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
export const smooth = (v) => {
  const x = clamp01(v);
  return x * x * (3 - 2 * x);
};
const hn = (a, b, c) => {
  const s = Math.sin(a * 12.9898 + b * 78.233 + c * 37.719) * 43758.5453;
  return s - Math.floor(s);
};

const TIER_FAINT = ".,:;~-=+'";
const TIER_LOW = '()/|1?ijltfrxvnuczj';
const TIER_MID = 'JUYXCLQ0Zmwqpdbkhao';
const TIER_HIGH = '*#%&8$BMW@';

function pickChar(v) {
  const tier = v < 0.12 ? TIER_FAINT : v < 0.38 ? TIER_LOW : v < 0.62 ? TIER_MID : TIER_HIGH;
  return tier[(Math.random() * tier.length) | 0];
}

export const pickAudioMime = () => {
  if (typeof MediaRecorder === 'undefined') return '';
  return ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4'].find((m) => MediaRecorder.isTypeSupported?.(m)) || '';
};

export const formatClock = (secs) => {
  const s = Math.max(0, Math.floor(Number(secs) || 0));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};

const moundCentre = (w, t) => w * (0.52 + 0.035 * Math.sin(t * 0.9) + 0.02 * Math.sin(t * 2.3 + 1));

function moundHeightAt(x, w, t, still, level) {
  const c = still ? w * 0.52 : moundCentre(w, t);
  const dx = Math.abs(x - c) / (w * 0.33);
  const tri = dx < 1 ? (1 - dx) ** 1.15 : 0;
  const gau = Math.exp(-(((x - c) / (w * 0.15)) ** 2));
  const so = still ? w * 0.08 : w * 0.1 * Math.sin(t * 1.3 + 1);
  const sec = 0.3 * Math.exp(-(((x - c - so) / (w * 0.06)) ** 2));
  const so2 = still ? -w * 0.12 : -w * 0.14 * Math.sin(t * 0.7 + 2);
  const third = still ? 0 : 0.22 * Math.max(0, Math.sin(t * 1.9)) * Math.exp(-(((x - c - so2) / (w * 0.05)) ** 2));
  const syntheticLoud = still
    ? 1
    : 0.55 + 0.28 * (0.5 + 0.5 * Math.sin(t * 8.3)) * (0.5 + 0.5 * Math.sin(t * 2.9 + 1)) + 0.08 * Math.sin(t * 11.3 + x * 0.035);
  const voiceBoost = level > 0.02 ? 0.5 + 0.95 * level : syntheticLoud;
  return ((0.6 * tri + 0.4 * gau + sec + third) / 1.05) * voiceBoost;
}

function drawGlyphMound(ctx, e, { w, base, env, t, still, col }) {
  const cw = 5.0;
  const rh = 7.6;
  const cols = Math.floor((w - 8) / cw);
  const x0 = (w - cols * cw) / 2;
  const rows = 12;
  if (e.chars.length !== cols * rows) e.chars = new Array(cols * rows).fill('');
  ctx.font = '500 7.8px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const c = still ? w * 0.52 : moundCentre(w, t);
  for (let ci = 0; ci < cols; ci++) {
    const x = x0 + (ci + 0.5) * cw;
    const hp = env * 62 * moundHeightAt(x, w, t, still, e.voiceLevel);
    const floor = env * Math.exp(-(((x - c) / (w * 0.33)) ** 8));
    for (let r = 0; r < rows; r++) {
      const yc = r * rh + rh / 2;
      const d = hp - yc;
      let lv = d > 0 ? clamp01(d / (30 * Math.max(0.45, env)) + 0.3) : -1;
      if (r === 0 && floor > 0.2) lv = Math.max(lv, 0.18 + 0.3 * floor);
      let alpha;
      if (lv < 0) {
        if (d < -14 || still || Math.abs(x - c) > w * 0.34) continue;
        const idx = ci * rows + r;
        const seed = Math.sin(idx * 12.9898 + Math.floor(t * 9) * 78.233) * 43758.5453;
        if (seed - Math.floor(seed) > 0.1 * env) continue;
        lv = 0.05;
        alpha = 0.32 * env;
      } else {
        const n = still ? 0.7 : hn(ci, r, Math.floor(t * 12));
        if (r > 0 && n < 0.1 * (1 - lv)) continue;
        lv = clamp01(lv * (0.75 + 0.4 * n));
        alpha = (0.22 + 0.78 * lv) * Math.min(1, env * 3);
      }
      const idx = ci * rows + r;
      if (!e.chars[idx] || (!still && Math.random() < 0.32)) e.chars[idx] = pickChar(lv);
      ctx.fillStyle = `rgba(${col},${alpha.toFixed(3)})`;
      ctx.fillText(e.chars[idx], x, base - yc + 2);
    }
  }
}

function drawDotsMound(ctx, e, { w, base, env, t, still, col }) {
  const pitch = 4.8;
  const cols = Math.floor((w - 8) / pitch);
  const x0 = (w - cols * pitch) / 2;
  const rows = 18;
  const c = still ? w * 0.52 : moundCentre(w, t);
  for (let ci = 0; ci < cols; ci++) {
    const x = x0 + (ci + 0.5) * pitch;
    const hp = env * 62 * moundHeightAt(x, w, t, still, e.voiceLevel);
    const floor = env * Math.exp(-(((x - c) / (w * 0.33)) ** 8));
    for (let r = 0; r < rows; r++) {
      const yc = r * pitch + pitch / 2;
      const d = hp - yc;
      let lv = d > 0 ? clamp01(d / (30 * Math.max(0.45, env)) + 0.12) : -1;
      if (r === 0 && floor > 0.2) lv = Math.max(lv, 0.1 + 0.35 * floor * (0.6 + 0.4 * Math.sin(ci * 1.7 + t * 6)));
      let rad;
      let alpha;
      if (lv < 0) {
        if (d < -10 || still || Math.abs(x - c) > w * 0.34) continue;
        const seed = Math.sin((ci * rows + r) * 12.9898 + Math.floor(t * 9) * 78.233) * 43758.5453;
        if (seed - Math.floor(seed) > 0.12 * env) continue;
        rad = 0.5;
        alpha = 0.35 * env;
      } else {
        const n = still ? 0.7 : hn(ci, r, Math.floor(t * 12));
        if (r > 0 && n < 0.34 * (1 - lv)) continue;
        const q = clamp01(lv * (0.3 + 0.95 * n));
        rad = 0.45 + 1.75 * q ** 1.25;
        alpha = (0.3 + 0.7 * q) * Math.min(1, env * 3);
      }
      ctx.fillStyle = `rgba(${col},${alpha.toFixed(3)})`;
      ctx.beginPath();
      ctx.arc(x, base - yc + 2, rad, 0, Math.PI * 2);
      ctx.fill();
    }
  }
}

function stepParticles(ctx, e, card, wordRefs, { ws, variant, w, base, env, t, col }) {
  const cr = card.getBoundingClientRect();
  while (e.spawned < ws.length) {
    const i = e.spawned++;
    const el = wordRefs.current[i];
    if (!el) continue;
    const r = el.getBoundingClientRect();
    const tx = r.left - cr.left;
    const ty = r.top - cr.top + r.height / 2;
    const count = Math.min(28, 12 + Math.round(ws[i].length * 2));
    const c = moundCentre(w, t);
    for (let k = 0; k < count; k++) {
      const sx = c + (Math.random() - 0.5) * w * 0.14;
      const sy = base - Math.max(0.18, env) * 62 * moundHeightAt(sx, w, t, false, e.voiceLevel) + 4;
      const x1 = tx + Math.random() * Math.max(6, r.width);
      const y1 = ty + (Math.random() - 0.5) * Math.max(6, r.height * 0.7);
      e.particles.push({
        born: t + Math.random() * 0.16,
        dur: 0.38 + Math.random() * 0.22,
        x0: sx,
        y0: sy,
        cx: (sx + x1) / 2 + (Math.random() - 0.3) * 48,
        cy: Math.min(sy, y1) - 6 - Math.random() * 24,
        x1,
        y1,
        size: variant === 'glyph' ? 1.5 + Math.random() * 1.1 : 0.9 + Math.random() * 0.8,
      });
    }
  }

  const at = (p, u) => {
    const q = u < 0.5 ? 4 * u * u * u : 1 - (-2 * u + 2) ** 3 / 2;
    const a = 1 - q;
    return [a * a * p.x0 + 2 * a * q * p.cx + q * q * p.x1, a * a * p.y0 + 2 * a * q * p.cy + q * q * p.y1];
  };
  const keep = [];
  for (const p of e.particles) {
    const age = t - p.born;
    if (age < 0) {
      keep.push(p);
      continue;
    }
    const u = age / p.dur;
    if (u > 1.45) continue;
    keep.push(p);
    const fade = u <= 1 ? 1 : 1 - (u - 1) / 0.45;
    const [x, y] = at(p, Math.min(1, u));
    const jx = u > 1 ? (Math.random() - 0.5) * 1.6 : 0;
    const jy = u > 1 ? (Math.random() - 0.5) * 1.6 : 0;
    if (u > 0.04 && u < 1) {
      const [bx, by] = at(p, Math.max(0, u - 0.07));
      const g = ctx.createLinearGradient(bx, by, x, y);
      g.addColorStop(0, `rgba(${col},0)`);
      g.addColorStop(1, `rgba(${col},${(0.4 * fade).toFixed(3)})`);
      ctx.strokeStyle = g;
      ctx.lineWidth = p.size * 0.7;
      ctx.beginPath();
      ctx.moveTo(bx, by);
      ctx.lineTo(x, y);
      ctx.stroke();
    }
    ctx.fillStyle = `rgba(${col},${(0.95 * fade).toFixed(3)})`;
    if (variant === 'glyph') ctx.fillRect(x + jx - p.size / 2, y + jy - p.size / 2, p.size, p.size);
    else {
      ctx.beginPath();
      ctx.arc(x + jx, y + jy, p.size, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  e.particles = keep;
}

export function startGlyphCanvasLoop({ card, canvas, eng, stateRef, wordRefs, analyserRef, freqBufRef }) {
  const ctx = canvas.getContext('2d');
  if (!ctx) return () => {};

  const e = eng.current;
  const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
  e.reduced = mq.matches;
  const onMq = () => { e.reduced = mq.matches; };
  mq.addEventListener?.('change', onMq);

  let w = 0;
  let h = 0;
  let dpr = 1;
  const resize = () => {
    const r = card.getBoundingClientRect();
    dpr = Math.min(window.devicePixelRatio || 1, 2.5);
    w = r.width;
    h = r.height;
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
    canvas.style.width = `${w}px`;
    canvas.style.height = `${h}px`;
  };
  resize();
  const ro = new ResizeObserver(resize);
  ro.observe(card);

  let visible = true;
  const io = new IntersectionObserver(([en]) => { visible = en.isIntersecting; });
  io.observe(card);

  let raf = 0;
  let last = performance.now();

  const tick = (now) => {
    raf = requestAnimationFrame(tick);
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    if (!visible || document.hidden) return;

    e.clock += dt;
    const t = e.clock;
    const dtPhase = Math.max(0, t - e.phaseSince);
    const { phase: ph, words: ws, variant: v } = stateRef.current;
    const reduced = e.reduced;

    let targetLevel = 0;
    if (analyserRef.current && freqBufRef.current && ph === 'listening') {
      analyserRef.current.getByteFrequencyData(freqBufRef.current);
      const bins = freqBufRef.current;
      const limit = Math.min(bins.length, 32);
      let sum = 0;
      for (let i = 0; i < limit; i++) sum += bins[i];
      targetLevel = clamp01(sum / (limit * 115));
    }
    e.voiceLevel += (targetLevel - e.voiceLevel) * 0.28;

    for (let i = 0; i < ws.length; i++) {
      const el = wordRefs.current[i];
      if (!el) continue;
      if (e.wordBorn[i] == null) e.wordBorn[i] = t;
      const p = clamp01((Math.max(0, t - e.wordBorn[i]) + 0.05) / 0.48);
      const op = reduced ? 1 : 0.28 + 0.72 * smooth(p);
      const blur = reduced ? 0 : 7 * (1 - smooth(p));
      el.style.opacity = op.toFixed(3);
      el.style.filter = blur > 0.05 ? `blur(${blur.toFixed(2)}px)` : 'none';
    }

    let targetEnv = 0;
    if (ph === 'listening') targetEnv = smooth(dtPhase / 0.65);
    else if (ph === 'thinking') targetEnv = 0.24;
    else if (ph === 'done') targetEnv = 0.24 * (1 - smooth(dtPhase / 0.65));
    e.prevEnv += (targetEnv - e.prevEnv) * Math.min(1, dt * 8);
    const env = e.prevEnv;

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    if (w === 0) return;

    const col = '244,244,244';
    const base = h - 6;

    if (env > 0.005) {
      if (v === 'glyph') drawGlyphMound(ctx, e, { w, base, env, t, still: reduced, col });
      else drawDotsMound(ctx, e, { w, base, env, t, still: reduced, col });
    }

    if (!reduced) {
      stepParticles(ctx, e, card, wordRefs, { ws, variant: v, w, base, env, t, col });
    }

    if ('filter' in ctx && env > 0.01) {
      ctx.save();
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.globalCompositeOperation = 'lighter';
      ctx.globalAlpha = 0.7;
      ctx.filter = `blur(${(3 * dpr).toFixed(1)}px)`;
      ctx.drawImage(canvas, 0, 0);
      ctx.restore();
    }
  };

  raf = requestAnimationFrame(tick);
  return () => {
    cancelAnimationFrame(raf);
    ro.disconnect();
    io.disconnect();
    mq.removeEventListener?.('change', onMq);
  };
}
