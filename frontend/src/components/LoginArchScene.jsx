import { useEffect, useRef } from 'react';
import * as THREE from 'three';

/**
 * Receipt Arch intro for the login page.
 *
 * While a count rolls from 0 to 100, receipts fly up from the bottom of the page and line the inside
 * of an arch. When the arch closes a dusk sky fades in, the arch tilts back and opens out into a wide
 * arc, and the page then calls onReady so the sign-in form can appear. The arc keeps drifting and can
 * be dragged. Everything is drawn from your theme colours, so there are no image files to load.
 *
 * Needs: npm i three
 */

/* ----------------------------- timeline ----------------------------- */
// Seconds from the first frame
const T = {
  markIn: [0.15, 0.65],
  count: [0, 1.15],
  build: [0, 1.75],
  fly: 0.5,
  sky: [2.08, 2.38],
  countOut: [2.2, 2.5],
  open: [2.2, 3.2],
  shrink: [2.3, 2.9],
  badge: [3.0, 3.3],
  ui: 3.25, // the form appears
  end: 4.6,
};
const N = 32; // receipts in the ring
const TAU = Math.PI * 2;
const DEG = Math.PI / 180;

const clamp01 = (x) => (x < 0 ? 0 : x > 1 ? 1 : x);
const span = (t, ab) => clamp01((t - ab[0]) / (ab[1] - ab[0]));
const lerp = (a, b, k) => a + (b - a) * k;
const easeOut3 = (x) => 1 - Math.pow(1 - x, 3);
const easeInOut3 = (x) => (x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2);

const cardAngle = (k, n) => Math.PI / 2 + (TAU * k) / n;

// Cards fly in from the crown outwards, alternating sides, then the hidden lower half follows
const UPPER = 0.55;
function flightStart(k, n) {
  const a = cardAngle(k, n);
  const d = Math.abs(Math.atan2(Math.cos(a), Math.sin(a))) / Math.PI;
  const last = T.build[1] - T.fly;
  if (d <= UPPER) return T.build[0] + Math.pow(d / UPPER, 0.85) * (last - T.build[0]);
  return last + ((d - UPPER) / (1 - UPPER)) * (T.open[0] - T.fly - last);
}
const flight = (t, k, n) => clamp01((t - flightStart(k, n)) / T.fly);
const countAt = (t) => 100 * easeOut3(span(t, T.count));

// Odometer wheel position (0..10) for one decimal place of a continuous count
function odometer(c, place) {
  const unit = Math.pow(10, place);
  const whole = Math.floor(c / unit);
  const carry = Math.max(0, (c % unit) - (unit - 1));
  const v = (whole % 10) + carry;
  return c >= 100 && place === 2 ? 1 : v;
}

// The ring turns one way only and never stops once it starts
const SPIN_FROM = 1.1;
const SPIN_RAMP = [T.open[0], T.open[1] + 0.3];
function spinSpeed(t, slot) {
  if (t <= SPIN_FROM) return 0;
  const start = easeOut3(clamp01((t - SPIN_FROM) / 0.8));
  return start * lerp(0.035, slot / 2.6, easeInOut3(span(t, SPIN_RAMP)));
}
function spinAt(t, slot) {
  const end = Math.min(t, SPIN_RAMP[1]);
  let a = 0;
  if (end > SPIN_FROM) {
    const steps = 48;
    const h = (end - SPIN_FROM) / steps;
    let acc = spinSpeed(SPIN_FROM, slot) + spinSpeed(end, slot);
    for (let i = 1; i < steps; i++) acc += spinSpeed(SPIN_FROM + i * h, slot) * (i % 2 ? 4 : 2);
    a = (acc * h) / 3;
  }
  if (t > SPIN_RAMP[1]) a += (slot / 2.6) * (t - SPIN_RAMP[1]);
  return a;
}

const poseAt = (t, arch, open) => {
  const k = easeInOut3(span(t, T.open));
  return {
    cy: lerp(arch.cy, open.cy, k),
    r: lerp(arch.r, open.r, k),
    tilt: lerp(arch.tilt, open.tilt, k),
    lean: lerp(arch.lean, open.lean, k),
    card: lerp(arch.card, open.card, k),
  };
};

/* ----------------------------- receipt texture ----------------------------- */

const rng = (seed) => () => {
  seed |= 0;
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

const LABELS = ['TOTAL', 'DATE', 'TAX', 'ID', 'NAME', 'VENDOR', 'ITEM'];

// Reads a theme colour ("36 64 220") and returns it as an rgba() string
const themeColor = (name, a = 1) => {
  const v = getComputedStyle(document.documentElement).getPropertyValue('--' + name).trim().split(/\s+/);
  return `rgba(${v[0] || 0},${v[1] || 0},${v[2] || 0},${a})`;
};

function receiptCanvas(seed) {
  const W = 432;
  const H = 768;
  const rand = rng(seed * 97 + 13);
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const x = c.getContext('2d');
  if (!x) return c;

  // paper outline with a torn bottom edge
  const tooth = 18;
  x.beginPath();
  x.moveTo(14, 0);
  x.lineTo(W - 14, 0);
  x.quadraticCurveTo(W, 0, W, 14);
  x.lineTo(W, H - tooth);
  for (let px = W, i = 0; px > 0; px -= tooth, i++) {
    x.lineTo(px - tooth / 2, i % 2 ? H - tooth : H);
    x.lineTo(Math.max(0, px - tooth), H - tooth);
  }
  x.lineTo(0, 14);
  x.quadraticCurveTo(0, 0, 14, 0);
  x.closePath();
  x.clip();

  const paper = x.createLinearGradient(0, 0, 0, H);
  paper.addColorStop(0, '#fdfdfb');
  paper.addColorStop(1, '#f1f1ec');
  x.fillStyle = paper;
  x.fillRect(0, 0, W, H);

  const ink = (a) => `rgba(22,24,29,${a})`;
  const bar = (bx, by, bw, bh, a) => {
    x.fillStyle = ink(a);
    x.beginPath();
    x.roundRect ? x.roundRect(bx, by, bw, bh, bh / 2) : x.rect(bx, by, bw, bh);
    x.fill();
  };

  const pad = 38;
  bar(pad, 62, (W - pad * 2) * (0.5 + rand() * 0.2), 16, 0.7);
  bar(pad, 92, (W - pad * 2) * 0.32, 9, 0.3);
  x.setLineDash([6, 6]);
  x.strokeStyle = ink(0.25);
  x.lineWidth = 2;
  x.beginPath();
  x.moveTo(pad, 128);
  x.lineTo(W - pad, 128);
  x.stroke();
  x.setLineDash([]);

  const rows = 13;
  const step = 38;
  const top = 160;
  const hits = new Set();
  const wanted = 1 + Math.floor(rand() * 2);
  for (let i = 0; i < wanted; i++) hits.add(1 + Math.floor(rand() * (rows - 4)));
  const labelOrder = [...LABELS].sort(() => rand() - 0.5);
  let labelIdx = 0;

  for (let i = 0; i < rows; i++) {
    const y = top + i * step;
    const total = i === rows - 2;
    if (total) {
      x.fillStyle = themeColor('marker', 0.55);
      x.fillRect(pad - 8, y - 10, W - pad * 2 + 16, 30);
    }
    if (hits.has(i)) {
      x.fillStyle = themeColor('accent', 0.1);
      x.strokeStyle = themeColor('accent', 0.9);
      x.lineWidth = 3;
      x.beginPath();
      x.roundRect ? x.roundRect(pad - 8, y - 10, W - pad * 2 + 16, 30, 6) : x.rect(pad - 8, y - 10, W - pad * 2 + 16, 30);
      x.fill();
      x.stroke();
      const label = labelOrder[labelIdx++ % labelOrder.length];
      x.font = '600 19px "IBM Plex Mono", ui-monospace, monospace';
      const tw = x.measureText(label).width + 16;
      x.fillStyle = themeColor('accent', 1);
      x.beginPath();
      x.roundRect ? x.roundRect(W - pad - tw + 8, y - 26, tw, 24, 5) : x.rect(W - pad - tw + 8, y - 26, tw, 24);
      x.fill();
      x.fillStyle = themeColor('accent-ink', 1);
      x.fillText(label, W - pad - tw + 16, y - 8);
    }
    const w = (W - pad * 2 - 90) * (0.35 + rand() * 0.6);
    bar(pad, y, w, total ? 12 : 9, total ? 0.75 : 0.28);
    if (total || rand() > 0.3) bar(W - pad - 62, y, 62, total ? 12 : 9, total ? 0.75 : 0.3);
  }

  // barcode
  let bx = pad;
  const by = H - 128;
  while (bx < W - pad - 4) {
    const bw = 2 + Math.floor(rand() * 4);
    x.fillStyle = ink(0.6);
    x.fillRect(bx, by, bw, 54);
    bx += bw + 2 + Math.floor(rand() * 4);
  }
  return c;
}

function Mark() {
  return (
    <svg viewBox="0 0 32 32" aria-hidden="true">
      <path
        d="M6 29V6l2.5 2L11 6l2.5 2L16 6l2.5 2L21 6l2.5 2L26 6v23z"
        style={{ fill: 'rgb(var(--surface))', stroke: 'rgb(var(--ink) / 0.85)' }}
        strokeWidth="1.6"
        strokeLinejoin="round"
      />
      <rect x="9.5" y="17" width="13" height="4.5" rx="1" style={{ fill: 'rgb(var(--marker) / 0.6)' }} />
      <path d="M10 12.5h12M10 25h7" strokeWidth="1.6" strokeLinecap="round" style={{ stroke: 'rgb(var(--ink) / 0.55)' }} />
      <path d="M10 19.25h9" strokeWidth="2" strokeLinecap="round" style={{ stroke: 'rgb(var(--accent))' }} />
    </svg>
  );
}

const CSS = `
.lg-root{position:absolute;inset:0;overflow:hidden;background:rgb(var(--canvas));--lg-g:clamp(18px,3vw,36px)}
.lg-sky{position:absolute;inset:-2%;opacity:0;background:
  radial-gradient(55% 42% at 50% 96%,rgb(var(--marker) / .5),transparent 72%),
  radial-gradient(90% 70% at 50% 100%,rgb(var(--accent) / .26),transparent 78%),
  linear-gradient(to bottom,rgb(var(--canvas)) 0%,rgb(var(--accent) / .09) 55%,rgb(var(--marker) / .2) 100%)}
.lg-cover{position:absolute;inset:0;background:rgb(var(--canvas))}
.lg-canvas{position:absolute;inset:0;width:100%;height:100%;display:block;touch-action:pan-y}
.lg-canvas[data-live]{cursor:grab}.lg-canvas[data-drag]{cursor:grabbing}
.lg-ui{position:absolute;inset:0;pointer-events:none;color:rgb(var(--ink))}
.lg-mark{position:absolute;left:var(--lg-g);top:0;display:flex;align-items:center;gap:.38em;font-weight:700;letter-spacing:-.03em;line-height:1;white-space:nowrap}
.lg-mark svg{width:1.05em;height:1.05em;flex:none;opacity:0}
.lg-word{display:inline-flex}
.lg-word span{display:inline-block;overflow:hidden;vertical-align:top;padding:.04em 0 .14em}
.lg-word span i{display:inline-block;font-style:normal;will-change:transform}
.lg-badge{margin-left:.35em;font:700 .42em/1 'IBM Plex Mono',ui-monospace,monospace;padding:.3em .55em;border-radius:6px;background:rgb(var(--accent) / .12);color:rgb(var(--accent));opacity:0}
.lg-count{position:absolute;right:var(--lg-g);top:var(--lg-g);text-align:right;font-family:'IBM Plex Mono',ui-monospace,monospace;line-height:1;opacity:0}
.lg-digits{display:inline-flex;align-items:flex-start;font-size:clamp(44px,9vw,120px);letter-spacing:-.04em}
.lg-col{display:inline-block;height:1em;overflow:hidden}
.lg-col b{display:block;font-weight:400;will-change:transform}
.lg-col b i{display:block;height:1em;font-style:normal}
.lg-pct{font-size:12px;margin-left:4px;opacity:.6;padding-top:.15em}
.lg-count small{display:block;margin-top:8px;font-size:10px;letter-spacing:.14em;opacity:.55}
.lg-skip{position:absolute;bottom:24px;left:50%;transform:translateX(-50%);pointer-events:auto;display:none;align-items:center;gap:8px;padding:7px 14px;border-radius:9999px;border:1px solid rgb(var(--line));background:rgb(var(--surface) / .85);color:rgb(var(--muted));font:600 12px system-ui,sans-serif;cursor:pointer;backdrop-filter:blur(8px)}
.lg-skip:hover{color:rgb(var(--ink));border-color:rgb(var(--accent))}
.lg-skip kbd{font:600 10px 'IBM Plex Mono',monospace;padding:1px 5px;border-radius:4px;border:1px solid rgb(var(--line));background:rgb(var(--sunk))}
`;

const BRAND = 'Chandra OCR'.split('');

/**
 * @param {boolean} instant  Skip the intro and start in the finished state (used after the first visit)
 * @param {() => void} onReady  Called when the form should appear
 */
export default function LoginArchScene({ instant = false, onReady }) {
  const rootRef = useRef(null);
  const canvasRef = useRef(null);
  const skyRef = useRef(null);
  const coverRef = useRef(null);
  const markRef = useRef(null);
  const countRef = useRef(null);
  const skipRef = useRef(null);
  const readyRef = useRef(onReady);
  readyRef.current = onReady;

  useEffect(() => {
    const root = rootRef.current;
    const canvas = canvasRef.current;
    if (!root || !canvas) return;
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    let renderer;
    let camera;
    let scene;
    let ring;
    const meshes = [];
    const mats = [];
    const geo = new THREE.PlaneGeometry(1, 1);
    try {
      renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: 'high-performance' });
      renderer.setClearColor(0x000000, 0);
      renderer.outputColorSpace = THREE.SRGBColorSpace;
      scene = new THREE.Scene();
      camera = new THREE.PerspectiveCamera(30, 2, 1, 40000);
      ring = new THREE.Group();
      scene.add(ring);
      const maxAniso = renderer.capabilities.getMaxAnisotropy();
      for (let k = 0; k < N; k++) {
        const tex = new THREE.CanvasTexture(receiptCanvas(k + 1));
        tex.colorSpace = THREE.SRGBColorSpace;
        tex.anisotropy = Math.min(8, maxAniso);
        const mat = new THREE.MeshBasicMaterial({ map: tex, side: THREE.DoubleSide, transparent: true, opacity: 0 });
        const m = new THREE.Mesh(geo, mat);
        m.rotation.order = 'ZXY';
        m.visible = false;
        ring.add(m);
        meshes.push(m);
        mats.push(mat);
      }
    } catch {
      // No WebGL: show the form straight away, without the intro
      renderer = null;
      readyRef.current?.();
      return;
    }

    /* ------------------------------ layout ------------------------------ */
    let W = 1;
    let H = 1;
    let arch = {};
    let open = {};
    const measure = () => {
      const r = root.getBoundingClientRect();
      W = Math.max(1, r.width);
      H = Math.max(1, r.height);
      const unit = Math.max(W / 1342, Math.min(W, H) / 700);
      const rArch = Math.min(336 * unit, W * 0.4);
      arch = { cy: H * 0.962, r: rArch, tilt: 0, lean: 20 * DEG, card: Math.min(149 * unit, rArch * 0.44) };
      const tiltOpen = 26 * DEG;
      const chOpen = Math.min(262 * unit, H * 0.36);
      const rOpen = (((chOpen * 9) / 16) * 1.14 * N) / TAU;
      const crown = H * 0.2;
      open = { cy: crown + rOpen * Math.cos(tiltOpen), r: rOpen, tilt: tiltOpen, lean: 30 * DEG, card: chOpen };
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
      renderer.setSize(W, H, false);
      camera.aspect = W / H;
      camera.position.set(0, 0, H / 2 / Math.tan(15 * DEG));
      camera.lookAt(0, 0, 0);
      camera.updateProjectionMatrix();
    };
    measure();

    /* ------------------------------ clock ------------------------------ */
    const start = { v: performance.now() - (instant ? (T.end + 0.5) * 1000 : 0) };
    const clock = () => (reduced ? T.end + 2 : (performance.now() - start.v) / 1000);
    const skip = () => {
      if (clock() < T.end) start.v = performance.now() - (T.end + 0.3) * 1000;
    };
    const onKey = (e) => {
      if (e.key === 'Escape' || e.key === 'Enter' || e.key === ' ') skip();
    };
    window.addEventListener('keydown', onKey);
    const skipBtn = skipRef.current;
    skipBtn?.addEventListener('click', skip);

    /* ------------------------------ drag to spin ------------------------------ */
    let drag = 0;
    let vel = 0;
    let dragging = false;
    let lastX = 0;
    let lastT = 0;
    const onDown = (e) => {
      if (reduced || clock() < T.open[1]) return;
      dragging = true;
      lastX = e.clientX;
      lastT = performance.now();
      vel = 0;
      canvas.setPointerCapture(e.pointerId);
      canvas.setAttribute('data-drag', '');
    };
    const onMove = (e) => {
      if (!dragging) return;
      const now = performance.now();
      const d = (-(e.clientX - lastX) / Math.max(320, W)) * 2.2;
      drag += d;
      vel = d / Math.max(8, now - lastT);
      lastX = e.clientX;
      lastT = now;
    };
    const onUp = (e) => {
      if (!dragging) return;
      dragging = false;
      canvas.removeAttribute('data-drag');
      if (canvas.hasPointerCapture(e.pointerId)) canvas.releasePointerCapture(e.pointerId);
    };
    canvas.addEventListener('pointerdown', onDown);
    canvas.addEventListener('pointermove', onMove);
    canvas.addEventListener('pointerup', onUp);
    canvas.addEventListener('pointercancel', onUp);

    /* ------------------------------ elements ------------------------------ */
    const markEl = markRef.current;
    const letters = markEl ? Array.from(markEl.querySelectorAll('[data-l]')) : [];
    const markIcon = markEl?.querySelector('svg');
    const badge = markEl?.querySelector('.lg-badge');
    const countEl = countRef.current;
    const cols = countEl ? Array.from(countEl.querySelectorAll('[data-c]')) : [];
    const slot = TAU / N;

    let fired = false;
    let raf = 0;
    let visible = true;
    let lastFrame = performance.now();

    const draw = () => {
      raf = 0;
      const now = performance.now();
      const dt = Math.min(0.05, (now - lastFrame) / 1000);
      lastFrame = now;
      const t = clock();

      // wordmark: letters rise big, then shrink into the top-left corner
      if (markEl) {
        const big = Math.min(88, Math.max(32, W * 0.06));
        const small = 19;
        const k = easeInOut3(span(t, T.shrink));
        markEl.style.fontSize = lerp(big, small, k).toFixed(2) + 'px';
        markEl.style.top = lerp(Math.max(18, H * 0.045), 20, k).toFixed(1) + 'px';
        if (markIcon) {
          const p = easeOut3(span(t, T.markIn));
          markIcon.style.opacity = p.toFixed(3);
        }
        letters.forEach((el, i) => {
          const p = easeOut3(clamp01((t - T.markIn[0] - i * 0.06) / 0.4));
          el.style.transform = `translateY(${((1 - p) * 110).toFixed(1)}%)`;
        });
        if (badge) badge.style.opacity = easeOut3(span(t, T.badge)).toFixed(3);
      }

      // loading count, top right
      if (countEl) {
        const c = countAt(t);
        const out = span(t, T.countOut);
        countEl.style.opacity = (1 - out).toFixed(3);
        countEl.style.transform = `translateY(${(out * -10).toFixed(1)}px)`;
        countEl.style.visibility = out >= 1 ? 'hidden' : 'visible';
        cols.forEach((el, i) => {
          el.style.transform = `translateY(${(-odometer(c, 2 - i) * (100 / 11)).toFixed(3)}%)`;
        });
      }

      const skyK = easeOut3(span(t, T.sky));
      if (skyRef.current) skyRef.current.style.opacity = skyK.toFixed(3);
      if (coverRef.current) coverRef.current.style.opacity = (1 - skyK).toFixed(3);

      if (skipBtn) skipBtn.style.display = !fired && t > 0.7 && t < T.end ? 'inline-flex' : 'none';
      if (t >= T.open[1] && !reduced) canvas.setAttribute('data-live', '');

      if (!fired && t >= T.ui) {
        fired = true;
        readyRef.current?.();
      }

      // receipts
      if (!dragging) {
        drag += vel * dt * 1000;
        vel *= Math.pow(0.0025, dt);
      }
      const pose = poseAt(t, arch, open);
      ring.position.set(0, H / 2 - pose.cy, 0);
      ring.rotation.x = -pose.tilt;
      const spin = (reduced ? 0 : spinAt(t, slot)) + drag;
      const ch = pose.card;
      const cw = (ch * 9) / 16;
      const fromY = -H / 2 - ch * 0.6 - (H / 2 - pose.cy);
      for (let k = 0; k < N; k++) {
        const m = meshes[k];
        const p = flight(t, k, N);
        m.visible = p > 0;
        if (!m.visible) continue;
        const a = cardAngle(k, N) - spin;
        const e = easeOut3(p);
        m.position.set(lerp(0, pose.r * Math.cos(a), e), lerp(fromY, pose.r * Math.sin(a), e), 0);
        m.rotation.z = lerp(0, a - Math.PI / 2, e);
        m.rotation.x = lerp(0.2, pose.lean, e);
        const s = lerp(0.55, 1, e);
        m.scale.set(cw * s, ch * s, 1);
        mats[k].opacity = Math.min(1, p * 5);
      }
      renderer.render(scene, camera);

      if (visible && !reduced) raf = requestAnimationFrame(draw);
    };

    const kick = () => {
      if (!raf && visible) {
        lastFrame = performance.now();
        raf = requestAnimationFrame(draw);
      }
    };
    kick();
    if (reduced) draw();

    const ro = new ResizeObserver(() => {
      measure();
      if (!raf) draw();
    });
    ro.observe(root);
    const io = new IntersectionObserver((es) => {
      visible = es.some((e) => e.isIntersecting);
      if (visible) kick();
    });
    io.observe(root);

    return () => {
      if (raf) cancelAnimationFrame(raf);
      ro.disconnect();
      io.disconnect();
      window.removeEventListener('keydown', onKey);
      skipBtn?.removeEventListener('click', skip);
      canvas.removeEventListener('pointerdown', onDown);
      canvas.removeEventListener('pointermove', onMove);
      canvas.removeEventListener('pointerup', onUp);
      canvas.removeEventListener('pointercancel', onUp);
      geo.dispose();
      mats.forEach((m) => {
        m.map?.dispose();
        m.dispose();
      });
      renderer.dispose();
    };
    // instant is read once per mount
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const digit = (key) => (
    <span className="lg-col" key={key}>
      <b data-c="">
        {Array.from({ length: 11 }, (_, i) => (
          <i key={i}>{i % 10}</i>
        ))}
      </b>
    </span>
  );

  return (
    <div ref={rootRef} className="lg-root" aria-hidden="false">
      <style>{CSS}</style>
      <div ref={skyRef} className="lg-sky" aria-hidden="true" />
      <div ref={coverRef} className="lg-cover" aria-hidden="true" />
      <canvas ref={canvasRef} className="lg-canvas" aria-hidden="true" />

      <div className="lg-ui">
        <div ref={markRef} className="lg-mark" role="img" aria-label="Chandra OCR">
          <Mark />
          <span className="lg-word" aria-hidden="true">
            {BRAND.map((ch, i) => (
              <span key={i}>
                <i data-l="" style={{ transform: 'translateY(110%)' }}>
                  {ch === ' ' ? '\u00a0' : ch}
                </i>
              </span>
            ))}
          </span>
          <span className="lg-badge" aria-hidden="true">
            v2.0 API
          </span>
        </div>

        <div ref={countRef} className="lg-count" aria-hidden="true">
          <span className="lg-digits">
            {digit('h')}
            {digit('t')}
            {digit('o')}
            <span className="lg-pct">%</span>
          </span>
          <small>Reading receipts</small>
        </div>

        <button ref={skipRef} type="button" className="lg-skip">
          Skip intro <kbd>Esc</kbd>
        </button>
      </div>
    </div>
  );
}