'use client';

import * as React from 'react';
import * as THREE from 'three';

/**
 * Asteroid Belt Background — tumbling, irregular chipped-icosphere rocks,
 * fine dust, and stars drifting across the chat viewport without a central
 * planet sphere.
 */

export type StippleMode = 'dither' | 'halftone' | 'none';

export interface AsteroidBeltBackgroundProps {
  dark?: boolean;
  busy?: boolean;
  className?: string;
  stipple?: StippleMode;
  speed?: number;
}

function hexToRgb(hex: string): [number, number, number] {
  let h = String(hex).trim().replace(/^#/, '');
  if (/^[0-9a-f]{3}$/i.test(h)) h = h.replace(/./g, (c) => c + c);
  if (!/^[0-9a-f]{6}$/i.test(h)) return [0, 0, 0];
  const n = parseInt(h, 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

function approach(current: number, target: number, dt: number, rate: number) {
  const k = 1 - Math.exp(-Math.max(dt, 0) * rate);
  return current + (target - current) * k;
}

function idleDrift(t: number): [number, number] {
  return [0.35 * Math.sin(t * 0.11) + 0.12 * Math.sin(t * 0.27 + 1.7), 0.25 * Math.sin(t * 0.15 + 0.6)];
}

function rng(seed: number) {
  let a = Math.floor(seed * 9973 + 0x9e3779b9) >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const ORBIT_K = 0.24;

function beltDensity(r: number, inner: number, outer: number) {
  const t = (r - inner) / Math.max(outer - inner, 1e-3);
  if (t < 0 || t > 1) return 0;
  const ss = (a: number, b: number, x: number) => {
    const u = Math.max(0, Math.min(1, (x - a) / (b - a)));
    return u * u * (3 - 2 * u);
  };
  let e = ss(0, 0.12, t) * (1 - ss(0.72, 1, t));
  e *= 1 - 0.45 * Math.exp(-(((t - 0.38) / 0.035) ** 2));
  e *= 1 - 0.3 * Math.exp(-(((t - 0.63) / 0.02) ** 2));
  return e;
}

function rockSize(u: number, min = 0.006, max = 0.11, slope = 1.55) {
  const k = 1 - Math.pow(max / min, -slope);
  return min * Math.pow(1 - u * k, -1 / slope);
}

function icosphere(detail: number) {
  const t = (1 + Math.sqrt(5)) / 2;
  const verts: number[][] = [
    [-1, t, 0], [1, t, 0], [-1, -t, 0], [1, -t, 0],
    [0, -1, t], [0, 1, t], [0, -1, -t], [0, 1, -t],
    [t, 0, -1], [t, 0, 1], [-t, 0, -1], [-t, 0, 1],
  ].map(([x, y, z]) => {
    const l = Math.hypot(x, y, z);
    return [x / l, y / l, z / l];
  });
  let faces = [
    [0, 11, 5], [0, 5, 1], [0, 1, 7], [0, 7, 10], [0, 10, 11],
    [1, 5, 9], [5, 11, 4], [11, 10, 2], [10, 7, 6], [7, 1, 8],
    [3, 9, 4], [3, 4, 2], [3, 2, 6], [3, 6, 8], [3, 8, 9],
    [4, 9, 5], [2, 4, 11], [6, 2, 10], [8, 6, 7], [9, 8, 1],
  ];
  for (let d = 0; d < detail; d++) {
    const cache = new Map<string, number>();
    const mid = (a: number, b: number) => {
      const key = a < b ? `${a}_${b}` : `${b}_${a}`;
      const hit = cache.get(key);
      if (hit !== undefined) return hit;
      const [x, y, z] = [0, 1, 2].map((i) => (verts[a][i] + verts[b][i]) / 2);
      const l = Math.hypot(x, y, z);
      verts.push([x / l, y / l, z / l]);
      cache.set(key, verts.length - 1);
      return verts.length - 1;
    };
    const next: number[][] = [];
    for (const [a, b, c] of faces) {
      const ab = mid(a, b);
      const bc = mid(b, c);
      const ca = mid(c, a);
      next.push([a, ab, ca], [b, bc, ab], [c, ca, bc], [ab, bc, ca]);
    }
    faces = next;
  }
  return { verts, faces };
}

function valueNoise3(seed: number) {
  const h = (x: number, y: number, z: number) => {
    let n = (x * 374761393 + y * 668265263 + z * 1274126177 + seed * 69069) | 0;
    n = Math.imul(n ^ (n >>> 13), 1274126177);
    return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
  };
  const s = (u: number) => u * u * (3 - 2 * u);
  return (x: number, y: number, z: number) => {
    const X = Math.floor(x), Y = Math.floor(y), Z = Math.floor(z);
    const u = s(x - X), v = s(y - Y), w = s(z - Z);
    const l = (a: number, b: number, k: number) => a + (b - a) * k;
    return l(
      l(l(h(X, Y, Z), h(X + 1, Y, Z), u), l(h(X, Y + 1, Z), h(X + 1, Y + 1, Z), u), v),
      l(l(h(X, Y, Z + 1), h(X + 1, Y, Z + 1), u), l(h(X, Y + 1, Z + 1), h(X + 1, Y + 1, Z + 1), u), v),
      w,
    );
  };
}

function rockGeometry(detail: number, shapeSeed: number) {
  const { verts, faces } = icosphere(detail);
  const noise = valueNoise3(shapeSeed * 131 + 17);
  const rand = rng(shapeSeed * 7.31 + 3);
  const planes: [number, number, number, number][] = [];
  const chips = 4 + Math.floor(rand() * 4);
  for (let i = 0; i < chips; i++) {
    const z = rand() * 2 - 1;
    const a = rand() * Math.PI * 2;
    const r = Math.sqrt(1 - z * z);
    planes.push([r * Math.cos(a), r * Math.sin(a), z, 0.62 + rand() * 0.28]);
  }
  const pos = new Float32Array(verts.length * 3);
  verts.forEach(([x, y, z], i) => {
    const f = (k: number, o: number) => noise(x * k + o, y * k + o * 1.7, z * k - o);
    const d = 1 + 0.42 * (f(1.1, 3) - 0.5) + 0.2 * (f(2.6, 9) - 0.5) + 0.08 * (f(6, 21) - 0.5);
    let px = x * d, py = y * d, pz = z * d;
    for (const [nx, ny, nz, off] of planes) {
      const s = px * nx + py * ny + pz * nz;
      if (s > off) {
        const k = (s - off) * 0.92;
        px -= nx * k;
        py -= ny * k;
        pz -= nz * k;
      }
    }
    pos[i * 3] = px;
    pos[i * 3 + 1] = py;
    pos[i * 3 + 2] = pz;
  });
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setIndex(faces.flat());
  g.computeVertexNormals();
  return g;
}

const COMMON = /* glsl */ `
uniform vec3 uLight;
uniform float uIn;
uniform float uOut;
float hash13(vec3 p3) {
  p3 = fract(p3 * 0.1031);
  p3 += dot(p3, p3.zyx + 31.32);
  return fract((p3.x + p3.y) * p3.z);
}
float noise3(vec3 p) {
  vec3 i = floor(p), f = fract(p);
  vec3 u = f * f * (3.0 - 2.0 * f);
  float a = mix(mix(hash13(i), hash13(i + vec3(1, 0, 0)), u.x), mix(hash13(i + vec3(0, 1, 0)), hash13(i + vec3(1, 1, 0)), u.x), u.y);
  float b = mix(mix(hash13(i + vec3(0, 0, 1)), hash13(i + vec3(1, 0, 1)), u.x), mix(hash13(i + vec3(0, 1, 1)), hash13(i + vec3(1, 1, 1)), u.x), u.y);
  return mix(a, b, u.z);
}
float beltDensity(float r) {
  float t = (r - uIn) / (uOut - uIn);
  if (t < 0.0 || t > 1.0) return 0.0;
  float e = smoothstep(0.0, 0.12, t) * (1.0 - smoothstep(0.72, 1.0, t));
  e *= 1.0 - 0.45 * exp(-pow((t - 0.38) / 0.035, 2.0));
  e *= 1.0 - 0.3 * exp(-pow((t - 0.63) / 0.02, 2.0));
  return e;
}
`;

const ROCK_VERT = /* glsl */ `
attribute vec4 aOrbit;
attribute vec4 aSpin;
attribute vec4 aShape;
uniform float uTime;
uniform float uOmega;
varying vec3 vWorld;
varying vec3 vNormal;
varying vec3 vLocal;
varying float vTone;
varying float vSize;
mat3 axisAngle(vec3 a, float t) {
  float c = cos(t), s = sin(t), k = 1.0 - c;
  return mat3(
    c + a.x * a.x * k, a.y * a.x * k + a.z * s, a.z * a.x * k - a.y * s,
    a.x * a.y * k - a.z * s, c + a.y * a.y * k, a.z * a.y * k + a.x * s,
    a.x * a.z * k + a.y * s, a.y * a.z * k - a.x * s, c + a.z * a.z * k);
}
void main() {
  float r = aOrbit.x;
  float ang = aOrbit.y + uTime * uOmega * pow(r, -1.5);
  vec3 c = vec3(cos(ang) * r, aOrbit.z, -sin(ang) * r);
  mat3 R = axisAngle(normalize(aSpin.xyz), aSpin.w * uTime + aOrbit.y * 7.0);
  vec3 lp = R * (position * aShape.xyz) * aOrbit.w;
  vec3 ln = normalize(R * (normal / aShape.xyz));
  vec4 world = modelMatrix * vec4(c + lp, 1.0);
  vWorld = world.xyz;
  vNormal = normalize(mat3(modelMatrix) * ln);
  vLocal = position * aShape.xyz * 2.2 + aOrbit.y * 13.0;
  vTone = aShape.w;
  vSize = aOrbit.w;
  gl_Position = projectionMatrix * viewMatrix * world;
}
`;

const ROCK_FRAG = /* glsl */ `
varying vec3 vWorld;
varying vec3 vNormal;
varying vec3 vLocal;
varying float vTone;
varying float vSize;
void main() {
  vec3 n = normalize(vNormal);
  float h = (noise3(vLocal * 3.0) * 0.6 + noise3(vLocal * 8.0) * 0.4) * vSize * 0.14;
  vec3 dpx = dFdx(vWorld), dpy = dFdy(vWorld);
  vec3 r1 = cross(dpy, n), r2 = cross(n, dpx);
  float det = dot(dpx, r1);
  vec3 grad = sign(det) * (dFdx(h) * r1 + dFdy(h) * r2);
  n = normalize(abs(det) * n - grad);
  float ndl = dot(n, uLight);
  float lit = max(ndl, 0.0);
  float lum = vTone * (1.75 * lit + 0.045);
  gl_FragColor = vec4(vec3(lum), 1.0);
}
`;

const DUST_VERT = /* glsl */ `
attribute vec4 aOrbit;
attribute float aTone;
uniform float uTime;
uniform float uOmega;
uniform float uPx;
varying float vLum;
void main() {
  float r = aOrbit.x;
  float ang = aOrbit.y + uTime * uOmega * pow(r, -1.5);
  vec4 world = modelMatrix * vec4(cos(ang) * r, aOrbit.z, -sin(ang) * r, 1.0);
  vec4 mv = viewMatrix * world;
  float px = aOrbit.w * uPx / -mv.z;
  vLum = aTone * min(px * px, 1.0);
  gl_PointSize = max(px, 1.0);
  gl_Position = projectionMatrix * mv;
}
`;

const DUST_FRAG = /* glsl */ `
varying float vLum;
void main() {
  vec2 c = gl_PointCoord - 0.5;
  float a = smoothstep(0.5, 0.2, length(c));
  gl_FragColor = vec4(vec3(vLum * a), 1.0);
}
`;

const HAZE_VERT = /* glsl */ `
varying vec3 vLocal;
void main() {
  vLocal = position;
  gl_Position = projectionMatrix * viewMatrix * modelMatrix * vec4(position, 1.0);
}
`;

const HAZE_FRAG = /* glsl */ `
uniform float uTime;
uniform float uOmega;
uniform float uHaze;
uniform float uLayer;
varying vec3 vLocal;
void main() {
  float r = length(vLocal.xz);
  float ang = atan(-vLocal.z, vLocal.x) - uTime * uOmega * 0.3;
  vec3 q = vec3(cos(ang) * r, sin(ang) * r, uLayer) * 2.2;
  float n = noise3(q) * 0.6 + noise3(q * 2.7 + 5.0) * 0.4;
  float d = beltDensity(r) * smoothstep(0.22, 0.85, n);
  float lum = d * uHaze * 0.09;
  gl_FragColor = vec4(vec3(lum), 1.0);
}
`;

const STAR_VERT = /* glsl */ `
attribute vec2 aStar;
uniform float uDpr;
varying float vLum;
void main() {
  vLum = aStar.y;
  gl_PointSize = aStar.x * uDpr;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

const STAR_FRAG = /* glsl */ `
varying float vLum;
void main() {
  float a = smoothstep(0.5, 0.1, length(gl_PointCoord - 0.5));
  gl_FragColor = vec4(vec3(vLum * a), 1.0);
}
`;

const POST_VERT = /* glsl */ `
void main() { gl_Position = vec4(position.xy, 0.0, 1.0); }
`;

const POST_FRAG = /* glsl */ `
uniform sampler2D uScene;
uniform vec2 uRes;
uniform float uCell;
uniform float uMode;
uniform float uLevels;
uniform float uExposure;
uniform float uGrain;
uniform vec3 uInk;
uniform vec3 uBg;
float hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}
float ign(vec2 p) { return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715)))); }
float tone(vec2 uv) {
  float x = texture2D(uScene, uv).r;
  float l = 1.0 - exp(-x * uExposure * 2.4);
  return pow(clamp(l, 0.0, 1.0), 1.15);
}
void main() {
  vec2 fc = gl_FragCoord.xy;
  float v;
  if (uMode < 0.5) {
    vec2 cell = floor(fc / uCell);
    float L = tone((cell + 0.5) * uCell / uRes);
    L += uGrain * 0.012 * step(0.985, hash12(cell + 3.1));
    float thr = mix(ign(cell), hash12(cell), 0.45);
    float n = uLevels - 1.0;
    v = clamp(floor(L * n + thr) / n, 0.0, 1.0);
  } else if (uMode < 1.5) {
    float p = uCell * 2.4;
    mat2 R = mat2(0.7071, 0.7071, -0.7071, 0.7071);
    vec2 g = R * fc / p;
    vec2 id = floor(g) + 0.5;
    vec2 ctr = transpose(R) * (id * p);
    float L = tone(ctr / uRes);
    float rad = sqrt(L) * 0.72;
    float dist = length(g - id);
    float aa = 0.7 / p;
    v = smoothstep(rad + aa, rad - aa, dist);
  } else {
    float L = tone(fc / uRes);
    v = clamp(L + uGrain * 0.03 * (hash12(fc) - 0.5), 0.0, 1.0);
  }
  gl_FragColor = vec4(mix(uBg, uInk, v), 1.0);
}
`;

const FOV = 30;
const STIPPLES: StippleMode[] = ['dither', 'halftone', 'none'];

export default function AsteroidBeltBackground({
  dark = true,
  busy = false,
  className = '',
  stipple = 'dither',
  speed = 0.75,
}: AsteroidBeltBackgroundProps) {
  const canvasRef = React.useRef<HTMLCanvasElement | null>(null);
  const themeRef = React.useRef({ dark, busy, stipple, speed });
  themeRef.current = { dark, busy, stipple, speed };

  const [reduced, setReduced] = React.useState(false);

  React.useEffect(() => {
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    const sync = () => setReduced(mq.matches);
    sync();
    mq.addEventListener('change', sync);
    return () => mq.removeEventListener('change', sync);
  }, []);

  React.useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({ canvas, antialias: false, alpha: false, powerPreference: 'high-performance' });
    } catch {
      return;
    }
    renderer.setPixelRatio(1);
    renderer.autoClear = true;

    const disposables: { dispose: () => void }[] = [];
    const keep = <T extends { dispose: () => void }>(x: T) => {
      disposables.push(x);
      return x;
    };

    const seed = 7;
    const beltInner = 0.75;
    const beltOuter = 3.85;
    const thickness = 0.28;
    const rockCount = 3800;
    const dustCount = 26000;
    const starCount = 450;

    const rand = rng(seed);
    const gauss = () => {
      const u = Math.max(rand(), 1e-6);
      return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * rand());
    };

    const shared = {
      uLight: { value: new THREE.Vector3(-0.6, 0.55, 0.6).normalize() },
      uIn: { value: beltInner },
      uOut: { value: beltOuter },
      uTime: { value: 0 },
      uOmega: { value: ORBIT_K },
    };

    const makeMat = (
      vertexShader: string,
      fragmentShader: string,
      extra: Record<string, { value: unknown }>,
      opts: THREE.ShaderMaterialParameters = {},
    ) =>
      keep(
        new THREE.ShaderMaterial({
          uniforms: { ...shared, ...extra },
          vertexShader: COMMON + vertexShader,
          fragmentShader: COMMON + fragmentShader,
          ...opts,
        }),
      );

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(FOV, 1, 0.1, 400);
    const belt = new THREE.Group();
    scene.add(belt);

    // Rocks (no planet sphere)
    const rocks: { r: number; ph: number; y: number; s: number }[] = [];
    const clumps = Array.from({ length: 22 }, () => {
      let r = beltInner;
      for (let k = 0; k < 40; k++) {
        r = beltInner + rand() * (beltOuter - beltInner);
        if (rand() < beltDensity(r, beltInner, beltOuter)) break;
      }
      return { r, ph: rand() * Math.PI * 2 };
    });

    for (let i = 0; i < rockCount; i++) {
      let r = beltInner;
      let ph = rand() * Math.PI * 2;
      if (rand() < 0.3) {
        const c = clumps[Math.floor(rand() * clumps.length)];
        r = c.r + gauss() * 0.09;
        ph = c.ph + gauss() * 0.25;
      } else {
        for (let k = 0; k < 40; k++) {
          r = beltInner + rand() * (beltOuter - beltInner);
          if (rand() < beltDensity(r, beltInner, beltOuter)) break;
        }
      }
      const t = (r - beltInner) / (beltOuter - beltInner);
      const s = rockSize(rand()) * 1.1;
      const y = gauss() * thickness * (0.55 + 0.8 * t) * (s > 0.05 ? 0.5 : 1);
      rocks.push({ r, ph, y, s });
    }

    const SHAPES = 6;
    const classes = [
      { detail: 1, test: (s: number) => s < 0.016 },
      { detail: 2, test: (s: number) => s >= 0.016 && s < 0.045 },
      { detail: 3, test: (s: number) => s >= 0.045 },
    ];
    const rockMat = makeMat(ROCK_VERT, ROCK_FRAG, {});
    for (const cls of classes) {
      const members = rocks.filter((k) => cls.test(k.s));
      for (let shape = 0; shape < SHAPES; shape++) {
        const list = members.filter((_, i) => i % SHAPES === shape);
        if (!list.length) continue;
        const base = keep(rockGeometry(cls.detail, seed * 10 + shape));
        const g = keep(new THREE.InstancedBufferGeometry());
        g.index = base.index;
        g.setAttribute('position', base.getAttribute('position'));
        g.setAttribute('normal', base.getAttribute('normal'));
        const orbit = new Float32Array(list.length * 4);
        const spin = new Float32Array(list.length * 4);
        const form = new Float32Array(list.length * 4);
        list.forEach((k, i) => {
          orbit.set([k.r, k.ph, k.y, k.s], i * 4);
          const z = rand() * 2 - 1;
          const a = rand() * Math.PI * 2;
          const q = Math.sqrt(1 - z * z);
          const rate = (0.15 + rand() * 0.9) * (k.s > 0.05 ? 0.35 : 1) * (rand() < 0.5 ? -1 : 1);
          spin.set([q * Math.cos(a), q * Math.sin(a), z, rate], i * 4);
          const flat = 0.55 + rand() * 0.45;
          form.set([1 + rand() * 0.6, flat, 0.75 + rand() * 0.35, 0.5 + rand() * 0.5], i * 4);
        });
        g.setAttribute('aOrbit', new THREE.InstancedBufferAttribute(orbit, 4));
        g.setAttribute('aSpin', new THREE.InstancedBufferAttribute(spin, 4));
        g.setAttribute('aShape', new THREE.InstancedBufferAttribute(form, 4));
        g.instanceCount = list.length;
        const mesh = new THREE.Mesh(g, rockMat);
        mesh.frustumCulled = false;
        belt.add(mesh);
      }
    }

    const pxU = { value: 500 };

    // Dust grains
    {
      const orbit = new Float32Array(dustCount * 4);
      const toneArr = new Float32Array(dustCount);
      for (let i = 0; i < dustCount; i++) {
        let r = beltInner;
        for (let k = 0; k < 40; k++) {
          r = beltInner * 0.97 + rand() * (beltOuter * 1.06 - beltInner * 0.97);
          if (rand() < Math.max(beltDensity(r, beltInner, beltOuter), 0.04)) break;
        }
        const t = (r - beltInner) / (beltOuter - beltInner);
        orbit.set([r, rand() * Math.PI * 2, gauss() * thickness * (0.7 + 0.9 * t), 0.003 + rand() * rand() * 0.012], i * 4);
        toneArr[i] = 0.35 + rand() * 0.65;
      }
      const g = keep(new THREE.BufferGeometry());
      g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(dustCount * 3), 3));
      g.setAttribute('aOrbit', new THREE.BufferAttribute(orbit, 4));
      g.setAttribute('aTone', new THREE.BufferAttribute(toneArr, 1));
      const m = makeMat(DUST_VERT, DUST_FRAG, { uPx: pxU }, {
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      });
      const pts = new THREE.Points(g, m);
      pts.frustumCulled = false;
      belt.add(pts);
    }

    // Subtle belt haze
    const hazeGeo = keep(new THREE.RingGeometry(beltInner * 0.95, beltOuter * 1.04, 192, 12));
    hazeGeo.rotateX(-Math.PI / 2);
    [-0.5, 0, 0.5].forEach((k, i) => {
      const m = makeMat(HAZE_VERT, HAZE_FRAG, { uHaze: { value: 0.65 }, uLayer: { value: i * 3.7 } }, {
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        side: THREE.DoubleSide,
      });
      const mesh = new THREE.Mesh(hazeGeo, m);
      mesh.position.y = k * thickness;
      belt.add(mesh);
    });

    // Stars
    const starPos = new Float32Array(starCount * 3);
    const starAttr = new Float32Array(starCount * 2);
    for (let i = 0; i < starCount; i++) {
      const z = rand() * 2 - 1;
      const a = rand() * Math.PI * 2;
      const q = Math.sqrt(1 - z * z);
      starPos.set([q * Math.cos(a) * 150, z * 150, q * Math.sin(a) * 150], i * 3);
      const b = Math.pow(rand(), 3);
      starAttr.set([1 + b * 1.5, 0.12 + 0.65 * b], i * 2);
    }
    const starGeo = keep(new THREE.BufferGeometry());
    starGeo.setAttribute('position', new THREE.BufferAttribute(starPos, 3));
    starGeo.setAttribute('aStar', new THREE.BufferAttribute(starAttr, 2));
    const starMat = makeMat(STAR_VERT, STAR_FRAG, { uDpr: { value: 1 } }, {
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    const starPts = new THREE.Points(starGeo, starMat);
    starPts.frustumCulled = false;
    scene.add(starPts);

    // Post-processing
    const quadGeo = keep(new THREE.BufferGeometry());
    quadGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3));
    const orthoCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    const sceneTarget = keep(new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, samples: 4 }));
    const postMat = keep(
      new THREE.ShaderMaterial({
        uniforms: {
          uScene: { value: sceneTarget.texture },
          uRes: { value: new THREE.Vector2(1, 1) },
          uCell: { value: 2 },
          uMode: { value: 0 },
          uLevels: { value: 5 },
          uExposure: { value: 1 },
          uGrain: { value: 0.85 },
          uInk: { value: new THREE.Vector3() },
          uBg: { value: new THREE.Vector3() },
        },
        vertexShader: POST_VERT,
        fragmentShader: POST_FRAG,
        depthTest: false,
        depthWrite: false,
      }),
    );
    const postScene = new THREE.Scene();
    const postTri = new THREE.Mesh(quadGeo, postMat);
    postTri.frustumCulled = false;
    postScene.add(postTri);

    let width = 1;
    let height = 1;
    let dpr = 1;
    let quality = 1;

    const resize = () => {
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      width = Math.max(1, Math.floor(canvas.clientWidth * dpr));
      height = Math.max(1, Math.floor(canvas.clientHeight * dpr));
      renderer.setSize(width, height, false);
    };
    resize();

    const observer = new ResizeObserver(resize);
    observer.observe(canvas);

    let par: [number, number] = [0, 0];
    let target: [number, number] | null = null;
    let lastPointer = -Infinity;
    let time = 18;
    let clock = 0;
    let curSpeed = themeRef.current.speed;
    let curBusy = 0;
    let darkMix = themeRef.current.dark ? 1 : 0;
    const darkInk = hexToRgb('#d8d6d0');
    const lightInk = hexToRgb('#5e3c24');
    const darkBg = hexToRgb('#09090b');
    const lightBg = hexToRgb('#e0cab2');
    const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

    const onPointerMove = (e: PointerEvent) => {
      const w = Math.max(window.innerWidth, 1);
      const h = Math.max(window.innerHeight, 1);
      target = [
        Math.max(-1, Math.min(1, (e.clientX / w) * 2 - 1)),
        Math.max(-1, Math.min(1, 1 - (e.clientY / h) * 2)),
      ];
      lastPointer = clock;
    };
    window.addEventListener('pointermove', onPointerMove, { passive: true });

    const draw = () => {
      const { stipple: stippleMode } = themeRef.current;
      const sceneScale = (Math.min(dpr, 1.5) / dpr) * quality;
      const sw = Math.max(1, Math.round(width * sceneScale));
      const sh = Math.max(1, Math.round(height * sceneScale));
      if (sceneTarget.width !== sw || sceneTarget.height !== sh) sceneTarget.setSize(sw, sh);

      const la = (140 * Math.PI) / 180;
      shared.uLight.value.set(Math.cos(la) * 0.9, Math.sin(la) * 0.9, 0.28).normalize();
      shared.uTime.value = time;

      // Tilt and frame the belt so rocks sweep diagonally across the background
      belt.rotation.set((16 * Math.PI) / 180, 0, (24 * Math.PI) / 180, 'ZXY');
      belt.updateMatrixWorld();

      starMat.uniforms.uDpr.value = dpr * sceneScale;
      pxU.value = sh / (2 * Math.tan((FOV * Math.PI) / 360));

      // Frame wide enough that the diagonal asteroid stream sweeps across the sidebar too;
      // gently zoom in and pulse exposure while thinking/busy
      const dist = 3.75 - curBusy * 0.45;
      const yaw = par[0] * 0.1 + curBusy * Math.sin(clock * 1.4) * 0.04;
      const pitch = par[1] * 0.06 + curBusy * Math.cos(clock * 1.1) * 0.03;
      camera.position.set(
        Math.sin(yaw) * Math.cos(pitch) * dist,
        Math.sin(pitch) * dist + 0.25,
        Math.cos(yaw) * Math.cos(pitch) * dist,
      );
      camera.lookAt(0, 0, 0);
      camera.aspect = width / Math.max(height, 1);
      camera.updateProjectionMatrix();

      renderer.setRenderTarget(sceneTarget);
      renderer.setClearColor(0x000000, 1);
      renderer.clear();
      renderer.render(scene, camera);
      renderer.setRenderTarget(null);

      const u = postMat.uniforms;
      u.uRes.value.set(width, height);
      u.uCell.value = Math.max(1, Math.round(dpr));
      u.uMode.value = STIPPLES.indexOf(stippleMode);
      const pulse = curBusy * (0.16 + 0.12 * Math.sin(clock * 3.6));
      u.uExposure.value = lerp(0.8, 0.95, darkMix) + pulse;
      u.uInk.value.set(
        lerp(lightInk[0], darkInk[0], darkMix),
        lerp(lightInk[1], darkInk[1], darkMix),
        lerp(lightInk[2], darkInk[2], darkMix),
      );
      u.uBg.value.set(
        lerp(lightBg[0], darkBg[0], darkMix),
        lerp(lightBg[1], darkBg[1], darkMix),
        lerp(lightBg[2], darkBg[2], darkMix),
      );
      renderer.render(postScene, orthoCam);
    };

    let raf = 0;
    let last = performance.now();
    let slowFrames = 0;
    let sampled = 0;

    const frame = (now: number) => {
      raf = 0;
      if (document.hidden || reduced) return;
      const raw = now - last;
      const dt = Math.min(raw / 1000, 0.05);
      last = now;
      clock += dt;
      const targetDark = themeRef.current.dark ? 1 : 0;
      darkMix = approach(darkMix, targetDark, dt, 6.5);
      const targetBusy = themeRef.current.busy ? 1 : 0;
      curBusy = approach(curBusy, targetBusy, dt, 3.0);
      const targetSpeed = themeRef.current.busy ? Math.max(themeRef.current.speed * 4.8, 3.6) : themeRef.current.speed;
      curSpeed = approach(curSpeed, targetSpeed, dt, 2.6);
      time += dt * curSpeed;

      const idle = clock - lastPointer > 4;
      const goal = target && !idle ? target : idleDrift(clock);
      par = [approach(par[0], goal[0], dt, 1.8), approach(par[1], goal[1], dt, 1.8)];

      if (sampled < 300 && raw < 250) {
        sampled++;
        if (raw > 26) slowFrames++;
        if (sampled % 60 === 0) {
          if (slowFrames > 30 && quality > 0.55) quality *= 0.8;
          slowFrames = 0;
        }
      }

      draw();
      raf = requestAnimationFrame(frame);
    };

    const onVisibility = () => {
      if (document.hidden) {
        cancelAnimationFrame(raf);
        raf = 0;
      } else if (!reduced && !raf) {
        last = performance.now();
        raf = requestAnimationFrame(frame);
      }
    };
    document.addEventListener('visibilitychange', onVisibility);

    if (reduced) draw();
    else raf = requestAnimationFrame(frame);

    return () => {
      cancelAnimationFrame(raf);
      observer.disconnect();
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('pointermove', onPointerMove);
      for (const d of disposables) d.dispose();
      renderer.dispose();
    };
  }, [reduced]);

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className={`block h-full w-full ${className}`}
      style={{ maxWidth: 'none' }}
    />
  );
}
