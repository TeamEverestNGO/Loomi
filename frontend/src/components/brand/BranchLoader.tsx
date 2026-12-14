'use client';

import { useEffect, useRef } from 'react';

export interface BranchLoaderProps {
  label?: string;
  /** 0..1 from real loading state. The two sides touch at 1. */
  progress?: number;
  /** hide the number when progress only drives the animation */
  showPercent?: boolean;
  /** bright threads on each side */
  branches?: number;
  /** same as TemporalLoom's `sky` (pass !dark) */
  sky?: boolean;
  className?: string;
}

const TAU = Math.PI * 2;
const FINE = 85; // hair-thin threads on each side
const clamp = (v: number) => Math.min(1, Math.max(0, v));
const ease = (v: number) => v * v * (3 - 2 * v);
const rand = (i: number) => {
  const x = Math.sin(i * 127.1 + 311.7) * 43758.5453;
  return x - Math.floor(x);
};

// Sampled from TemporalLoom's own renders.
const THEME = {
  dark: {
    threads: ['#6f35ff', '#a43dff', '#e03cff', '#ff3fae', '#ff8a2c', '#ffbe45', '#3dffc0', '#2fe0ff', '#4363ff'],
    hot: '#f4f4f6',
    base: ['#09090b', '#141417', '#09090b'],
    cloud: [104, 104, 112],
    shade: [32, 32, 36],
  },
  sky: {
    threads: ['#a98be6', '#c890dc', '#ea9ab8', '#eca878', '#e8c474', '#9ccfae', '#8fc3dd', '#9aaae8', '#fff6ea'],
    hot: '#fffff2',
    base: ['#c7aa90', '#e4cdb0', '#c9ad92'],
    cloud: [240, 225, 202],
    shade: [164, 135, 112],
  },
};

/* smooth value noise, layered into clouds */
const hash = (x: number, y: number) => rand(x * 57 + y * 113);
const noise = (x: number, y: number) => {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const u = ease(x - xi);
  const v = ease(y - yi);
  const top = hash(xi, yi) + (hash(xi + 1, yi) - hash(xi, yi)) * u;
  const bottom = hash(xi, yi + 1) + (hash(xi + 1, yi + 1) - hash(xi, yi + 1)) * u;
  return top + (bottom - top) * v;
};
const fbm = (x: number, y: number) =>
  noise(x, y) * 0.5 + noise(x * 2.1, y * 2.1) * 0.27 + noise(x * 4.3, y * 4.3) * 0.15 + noise(x * 9, y * 9) * 0.08;

/** The loom's nebula (or sand sky), painted once per size. */
function paintSky(w: number, h: number, sky: boolean) {
  const theme = sky ? THEME.sky : THEME.dark;
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(w / 2));
  canvas.height = Math.max(1, Math.round(h / 2));
  const c = canvas.getContext('2d')!;
  const { width: W, height: H } = canvas;

  const base = c.createLinearGradient(0, 0, W, 0);
  theme.base.forEach((color, i) => base.addColorStop(i / 2, color));
  c.fillStyle = base;
  c.fillRect(0, 0, W, H);

  const img = c.getImageData(0, 0, W, H);
  const d = img.data;
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const nx = x / H;
      const ny = y / H;
      const warp = fbm(nx * 2 + 5, ny * 2 + 9);
      const lit = clamp((fbm(nx * 2.6 + warp * 2, ny * 2.6 + warp) - 0.42) * 2.6);
      const dim = clamp((fbm(nx * 3.4 + 20, ny * 3.4 + warp * 2) - 0.48) * 2.4);
      const middle = sky ? 0.8 : 0.25 + 0.75 * Math.pow(1 - Math.abs(x / W - 0.5) * 2, 1.5);
      const k = (y * W + x) * 4;
      for (let n = 0; n < 3; n++) {
        let v = d[k + n] + (theme.shade[n] - d[k + n]) * dim * 0.5;
        v += (theme.cloud[n] - v) * lit * middle * (sky ? 0.7 : 0.95);
        d[k + n] = v + (hash(x, y + n) - 0.5) * 5; // film grain
      }
    }
  }
  c.putImageData(img, 0, 0);

  for (let i = 0; i < (sky ? 40 : 150); i++) {
    c.globalAlpha = 0.15 + rand(i + 900) * 0.6;
    c.fillStyle = sky ? '#fffaf0' : '#ffe9cf';
    const size = rand(i + 901) > 0.94 ? 1.4 : 0.7;
    c.fillRect(rand(i + 902) * W, rand(i + 903) * H, size, size);
  }
  return canvas;
}

/**
 * Branches sweep in from the left and the right and join in the middle.
 * Without `progress` they join once, then keep flowing until the loader unmounts.
 */
export function BranchLoader({ label = 'Joining your documents', progress, showPercent = true, branches = 9, sky = false, className = '' }: BranchLoaderProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const progressRef = useRef(progress);
  progressRef.current = progress;

  useEffect(() => {
    const canvas = canvasRef.current!;
    const ctx = canvas.getContext('2d')!;
    const still = window.matchMedia('(prefers-reduced-motion: reduce)');
    const theme = sky ? THEME.sky : THEME.dark;
    let w = 0;
    let h = 0;
    let raf = 0;
    let start: number | undefined;
    let backdrop: HTMLCanvasElement;
    let paints: CanvasGradient[] = [];

    // Fades in at both edges and burns white where the sides meet.
    const gradient = (color: string) => {
      const g = ctx.createLinearGradient(0, 0, w, 0);
      [
        [0, `${color}00`], [0.09, color], [0.3, color], [0.43, theme.hot],
        [0.57, theme.hot], [0.7, color], [0.91, color], [1, `${color}00`],
      ].forEach(([at, c]) => g.addColorStop(at as number, c as string));
      return g;
    };

    const resize = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      w = canvas.clientWidth;
      h = canvas.clientHeight;
      canvas.width = w * dpr;
      canvas.height = h * dpr;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      backdrop = paintSky(w, h, sky);
      paints = theme.threads.map(gradient);
    };

    // v runs 0..1 from a side's outer edge to the middle. side is 0 (left) or 1 (right).
    const point = (i: number, side: number, v: number, t: number) => {
      const seed = i + side * 500;
      const loose = Math.pow(clamp(1 - v / 0.86), 1.4);
      const spread = (rand(seed + 1) - 0.5) * 0.92;
      // Both sides share the braid phase, so matching threads meet exactly.
      const twist = v * 13 - t * 2.4 + rand(i + 2) * TAU;
      const radius = h * (0.008 + rand(i + 3) * 0.045) * (1 - loose) * (1 - 0.65 * ease(clamp((v - 0.7) / 0.3)));
      const chaos =
        (Math.sin(v * 7 + t * 0.8 + seed * 2.3) * 0.085 +
          Math.sin(v * 17 - t * 1.3 + seed * 5.1) * 0.04 +
          Math.sin(v * 41 + t + seed * 9.7) * 0.012) * h * loose;
      return {
        x: (side ? 1 - v / 2 : v / 2) * w,
        y: h * 0.47 + spread * h * loose + Math.sin(twist) * radius + chaos,
      };
    };

    const stroke = (style: CanvasGradient | string, width: number, alpha: number) => {
      ctx.strokeStyle = style;
      ctx.lineWidth = width;
      ctx.globalAlpha = clamp(alpha);
      ctx.stroke();
    };

    const frame = (now: number) => {
      start ??= now;
      const t = still.matches ? 6 : (now - start) / 1000;
      const intro = still.matches ? 1 : ease(clamp(t / 1.2));
      const p = progressRef.current;
      // How far each side has travelled toward the middle.
      const reach = p == null ? (still.matches ? 1 : ease(clamp(t / 3))) : intro * (0.35 + 0.65 * ease(clamp(p)));
      const joined = ease(clamp((reach - 0.85) / 0.15));

      ctx.globalCompositeOperation = 'source-over';
      ctx.globalAlpha = 1;
      ctx.drawImage(backdrop, 0, 0, w, h);
      ctx.globalCompositeOperation = sky ? 'source-over' : 'lighter';
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';

      for (let side = 0; side < 2; side++) {
        for (let i = 0; i < FINE + branches; i++) {
          const hero = i >= FINE;
          const color = paints[Math.floor(rand(i * 3 + side + 7) * paints.length)];
          const end = clamp(reach * (1.12 - rand(i + side * 40 + 4) * 0.12) + joined * 0.12);
          const steps = hero ? 90 : 56;
          ctx.beginPath();
          for (let n = 0; n <= steps; n++) {
            const at = point(i, side, (n / steps) * end, t);
            if (n) ctx.lineTo(at.x, at.y);
            else ctx.moveTo(at.x, at.y);
          }
          if (hero) {
            stroke(color, 7, sky ? 0.16 : 0.07);
            stroke(color, 2.6, sky ? 0.45 : 0.22);
            stroke(color, 1.2, 0.9);
            if (sky) stroke(theme.hot, 0.45, 0.75);
          } else {
            stroke(color, 0.7, (sky ? 0.38 : 0.2) + rand(i + 8) * 0.25);
          }

          // a mote of light riding inward
          if (i % 4 === 0) {
            const v = (rand(seedOf(i, side)) + t * (0.1 + rand(i) * 0.14)) % 1;
            if (v < end) {
              const at = point(i, side, v, t);
              ctx.beginPath();
              ctx.moveTo(at.x, at.y);
              ctx.lineTo(at.x + 0.01, at.y);
              stroke(theme.hot, 2.2, Math.sin(v * Math.PI));
            }
          }
        }
      }

      // Where they meet: a long, flat shaft of light.
      const shaft = ctx.createLinearGradient(w * 0.28, 0, w * 0.72, 0);
      shaft.addColorStop(0, sky ? 'rgba(255,240,222,0)' : 'rgba(244,244,246,0)');
      shaft.addColorStop(0.5, theme.hot);
      shaft.addColorStop(1, sky ? 'rgba(255,240,222,0)' : 'rgba(244,244,246,0)');
      ctx.beginPath();
      ctx.moveTo(w * 0.28, h * 0.47);
      ctx.lineTo(w * 0.72, h * 0.47);
      const pulse = joined * (1 + 0.08 * Math.sin(t * 4));
      stroke(shaft, 16, 0.1 * pulse);
      stroke(shaft, 7, 0.22 * pulse);
      stroke(shaft, 2.5, 0.9 * pulse);

      if (!still.matches) raf = requestAnimationFrame(frame);
    };

    const seedOf = (i: number, side: number) => i * 31 + side * 977;

    const observer = new ResizeObserver(() => {
      cancelAnimationFrame(raf);
      if (!canvas.clientWidth || !canvas.clientHeight) return;
      resize();
      raf = requestAnimationFrame(frame);
    });
    observer.observe(canvas);
    return () => {
      observer.disconnect();
      cancelAnimationFrame(raf);
    };
  }, [branches, sky]);

  return (
    <div role="status" className={`relative flex min-h-[300px] w-full flex-col overflow-hidden ${sky ? 'bg-[#d5bc9d]' : 'bg-[#09090b]'} ${className}`}>
      <canvas ref={canvasRef} aria-hidden="true" className="absolute inset-0 h-full w-full" />
      <p
        className={`relative mt-auto flex items-center justify-center gap-2.5 pb-6 font-['DM_Serif_Display',Georgia,serif] text-lg ${
          sky ? 'text-[#2b1a10]' : 'text-[#eeeef2] [text-shadow:0_1px_14px_rgba(9,9,11,0.9)]'
        }`}
      >
        <span aria-hidden="true" className="grid h-4 w-4 place-items-center rounded-full border border-current">
          <span
            className={`h-1.5 w-1.5 rounded-full ${
              sky
                ? 'bg-[#ffb46b] shadow-[0_0_10px_2px_rgba(255,170,90,0.7)]'
                : 'bg-[#a1a1aa] shadow-[0_0_10px_2px_rgba(161,161,170,0.65)]'
            }`}
          />
        </span>
        {label}
        {showPercent && progress != null && <span className="text-sm tabular-nums opacity-75">{Math.round(clamp(progress) * 100)}%</span>}
      </p>
    </div>
  );
}