'use client';

import * as React from 'react';
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { FullScreenQuad, Pass } from 'three/examples/jsm/postprocessing/Pass.js';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';

// ----------------------------------------------------------------------------
// config
// ----------------------------------------------------------------------------

/**
 * World layout of the loom. Everything runs along the +X axis:
 *
 *   X_START ── chaotic intake plume ── X_MOUTH ═ cone ═ X_NECK ═ barrels ═ X_B2 ── rods ── X_FLANGE ── braided cable ── X_END
 *
 * The same numbers are injected into every shader through GLSL_DEFINES so the
 * CPU-built lattice and the GPU-evaluated threads always agree.
 */

const X_START = -15.5;
const X_MOUTH = -2.6;
const X_NECK = -0.55;
const X_B1 = 0.75;
const X_B2 = 2.05;
const X_FLANGE = 3.15;
const X_END = 19.0;

/** Breakpoints of the thread parameter s∈[0,1]: more samples where threads curl. */
const S_MOUTH = 0.56;
const S_FLANGE = 0.78;

/** Lattice radii. */
const R_MOUTH = 1.62;
const R_NECK = 0.66;
const BARREL_PINCH = 0.1;

/** Thread envelope radii. */
const T_R_MOUTH = 1.16;
const T_R_CORE = 0.29;
const T_R_SPREAD = 7.6;

/** The white-hot point where every timeline is pulled together. */
const CORE_X = X_NECK - 0.3;

const clamp01 = (v: number) => Math.min(1, Math.max(0, v));

/** Radius of the lattice skin at x (matches latticeR() in GLSL). */
function latticeRadius(x: number): number {
  if (x <= X_NECK) {
    const t = clamp01((x - X_MOUTH) / (X_NECK - X_MOUTH));
    return R_NECK + (R_MOUTH - R_NECK) * Math.pow(1 - t, 1.7);
  }
  if (x <= X_B2) {
    const [a, b] = x <= X_B1 ? [X_NECK, X_B1] : [X_B1, X_B2];
    const t = (x - a) / (b - a);
    return R_NECK - BARREL_PINCH * Math.sin(Math.PI * t);
  }
  return R_NECK;
}

type QualityName = 'low' | 'medium' | 'high';

interface QualityProfile {
  threads: number;
  heroes: number;
  samples: number;
  sparks: number;
  dust: number;
  embers: number;
  stars: number;
  maxDpr: number;
  msaa: number;
}

const QUALITY: Record<QualityName, QualityProfile> = {
  low: { threads: 1500, heroes: 220, samples: 160, sparks: 900, dust: 1800, embers: 380, stars: 1200, maxDpr: 1.25, msaa: 2 },
  medium: { threads: 2600, heroes: 330, samples: 192, sparks: 1600, dust: 3200, embers: 650, stars: 1800, maxDpr: 1.6, msaa: 4 },
  high: { threads: 3800, heroes: 440, samples: 256, sparks: 2400, dust: 4800, embers: 900, stars: 2400, maxDpr: 2, msaa: 4 },
};

const g = (n: number) => `(${Number.isInteger(n) ? n.toFixed(1) : String(n)})`;

const GLSL_DEFINES = /* glsl */ `
#define X_START ${g(X_START)}
#define X_MOUTH ${g(X_MOUTH)}
#define X_NECK ${g(X_NECK)}
#define X_B1 ${g(X_B1)}
#define X_B2 ${g(X_B2)}
#define X_FLANGE ${g(X_FLANGE)}
#define X_END ${g(X_END)}
#define S_MOUTH ${g(S_MOUTH)}
#define S_FLANGE ${g(S_FLANGE)}
#define R_MOUTH ${g(R_MOUTH)}
#define R_NECK ${g(R_NECK)}
#define T_R_MOUTH ${g(T_R_MOUTH)}
#define T_R_CORE ${g(T_R_CORE)}
#define T_R_SPREAD ${g(T_R_SPREAD)}
#define CORE_X ${g(CORE_X)}
#ifndef PI
#define PI 3.141592653589793
#endif
#ifndef TAU
#define TAU 6.283185307179586
#endif
#ifndef sq
#define sq(x) ((x) * (x))
#endif
`;

// ----------------------------------------------------------------------------
// util
// ----------------------------------------------------------------------------

const TAU = Math.PI * 2;

/** Small, fast, seedable PRNG so the loom looks identical on every load. */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Standard normal sample (Box–Muller). */
function gaussian(rand: () => number): number {
  let u = 0;
  while (u === 0) u = rand();
  const v = rand();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(TAU * v);
}

const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

function smoothstep(a: number, b: number, x: number): number {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
}

const easeInOutCubic = (t: number) => {
  const x = clamp(t, 0, 1);
  return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
};
const easeInOutSine = (t: number) => -(Math.cos(Math.PI * clamp(t, 0, 1)) - 1) / 2;

/** Frame-rate independent exponential smoothing factor. */
const damp = (lambda: number, dt: number) => 1 - Math.exp(-lambda * dt);

// ----------------------------------------------------------------------------
// shared
// ----------------------------------------------------------------------------

interface SharedUniforms {
  uTime: THREE.IUniform<number>;
  uFlow: THREE.IUniform<number>;
  uPixelRatio: THREE.IUniform<number>;
  uResolution: THREE.IUniform<THREE.Vector2>;
  uFocus: THREE.IUniform<number>;
  uAperture: THREE.IUniform<number>;
  uReveal: THREE.IUniform<number>;
  uSurge: THREE.IUniform<number>;
  uIgnite: THREE.IUniform<number>;
  uHueShift: THREE.IUniform<number>;
}

function createShared(): SharedUniforms {
  return {
    uTime: { value: 0 },
    uFlow: { value: 1 },
    uPixelRatio: { value: 1 },
    uResolution: { value: new THREE.Vector2(1, 1) },
    uFocus: { value: 16 },
    uAperture: { value: 0.0035 },
    uReveal: { value: 100 },
    uSurge: { value: 100 },
    uIgnite: { value: 1 },
    uHueShift: { value: 0 },
  };
}

// ----------------------------------------------------------------------------
// palette
// ----------------------------------------------------------------------------

const STOPS: Array<[number, string]> = [
  [0.0, '#4b2bff'],
  [0.08, '#6f35ff'],
  [0.16, '#a43dff'],
  [0.24, '#e03cff'],
  [0.31, '#ff3fae'],
  [0.38, '#ff3f62'],
  [0.45, '#ff5a2a'],
  [0.52, '#ff8a2c'],
  [0.59, '#ffbe45'],
  [0.65, '#ffe27a'],
  [0.69, '#c9ff6e'],
  [0.75, '#3dffc0'],
  [0.82, '#2fe0ff'],
  [0.89, '#3aa2ff'],
  [0.95, '#4363ff'],
  [1.0, '#4b2bff'],
];

function hexToRgb(hex: string): [number, number, number] {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function createPaletteTexture(size = 256): THREE.DataTexture {
  const data = new Uint8Array(size * 4);
  const stops = STOPS.map(([t, hex]) => [t, ...hexToRgb(hex)] as const);
  for (let i = 0; i < size; i++) {
    const t = (i + 0.5) / size;
    let k = 0;
    while (k < stops.length - 2 && t > stops[k + 1][0]) k++;
    const a = stops[k];
    const b = stops[k + 1];
    const f = (t - a[0]) / Math.max(1e-6, b[0] - a[0]);
    const s = f * f * (3 - 2 * f);
    data[i * 4 + 0] = Math.round(a[1] + (b[1] - a[1]) * s);
    data[i * 4 + 1] = Math.round(a[2] + (b[2] - a[2]) * s);
    data[i * 4 + 2] = Math.round(a[3] + (b[3] - a[3]) * s);
    data[i * 4 + 3] = 255;
  }
  const tex = new THREE.DataTexture(data, size, 1, THREE.RGBAFormat, THREE.UnsignedByteType);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearFilter;
  tex.generateMipmaps = false;
  tex.needsUpdate = true;
  return tex;
}

// ----------------------------------------------------------------------------
// glsl/noise
// ----------------------------------------------------------------------------

const NOISE_GLSL = /* glsl */ `
vec3 mod289(vec3 x) { return x - floor(x * (1.0 / 289.0)) * 289.0; }
vec4 mod289(vec4 x) { return x - floor(x * (1.0 / 289.0)) * 289.0; }
vec4 permute(vec4 x) { return mod289(((x * 34.0) + 1.0) * x); }
vec4 taylorInvSqrt(vec4 r) { return 1.79284291400159 - 0.85373472095314 * r; }

float snoise(vec3 v) {
  const vec2 C = vec2(1.0 / 6.0, 1.0 / 3.0);
  const vec4 D = vec4(0.0, 0.5, 1.0, 2.0);
  vec3 i = floor(v + dot(v, C.yyy));
  vec3 x0 = v - i + dot(i, C.xxx);
  vec3 g = step(x0.yzx, x0.xyz);
  vec3 l = 1.0 - g;
  vec3 i1 = min(g.xyz, l.zxy);
  vec3 i2 = max(g.xyz, l.zxy);
  vec3 x1 = x0 - i1 + C.xxx;
  vec3 x2 = x0 - i2 + C.yyy;
  vec3 x3 = x0 - D.yyy;
  i = mod289(i);
  vec4 p = permute(permute(permute(
            i.z + vec4(0.0, i1.z, i2.z, 1.0))
          + i.y + vec4(0.0, i1.y, i2.y, 1.0))
          + i.x + vec4(0.0, i1.x, i2.x, 1.0));
  float n_ = 0.142857142857;
  vec3 ns = n_ * D.wyz - D.xzx;
  vec4 j = p - 49.0 * floor(p * ns.z * ns.z);
  vec4 x_ = floor(j * ns.z);
  vec4 y_ = floor(j - 7.0 * x_);
  vec4 x = x_ * ns.x + ns.yyyy;
  vec4 y = y_ * ns.x + ns.yyyy;
  vec4 h = 1.0 - abs(x) - abs(y);
  vec4 b0 = vec4(x.xy, y.xy);
  vec4 b1 = vec4(x.zw, y.zw);
  vec4 s0 = floor(b0) * 2.0 + 1.0;
  vec4 s1 = floor(b1) * 2.0 + 1.0;
  vec4 sh = -step(h, vec4(0.0));
  vec4 a0 = b0.xzyw + s0.xzyw * sh.xxyy;
  vec4 a1 = b1.xzyw + s1.xzyw * sh.zzww;
  vec3 p0 = vec3(a0.xy, h.x);
  vec3 p1 = vec3(a0.zw, h.y);
  vec3 p2 = vec3(a1.xy, h.z);
  vec3 p3 = vec3(a1.zw, h.w);
  vec4 norm = taylorInvSqrt(vec4(dot(p0, p0), dot(p1, p1), dot(p2, p2), dot(p3, p3)));
  p0 *= norm.x;
  p1 *= norm.y;
  p2 *= norm.z;
  p3 *= norm.w;
  vec4 m = max(0.6 - vec4(dot(x0, x0), dot(x1, x1), dot(x2, x2), dot(x3, x3)), 0.0);
  m = m * m;
  return 42.0 * dot(m * m, vec4(dot(p0, x0), dot(p1, x1), dot(p2, x2), dot(p3, x3)));
}

vec3 snoise3(vec3 p) {
  return vec3(
    snoise(p),
    snoise(p + vec3(31.416, -47.853, 12.793)),
    snoise(p + vec3(-23.721, 19.137, 61.423))
  );
}

float hash11(float p) {
  p = fract(p * 0.1031);
  p *= p + 33.33;
  p *= p + p;
  return fract(p);
}

float hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

float hash13(vec3 p3) {
  p3 = fract(p3 * 0.1031);
  p3 += dot(p3, p3.zyx + 31.32);
  return fract((p3.x + p3.y) * p3.z);
}
`;

// ----------------------------------------------------------------------------
// glsl/path
// ----------------------------------------------------------------------------

const PATH_GLSL = /* glsl */ `
float sToX(float s) {
  if (s < S_MOUTH) return mix(X_START, X_MOUTH, s / S_MOUTH);
  if (s < S_FLANGE) return mix(X_MOUTH, X_FLANGE, (s - S_MOUTH) / (S_FLANGE - S_MOUTH));
  return mix(X_FLANGE, X_END, (s - S_FLANGE) / (1.0 - S_FLANGE));
}

float intakeU(float x) {
  return clamp((X_MOUTH - x) / (X_MOUTH - X_START), 0.0, 1.0);
}

float envelope(float x) {
  if (x < X_MOUTH) return mix(T_R_MOUTH, T_R_SPREAD, pow(intakeU(x), 1.35));
  float r = mix(T_R_MOUTH, T_R_CORE, smoothstep(X_MOUTH, X_NECK, x));
  float o = max(x - X_FLANGE, 0.0);
  return r + o * 0.010 + o * o * 0.0009;
}

float heatAt(float x) {
  return smoothstep(X_MOUTH - 3.2, X_MOUTH + 0.4, x) * (1.0 - smoothstep(X_FLANGE - 0.4, X_FLANGE + 3.5, x));
}

float latticeR(float x) {
  if (x <= X_NECK) {
    float t = clamp((x - X_MOUTH) / (X_NECK - X_MOUTH), 0.0, 1.0);
    return R_NECK + (R_MOUTH - R_NECK) * pow(1.0 - t, 1.7);
  }
  return R_NECK;
}
`;

// ----------------------------------------------------------------------------
// atmosphere/Nebula
// ----------------------------------------------------------------------------

const NEBULA_VERT = /* glsl */ `
varying vec3 vDir;
void main() {
  vDir = position;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

const NEBULA_FRAG = /* glsl */ `
uniform float uLightSky;
varying vec3 vDir;
${NOISE_GLSL}

float fbm(vec3 p) {
  float a = 0.5;
  float s = 0.0;
  for (int i = 0; i < 6; i++) {
    s += a * snoise(p);
    p = p * 2.03 + vec3(1.7, -2.3, 0.9);
    a *= 0.5;
  }
  return s;
}

vec3 starField(vec3 d) {
  vec3 col = vec3(0.0);
  for (int layer = 0; layer < 2; layer++) {
    float scale = layer == 0 ? 170.0 : 380.0;
    vec3 p = d * scale;
    vec3 cell = floor(p);
    vec3 f = fract(p) - 0.5;
    float h = hash13(cell + float(layer) * 17.0);
    if (h > 0.984) {
      vec3 jitter = vec3(hash13(cell + 1.3), hash13(cell + 2.7), hash13(cell + 5.1)) - 0.5;
      float dist = length(f - jitter * 0.6);
      float b = pow(hash13(cell + 9.1), 5.0) * 1.6 + 0.06;
      vec3 tint = mix(vec3(0.7, 0.8, 1.0), vec3(1.0, 0.84, 0.66), hash13(cell + 3.3));
      col += exp(-dist * dist * 70.0) * b * tint;
    }
  }
  return col;
}

void main() {
  vec3 d = normalize(vDir);
  vec3 q = d * 1.9;
  vec3 w = vec3(fbm(q + vec3(1.7, 9.2, 3.1)), fbm(q + vec3(8.3, 2.8, 5.5)), fbm(q + vec3(4.1, 6.3, 1.2)));
  float n = fbm(q + w * 1.5);
  float n2 = fbm(q * 2.1 + w * 2.2 + vec3(7.0));
  float clouds = smoothstep(-0.1, 0.85, n);
  float wisps = smoothstep(0.1, 0.85, n2);

  float c = max(dot(d, normalize(vec3(-0.06, -0.04, -1.0))), 0.0);
  float warm = pow(c, 70.0);
  float warmWide = pow(c, 14.0);
  float side = d.x / max(-d.z, 0.25);
  float left = smoothstep(0.05, -0.75, side);
  float right = smoothstep(-0.05, 0.75, side);

  if (uLightSky > 0.5) {
    vec3 skyTop = vec3(0.40, 0.26, 0.19);
    vec3 skyHorizon = vec3(0.78, 0.56, 0.38);
    vec3 skyBase = mix(skyHorizon, skyTop, smoothstep(-0.25, 0.65, d.y));
    vec3 sunGlow = vec3(1.0, 0.72, 0.42) * pow(c, 8.0) * 0.34 + vec3(1.0, 0.86, 0.62) * pow(c, 42.0) * 0.4;
    float cloudBody = smoothstep(-0.05, 0.72, n);
    float cirrus = smoothstep(0.18, 0.85, n2);
    float fineWisp = smoothstep(0.22, 0.86, fbm(q * 3.4 + w * 1.9 + vec3(4.2)));
    float cloudMask = clamp(cloudBody * 0.72 + cirrus * 0.35 + fineWisp * 0.20, 0.0, 1.0);
    vec3 cloudShadow = vec3(0.58, 0.42, 0.32);
    vec3 cloudLit = vec3(0.95, 0.80, 0.62);
    vec3 cloudCol = mix(cloudShadow, cloudLit, clamp(wisps * 0.65 + fineWisp * 0.4 + pow(c, 6.0) * 0.35, 0.0, 1.0));
    gl_FragColor = vec4(mix(skyBase + sunGlow, cloudCol, cloudMask), 1.0);
    return;
  }

  vec3 col = vec3(0.0018, 0.0024, 0.0065);
  col += vec3(0.010, 0.010, 0.030) * clouds;
  col += vec3(0.055, 0.016, 0.08) * wisps * clouds * (0.25 + left);
  col += vec3(0.06, 0.008, 0.02) * wisps * left * smoothstep(0.25, -0.35, d.y);
  col += vec3(0.006, 0.022, 0.055) * clouds * (0.2 + right);
  col += vec3(0.30, 0.12, 0.035) * clouds * warmWide * 0.55;
  col += vec3(0.55, 0.26, 0.09) * warm * (0.35 + clouds);

  float lanes = smoothstep(0.2, 0.7, fbm(q * 3.1 + w * 2.6 + vec3(3.3)));
  col *= 1.0 - lanes * 0.6;
  col += starField(d) * (1.0 - clouds * 0.5) * 0.7;
  gl_FragColor = vec4(col, 1.0);
}
`;

function bakeNebula(renderer: THREE.WebGLRenderer, size = 1024, lightSky = false): {
  background: THREE.CubeTexture;
  environment: THREE.Texture;
  dispose: () => void;
} {
  const scene = new THREE.Scene();
  const material = new THREE.ShaderMaterial({
    uniforms: { uLightSky: { value: lightSky ? 1 : 0 } },
    vertexShader: NEBULA_VERT,
    fragmentShader: NEBULA_FRAG,
    side: THREE.BackSide,
    depthWrite: false,
  });
  const sphere = new THREE.Mesh(new THREE.SphereGeometry(10, 96, 48), material);
  scene.add(sphere);

  const cubeTarget = new THREE.WebGLCubeRenderTarget(size, {
    type: THREE.HalfFloatType,
    generateMipmaps: true,
    minFilter: THREE.LinearMipmapLinearFilter,
    magFilter: THREE.LinearFilter,
  });
  const cubeCamera = new THREE.CubeCamera(0.1, 100, cubeTarget);
  cubeCamera.update(renderer, scene);

  const pmrem = new THREE.PMREMGenerator(renderer);
  const envTarget = pmrem.fromCubemap(cubeTarget.texture);
  pmrem.dispose();

  sphere.geometry.dispose();
  material.dispose();

  return {
    background: cubeTarget.texture,
    environment: envTarget.texture,
    dispose: () => {
      cubeTarget.dispose();
      envTarget.dispose();
    },
  };
}

// ----------------------------------------------------------------------------
// atmosphere/Particles
// ----------------------------------------------------------------------------

const DOF_GLSL = /* glsl */ `
float cocPx(float viewZ) {
  return min(uAperture * abs(viewZ - uFocus) / viewZ * uResolution.y, 28.0 * uPixelRatio);
}
`;

const BOKEH_FRAG = /* glsl */ `
varying vec3 vColor;
varying float vBokeh;
void main() {
  vec2 c = gl_PointCoord * 2.0 - 1.0;
  float r = length(c);
  if (r > 1.0) discard;
  float soft = exp(-r * r * 4.0);
  float disc = smoothstep(1.0, 0.8, r) * (0.7 + 0.3 * smoothstep(0.45, 0.95, r));
  float a = mix(soft, disc * 0.55, vBokeh);
  gl_FragColor = vec4(vColor * a, 1.0);
}
`;

function makePoints(
  count: number,
  attrs: Record<string, { array: Float32Array; size: number }>,
  material: THREE.ShaderMaterial,
): THREE.Points<THREE.BufferGeometry, THREE.ShaderMaterial> {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(count * 3), 3));
  for (const [name, { array, size }] of Object.entries(attrs)) {
    geometry.setAttribute(name, new THREE.BufferAttribute(array, size));
  }
  const points = new THREE.Points(geometry, material);
  points.frustumCulled = false;
  return points;
}

const STAR_VERT = /* glsl */ `
attribute vec4 aStar;
uniform float uTime;
uniform float uPixelRatio;
uniform float uIntensity;
varying vec3 vColor;
varying float vBokeh;
void main() {
  vec3 p = normalize(aStar.xyz) * 150.0;
  vec4 mv = modelViewMatrix * vec4(p, 1.0);
  gl_Position = projectionMatrix * mv;
  float s = aStar.w;
  float size = mix(1.0, 2.6, pow(fract(s * 13.7), 6.0));
  float tw = 0.6 + 0.4 * sin(uTime * (0.6 + fract(s * 7.1) * 2.4) + s * 40.0);
  gl_PointSize = size * uPixelRatio * 2.2;
  vec3 tint = mix(vec3(0.72, 0.8, 1.0), vec3(1.0, 0.82, 0.64), fract(s * 3.3));
  vColor = tint * tw * uIntensity * (0.25 + pow(fract(s * 29.1), 3.0) * 1.6);
  vBokeh = 0.0;
}
`;

class Stars {
  readonly points: THREE.Points<THREE.BufferGeometry, THREE.ShaderMaterial>;
  readonly uniforms = { uIntensity: { value: 1 } };

  constructor(count: number, shared: SharedUniforms) {
    const rand = mulberry32(3);
    const star = new Float32Array(count * 4);
    for (let i = 0; i < count; i++) {
      const u = rand() * 2 - 1;
      const phi = rand() * TAU;
      const s = Math.sqrt(1 - u * u);
      star.set([Math.cos(phi) * s, u, Math.sin(phi) * s, rand()], i * 4);
    }
    const material = new THREE.ShaderMaterial({
      uniforms: { ...this.uniforms, uTime: shared.uTime, uPixelRatio: shared.uPixelRatio },
      vertexShader: STAR_VERT,
      fragmentShader: BOKEH_FRAG,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    this.points = makePoints(count, { aStar: { array: star, size: 4 } }, material);
    this.points.renderOrder = 0;
  }
}

const DUST_VERT = /* glsl */ `
${GLSL_DEFINES}
attribute vec4 aSeed;
uniform float uTime;
uniform float uFlow;
uniform float uPixelRatio;
uniform vec2 uResolution;
uniform float uFocus;
uniform float uAperture;
uniform float uIgnite;
uniform float uIntensity;
uniform vec3 uBoxMin;
uniform vec3 uBoxSize;
varying vec3 vColor;
varying float vBokeh;
${NOISE_GLSL}
${DOF_GLSL}
void main() {
  vec3 p = uBoxMin + aSeed.xyz * uBoxSize;
  float drift = uTime * uFlow * (0.08 + aSeed.w * 0.12);
  p.x = uBoxMin.x + mod(p.x - uBoxMin.x + drift, uBoxSize.x);
  p += snoise3(p * 0.13 + vec3(0.0, uTime * 0.02, uTime * 0.015)) * 0.7;

  vec4 mv = modelViewMatrix * vec4(p, 1.0);
  gl_Position = projectionMatrix * mv;
  float viewZ = max(-mv.z, 0.1);
  float coc = cocPx(viewZ);
  float size = mix(0.8, 2.0, aSeed.w) * uPixelRatio * clamp(uFocus / viewZ, 0.6, 2.5);
  float total = size + coc;
  gl_PointSize = max(total, 1.0) * 2.0;

  float dCore = length(p - vec3(CORE_X, 0.0, 0.0));
  float lit = 0.035 + 3.2 * uIgnite / (1.0 + dCore * dCore * 0.32);
  float edge = smoothstep(0.0, 1.5, p.x - uBoxMin.x) * smoothstep(0.0, 1.5, uBoxMin.x + uBoxSize.x - p.x);
  vec3 warm = vec3(1.0, 0.66, 0.38);
  vec3 cool = vec3(0.55, 0.6, 1.0);
  vec3 col = mix(cool, warm, clamp(2.2 / (1.0 + dCore * 0.35), 0.0, 1.0));
  float energy = (size * size) / max(total * total, 1e-3);
  vColor = col * lit * uIntensity * edge * max(energy, 0.03) * (0.5 + 0.5 * sin(uTime * (0.5 + aSeed.w) + aSeed.x * 50.0) * 0.6 + 0.3);
  vBokeh = smoothstep(4.0, 16.0, coc);
}
`;

class Dust {
  readonly points: THREE.Points<THREE.BufferGeometry, THREE.ShaderMaterial>;
  readonly uniforms = { uIntensity: { value: 1 } };

  constructor(count: number, shared: SharedUniforms) {
    const rand = mulberry32(11);
    const seed = new Float32Array(count * 4);
    for (let i = 0; i < count; i++) seed.set([rand(), rand(), rand(), rand()], i * 4);
    const material = new THREE.ShaderMaterial({
      uniforms: {
        ...this.uniforms,
        uTime: shared.uTime,
        uFlow: shared.uFlow,
        uPixelRatio: shared.uPixelRatio,
        uResolution: shared.uResolution,
        uFocus: shared.uFocus,
        uAperture: shared.uAperture,
        uIgnite: shared.uIgnite,
        uBoxMin: { value: new THREE.Vector3(-15, -7.5, -11) },
        uBoxSize: { value: new THREE.Vector3(32, 15, 20.5) },
      },
      vertexShader: DUST_VERT,
      fragmentShader: BOKEH_FRAG,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    this.points = makePoints(count, { aSeed: { array: seed, size: 4 } }, material);
    this.points.renderOrder = 4;
  }
}

const EMBER_VERT = /* glsl */ `
${GLSL_DEFINES}
attribute vec4 aSeed;
uniform float uTime;
uniform float uPixelRatio;
uniform vec2 uResolution;
uniform float uFocus;
uniform float uAperture;
uniform float uIgnite;
uniform float uIntensity;
uniform float uBurst;
varying vec3 vColor;
varying float vBokeh;
${NOISE_GLSL}
${PATH_GLSL}
${DOF_GLSL}
void main() {
  float life = mix(2.6, 6.5, aSeed.x);
  float t = uTime / life + aSeed.y;
  float age = fract(t);
  float cycle = floor(t);
  float h1 = hash11(aSeed.z * 91.7 + cycle * 1.37);
  float h2 = hash11(aSeed.w * 53.1 + cycle * 2.11);
  float h3 = hash11(aSeed.x * 17.9 + cycle * 0.73);

  float sx = mix(X_MOUTH - 0.9, X_NECK + 1.4, h1 * h1);
  float ang = h2 * TAU;
  float rad = latticeR(sx) * mix(0.55, 1.05, h3);
  vec3 p0 = vec3(sx, sin(ang) * rad, cos(ang) * rad);
  vec3 radialDir = normalize(vec3(0.0, p0.y, p0.z) + 1e-4);
  vec3 vel = radialDir * mix(0.2, 1.05, h3) * (1.0 + uBurst * 2.0) + vec3(mix(-0.45, 0.15, h1), 0.3, 0.0);
  vec3 p = p0 + vel * age * life * 0.5;
  p += snoise3(p * 0.6 + vec3(0.0, uTime * 0.25, 0.0)) * 0.45 * age;

  vec4 mv = modelViewMatrix * vec4(p, 1.0);
  gl_Position = projectionMatrix * mv;
  float viewZ = max(-mv.z, 0.1);
  float coc = cocPx(viewZ);
  float size = mix(0.9, 2.6, h3) * (1.0 - age * 0.6) * uPixelRatio * clamp(uFocus / viewZ, 0.6, 2.0);
  float total = size + coc;
  gl_PointSize = max(total, 1.0) * 2.0;

  float flicker = 0.65 + 0.35 * sin(uTime * (8.0 + h1 * 18.0) + h2 * 50.0);
  vec3 col = mix(vec3(1.0, 0.88, 0.6), vec3(1.0, 0.32, 0.06), smoothstep(0.0, 0.7, age));
  float fade = smoothstep(0.0, 0.06, age) * pow(1.0 - age, 1.6);
  float energy = (size * size) / max(total * total, 1e-3);
  vColor = col * fade * flicker * uIntensity * uIgnite * energy * 2.4;
  vBokeh = smoothstep(4.0, 16.0, coc);
}
`;

class Embers {
  readonly points: THREE.Points<THREE.BufferGeometry, THREE.ShaderMaterial>;
  readonly uniforms = { uIntensity: { value: 1 }, uBurst: { value: 0 } };

  constructor(count: number, shared: SharedUniforms) {
    const rand = mulberry32(17);
    const seed = new Float32Array(count * 4);
    for (let i = 0; i < count; i++) seed.set([rand(), rand(), rand(), rand()], i * 4);
    const material = new THREE.ShaderMaterial({
      uniforms: {
        ...this.uniforms,
        uTime: shared.uTime,
        uPixelRatio: shared.uPixelRatio,
        uResolution: shared.uResolution,
        uFocus: shared.uFocus,
        uAperture: shared.uAperture,
        uIgnite: shared.uIgnite,
      },
      vertexShader: EMBER_VERT,
      fragmentShader: BOKEH_FRAG,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    this.points = makePoints(count, { aSeed: { array: seed, size: 4 } }, material);
    this.points.renderOrder = 4;
  }
}

// ----------------------------------------------------------------------------
// threads/ThreadField
// ----------------------------------------------------------------------------

interface ThreadFieldOptions {
  count: number;
  heroes: number;
  samples: number;
  seed?: number;
}

const HUE_BANDS: Array<[number, number, number]> = [
  [0.23, 0.0, 0.15],
  [0.11, 0.18, 0.34],
  [0.23, 0.39, 0.56],
  [0.12, 0.57, 0.64],
  [0.04, 0.67, 0.71],
  [0.2, 0.74, 0.86],
  [0.08, 0.87, 0.97],
];
const HUE_TOTAL = HUE_BANDS.reduce((s, b) => s + b[0], 0);

function pickHue(rand: () => number): number {
  let r = rand() * HUE_TOTAL;
  for (const [w, a, b] of HUE_BANDS) {
    if (r < w) return a + rand() * (b - a);
    r -= w;
  }
  return rand();
}

function buildParams(count: number, heroes: number, seed: number): Float32Array {
  const rand = mulberry32(seed);
  const data = new Float32Array(count * 16);

  const clusterCount = Math.max(24, Math.round(count / 15));
  const clusters = Array.from({ length: clusterCount }, () => ({
    theta: rand() * TAU,
    rho: Math.sqrt(rand()) * 0.97,
    hue: pickHue(rand),
    spread: 0.025 + rand() * 0.075,
  }));

  for (let i = 0; i < count; i++) {
    const hero = i < heroes;
    const c = clusters[Math.floor(rand() * clusterCount)];
    let lx = Math.cos(c.theta) * c.rho + gaussian(rand) * c.spread;
    let ly = Math.sin(c.theta) * c.rho + gaussian(rand) * c.spread;
    const lr = Math.hypot(lx, ly);
    if (lr > 1) {
      lx /= lr;
      ly /= lr;
    }
    const theta = Math.atan2(ly, lx);
    const rho = Math.min(1, Math.hypot(lx, ly));

    const hue = (c.hue + gaussian(rand) * 0.022 + 1) % 1;
    const intensity = hero ? 0.1 + Math.pow(rand(), 2) * 0.32 : 0.016 + Math.pow(rand(), 3) * 0.09;
    const width = hero ? 1.4 + rand() * 2.0 : 0.6 + rand() * 0.5;
    const sStart = hero ? (rand() < 0.86 ? 0 : rand() * 0.28) : rand() < 0.6 ? 0 : rand() * 0.42;

    const isLoop = sStart < 0.12 && rand() < (hero ? 0.07 : 0.025);
    const loopX = -10.5 + rand() * 6.0;
    const loopHW = 0.85 + rand() * 0.7;
    const loopR = isLoop ? 0.22 + rand() * 0.36 : 0;
    const loopPlane = (rand() < 0.5 ? 0 : Math.PI) + gaussian(rand) * 0.45;

    const fray = rand() < 0.14 ? 0.45 + rand() * 0.85 : 0.03 + rand() * 0.1;
    const pulseSpeed = 1.5 + rand() * 2.4;
    const pulsePhase = rand();
    const cableVis = (hero && rand() < 0.55) || rand() < 0.04 ? 1 : 0;

    data.set(
      [
        theta, rho, rand(), rand(),
        hue, intensity, width, sStart,
        loopX, loopHW, loopR, loopPlane,
        fray, pulseSpeed, pulsePhase, cableVis,
      ],
      i * 16,
    );
  }
  return data;
}

const COMPUTE_VERT = /* glsl */ `
void main() {
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
`;

const COMPUTE_FRAG = /* glsl */ `
${GLSL_DEFINES}
uniform sampler2D uParams;
uniform float uTime;
uniform float uFlow;
uniform float uChaos;
uniform float uSpin;
uniform float uSamples;
uniform float uSurge;
uniform vec3 uRayOrigin;
uniform vec3 uRayDir;
uniform float uPointer;

${NOISE_GLSL}
${PATH_GLSL}

void main() {
  ivec2 id = ivec2(gl_FragCoord.xy);
  int ti = id.y;
  float s = float(id.x) / (uSamples - 1.0);

  vec4 pa = texelFetch(uParams, ivec2(0, ti), 0);
  vec4 pl = texelFetch(uParams, ivec2(2, ti), 0);
  vec4 pf = texelFetch(uParams, ivec2(3, ti), 0);

  float x = sToX(s);
  float u = intakeU(x);
  float tf = uTime * uFlow;

  float wind = smoothstep(X_MOUTH - 1.6, X_NECK + 0.8, x);
  float outX = max(x - X_FLANGE, 0.0);
  float ang = pa.x + wind * (2.6 + uSpin) + outX * 0.32;
  float r = envelope(x) * pa.y;

  float front = X_START + uSurge * 9.5;
  float shock = exp(-sq((x - front) / 1.3)) * (1.0 - smoothstep(2.0, 3.2, uSurge)) * u;
  r *= 1.0 + shock * 0.24;

  vec3 pos = vec3(x, sin(ang) * r, cos(ang) * r);

  if (u > 0.0) {
    vec2 lane = vec2(cos(pa.x), sin(pa.x)) * pa.y;
    float A = uChaos * 2.45 * pow(u, 1.05);
    vec3 q = vec3(x * 0.21 - tf * 0.055, lane * 1.3);
    vec3 w = snoise3(q * 0.55 + vec3(3.1, 7.7, 1.9 + tf * 0.015));
    vec3 n = snoise3(q + w * 0.65);
    pos += vec3(n.x * 0.32, n.y + 0.22 * sin(x * 0.27 + 1.3), n.z) * A;

    float fa = uChaos * 0.7 * pow(u, 1.55);
    vec3 n2 = snoise3(vec3(x * 0.6 - tf * 0.16, pa.z * 17.0, pa.w * 11.0));
    pos += vec3(n2.x * 0.25, n2.y, n2.z) * fa;

    if (pl.z > 0.0) {
      float lt = clamp((x - (pl.x - pl.y)) / (2.0 * pl.y), 0.0, 1.0);
      float e = lt * lt * (3.0 - 2.0 * lt);
      float la = e * TAU;
      float R = pl.z * (0.82 + 0.18 * sin(tf * 0.45 + pa.z * TAU));
      vec2 lo = vec2(-sin(la) * R, (1.0 - cos(la)) * R);
      pos.x += lo.x;
      pos.y += lo.y * cos(pl.w);
      pos.z += lo.y * sin(pl.w);
    }
  }

  float o = smoothstep(X_FLANGE + 1.5, X_END - 2.5, x);
  if (o > 0.0) {
    vec3 n3 = snoise3(vec3(x * 0.32 - tf * 0.4, pa.z * 9.1, pa.w * 3.3));
    pos.yz += n3.yz * o * pf.x * 1.6;
  }
  pos.y += sin(x * 0.9 + tf * 0.8 + pa.z * TAU) * 0.01;

  float infl = 0.0;
  if (uPointer > 0.001) {
    vec3 rel = pos - uRayOrigin;
    vec3 perp = rel - uRayDir * dot(rel, uRayDir);
    float d = length(perp);
    float R = 1.35 * (0.7 + 0.6 * pa.w) * (0.85 + 0.15 * sin(x * 3.1 + pa.z * TAU + uTime * 1.3));
    float k = uPointer * (1.0 - smoothstep(X_MOUTH - 2.2, X_MOUTH + 0.2, x));
    float f = k * sq(max(1.0 - d / R, 0.0));
    vec3 dir = d > 1e-4 ? perp / d : vec3(0.0, 1.0, 0.0);
    pos += dir * f * R * 0.75;
    infl = f;
  }

  gl_FragColor = vec4(pos, infl);
}
`;

class ThreadField {
  readonly count: number;
  readonly heroes: number;
  readonly samples: number;
  readonly paramsTexture: THREE.DataTexture;
  readonly target: THREE.WebGLRenderTarget;
  readonly uniforms: {
    uParams: THREE.IUniform<THREE.Texture>;
    uSamples: THREE.IUniform<number>;
    uChaos: THREE.IUniform<number>;
    uSpin: THREE.IUniform<number>;
    uRayOrigin: THREE.IUniform<THREE.Vector3>;
    uRayDir: THREE.IUniform<THREE.Vector3>;
    uPointer: THREE.IUniform<number>;
  };

  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private readonly material: THREE.ShaderMaterial;
  private readonly quad: THREE.Mesh;

  constructor(renderer: THREE.WebGLRenderer, opts: ThreadFieldOptions, shared: SharedUniforms) {
    this.count = opts.count;
    this.heroes = Math.min(opts.heroes, opts.count);
    this.samples = opts.samples;

    const params = buildParams(this.count, this.heroes, opts.seed ?? 20261126);
    this.paramsTexture = new THREE.DataTexture(params, 4, this.count, THREE.RGBAFormat, THREE.FloatType);
    this.paramsTexture.minFilter = THREE.NearestFilter;
    this.paramsTexture.magFilter = THREE.NearestFilter;
    this.paramsTexture.generateMipmaps = false;
    this.paramsTexture.needsUpdate = true;

    const floatRenderable = renderer.extensions.has('EXT_color_buffer_float');
    this.target = new THREE.WebGLRenderTarget(this.samples, this.count, {
      type: floatRenderable ? THREE.FloatType : THREE.HalfFloatType,
      format: THREE.RGBAFormat,
      minFilter: THREE.NearestFilter,
      magFilter: THREE.NearestFilter,
      depthBuffer: false,
      stencilBuffer: false,
      generateMipmaps: false,
    });

    this.uniforms = {
      uParams: { value: this.paramsTexture },
      uSamples: { value: this.samples },
      uChaos: { value: 1 },
      uSpin: { value: 0 },
      uRayOrigin: { value: new THREE.Vector3() },
      uRayDir: { value: new THREE.Vector3(0, 0, -1) },
      uPointer: { value: 0 },
    };

    this.material = new THREE.ShaderMaterial({
      uniforms: {
        ...this.uniforms,
        uTime: shared.uTime,
        uFlow: shared.uFlow,
        uSurge: shared.uSurge,
      },
      vertexShader: COMPUTE_VERT,
      fragmentShader: COMPUTE_FRAG,
      depthTest: false,
      depthWrite: false,
    });
    this.quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.material);
    this.quad.frustumCulled = false;
    this.scene.add(this.quad);
  }

  get texture(): THREE.Texture {
    return this.target.texture;
  }

  compute(renderer: THREE.WebGLRenderer): void {
    const prev = renderer.getRenderTarget();
    renderer.setRenderTarget(this.target);
    renderer.render(this.scene, this.camera);
    renderer.setRenderTarget(prev);
  }

  dispose(): void {
    this.target.dispose();
    this.paramsTexture.dispose();
    this.material.dispose();
    this.quad.geometry.dispose();
  }
}

// ----------------------------------------------------------------------------
// threads/ThreadRibbons
// ----------------------------------------------------------------------------

const THREADRIBBONS_VERT = /* glsl */ `
${GLSL_DEFINES}
uniform sampler2D uPath;
uniform sampler2D uParams;
uniform sampler2D uPalette;
uniform float uSamples;
uniform vec2 uResolution;
uniform float uPixelRatio;
uniform float uTime;
uniform float uFlow;
uniform float uFocus;
uniform float uAperture;
uniform float uReveal;
uniform float uSurge;
uniform float uIgnite;
uniform float uHueShift;
uniform float uIntensity;
uniform float uWidth;

varying vec3 vColor;
varying float vOffset;
varying float vSigma;

${PATH_GLSL}

void main() {
  int ti = gl_InstanceID;
  int last = int(uSamples) - 1;
  int si = int(position.x + 0.5);
  float side = position.y;

  vec4 P = texelFetch(uPath, ivec2(si, ti), 0);
  vec3 pA = texelFetch(uPath, ivec2(max(si - 1, 0), ti), 0).xyz;
  vec3 pB = texelFetch(uPath, ivec2(min(si + 1, last), ti), 0).xyz;

  vec4 mv = modelViewMatrix * vec4(P.xyz, 1.0);
  vec4 clip = projectionMatrix * mv;
  vec4 cA = projectionMatrix * (modelViewMatrix * vec4(pA, 1.0));
  vec4 cB = projectionMatrix * (modelViewMatrix * vec4(pB, 1.0));
  vec2 hres = uResolution * 0.5;
  vec2 dir = (cB.xy / cB.w - cA.xy / cA.w) * hres;
  float dl = length(dir);
  dir = dl > 1e-4 ? dir / dl : vec2(1.0, 0.0);
  vec2 nrm = vec2(-dir.y, dir.x);

  vec4 p0 = texelFetch(uParams, ivec2(0, ti), 0);
  vec4 p1 = texelFetch(uParams, ivec2(1, ti), 0);
  vec4 p3 = texelFetch(uParams, ivec2(3, ti), 0);

  float s = float(si) / float(last);
  float xs = sToX(s);

  float viewZ = max(-mv.z, 0.1);
  float persp = clamp(uFocus / viewZ, 0.55, 1.8);
  float w = p1.z * uWidth * uPixelRatio * persp;
  float coc = min(uAperture * abs(viewZ - uFocus) / viewZ * uResolution.y, 16.0 * uPixelRatio);
  float wDraw = max(w + coc, 1.5);
  float sigma = wDraw * 0.5;
  float halfW = sigma * 1.9 + 0.75;
  clip.xy += nrm * side * halfW / hres * clip.w;
  gl_Position = clip;
  vOffset = side * halfW;
  vSigma = sigma;

  float hue = p1.x + uHueShift + 0.06 * sin(xs * 0.42 + p0.z * TAU + uTime * 0.2);
  vec3 base = textureLod(uPalette, vec2(hue, 0.5), 0.0).rgb;
  float heat = heatAt(xs) * clamp(uIgnite, 0.0, 1.0);
  vec3 col = mix(base, vec3(1.0, 0.78, 0.55), heat * 0.62);

  float env = envelope(xs);
  float density = clamp(env / T_R_MOUTH, 0.12, 1.0);
  float I = p1.y * uIntensity * density * (1.0 + heat * 1.8 * uIgnite);

  float cable = smoothstep(X_FLANGE - 0.2, X_FLANGE + 2.2, xs);
  I *= mix(1.0, mix(0.07, 1.25, p3.w), cable);
  col = mix(col, base * 1.1, cable * p3.w * 0.65);

  float ph = xs * 0.85 - uTime * uFlow * p3.y + p3.z * TAU;
  float pulse = pow(max(0.5 + 0.5 * sin(ph), 0.0), 28.0);
  I *= 1.0 + pulse * 3.2;

  I *= 1.0 + P.w * 2.2;

  I *= smoothstep(p1.w, p1.w + 0.05, s) * (1.0 - smoothstep(0.93, 1.0, s));
  I *= mix(0.45, 1.0, smoothstep(X_START, X_START + 6.5, xs));

  float vis = 1.0 - smoothstep(uReveal - 1.4, uReveal, xs);
  float fuse = exp(-sq((xs - uReveal) / 0.55));
  I = I * vis + fuse * p1.y * 2.2 * smoothstep(p1.w, p1.w + 0.05, s);

  float front = X_START + uSurge * 9.5;
  float sg = exp(-sq((xs - front) / 0.9)) * (1.0 - smoothstep(3.0, 4.2, uSurge));
  I *= 1.0 + sg * 6.0;
  col = mix(col, vec3(1.0, 0.9, 0.75), sg * 0.5);

  vColor = col * I * (w / wDraw);
}
`;

const THREADRIBBONS_FRAG = /* glsl */ `
varying vec3 vColor;
varying float vOffset;
varying float vSigma;

void main() {
  float d = vOffset / vSigma;
  float a = exp(-d * d * 1.1);
  gl_FragColor = vec4(vColor * a, 1.0);
}
`;

class ThreadRibbons {
  readonly mesh: THREE.Mesh<THREE.InstancedBufferGeometry, THREE.ShaderMaterial>;
  readonly uniforms: {
    uIntensity: THREE.IUniform<number>;
    uWidth: THREE.IUniform<number>;
  };

  constructor(field: ThreadField, shared: SharedUniforms, palette: THREE.Texture) {
    const S = field.samples;
    const positions = new Float32Array(S * 2 * 3);
    for (let i = 0; i < S; i++) {
      positions.set([i, -1, 0, i, 1, 0], i * 6);
    }
    const index: number[] = [];
    for (let i = 0; i < S - 1; i++) {
      const a = i * 2;
      index.push(a, a + 2, a + 1, a + 1, a + 2, a + 3);
    }
    const geometry = new THREE.InstancedBufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geometry.setIndex(index);
    geometry.instanceCount = field.count;

    this.uniforms = {
      uIntensity: { value: 1 },
      uWidth: { value: 1 },
    };

    const material = new THREE.ShaderMaterial({
      uniforms: {
        ...this.uniforms,
        uPath: { value: field.texture },
        uParams: { value: field.paramsTexture },
        uPalette: { value: palette },
        uSamples: { value: S },
        uResolution: shared.uResolution,
        uPixelRatio: shared.uPixelRatio,
        uTime: shared.uTime,
        uFlow: shared.uFlow,
        uFocus: shared.uFocus,
        uAperture: shared.uAperture,
        uReveal: shared.uReveal,
        uSurge: shared.uSurge,
        uIgnite: shared.uIgnite,
        uHueShift: shared.uHueShift,
      },
      vertexShader: THREADRIBBONS_VERT,
      fragmentShader: THREADRIBBONS_FRAG,
      transparent: true,
      depthWrite: false,
      depthTest: true,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
    });

    this.mesh = new THREE.Mesh(geometry, material);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 2;
  }

  dispose(): void {
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
  }
}

// ----------------------------------------------------------------------------
// threads/ThreadSparks
// ----------------------------------------------------------------------------

const THREADSPARKS_VERT = /* glsl */ `
${GLSL_DEFINES}
attribute vec4 aSpark;
uniform sampler2D uPath;
uniform sampler2D uParams;
uniform sampler2D uPalette;
uniform float uSamples;
uniform vec2 uResolution;
uniform float uPixelRatio;
uniform float uTime;
uniform float uFlow;
uniform float uFocus;
uniform float uAperture;
uniform float uReveal;
uniform float uIgnite;
uniform float uHueShift;
uniform float uIntensity;

varying vec3 vColor;

${PATH_GLSL}

void main() {
  int ti = int(aSpark.x + 0.5);
  float s = fract(aSpark.z + uTime * uFlow * aSpark.y);
  float fs = s * (uSamples - 1.0);
  int i0 = int(floor(fs));
  int i1 = min(i0 + 1, int(uSamples) - 1);
  vec3 p = mix(texelFetch(uPath, ivec2(i0, ti), 0).xyz, texelFetch(uPath, ivec2(i1, ti), 0).xyz, fract(fs));

  vec4 mv = modelViewMatrix * vec4(p, 1.0);
  gl_Position = projectionMatrix * mv;

  float viewZ = max(-mv.z, 0.1);
  float coc = min(uAperture * abs(viewZ - uFocus) / viewZ * uResolution.y, 20.0 * uPixelRatio);
  float size = aSpark.w * uPixelRatio * clamp(uFocus / viewZ, 0.5, 2.0);
  float total = max(size + coc, 1.5);
  gl_PointSize = total * 2.5;

  vec4 p1 = texelFetch(uParams, ivec2(1, ti), 0);
  float xs = sToX(s);
  float heat = heatAt(xs) * clamp(uIgnite, 0.0, 1.0);
  vec3 base = textureLod(uPalette, vec2(p1.x + uHueShift, 0.5), 0.0).rgb;
  vec3 col = mix(base, vec3(1.0, 0.86, 0.7), 0.3 + heat * 0.55);

  float fade = smoothstep(p1.w, p1.w + 0.05, s) * (1.0 - smoothstep(0.9, 1.0, s));
  float vis = 1.0 - smoothstep(uReveal - 1.4, uReveal, xs);
  float density = clamp(envelope(xs) / T_R_MOUTH, 0.25, 1.0);
  float energy = (size * size) / (total * total);
  vColor = col * uIntensity * fade * vis * density * energy * (1.0 + heat * 1.5);
}
`;

const THREADSPARKS_FRAG = /* glsl */ `
varying vec3 vColor;
void main() {
  float d = length(gl_PointCoord - 0.5) * 5.0;
  float a = exp(-d * d * 2.0) + exp(-d * 1.7) * 0.12;
  if (a < 0.004) discard;
  gl_FragColor = vec4(vColor * a, 1.0);
}
`;

class ThreadSparks {
  readonly points: THREE.Points<THREE.BufferGeometry, THREE.ShaderMaterial>;
  readonly uniforms: { uIntensity: THREE.IUniform<number> };

  constructor(field: ThreadField, count: number, shared: SharedUniforms, palette: THREE.Texture) {
    const rand = mulberry32(7);
    const spark = new Float32Array(count * 4);
    for (let i = 0; i < count; i++) {
      const onHero = rand() < 0.6;
      const thread = onHero
        ? Math.floor(rand() * field.heroes)
        : field.heroes + Math.floor(rand() * Math.max(1, field.count - field.heroes));
      spark[i * 4 + 0] = Math.min(field.count - 1, thread);
      spark[i * 4 + 1] = 0.035 + rand() * 0.055;
      spark[i * 4 + 2] = rand();
      spark[i * 4 + 3] = onHero ? 1.4 + rand() * 1.8 : 0.9 + rand() * 1.0;
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(count * 3), 3));
    geometry.setAttribute('aSpark', new THREE.BufferAttribute(spark, 4));

    this.uniforms = { uIntensity: { value: 1.6 } };

    const material = new THREE.ShaderMaterial({
      uniforms: {
        ...this.uniforms,
        uPath: { value: field.texture },
        uParams: { value: field.paramsTexture },
        uPalette: { value: palette },
        uSamples: { value: field.samples },
        uResolution: shared.uResolution,
        uPixelRatio: shared.uPixelRatio,
        uTime: shared.uTime,
        uFlow: shared.uFlow,
        uFocus: shared.uFocus,
        uAperture: shared.uAperture,
        uReveal: shared.uReveal,
        uIgnite: shared.uIgnite,
        uHueShift: shared.uHueShift,
      },
      vertexShader: THREADSPARKS_VERT,
      fragmentShader: THREADSPARKS_FRAG,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });

    this.points = new THREE.Points(geometry, material);
    this.points.frustumCulled = false;
    this.points.renderOrder = 3;
  }

  dispose(): void {
    this.points.geometry.dispose();
    this.points.material.dispose();
  }
}

// ----------------------------------------------------------------------------
// structure/geometry
// ----------------------------------------------------------------------------

type V3 = THREE.Vector3;

const AX = new THREE.Vector3(1, 0, 0);
const radial = (phi: number) => new THREE.Vector3(0, Math.sin(phi), Math.cos(phi));
const tangent = (phi: number) => new THREE.Vector3(0, Math.cos(phi), -Math.sin(phi));
const onAxis = (x: number, r: number, phi: number) =>
  new THREE.Vector3(x, Math.sin(phi) * r, Math.cos(phi) * r);

const _a = new THREE.Vector3();
const _b = new THREE.Vector3();
const _c = new THREE.Vector3();
const _n = new THREE.Vector3();
const _cr = new THREE.Vector3();

function orient(idx: number[], pos: number[], nor: number[]): void {
  for (let t = 0; t < idx.length; t += 3) {
    _a.fromArray(pos, idx[t] * 3);
    _b.fromArray(pos, idx[t + 1] * 3);
    _c.fromArray(pos, idx[t + 2] * 3);
    _cr.subVectors(_b, _a).cross(_c.sub(_a));
    if (_cr.lengthSq() < 1e-16) continue;
    _n.fromArray(nor, idx[t] * 3);
    if (_cr.dot(_n) < 0) {
      for (let k = 0; k < idx.length; k += 3) {
        const tmp = idx[k + 1];
        idx[k + 1] = idx[k + 2];
        idx[k + 2] = tmp;
      }
    }
    return;
  }
}

function sweep(points: V3[], ups: V3[], width: number, height: number, closed = false): THREE.BufferGeometry {
  const n = points.length;
  const T = new THREE.Vector3();
  const frames: Array<{ p: V3; N: V3; B: V3; T: V3 }> = [];
  for (let i = 0; i < n; i++) {
    const a = closed ? points[(i - 1 + n) % n] : points[Math.max(0, i - 1)];
    const b = closed ? points[(i + 1) % n] : points[Math.min(n - 1, i + 1)];
    T.subVectors(b, a).normalize();
    const up = ups[Math.min(i, ups.length - 1)];
    const N = up.clone().addScaledVector(T, -up.dot(T)).normalize();
    const B = new THREE.Vector3().crossVectors(T, N).normalize();
    frames.push({ p: points[i], N, B, T: T.clone() });
  }
  if (closed) frames.push(frames[0]);

  const hw = width / 2;
  const hh = height / 2;
  const corners: Array<[number, number]> = [
    [hh, hw],
    [hh, -hw],
    [-hh, -hw],
    [-hh, hw],
  ];
  const faceNormal: Array<[number, number]> = [
    [1, 0],
    [0, -1],
    [-1, 0],
    [0, 1],
  ];

  const pos: number[] = [];
  const nor: number[] = [];
  const idx: number[] = [];
  const tmp = new THREE.Vector3();
  const nn = new THREE.Vector3();
  const push = (p: V3, nrm: V3) => {
    pos.push(p.x, p.y, p.z);
    nor.push(nrm.x, nrm.y, nrm.z);
    return pos.length / 3 - 1;
  };

  for (let f = 0; f < 4; f++) {
    const c0 = corners[f];
    const c1 = corners[(f + 1) % 4];
    const fn = faceNormal[f];
    const base = pos.length / 3;
    for (const fr of frames) {
      nn.copy(fr.N).multiplyScalar(fn[0]).addScaledVector(fr.B, fn[1]);
      for (const c of [c0, c1]) {
        tmp.copy(fr.p).addScaledVector(fr.N, c[0]).addScaledVector(fr.B, c[1]);
        push(tmp, nn);
      }
    }
    const face: number[] = [];
    for (let j = 0; j < frames.length - 1; j++) {
      const a = base + j * 2;
      face.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
    }
    orient(face, pos, nor);
    for (const v of face) idx.push(v);
  }

  if (!closed) {
    for (const end of [0, frames.length - 1]) {
      const fr = frames[end];
      const capN = fr.T.clone().multiplyScalar(end === 0 ? -1 : 1);
      const ids = corners.map((c) => {
        tmp.copy(fr.p).addScaledVector(fr.N, c[0]).addScaledVector(fr.B, c[1]);
        return push(tmp, capN);
      });
      const cap = [ids[0], ids[1], ids[2], ids[0], ids[2], ids[3]];
      orient(cap, pos, nor);
      for (const v of cap) idx.push(v);
    }
  }

  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setIndex(idx);
  return g;
}

function ring(x: number, r: number, axial: number, thickness: number, segments = 128): THREE.BufferGeometry {
  const pts: V3[] = [];
  const ups: V3[] = [];
  for (let i = 0; i < segments; i++) {
    const phi = (i / segments) * Math.PI * 2;
    pts.push(onAxis(x, r, phi));
    ups.push(radial(phi));
  }
  return sweep(pts, ups, axial, thickness, true);
}

function beam(a: V3, b: V3, up: V3, width: number, height: number): THREE.BufferGeometry {
  return sweep([a, b], [up, up], width, height, false);
}

function rib(
  x0: number,
  x1: number,
  phi: number,
  radiusAt: (x: number) => number,
  steps: number,
  width: number,
  height: number,
): THREE.BufferGeometry {
  const pts: V3[] = [];
  const ups: V3[] = [];
  for (let i = 0; i <= steps; i++) {
    const x = x0 + ((x1 - x0) * i) / steps;
    pts.push(onAxis(x, radiusAt(x), phi));
    ups.push(radial(phi));
  }
  return sweep(pts, ups, width, height, false);
}

function between(geo: THREE.BufferGeometry, a: V3, b: V3): THREE.BufferGeometry {
  const dir = new THREE.Vector3().subVectors(b, a);
  const len = dir.length();
  const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize());
  const m = new THREE.Matrix4().compose(a.clone().add(b).multiplyScalar(0.5), q, new THREE.Vector3(1, len, 1));
  return geo.applyMatrix4(m);
}

function plain(geo: THREE.BufferGeometry): THREE.BufferGeometry {
  geo.deleteAttribute('uv');
  return geo;
}

function loomBasis(x: number, r: number, phi: number, size: V3): THREE.Matrix4 {
  const m = new THREE.Matrix4().makeBasis(AX, tangent(phi), radial(phi));
  m.setPosition(onAxis(x, r, phi));
  return m.scale(size);
}

// ----------------------------------------------------------------------------
// structure/LoomStructure
// ----------------------------------------------------------------------------

type MatKey = 'dark' | 'mid' | 'bright' | 'glow' | 'glowCool';
type Parts = Record<MatKey, THREE.BufferGeometry[]>;
const newParts = (): Parts => ({ dark: [], mid: [], bright: [], glow: [], glowCool: [] });

interface ChaseSet {
  mesh: THREE.InstancedMesh;
  count: number;
  color: THREE.Color;
  speed: number;
  waves: number;
  offset: number;
}

const WARM_GLOW = new THREE.Color(4.2, 1.9, 0.62);
const COOL_GLOW = new THREE.Color(0.55, 1.7, 2.6);

class LoomStructure {
  readonly group = new THREE.Group();
  private readonly mouthGroup = new THREE.Group();
  private readonly barrelGroup = new THREE.Group();
  private readonly flangeGroup = new THREE.Group();
  private readonly materials: Record<MatKey, THREE.Material> & { light: THREE.MeshBasicMaterial };
  private readonly glowMats: THREE.MeshBasicMaterial[];
  private readonly chase: ChaseSet[] = [];
  private windows!: { mesh: THREE.InstancedMesh; base: Float32Array; rate: Float32Array; colors: THREE.Color[] };
  private readonly lights: Array<{ light: THREE.PointLight; base: number }> = [];
  private readonly tmpColor = new THREE.Color();

  constructor() {
    const glow = new THREE.MeshBasicMaterial({ color: WARM_GLOW.clone() });
    const glowCool = new THREE.MeshBasicMaterial({ color: COOL_GLOW.clone() });
    this.glowMats = [glow, glowCool];
    this.materials = {
      dark: new THREE.MeshStandardMaterial({ color: 0x3a3e48, metalness: 0.86, roughness: 0.38 }),
      mid: new THREE.MeshStandardMaterial({ color: 0x6b717e, metalness: 0.9, roughness: 0.32 }),
      bright: new THREE.MeshStandardMaterial({ color: 0xd2d5dc, metalness: 1, roughness: 0.17 }),
      glow,
      glowCool,
      light: new THREE.MeshBasicMaterial({ color: 0xffffff }),
    };

    const mouth = newParts();
    const barrel = newParts();
    const flange = newParts();
    this.buildMouth(mouth);
    this.buildBarrels(barrel);
    this.buildFlange(flange);

    this.addParts(this.mouthGroup, mouth);
    this.addParts(this.barrelGroup, barrel);
    this.addParts(this.flangeGroup, flange);

    this.addChase(this.mouthGroup, X_MOUTH, R_MOUTH + 0.092, 56, new THREE.Color(3.2, 1.5, 0.5), 0.55, 4, 0);
    for (const [i, x] of [X_NECK, X_B1, X_B2].entries()) {
      this.addChase(this.barrelGroup, x - 0.075, R_NECK + 0.122, 28, new THREE.Color(3.4, 1.7, 0.6), -0.8, 2, i * 0.33);
      this.addChase(this.barrelGroup, x + 0.075, R_NECK + 0.122, 28, new THREE.Color(0.5, 1.6, 2.6), 0.6, 3, i * 0.21);
    }
    this.addFlangeDetail();

    this.group.add(this.mouthGroup, this.barrelGroup, this.flangeGroup);
    this.addLights();
  }

  private buildMouth(P: Parts): void {
    P.dark.push(ring(X_MOUTH, R_MOUTH, 0.16, 0.17, 192));
    P.mid.push(ring(X_MOUTH - 0.13, R_MOUTH + 0.07, 0.06, 0.09, 192));
    P.mid.push(ring(X_MOUTH + 0.15, R_MOUTH - 0.06, 0.06, 0.07, 192));
    P.bright.push(ring(X_MOUTH - 0.05, R_MOUTH + 0.095, 0.022, 0.02, 192));
    P.bright.push(ring(X_MOUTH + 0.05, R_MOUTH + 0.095, 0.022, 0.02, 192));
    P.glow.push(ring(X_MOUTH + 0.09, R_MOUTH - 0.1, 0.014, 0.012, 192));

    for (let i = 0; i < 84; i++) {
      const phi = (i / 84) * TAU;
      P.mid.push(beam(onAxis(X_MOUTH + 0.02, R_MOUTH - 0.08, phi), onAxis(X_MOUTH + 0.08, R_MOUTH - 0.28, phi), AX, 0.011, 0.03));
    }

    for (let i = 0; i < 20; i++) {
      const phi = ((i + 0.5) / 20) * TAU;
      const len = i % 2 === 0 ? 0.85 : 0.6;
      const a = onAxis(X_MOUTH - 0.06, R_MOUTH + 0.05, phi);
      const b = onAxis(X_MOUTH - len, R_MOUTH + len * 0.55, phi);
      P.mid.push(between(plain(new THREE.ConeGeometry(0.034, 1, 6)), a, b));
      P.glow.push(plain(new THREE.SphereGeometry(0.024, 10, 8)).translate(b.x, b.y, b.z));
      P.dark.push(beam(onAxis(X_MOUTH - 0.12, R_MOUTH + 0.03, phi), onAxis(X_MOUTH + 0.1, R_MOUTH + 0.03, phi), radial(phi), 0.07, 0.05));
    }

    const x0 = X_MOUTH + 0.08;
    const x1 = X_NECK - 0.05;
    const hoops = [0, 0.3, 0.58, 0.82, 1].map((t) => x0 + (x1 - x0) * t);
    const RIBS = 18;
    for (let k = 0; k < RIBS; k++) {
      const phi = (k / RIBS) * TAU;
      P.dark.push(rib(x0, x1, phi, latticeRadius, 30, 0.05, 0.066));
      P.bright.push(rib(x0, x1, phi, (x) => latticeRadius(x) + 0.037, 30, 0.012, 0.008));
    }
    for (const x of hoops.slice(1, -1)) P.mid.push(ring(x, latticeRadius(x), 0.04, 0.05, 144));
    for (let h = 0; h < hoops.length - 1; h++) {
      const xa = hoops[h];
      const xb = hoops[h + 1];
      for (let k = 0; k < RIBS; k++) {
        const p0 = (k / RIBS) * TAU;
        const p1 = ((k + 1) / RIBS) * TAU;
        const up = radial((p0 + p1) / 2);
        const ra = latticeRadius(xa) - 0.006;
        const rb = latticeRadius(xb) - 0.006;
        P.mid.push(beam(onAxis(xa, ra, p0), onAxis(xb, rb, p1), up, 0.017, 0.02));
        P.mid.push(beam(onAxis(xa, ra, p1), onAxis(xb, rb, p0), up, 0.017, 0.02));
      }
    }
  }

  private buildBarrels(P: Parts): void {
    for (const x of [X_NECK, X_B1, X_B2]) {
      P.dark.push(ring(x, R_NECK + 0.05, 0.2, 0.13, 144));
      P.mid.push(ring(x - 0.13, R_NECK + 0.08, 0.04, 0.07, 144));
      P.mid.push(ring(x + 0.13, R_NECK + 0.08, 0.04, 0.07, 144));
      P.bright.push(ring(x, R_NECK + 0.118, 0.05, 0.012, 144));
      P.glow.push(ring(x, R_NECK - 0.03, 0.03, 0.01, 144));
    }
    const RIBS = 12;
    for (const [a, b] of [
      [X_NECK, X_B1],
      [X_B1, X_B2],
    ]) {
      const x0 = a + 0.1;
      const x1 = b - 0.1;
      const xm = (a + b) / 2;
      for (let k = 0; k < RIBS; k++) {
        const phi = ((k + 0.5) / RIBS) * TAU;
        const heavy = k % 3 === 0;
        P.dark.push(rib(x0, x1, phi, latticeRadius, 18, heavy ? 0.075 : 0.045, heavy ? 0.085 : 0.055));
        if (heavy) P.bright.push(rib(x0, x1, phi, (x) => latticeRadius(x) + 0.045, 18, 0.014, 0.008));
      }
      P.mid.push(ring(xm, latticeRadius(xm), 0.035, 0.045, 128));
      for (const [xa, xb] of [
        [x0, xm],
        [xm, x1],
      ]) {
        for (let k = 0; k < RIBS; k++) {
          const p0 = ((k + 0.5) / RIBS) * TAU;
          const p1 = ((k + 1.5) / RIBS) * TAU;
          const up = radial((p0 + p1) / 2);
          const ra = latticeRadius(xa) - 0.006;
          const rb = latticeRadius(xb) - 0.006;
          P.mid.push(beam(onAxis(xa, ra, p0), onAxis(xb, rb, p1), up, 0.016, 0.02));
          P.mid.push(beam(onAxis(xa, ra, p1), onAxis(xb, rb, p0), up, 0.016, 0.02));
        }
      }
    }
  }

  private buildFlange(P: Parts): void {
    const xf = X_FLANGE;
    P.dark.push(ring(xf, 0.56, 0.34, 0.24, 144));
    P.dark.push(ring(xf, 1.12, 0.075, 1.0, 224));
    P.dark.push(ring(xf, 1.73, 0.26, 0.24, 224));
    P.mid.push(ring(xf - 0.15, 1.87, 0.035, 0.05, 224));
    P.mid.push(ring(xf + 0.15, 1.87, 0.035, 0.05, 224));
    P.bright.push(ring(xf - 0.135, 1.6, 0.012, 0.018, 224));
    P.bright.push(ring(xf - 0.175, 0.62, 0.012, 0.03, 144));
    P.glow.push(ring(xf - 0.05, 0.45, 0.02, 0.012, 128));
    P.glowCool.push(ring(xf - 0.135, 1.68, 0.006, 0.006, 224));

    for (let i = 0; i < 28; i++) {
      const phi = (i / 28) * TAU;
      P.mid.push(beam(onAxis(xf - 0.072, 0.66, phi), onAxis(xf - 0.072, 1.6, phi), AX, 0.03, 0.07));
      P.mid.push(beam(onAxis(xf + 0.072, 0.66, phi), onAxis(xf + 0.072, 1.6, phi), AX, 0.03, 0.07));
    }

    for (let i = 0; i < 8; i++) {
      const phi = (i / 8) * TAU;
      for (const sgn of [-1, 1]) {
        P.mid.push(beam(onAxis(X_B2 + 0.12, R_NECK + 0.07, phi), onAxis(xf - 0.2, 1.3, phi + sgn * 0.28), radial(phi), 0.03, 0.03));
      }
    }
    P.mid.push(ring(xf - 0.2, 1.3, 0.05, 0.06, 192));

    P.dark.push(ring(xf + 0.42, 0.47, 0.5, 0.07, 128));
    P.mid.push(ring(xf + 0.3, 0.53, 0.05, 0.06, 128));
    P.bright.push(ring(xf + 0.62, 0.52, 0.04, 0.04, 128));

    for (let i = 0; i < 6; i++) {
      const phi = (i / 6) * TAU + 0.3;
      const len = 0.7 + (i % 3) * 0.38;
      const tip = onAxis(xf, 1.84 + len, phi);
      P.mid.push(beam(onAxis(xf, 1.84, phi), tip, AX, 0.022, 0.022));
      P.mid.push(beam(onAxis(xf - 0.12, 1.84 + len * 0.6, phi), onAxis(xf + 0.12, 1.84 + len * 0.6, phi), radial(phi), 0.015, 0.015));
      (i % 2 === 0 ? P.glow : P.glowCool).push(plain(new THREE.SphereGeometry(0.028, 10, 8)).translate(tip.x, tip.y, tip.z));
    }
  }

  private addFlangeDetail(): void {
    const rand = mulberry32(99);
    const xf = X_FLANGE;
    const faceX = xf - 0.0375;
    const box = new THREE.BoxGeometry(1, 1, 1);

    const greebleCount = 190;
    const greebles = new THREE.InstancedMesh(box, this.materials.mid, greebleCount);
    const size = new THREE.Vector3();
    for (let i = 0; i < greebleCount; i++) {
      const slot = Math.floor(rand() * 28);
      const phi = ((slot + 0.5) / 28) * TAU + (rand() - 0.5) * (TAU / 28) * 0.45;
      const r = 0.72 + rand() * 0.84;
      const depth = 0.012 + rand() * 0.035;
      size.set(depth, 0.03 + rand() * 0.07, 0.03 + rand() * 0.12);
      greebles.setMatrixAt(i, loomBasis(faceX - depth / 2, r, phi, size));
    }
    greebles.instanceMatrix.needsUpdate = true;
    this.flangeGroup.add(greebles);

    const boltGeo = new THREE.CylinderGeometry(0.5, 0.5, 1, 8).rotateZ(Math.PI / 2);
    const bolts = new THREE.InstancedMesh(boltGeo, this.materials.bright, 64);
    for (let i = 0; i < 64; i++) {
      const phi = (i / 64) * TAU;
      bolts.setMatrixAt(i, loomBasis(xf - 0.14, 1.73, phi, size.set(0.03, 0.03, 0.03)));
    }
    bolts.instanceMatrix.needsUpdate = true;
    this.flangeGroup.add(bolts);

    const winCount = 132;
    const windows = new THREE.InstancedMesh(box, this.materials.light, winCount);
    const base = new Float32Array(winCount);
    const rate = new Float32Array(winCount);
    const colors: THREE.Color[] = [];
    const bands = [0.8, 0.98, 1.2, 1.44];
    for (let i = 0; i < winCount; i++) {
      const slot = Math.floor(rand() * 28);
      const phi = ((slot + 0.5) / 28) * TAU + (rand() - 0.5) * 0.06;
      const r = bands[i % bands.length] + (rand() - 0.5) * 0.04;
      windows.setMatrixAt(i, loomBasis(faceX - 0.004, r, phi, size.set(0.01, 0.035 + rand() * 0.05, 0.016)));
      base[i] = rand() < 0.18 ? 0 : 0.5 + rand() * 1.5;
      rate[i] = 0.3 + rand() * 2.5;
      colors.push(rand() < 0.22 ? new THREE.Color(0.5, 1.5, 2.4) : new THREE.Color(3.0, 1.55, 0.55));
      windows.setColorAt(i, colors[i]);
    }
    windows.instanceMatrix.needsUpdate = true;
    this.flangeGroup.add(windows);
    this.windows = { mesh: windows, base, rate, colors };
  }

  private addChase(
    group: THREE.Group,
    x: number,
    r: number,
    count: number,
    color: THREE.Color,
    speed: number,
    waves: number,
    offset: number,
  ): void {
    const mesh = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), this.materials.light, count);
    const size = new THREE.Vector3(0.03, 0.045, 0.012);
    for (let i = 0; i < count; i++) {
      mesh.setMatrixAt(i, loomBasis(x, r, (i / count) * TAU, size));
      mesh.setColorAt(i, color);
    }
    mesh.instanceMatrix.needsUpdate = true;
    group.add(mesh);
    this.chase.push({ mesh, count, color, speed, waves, offset });
  }

  private addParts(group: THREE.Group, parts: Parts): void {
    (Object.keys(parts) as MatKey[]).forEach((key) => {
      const list = parts[key];
      if (!list.length) return;
      const merged = mergeGeometries(list, false);
      list.forEach((g) => g.dispose());
      if (!merged) return;
      const mesh = new THREE.Mesh(merged, this.materials[key]);
      group.add(mesh);
    });
  }

  private addLights(): void {
    const specs: Array<[number, number, number]> = [
      [X_MOUTH + 0.35, 0xffa860, 30],
      [CORE_X, 0xffd2a8, 36],
      [(X_NECK + X_B2) / 2, 0xffc898, 20],
      [X_FLANGE - 0.35, 0xffe2c4, 16],
    ];
    for (const [x, color, base] of specs) {
      const light = new THREE.PointLight(color, base, 0, 2);
      light.position.set(x, 0, 0);
      this.group.add(light);
      this.lights.push({ light, base });
    }
  }

  update(time: number, dt: number, ignite: number, spinSpeed: number): void {
    this.mouthGroup.rotation.x += dt * 0.07 * spinSpeed;
    this.barrelGroup.rotation.x -= dt * 0.11 * spinSpeed;
    this.flangeGroup.rotation.x += dt * 0.04 * spinSpeed;

    const flicker = 1 + Math.sin(time * 9.1) * 0.025 + Math.sin(time * 23.7) * 0.015;
    for (const { light, base } of this.lights) light.intensity = base * ignite * flicker;

    this.glowMats[0].color.copy(WARM_GLOW).multiplyScalar(Math.max(0.04, ignite));
    this.glowMats[1].color.copy(COOL_GLOW).multiplyScalar(Math.max(0.04, ignite));

    for (const c of this.chase) {
      for (let i = 0; i < c.count; i++) {
        const ph = (i / c.count) * c.waves - time * c.speed + c.offset;
        const wave = Math.pow(0.5 + 0.5 * Math.cos(ph * TAU), 14);
        this.tmpColor.copy(c.color).multiplyScalar((0.1 + wave * 1.6) * ignite);
        c.mesh.setColorAt(i, this.tmpColor);
      }
      if (c.mesh.instanceColor) c.mesh.instanceColor.needsUpdate = true;
    }

    const w = this.windows;
    for (let i = 0; i < w.base.length; i++) {
      const f = 0.72 + 0.28 * Math.sin(time * w.rate[i] + i * 1.7);
      this.tmpColor.copy(w.colors[i]).multiplyScalar(w.base[i] * f * ignite);
      w.mesh.setColorAt(i, this.tmpColor);
    }
    if (w.mesh.instanceColor) w.mesh.instanceColor.needsUpdate = true;
  }

  dispose(): void {
    this.group.traverse((o) => {
      if (o instanceof THREE.Mesh) o.geometry.dispose();
    });
    Object.values(this.materials).forEach((m) => m.dispose());
  }
}

// ----------------------------------------------------------------------------
// structure/LoomCore
// ----------------------------------------------------------------------------

const PLASMA_VERT = /* glsl */ `
varying vec3 vWorld;
varying vec3 vNormalW;
void main() {
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vWorld = wp.xyz;
  vNormalW = normalize(mat3(modelMatrix) * normal);
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

const PLASMA_FRAG = /* glsl */ `
${GLSL_DEFINES}
uniform float uTime;
uniform float uFlow;
uniform float uIntensity;
varying vec3 vWorld;
varying vec3 vNormalW;
${NOISE_GLSL}
void main() {
  vec3 V = normalize(cameraPosition - vWorld);
  float ndv = abs(dot(normalize(vNormalW), V));
  float fres = pow(1.0 - ndv, 2.5);
  float x = vWorld.x;
  vec2 around = normalize(vWorld.yz + 1e-5);
  float t = uTime * uFlow;
  float n = snoise(vec3(x * 2.2 - t * 2.8, around * 1.4 + vec2(0.0, t * 0.15)));
  float n2 = snoise(vec3(x * 5.5 - t * 5.2, around * 3.1 - vec2(t * 0.2, 0.0)));
  float streak = smoothstep(0.1, 0.95, n * 0.65 + n2 * 0.35);
  float axial = smoothstep(X_MOUTH - 0.3, X_MOUTH + 0.9, x) * (1.0 - smoothstep(X_FLANGE + 0.1, X_FLANGE + 1.3, x));
  float throat = exp(-sq((x - CORE_X) / 1.3));
  vec3 col = mix(vec3(1.0, 0.42, 0.11), vec3(1.0, 0.86, 0.66), clamp(streak * 0.6 + throat * 0.45, 0.0, 1.0));
  float I = (0.09 + fres * 0.38 + streak * 0.32) * axial * (0.55 + throat * 1.4) * uIntensity;
  gl_FragColor = vec4(col * I, 1.0);
}
`;

const SPRITE_VERT = /* glsl */ `
uniform float uSize;
varying vec2 vUv;
void main() {
  vUv = uv * 2.0 - 1.0;
  vec4 mv = modelViewMatrix * vec4(0.0, 0.0, 0.0, 1.0);
  mv.xy += position.xy * uSize;
  gl_Position = projectionMatrix * mv;
}
`;

const GLOW_FRAG = /* glsl */ `
uniform vec3 uColor;
uniform float uIntensity;
uniform float uFalloff;
uniform float uStretch;
varying vec2 vUv;
void main() {
  vec2 p = vUv * vec2(1.0, uStretch);
  float r2 = dot(p, p);
  float g = max(exp(-r2 * uFalloff) - exp(-uFalloff), 0.0);
  gl_FragColor = vec4(uColor * g * uIntensity, 1.0);
}
`;

const CORONA_FRAG = /* glsl */ `
uniform float uTime;
uniform float uIntensity;
varying vec2 vUv;
${NOISE_GLSL}
void main() {
  float r = length(vUv);
  if (r > 1.0) discard;
  vec2 d = vUv / max(r, 1e-4);
  float n = snoise(vec3(d * 2.3, r * 3.2 + uTime * 0.85));
  float n2 = snoise(vec3(d * 5.2 + 3.7, r * 6.5 + uTime * 1.55));
  float flame = smoothstep(-0.05, 0.95, n * 0.68 + n2 * 0.32);
  float fall = exp(-r * 3.4) * smoothstep(1.0, 0.5, r);
  vec3 col = mix(vec3(1.0, 0.3, 0.06), vec3(1.0, 0.74, 0.38), flame);
  gl_FragColor = vec4(col * flame * fall * uIntensity, 1.0);
}
`;

interface SpriteUniforms {
  [k: string]: THREE.IUniform;
  uSize: THREE.IUniform<number>;
  uIntensity: THREE.IUniform<number>;
}

class LoomCore {
  readonly group = new THREE.Group();
  readonly corePosition = new THREE.Vector3(CORE_X, 0, 0);
  private readonly plasma: THREE.ShaderMaterial;
  private readonly sprites: Array<{ uniforms: SpriteUniforms; base: number }> = [];

  constructor(shared: SharedUniforms) {
    const pts: THREE.Vector2[] = [];
    const x0 = X_MOUTH - 0.2;
    const x1 = X_FLANGE + 1.4;
    for (let i = 0; i <= 140; i++) {
      const x = x0 + ((x1 - x0) * i) / 140;
      const k = smoothstep(X_MOUTH, X_NECK, x);
      const r = (T_R_MOUTH + (T_R_CORE - T_R_MOUTH) * k) * 1.22 + 0.02;
      pts.push(new THREE.Vector2(r, x));
    }
    const lathe = new THREE.LatheGeometry(pts, 96).rotateZ(-Math.PI / 2);
    this.plasma = new THREE.ShaderMaterial({
      uniforms: { uTime: shared.uTime, uFlow: shared.uFlow, uIntensity: { value: 1 } },
      vertexShader: PLASMA_VERT,
      fragmentShader: PLASMA_FRAG,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
    });
    const sheath = new THREE.Mesh(lathe, this.plasma);
    sheath.renderOrder = 1;
    this.group.add(sheath);

    const quad = new THREE.PlaneGeometry(1, 1);
    const addSprite = (
      frag: string,
      pos: THREE.Vector3,
      size: number,
      base: number,
      extra: Record<string, THREE.IUniform>,
      depthTest = true,
    ) => {
      const uniforms: SpriteUniforms = { uSize: { value: size }, uIntensity: { value: base }, ...extra };
      const mat = new THREE.ShaderMaterial({
        uniforms,
        vertexShader: SPRITE_VERT,
        fragmentShader: frag,
        transparent: true,
        depthWrite: false,
        depthTest,
        blending: THREE.AdditiveBlending,
      });
      const mesh = new THREE.Mesh(quad, mat);
      mesh.position.copy(pos);
      mesh.frustumCulled = false;
      mesh.renderOrder = 5;
      this.group.add(mesh);
      this.sprites.push({ uniforms, base });
    };

    addSprite(GLOW_FRAG, this.corePosition, 2.4, 4.5, {
      uColor: { value: new THREE.Color(1.0, 0.8, 0.6) },
      uFalloff: { value: 9.0 },
      uStretch: { value: 1.0 },
    });
    addSprite(
      GLOW_FRAG,
      this.corePosition,
      11.0,
      0.35,
      {
        uColor: { value: new THREE.Color(1.0, 0.55, 0.25) },
        uFalloff: { value: 4.0 },
        uStretch: { value: 1.25 },
      },
      false,
    );
    addSprite(
      GLOW_FRAG,
      this.corePosition,
      9.0,
      1.4,
      {
        uColor: { value: new THREE.Color(1.0, 0.82, 0.68) },
        uFalloff: { value: 6.0 },
        uStretch: { value: 26.0 },
      },
      false,
    );
    addSprite(CORONA_FRAG, new THREE.Vector3(X_MOUTH + 0.55, 0, 0), 5.2, 1.6, { uTime: shared.uTime });
  }

  update(ignite: number, coreIntensity: number, flare: number, time: number, sliver = 1): void {
    const breathe = 1 + Math.sin(time * 1.3) * 0.05 + Math.sin(time * 3.7) * 0.025;
    const k = ignite * coreIntensity * breathe;
    this.plasma.uniforms.uIntensity.value = k * (1 + flare * 1.5);
    this.sprites.forEach((s, i) => {
      const boost = i === 0 ? 1 + flare * 2.5 : 1 + flare;
      s.uniforms.uIntensity.value = s.base * k * boost * (i === 2 ? sliver : 1);
    });
  }

  dispose(): void {
    this.group.traverse((o) => {
      if (o instanceof THREE.Mesh) {
        o.geometry.dispose();
        (o.material as THREE.Material).dispose();
      }
    });
  }
}

// ----------------------------------------------------------------------------
// post/CinematicPass
// ----------------------------------------------------------------------------

const CINEMATICPASS_VERT = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

const PREFILTER_FRAG = /* glsl */ `
uniform sampler2D tInput;
uniform vec2 uTexel;
uniform float uThreshold;
uniform float uKnee;
varying vec2 vUv;
vec3 tap(vec2 o, inout float wsum) {
  vec3 c = min(texture2D(tInput, vUv + o * uTexel).rgb, vec3(80.0));
  float w = 1.0 / (1.0 + max(max(c.r, c.g), c.b));
  wsum += w;
  return c * w;
}
void main() {
  float wsum = 0.0;
  vec3 c = tap(vec2(-1.0, -1.0), wsum) + tap(vec2(1.0, -1.0), wsum) + tap(vec2(-1.0, 1.0), wsum) + tap(vec2(1.0, 1.0), wsum);
  c /= wsum;
  float l = max(max(c.r, c.g), c.b);
  float soft = clamp(l - uThreshold + uKnee, 0.0, 2.0 * uKnee);
  soft = soft * soft / (4.0 * uKnee + 1e-4);
  float w = max(soft, l - uThreshold) / max(l, 1e-4);
  gl_FragColor = vec4(c * w, 1.0);
}
`;

const DOWN_FRAG = /* glsl */ `
uniform sampler2D tInput;
uniform vec2 uTexel;
varying vec2 vUv;
vec3 s(float x, float y) { return texture2D(tInput, vUv + vec2(x, y) * uTexel).rgb; }
void main() {
  vec3 a = s(-2.0, 2.0), b = s(0.0, 2.0), c = s(2.0, 2.0);
  vec3 d = s(-2.0, 0.0), e = s(0.0, 0.0), f = s(2.0, 0.0);
  vec3 g = s(-2.0, -2.0), h = s(0.0, -2.0), i = s(2.0, -2.0);
  vec3 j = s(-1.0, 1.0), k = s(1.0, 1.0), l = s(-1.0, -1.0), m = s(1.0, -1.0);
  vec3 col = e * 0.125 + (a + c + g + i) * 0.03125 + (b + d + f + h) * 0.0625 + (j + k + l + m) * 0.125;
  gl_FragColor = vec4(col, 1.0);
}
`;

const UP_FRAG = /* glsl */ `
uniform sampler2D tInput;
uniform vec2 uTexel;
uniform float uWeight;
varying vec2 vUv;
vec3 s(float x, float y) { return texture2D(tInput, vUv + vec2(x, y) * uTexel).rgb; }
void main() {
  vec3 col = s(-1.0, 1.0) + s(0.0, 1.0) * 2.0 + s(1.0, 1.0)
           + s(-1.0, 0.0) * 2.0 + s(0.0, 0.0) * 4.0 + s(1.0, 0.0) * 2.0
           + s(-1.0, -1.0) + s(0.0, -1.0) * 2.0 + s(1.0, -1.0);
  gl_FragColor = vec4(col / 16.0 * uWeight, 1.0);
}
`;

const RAYS_FRAG = /* glsl */ `
uniform sampler2D tInput;
uniform vec2 uLight;
uniform float uAspect;
uniform float uDensity;
uniform float uDecay;
uniform float uWeight;
uniform float uMaskRadius;
varying vec2 vUv;
#define SAMPLES 48
void main() {
  vec2 uv = vUv;
  vec2 delta = (uv - uLight) * uDensity / float(SAMPLES);
  float illum = 1.0;
  vec3 acc = vec3(0.0);
  for (int i = 0; i < SAMPLES; i++) {
    uv -= delta;
    vec2 d = (uv - uLight) * vec2(uAspect, 1.0);
    float mask = exp(-dot(d, d) / (uMaskRadius * uMaskRadius));
    acc += texture2D(tInput, uv).rgb * mask * illum;
    illum *= uDecay;
  }
  gl_FragColor = vec4(acc * uWeight, 1.0);
}
`;

const STREAK_FRAG = /* glsl */ `
uniform sampler2D tInput;
uniform vec2 uStep;
varying vec2 vUv;
void main() {
  vec3 acc = vec3(0.0);
  float wsum = 0.0;
  for (int i = -7; i <= 7; i++) {
    float w = exp(-float(i * i) / 20.0);
    acc += texture2D(tInput, vUv + uStep * float(i)).rgb * w;
    wsum += w;
  }
  gl_FragColor = vec4(acc / wsum, 1.0);
}
`;

const COMPOSITE_FRAG = /* glsl */ `
uniform sampler2D tScene;
uniform sampler2D tBloom;
uniform sampler2D tRays;
uniform sampler2D tStreak;
uniform vec2 uLight;
uniform float uLightVis;
uniform float uAspect;
uniform float uTime;
uniform float uExposure;
uniform float uBloom;
uniform float uRays;
uniform float uStreak;
uniform float uGhosts;
uniform float uGrain;
uniform float uAberration;
uniform float uVignette;
uniform float uFade;
varying vec2 vUv;
#define sq(x) ((x) * (x))

const mat3 ACESInputMat = mat3(
  vec3(0.59719, 0.07600, 0.02840),
  vec3(0.35458, 0.90834, 0.13383),
  vec3(0.04823, 0.01566, 0.83777)
);
const mat3 ACESOutputMat = mat3(
  vec3(1.60475, -0.10208, -0.00327),
  vec3(-0.53108, 1.10813, -0.07276),
  vec3(-0.07367, -0.00605, 1.07602)
);
vec3 RRTAndODTFit(vec3 v) {
  vec3 a = v * (v + 0.0245786) - 0.000090537;
  vec3 b = v * (0.983729 * v + 0.4329510) + 0.238081;
  return a / b;
}
vec3 acesFitted(vec3 c) {
  c = ACESInputMat * c;
  c = RRTAndODTFit(c);
  c = ACESOutputMat * c;
  return clamp(c, 0.0, 1.0);
}
vec3 toSRGB(vec3 c) {
  return mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c));
}
float hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}
vec3 ghost(vec2 uv, vec2 center, float radius, vec3 tint) {
  vec2 d = (uv - center) * vec2(uAspect, 1.0);
  float r = length(d) / radius;
  float disc = smoothstep(1.0, 0.7, r);
  float rim = smoothstep(1.0, 0.9, r) - smoothstep(0.9, 0.75, r);
  return tint * (disc * 0.3 + rim * 0.7);
}

void main() {
  vec2 uv = vUv;
  vec2 dc = uv - 0.5;
  float r2 = dot(dc, dc);
  vec2 off = dc * r2 * uAberration;
  vec3 col = vec3(
    texture2D(tScene, uv - off).r,
    texture2D(tScene, uv).g,
    texture2D(tScene, uv + off).b
  );

  vec3 bloom = vec3(
    texture2D(tBloom, uv - off * 2.0).r,
    texture2D(tBloom, uv).g,
    texture2D(tBloom, uv + off * 2.0).b
  );
  col += bloom * uBloom;
  col += texture2D(tRays, uv).rgb * uRays * vec3(1.0, 0.76, 0.52);
  col += texture2D(tStreak, uv).rgb * uStreak * vec3(0.92, 0.94, 1.1);

  vec2 axis = vec2(0.5) - uLight;
  vec3 g = vec3(0.0);
  g += ghost(uv, uLight + axis * 0.42, 0.022, vec3(0.3, 0.55, 1.0));
  g += ghost(uv, uLight + axis * 0.86, 0.05, vec3(1.0, 0.58, 0.28)) * 0.6;
  g += ghost(uv, uLight + axis * 1.34, 0.016, vec3(0.55, 1.0, 0.6));
  g += ghost(uv, uLight + axis * 1.72, 0.095, vec3(0.6, 0.35, 1.0)) * 0.45;
  vec2 hd = (uv - uLight) * vec2(uAspect, 1.0);
  float hr = length(hd);
  vec3 halo = vec3(
    exp(-sq((hr - 0.220) / 0.014)),
    exp(-sq((hr - 0.229) / 0.014)),
    exp(-sq((hr - 0.238) / 0.014))
  );
  g += halo * 0.12 * smoothstep(-0.05, 0.25, hd.x);
  col += g * 0.3 * uGhosts * uLightVis;

  col *= uExposure * uFade;
  col = acesFitted(col);
  col = toSRGB(col);

  float l = dot(col, vec3(0.2126, 0.7152, 0.0722));
  col = mix(col * vec3(0.93, 0.98, 1.07), col * vec3(1.04, 1.0, 0.95), smoothstep(0.12, 0.7, l));

  float vig = smoothstep(1.25, 0.3, length(dc * vec2(1.0, 0.85)) * 1.55);
  col *= mix(1.0 - uVignette, 1.0, vig);

  float n = hash12(gl_FragCoord.xy + fract(uTime * 13.7) * 431.0) + hash12(gl_FragCoord.xy * 1.31 + fract(uTime * 7.3) * 197.0) - 1.0;
  col += n * uGrain * (1.0 - l * 0.6);

  gl_FragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
}
`;

interface CinematicSettings {
  exposure: number;
  bloomStrength: number;
  bloomRadius: number;
  bloomThreshold: number;
  rays: number;
  streak: number;
  ghosts: number;
  grain: number;
  aberration: number;
  vignette: number;
}

const MIPS = 6;

const rt = () =>
  new THREE.WebGLRenderTarget(1, 1, {
    type: THREE.HalfFloatType,
    depthBuffer: false,
    stencilBuffer: false,
    minFilter: THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
  });

const mat = (fragmentShader: string, uniforms: Record<string, THREE.IUniform>, blending: THREE.Blending = THREE.NoBlending) =>
  new THREE.ShaderMaterial({ uniforms, vertexShader: CINEMATICPASS_VERT, fragmentShader, depthTest: false, depthWrite: false, blending });

class CinematicPass extends Pass {
  readonly lightUv = new THREE.Vector2(0.5, 0.5);
  lightVisibility = 1;
  fade = 1;
  time = 0;
  streakScale = 1;
  sky = false;
  settings: CinematicSettings;

  private readonly mips: THREE.WebGLRenderTarget[] = Array.from({ length: MIPS }, rt);
  private readonly rtRaysA = rt();
  private readonly rtRaysB = rt();
  private readonly rtStreakA = rt();
  private readonly rtStreakB = rt();
  private readonly prefilterMat: THREE.ShaderMaterial;
  private readonly downMat: THREE.ShaderMaterial;
  private readonly upMat: THREE.ShaderMaterial;
  private readonly raysMat: THREE.ShaderMaterial;
  private readonly streakMat: THREE.ShaderMaterial;
  private readonly compositeMat: THREE.ShaderMaterial;
  private readonly quad = new FullScreenQuad();
  private aspect = 1;
  private size = new THREE.Vector2(1, 1);

  constructor(settings: CinematicSettings) {
    super();
    this.settings = settings;
    this.prefilterMat = mat(PREFILTER_FRAG, {
      tInput: { value: null },
      uTexel: { value: new THREE.Vector2() },
      uThreshold: { value: 1 },
      uKnee: { value: 0.5 },
    });
    this.downMat = mat(DOWN_FRAG, { tInput: { value: null }, uTexel: { value: new THREE.Vector2() } });
    this.upMat = mat(
      UP_FRAG,
      { tInput: { value: null }, uTexel: { value: new THREE.Vector2() }, uWeight: { value: 1 } },
      THREE.AdditiveBlending,
    );
    this.raysMat = mat(RAYS_FRAG, {
      tInput: { value: null },
      uLight: { value: this.lightUv },
      uAspect: { value: 1 },
      uDensity: { value: 0.95 },
      uDecay: { value: 0.958 },
      uWeight: { value: 0.05 },
      uMaskRadius: { value: 0.32 },
    });
    this.streakMat = mat(STREAK_FRAG, { tInput: { value: null }, uStep: { value: new THREE.Vector2() } });
    this.compositeMat = mat(COMPOSITE_FRAG, {
      tScene: { value: null },
      tBloom: { value: this.mips[0].texture },
      tRays: { value: this.rtRaysB.texture },
      tStreak: { value: this.rtStreakA.texture },
      uLight: { value: this.lightUv },
      uLightVis: { value: 1 },
      uAspect: { value: 1 },
      uTime: { value: 0 },
      uExposure: { value: 1 },
      uBloom: { value: 0.2 },
      uRays: { value: 1 },
      uStreak: { value: 1 },
      uGhosts: { value: 1 },
      uGrain: { value: 0.04 },
      uAberration: { value: 0.02 },
      uVignette: { value: 0.4 },
      uFade: { value: 1 },
    });
  }

  setSize(width: number, height: number): void {
    this.size.set(width, height);
    let w = width;
    let h = height;
    for (const m of this.mips) {
      w = Math.max(1, Math.round(w / 2));
      h = Math.max(1, Math.round(h / 2));
      m.setSize(w, h);
    }
    const qw = Math.max(1, Math.round(width / 4));
    const qh = Math.max(1, Math.round(height / 4));
    this.rtRaysA.setSize(qw, qh);
    this.rtRaysB.setSize(qw, qh);
    this.rtStreakA.setSize(qw, Math.max(1, Math.round(height / 6)));
    this.rtStreakB.setSize(qw, Math.max(1, Math.round(height / 6)));
    this.aspect = width / Math.max(1, height);
  }

  private draw(renderer: THREE.WebGLRenderer, material: THREE.ShaderMaterial, target: THREE.WebGLRenderTarget | null) {
    this.quad.material = material;
    renderer.setRenderTarget(target);
    this.quad.render(renderer);
  }

  render(renderer: THREE.WebGLRenderer, writeBuffer: THREE.WebGLRenderTarget, readBuffer: THREE.WebGLRenderTarget): void {
    const s = this.settings;
    const autoClear = renderer.autoClear;
    renderer.autoClear = false;

    const pf = this.prefilterMat.uniforms;
    pf.tInput.value = readBuffer.texture;
    pf.uTexel.value.set(1 / this.size.x, 1 / this.size.y);
    pf.uThreshold.value = s.bloomThreshold;
    pf.uKnee.value = Math.max(0.05, s.bloomThreshold * 0.5);
    this.draw(renderer, this.prefilterMat, this.mips[0]);

    const dn = this.downMat.uniforms;
    for (let i = 1; i < MIPS; i++) {
      const src = this.mips[i - 1];
      dn.tInput.value = src.texture;
      dn.uTexel.value.set(1 / src.width, 1 / src.height);
      this.draw(renderer, this.downMat, this.mips[i]);
    }

    const ru = this.raysMat.uniforms;
    ru.uAspect.value = this.aspect;
    ru.tInput.value = this.mips[1].texture;
    ru.uDensity.value = 0.95;
    ru.uDecay.value = 0.958;
    ru.uWeight.value = 0.055;
    ru.uMaskRadius.value = 0.26;
    this.draw(renderer, this.raysMat, this.rtRaysA);
    ru.tInput.value = this.rtRaysA.texture;
    ru.uDensity.value = 0.22;
    ru.uDecay.value = 0.99;
    ru.uWeight.value = 1 / 36;
    ru.uMaskRadius.value = 10.0;
    this.draw(renderer, this.raysMat, this.rtRaysB);

    const su = this.streakMat.uniforms;
    const texel = 1 / this.rtStreakA.width;
    su.tInput.value = this.mips[1].texture;
    su.uStep.value.set(texel * 1.5, 0);
    this.draw(renderer, this.streakMat, this.rtStreakA);
    su.tInput.value = this.rtStreakA.texture;
    su.uStep.value.set(texel * 6, 0);
    this.draw(renderer, this.streakMat, this.rtStreakB);
    su.tInput.value = this.rtStreakB.texture;
    su.uStep.value.set(texel * 20, 0);
    this.draw(renderer, this.streakMat, this.rtStreakA);

    const up = this.upMat.uniforms;
    up.uWeight.value = s.bloomRadius;
    for (let i = MIPS - 1; i > 0; i--) {
      const src = this.mips[i];
      up.tInput.value = src.texture;
      up.uTexel.value.set(1 / src.width, 1 / src.height);
      this.draw(renderer, this.upMat, this.mips[i - 1]);
    }

    const cu = this.compositeMat.uniforms;
    cu.tScene.value = readBuffer.texture;
    cu.uLightVis.value = this.lightVisibility;
    cu.uAspect.value = this.aspect;
    cu.uTime.value = this.time;
    cu.uExposure.value = s.exposure;
    cu.uBloom.value = s.bloomStrength;
    cu.uRays.value = s.rays;
    cu.uStreak.value = s.streak * this.streakScale;
    cu.uGhosts.value = s.ghosts;
    cu.uGrain.value = s.grain;
    cu.uAberration.value = s.aberration;
    cu.uVignette.value = this.sky ? s.vignette * 0.12 : s.vignette;
    cu.uFade.value = this.fade;
    this.draw(renderer, this.compositeMat, this.renderToScreen ? null : writeBuffer);

    renderer.autoClear = autoClear;
  }

  dispose(): void {
    [...this.mips, this.rtRaysA, this.rtRaysB, this.rtStreakA, this.rtStreakB].forEach((t) => t.dispose());
    [this.prefilterMat, this.downMat, this.upMat, this.raysMat, this.streakMat, this.compositeMat].forEach((m) => m.dispose());
    this.quad.dispose();
  }
}

// ----------------------------------------------------------------------------
// TemporalLoom
// ----------------------------------------------------------------------------

interface LoomSettings {
  exposure: number;
  bloomStrength: number;
  bloomRadius: number;
  bloomThreshold: number;
  rays: number;
  streak: number;
  ghosts: number;
  grain: number;
  aberration: number;
  vignette: number;
  aperture: number;
  threadIntensity: number;
  threadWidth: number;
  sparkIntensity: number;
  chaos: number;
  flow: number;
  spin: number;
  coreIntensity: number;
  hueShift: number;
  dust: number;
  embers: number;
  autoCamera: boolean;
}

const DEFAULT_SETTINGS: LoomSettings = {
  exposure: 1.0,
  bloomStrength: 0.2,
  bloomRadius: 0.85,
  bloomThreshold: 1.5,
  rays: 0.42,
  streak: 0.4,
  ghosts: 0.6,
  grain: 0.04,
  aberration: 0.012,
  vignette: 0.42,
  aperture: 0.0032,
  threadIntensity: 1.0,
  threadWidth: 1.0,
  sparkIntensity: 1.6,
  chaos: 1.0,
  flow: 1.0,
  spin: 1.0,
  coreIntensity: 1.0,
  hueShift: 0,
  dust: 1.0,
  embers: 1.0,
  autoCamera: true,
};

interface LoomStats {
  fps: number;
  dpr: number;
  quality: QualityName;
  threads: number;
}

const INTRO = { fadeIn: 1.4, revealStart: 0.25, mouthAt: 2.9, flangeAt: 3.45, endAt: 4.6, settle: 6.0 };
const ZERO2 = new THREE.Vector2();

function revealFront(t: number): number {
  if (t < INTRO.revealStart) return X_START - 2;
  if (t < INTRO.mouthAt) return lerp(X_START - 2, X_MOUTH, easeInOutSine((t - INTRO.revealStart) / (INTRO.mouthAt - INTRO.revealStart)));
  if (t < INTRO.flangeAt) return lerp(X_MOUTH, X_FLANGE, (t - INTRO.mouthAt) / (INTRO.flangeAt - INTRO.mouthAt));
  if (t < INTRO.endAt) return lerp(X_FLANGE, X_END + 2, easeInOutSine((t - INTRO.flangeAt) / (INTRO.endAt - INTRO.flangeAt)));
  return 1000;
}

function igniteAt(t: number): number {
  const on = smoothstep(INTRO.mouthAt - 0.2, INTRO.flangeAt, t);
  const flash = Math.exp(-Math.pow((t - INTRO.flangeAt - 0.15) / 0.35, 2)) * 0.9;
  return on + flash;
}

class LoomEngine {
  readonly settings: LoomSettings;
  readonly stats: LoomStats;
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly camera: THREE.PerspectiveCamera;

  private readonly container: HTMLElement;
  private readonly profile: QualityProfile;
  private readonly shared: SharedUniforms = createShared();
  private readonly composer: EffectComposer;
  private readonly cinematic: CinematicPass;
  private readonly field: ThreadField;
  private readonly ribbons: ThreadRibbons;
  private readonly sparks: ThreadSparks;
  private readonly structure: LoomStructure;
  private readonly core: LoomCore;
  private readonly stars: Stars;
  private readonly dust: Dust;
  private readonly embers: Embers;
  private readonly nebula: ReturnType<typeof bakeNebula>;
  private readonly palette: THREE.DataTexture;
  private readonly orbit: OrbitControls;
  private readonly raycaster = new THREE.Raycaster();
  private readonly resizeObserver: ResizeObserver;

  private raf = 0;
  private running = false;
  private time = 0;
  private introTime = 0;
  private last = 0;
  private dpr = 1;
  private width = 1;
  private height = 1;
  private spinAngle = 0;
  private surgeAt = -100;
  private faultAt = -100;
  private freeCamera = false;
  private zoom = 1;
  private zoomTarget = 1;
  private capture: { liveDpr: number } | null = null;
  private cameraPose: { position: THREE.Vector3; target: THREE.Vector3 } | null = null;

  private readonly pointer = {
    ndc: new THREE.Vector2(0, 0),
    smooth: new THREE.Vector2(0, 0),
    parallax: new THREE.Vector2(0, 0),
    inside: false,
    lastMove: -10,
    force: 0,
    downAt: new THREE.Vector2(),
    downTime: 0,
  };
  private readonly perf = { ema: 1 / 60, frames: 0, fpsAcc: 0, fpsFrames: 0, lastAdapt: 0, ceiling: Infinity };
  private mode: 'full' | 'nebula' | 'wires';
  private readonly sky: boolean;

  constructor(container: HTMLElement, opts: { quality?: QualityName; settings?: Partial<LoomSettings>; mode?: 'full' | 'nebula' | 'wires'; sky?: boolean } = {}) {
    this.container = container;
    const quality = opts.quality ?? 'high';
    this.profile = QUALITY[quality];
    this.settings = { ...DEFAULT_SETTINGS, ...opts.settings };
    this.mode = opts.mode ?? 'full';
    this.sky = !!opts.sky;

    this.renderer = new THREE.WebGLRenderer({
      antialias: false,
      alpha: false,
      stencil: false,
      powerPreference: 'high-performance',
    });
    this.renderer.toneMapping = THREE.NoToneMapping;
    this.renderer.setClearColor(this.sky ? 0xc78f61 : 0x030308, 1);
    container.appendChild(this.renderer.domElement);
    this.renderer.domElement.classList.add('loom-canvas');

    this.width = Math.max(1, container.clientWidth);
    this.height = Math.max(1, container.clientHeight);
    this.dpr = Math.min(window.devicePixelRatio || 1, this.profile.maxDpr);
    this.renderer.setPixelRatio(this.dpr);
    this.renderer.setSize(this.width, this.height, false);

    this.camera = new THREE.PerspectiveCamera(33, this.width / this.height, 0.1, 400);

    this.palette = createPaletteTexture();
    this.nebula = bakeNebula(this.renderer, quality === 'low' ? 512 : 1024, this.sky);
    this.scene.background = this.nebula.background;
    this.scene.backgroundIntensity = 1;
    this.scene.environment = this.nebula.environment;
    this.scene.environmentIntensity = 1.1;

    this.field = new ThreadField(
      this.renderer,
      { count: this.profile.threads, heroes: this.profile.heroes, samples: this.profile.samples },
      this.shared,
    );
    this.ribbons = new ThreadRibbons(this.field, this.shared, this.palette);
    this.sparks = new ThreadSparks(this.field, this.profile.sparks, this.shared, this.palette);
    this.structure = new LoomStructure();
    this.core = new LoomCore(this.shared);
    this.stars = new Stars(this.profile.stars, this.shared);
    this.dust = new Dust(this.profile.dust, this.shared);
    this.embers = new Embers(this.profile.embers, this.shared);

    const hemi = new THREE.HemisphereLight(0x5b4a9e, 0x24120a, 0.55);
    const rim = new THREE.DirectionalLight(0x8f7bff, 0.9);
    rim.position.set(-6, 5, -8);
    const plumeFill = new THREE.DirectionalLight(0xff8a5a, 0.55);
    plumeFill.position.set(-8, 1, 5);
    const coolFill = new THREE.DirectionalLight(0x6fb6ff, 0.35);
    coolFill.position.set(8, -3, 4);

    this.scene.add(
      hemi,
      rim,
      plumeFill,
      coolFill,
      this.stars.points,
      this.structure.group,
      this.core.group,
      this.ribbons.mesh,
      this.sparks.points,
      this.dust.points,
      this.embers.points,
    );
    this.setMode(this.mode);

    const target = new THREE.WebGLRenderTarget(this.width * this.dpr, this.height * this.dpr, {
      type: THREE.HalfFloatType,
      samples: this.dpr >= 1.75 ? Math.min(2, this.profile.msaa) : this.profile.msaa,
    });
    this.composer = new EffectComposer(this.renderer, target);
    this.composer.addPass(new RenderPass(this.scene, this.camera));
    this.cinematic = new CinematicPass(this.settings);
    this.cinematic.sky = this.sky;
    if (this.sky) {
      this.stars.points.visible = false;
      this.dust.points.visible = true;
    }
    this.composer.addPass(this.cinematic);
    this.composer.setPixelRatio(this.dpr);
    this.composer.setSize(this.width, this.height);

    this.orbit = new OrbitControls(this.camera, this.renderer.domElement);
    this.orbit.enabled = false;
    this.orbit.enableDamping = true;
    this.orbit.dampingFactor = 0.06;
    this.orbit.minDistance = 4;
    this.orbit.maxDistance = 40;
    this.orbit.target.set(CORE_X, 0, 0);

    this.stats = { fps: 60, dpr: this.dpr, quality, threads: this.field.count };

    this.bindEvents();
    this.resizeObserver = new ResizeObserver(() => {
      if (!this.capture) this.resize();
    });
    this.resizeObserver.observe(container);
    this.resize();
    this.updateCamera(0, 0);
    this.frame(0);
  }

  start(): void {
    if (this.running) return;
    this.running = true;
    this.last = performance.now();
    const loop = (now: number) => {
      if (!this.running) return;
      this.raf = requestAnimationFrame(loop);
      const raw = Math.max(0, (now - this.last) / 1000);
      this.last = now;
      this.frame(Math.min(0.05, raw));
      this.measure(raw);
    };
    this.raf = requestAnimationFrame(loop);
  }

  stop(): void {
    this.running = false;
    cancelAnimationFrame(this.raf);
  }

  setMode(mode: 'full' | 'nebula' | 'wires'): void {
    this.mode = mode;
    this.structure.group.visible = mode === 'full';
    this.core.group.visible = mode === 'full';
    this.ribbons.mesh.visible = mode !== 'nebula';
    this.sparks.points.visible = mode !== 'nebula';
    this.embers.points.visible = mode === 'full';
  }

  surge(): void {
    this.surgeAt = this.time;
  }

  /** Wire break + power-drop fault animation on login error. */
  fault(): void {
    this.faultAt = this.time;
  }

  replayIntro(): void {
    this.introTime = 0;
  }

  toggleFreeCamera(force?: boolean): boolean {
    this.freeCamera = force ?? !this.freeCamera;
    this.orbit.enabled = this.freeCamera;
    if (this.freeCamera) {
      this.camera.up.set(0, 1, 0);
      this.orbit.target.set(CORE_X, 0, 0);
      this.orbit.update();
    }
    return this.freeCamera;
  }

  get isFreeCamera(): boolean {
    return this.freeCamera;
  }

  renderAt(seconds: number, intro = seconds): void {
    this.time = seconds - 1 / 60;
    this.introTime = intro - 1 / 60;
    this.frame(1 / 60);
  }

  beginCapture(cssWidth: number, cssHeight: number, pixelRatio: number, msaa = 4): void {
    this.stop();
    this.capture = { liveDpr: this.dpr };
    this.width = cssWidth;
    this.height = cssHeight;
    this.dpr = pixelRatio;
    this.camera.aspect = cssWidth / cssHeight;
    this.camera.updateProjectionMatrix();
    this.setMsaa(msaa);
    this.applyPixelRatio();
  }

  endCapture(): void {
    if (!this.capture) return;
    this.dpr = this.capture.liveDpr;
    this.capture = null;
    this.cameraPose = null;
    this.setMsaa(this.dpr >= 1.75 ? Math.min(2, this.profile.msaa) : this.profile.msaa);
    this.resize();
    this.start();
  }

  seek(time: number, intro = time): void {
    this.time = time;
    this.introTime = intro;
  }

  step(dt: number): void {
    this.frame(dt);
  }

  setCameraPose(position: THREE.Vector3 | null, target?: THREE.Vector3): void {
    this.cameraPose = position ? { position: position.clone(), target: (target ?? this.core.corePosition).clone() } : null;
  }

  private setMsaa(samples: number): void {
    for (const rt of [this.composer.renderTarget1, this.composer.renderTarget2]) {
      if (rt.samples === samples) continue;
      rt.samples = samples;
      rt.dispose();
    }
  }

  dispose(): void {
    this.stop();
    this.unbindEvents();
    this.resizeObserver.disconnect();
    this.orbit.dispose();
    this.field.dispose();
    this.ribbons.dispose();
    this.sparks.dispose();
    this.structure.dispose();
    this.core.dispose();
    this.cinematic.dispose();
    this.composer.dispose();
    this.nebula.dispose();
    this.palette.dispose();
    for (const p of [this.stars.points, this.dust.points, this.embers.points]) {
      p.geometry.dispose();
      p.material.dispose();
    }
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }

  private frame(dt: number): void {
    const s = this.settings;
    this.time += dt;
    this.introTime += dt;
    const t = this.time;
    const it = this.introTime;

    const surgeAge = t - this.surgeAt;
    const surgeFront = X_START + surgeAge * 9.5;
    const faultAge = t - this.faultAt;
    const faultWave = faultAge >= 0 && faultAge < 2.2
      ? Math.exp(-faultAge * 1.35) * Math.sin(Math.min(1, faultAge * 6) * Math.PI * 0.5)
      : 0;
    const stutter = faultWave > 0.05 ? (Math.sin(t * 58) > -0.2 ? 0.22 : 1.15) : 1;
    const flare =
      Math.exp(-Math.pow((surgeFront - X_MOUTH - 1.5) / 2.4, 2)) * (surgeAge < 5 ? 1 : 0) +
      Math.exp(-Math.pow((it - INTRO.flangeAt - 0.1) / 0.45, 2)) * 0.6;
    const ignite = igniteAt(it) * (1 - faultWave * 0.78) * stutter;

    const sh = this.shared;
    sh.uTime.value = t;
    sh.uFlow.value = s.flow * (1 - faultWave * 0.82);
    sh.uReveal.value = faultWave > 0.05 ? lerp(X_END + 2, X_MOUTH - 0.8, faultWave * 0.9) : revealFront(it);
    sh.uSurge.value = Math.min(surgeAge, 100);
    sh.uIgnite.value = ignite;
    sh.uHueShift.value = s.hueShift - faultWave * 0.14;
    sh.uAperture.value = s.aperture;

    const p = this.pointer;
    const idle = t - p.lastMove;
    const targetForce = p.inside && !this.freeCamera ? (idle < 1.4 ? 1 : 0.45) : 0;
    p.force += (targetForce - p.force) * damp(targetForce > p.force ? 6 : 2.2, dt);
    p.smooth.lerp(p.ndc, damp(10, dt));
    p.parallax.lerp(p.inside ? p.ndc : ZERO2, damp(1.6, dt));

    this.updateCamera(t, dt);

    if (this.mode !== 'nebula') {
      this.raycaster.setFromCamera(p.smooth, this.camera);
      const fu = this.field.uniforms;
      fu.uRayOrigin.value.copy(this.raycaster.ray.origin);
      fu.uRayDir.value.copy(this.raycaster.ray.direction);
      fu.uPointer.value = p.force;
      fu.uChaos.value = s.chaos * (1 + faultWave * 3.4);
      this.spinAngle += dt * 0.16 * s.spin * s.flow * (1 - faultWave * 0.85);
      fu.uSpin.value = this.spinAngle;

      this.field.compute(this.renderer);

      const wireScale = this.mode === 'wires' ? 0.55 : 1;
      this.ribbons.uniforms.uIntensity.value = s.threadIntensity * wireScale;
      this.ribbons.uniforms.uWidth.value = s.threadWidth * (this.mode === 'wires' ? 0.85 : 1);
      this.sparks.uniforms.uIntensity.value = s.sparkIntensity * wireScale;
      if (this.mode === 'full') {
        this.embers.uniforms.uIntensity.value = s.embers * (1 + flare * 1.5 + faultWave * 3.5);
        this.embers.uniforms.uBurst.value = flare + faultWave * 1.8;
        this.structure.update(t, dt, Math.max(0.03, ignite) * (1 + flare * 0.6), s.spin * (1 - faultWave * 0.85));
        const rolled = this.width / this.height < 0.8;
        this.core.update(ignite, s.coreIntensity, flare, t, rolled ? 0.25 : 1);
        this.updateLightScreenPosition();
        this.cinematic.streakScale = rolled ? 0.2 : 1;
      } else {
        sh.uIgnite.value = 0.45;
        this.cinematic.lightVisibility = 0;
        this.cinematic.streakScale = 0;
      }
    } else {
      this.cinematic.lightVisibility = 0;
      this.cinematic.streakScale = 0;
    }
    this.dust.uniforms.uIntensity.value = s.dust;
    this.cinematic.time = t;
    this.cinematic.fade = smoothstep(0, INTRO.fadeIn, it) * 0.85 + 0.15 * Math.min(1, it * 4);

    this.composer.render(dt);
  }

  private updateCamera(t: number, dt: number): void {
    if (this.cameraPose) {
      this.camera.up.set(0, 1, 0);
      this.camera.position.copy(this.cameraPose.position);
      this.camera.lookAt(this.cameraPose.target);
    } else if (this.freeCamera) {
      this.orbit.update();
    } else {
      this.rigCamera(t, dt);
    }
    this.shared.uFocus.value = this.camera.position.distanceTo(this.core.corePosition);
  }

  private rigCamera(t: number, dt: number): void {
    const it = this.introTime;
    const aspect = this.width / this.height;
    const portrait = aspect < 0.8;
    this.camera.up.set(portrait ? 1 : 0, portrait ? 0 : 1, 0);
    const fit = portrait ? 1.3 : clamp(1.65 / aspect, 1, 1.7);
    this.zoom += (this.zoomTarget - this.zoom) * damp(4, dt || 0.016);
    const settle = easeInOutCubic(it / INTRO.settle);
    const radius = 17 * fit * lerp(1.3, 1, settle) * this.zoom * (1 + Math.sin(t * 0.031) * 0.015);

    const drift = this.settings.autoCamera ? 1 : 0;
    const par = this.pointer.parallax;
    const yaw = THREE.MathUtils.degToRad(11 + Math.sin(t * 0.05) * 3 * drift + par.x * 6);
    const pitch = THREE.MathUtils.degToRad(5 + Math.sin(t * 0.037 + 1.2) * 1.4 * drift + par.y * 3.5 + (1 - settle) * 3);
    const tx = portrait ? 0.1 : 0.15 - (fit - 1) * 0.6;
    const ty = portrait ? 0 : -0.12;
    this.camera.position.set(
      tx + Math.sin(yaw) * Math.cos(pitch) * radius,
      ty + Math.sin(pitch) * radius,
      Math.cos(yaw) * Math.cos(pitch) * radius,
    );
    this.camera.lookAt(tx + par.x * 0.25, ty + par.y * 0.15, 0);
  }

  private updateLightScreenPosition(): void {
    const v = this.core.corePosition.clone().project(this.camera);
    this.cinematic.lightUv.set(v.x * 0.5 + 0.5, v.y * 0.5 + 0.5);
    const inFront = v.z < 1 ? 1 : 0;
    const edge =
      smoothstep(-0.1, 0.12, this.cinematic.lightUv.x) *
      smoothstep(1.1, 0.88, this.cinematic.lightUv.x) *
      smoothstep(-0.1, 0.12, this.cinematic.lightUv.y) *
      smoothstep(1.1, 0.88, this.cinematic.lightUv.y);
    this.cinematic.lightVisibility = inFront * edge * Math.min(1.5, this.shared.uIgnite.value);
  }

  private measure(raw: number): void {
    const pf = this.perf;
    pf.fpsAcc += raw;
    pf.fpsFrames++;
    if (pf.fpsAcc > 0.5) {
      this.stats.fps = Math.round(pf.fpsFrames / pf.fpsAcc);
      pf.fpsAcc = 0;
      pf.fpsFrames = 0;
    }
    if (document.visibilityState !== 'visible' || raw > 0.1 || raw <= 0) {
      pf.frames = 0;
      return;
    }
    pf.ema += (raw - pf.ema) * 0.05;
    pf.frames++;
    if (this.introTime < 3 || pf.frames < 90 || this.time - pf.lastAdapt < 3) return;
    const maxDpr = Math.min(window.devicePixelRatio || 1, this.profile.maxDpr, pf.ceiling);
    if (pf.ema > 1 / 45 && this.dpr > 0.75) {
      pf.ceiling = this.dpr - 0.25;
      this.dpr = Math.max(0.75, this.dpr - 0.25);
    } else if (pf.ema < 1 / 58 && this.dpr < maxDpr && this.time - pf.lastAdapt > 8) {
      this.dpr = Math.min(maxDpr, this.dpr + 0.25);
    } else {
      return;
    }
    pf.lastAdapt = this.time;
    pf.frames = 0;
    this.applyPixelRatio();
  }

  private resize(): void {
    this.width = Math.max(1, this.container.clientWidth);
    this.height = Math.max(1, this.container.clientHeight);
    this.camera.aspect = this.width / this.height;
    this.camera.updateProjectionMatrix();
    this.applyPixelRatio();
  }

  private applyPixelRatio(): void {
    this.renderer.setPixelRatio(this.dpr);
    this.renderer.setSize(this.width, this.height, false);
    this.composer.setPixelRatio(this.dpr);
    this.composer.setSize(this.width, this.height);
    this.shared.uPixelRatio.value = this.dpr;
    this.shared.uResolution.value.set(this.width * this.dpr, this.height * this.dpr);
    this.stats.dpr = this.dpr;
  }

  private onPointerMove = (e: PointerEvent) => {
    const rect = this.renderer.domElement.getBoundingClientRect();
    this.pointer.ndc.set(((e.clientX - rect.left) / rect.width) * 2 - 1, -((e.clientY - rect.top) / rect.height) * 2 + 1);
    this.pointer.inside = true;
    this.pointer.lastMove = this.time;
  };

  private onPointerLeave = () => {
    this.pointer.inside = false;
  };

  private onPointerDown = (e: PointerEvent) => {
    this.pointer.downAt.set(e.clientX, e.clientY);
    this.pointer.downTime = performance.now();
  };

  private onPointerUp = (e: PointerEvent) => {
    const moved = Math.hypot(e.clientX - this.pointer.downAt.x, e.clientY - this.pointer.downAt.y);
    if (moved < 6 && performance.now() - this.pointer.downTime < 400) this.surge();
  };

  private onWheel = (e: WheelEvent) => {
    if (this.freeCamera) return;
    e.preventDefault();
    this.zoomTarget = clamp(this.zoomTarget * Math.exp(e.deltaY * 0.0012), 0.55, 1.6);
  };

  private bindEvents(): void {
    const el = this.renderer.domElement;
    el.addEventListener('pointermove', this.onPointerMove);
    el.addEventListener('pointerleave', this.onPointerLeave);
    el.addEventListener('pointerdown', this.onPointerDown);
    el.addEventListener('pointerup', this.onPointerUp);
    el.addEventListener('wheel', this.onWheel, { passive: false });
  }

  private unbindEvents(): void {
    const el = this.renderer.domElement;
    el.removeEventListener('pointermove', this.onPointerMove);
    el.removeEventListener('pointerleave', this.onPointerLeave);
    el.removeEventListener('pointerdown', this.onPointerDown);
    el.removeEventListener('pointerup', this.onPointerUp);
    el.removeEventListener('wheel', this.onWheel);
  }
}

export interface TemporalLoomHandle {
  surge: () => void;
  fault: () => void;
  replayIntro: () => void;
}

export interface TemporalLoomProps {
  quality?: 'auto' | QualityName;
  settings?: Partial<LoomSettings>;
  intro?: boolean;
  mode?: 'full' | 'nebula' | 'wires';
  sky?: boolean;
  zoomOnScroll?: boolean;
  title?: React.ReactNode;
  showControls?: boolean;
  children?: React.ReactNode;
  className?: string;
  style?: React.CSSProperties;
}

function isSoftwareRenderer(): boolean {
  const gl = document.createElement('canvas').getContext('webgl2');
  const info = gl?.getExtension('WEBGL_debug_renderer_info');
  const gpu = gl && info ? String(gl.getParameter(info.UNMASKED_RENDERER_WEBGL)) : '';
  gl?.getExtension('WEBGL_lose_context')?.loseContext();
  return /swiftshader|llvmpipe|software/i.test(gpu);
}

function pickQuality(software: boolean): QualityName {
  if (software) return 'low';
  const cores = navigator.hardwareConcurrency || 4;
  if (window.matchMedia('(pointer: coarse)').matches) return cores >= 8 ? 'medium' : 'low';
  return cores >= 8 ? 'high' : 'medium';
}

const CONTROL_CLASS =
  'pointer-events-auto flex cursor-pointer items-center gap-[7px] whitespace-nowrap rounded-lg border-0 bg-[rgba(8,8,16,0.6)] py-1 pl-1 pr-2.5 text-xs text-[rgba(244,239,230,0.82)] backdrop-blur-md outline-none transition-colors hover:text-[#f4efe6] focus-visible:ring-2 focus-visible:ring-[#ffb46b]';
const KEY_CLASS =
  'rounded-md border border-[rgba(244,239,230,0.2)] bg-[rgba(10,10,18,0.45)] px-[7px] py-[3px] font-[inherit] text-[10.5px] font-semibold uppercase leading-normal tracking-[0.06em] text-[#f4efe6]';

const TemporalLoom = React.forwardRef<TemporalLoomHandle, TemporalLoomProps>(function TemporalLoom(
  {
    quality = 'auto',
    settings,
    intro = true,
    mode = 'full',
    sky = false,
    zoomOnScroll = false,
    title,
    showControls = false,
    children,
    className = '',
    style,
  },
  ref,
) {
  const stageRef = React.useRef<HTMLDivElement>(null);
  const engineRef = React.useRef<LoomEngine | null>(null);
  const settingsRef = React.useRef(settings);
  const modeRef = React.useRef(mode);
  modeRef.current = mode;
  const [orbiting, setOrbiting] = React.useState(false);
  const [failed, setFailed] = React.useState(false);

  React.useImperativeHandle(ref, () => ({
    surge: () => engineRef.current?.surge(),
    fault: () => engineRef.current?.fault(),
    replayIntro: () => engineRef.current?.replayIntro(),
  }));

  React.useEffect(() => {
    const stage = stageRef.current;
    if (!stage) return;
    const software = isSoftwareRenderer();
    let engine: LoomEngine;
    try {
      engine = new LoomEngine(stage, {
        quality: quality === 'auto' ? pickQuality(software) : quality,
        settings: settingsRef.current,
        mode: modeRef.current,
        sky,
      });
    } catch {
      setFailed(true);
      return;
    }
    setFailed(false);
    setOrbiting(false);
    if (!intro || software) engine.seek(0, INTRO.settle);
    engineRef.current = engine;
    engine.start();

    const visibility = new IntersectionObserver(([entry]) => (entry.isIntersecting ? engine.start() : engine.stop()));
    visibility.observe(stage);

    return () => {
      visibility.disconnect();
      engineRef.current = null;
      engine.dispose();
      engine.renderer.forceContextLoss();
    };
  }, [quality, intro, sky]);

  React.useEffect(() => {
    engineRef.current?.setMode(mode);
  }, [mode]);

  React.useEffect(() => {
    settingsRef.current = settings;
    if (engineRef.current) Object.assign(engineRef.current.settings, DEFAULT_SETTINGS, settings);
  }, [settings]);

  React.useEffect(() => {
    const stage = stageRef.current;
    if (!stage || zoomOnScroll) return;
    const block = (e: WheelEvent) => e.stopPropagation();
    stage.addEventListener('wheel', block, { capture: true, passive: true });
    return () => stage.removeEventListener('wheel', block, { capture: true });
  }, [zoomOnScroll]);

  const surge = () => engineRef.current?.surge();
  const replay = () => engineRef.current?.replayIntro();
  const orbit = () => setOrbiting(engineRef.current?.toggleFreeCamera() ?? false);

  const onKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    const el = e.target as HTMLElement;
    if (el.closest('input, textarea, select, [contenteditable]')) return;
    const key = e.key.toLowerCase();
    if (key === ' ' && !el.closest('button, a')) {
      e.preventDefault();
      surge();
    } else if (key === 'o') orbit();
    else if (key === 'r') replay();
  };

  return (
    <div
      data-slot="temporal-loom"
      role="region"
      aria-label="Temporal Loom, an interactive 3D scene"
      tabIndex={0}
      onKeyDown={onKeyDown}
      className={`relative isolate overflow-hidden ${sky ? 'bg-[#c89b6d]' : 'bg-[#030308]'} text-[#f4efe6] outline-none ${className}`}
      style={style}
    >
      <div
        ref={stageRef}
        data-slot="temporal-loom-stage"
        className={`absolute inset-0 [&>canvas]:block [&>canvas]:h-full [&>canvas]:w-full ${
          zoomOnScroll || orbiting ? '[&>canvas]:!touch-none' : '[&>canvas]:!touch-pan-y'
        } ${orbiting ? '[&>canvas]:cursor-grab' : '[&>canvas]:cursor-crosshair'}`}
      />
      {failed && (
        <div
          aria-hidden="true"
          className="absolute inset-0"
          style={{
            background:
              'radial-gradient(60% 22% at 46% 50%, #fff3df 0%, #ff9a4d 18%, rgba(164,61,255,0.35) 48%, transparent 75%), ' + (sky ? '#c89b6d' : '#030308'),
          }}
        />
      )}
      <div className="pointer-events-none absolute inset-0 flex flex-col justify-between p-[clamp(16px,3.2vw,40px)]">
        {title ? (
          <div data-slot="temporal-loom-title" className="flex items-center gap-3.5">
            <span
              aria-hidden="true"
              className="grid size-[22px] flex-none place-items-center rounded-full border-[1.5px] border-[rgba(244,239,230,0.58)]"
            >
              <span className="size-2 rounded-full bg-[#ffb46b] shadow-[0_0_14px_3px_rgba(255,170,90,0.7)]" />
            </span>
            <h2
              className="m-0 text-[clamp(22px,2.2vw,30px)] font-normal leading-[1.1] tracking-[0.01em] text-[#f4efe6]"
              style={{ fontFamily: "'DM Serif Display', Georgia, serif", textShadow: '0 1px 14px rgba(3,3,8,0.75), 0 0 3px rgba(3,3,8,0.6)' }}
            >
              {title}
            </h2>
          </div>
        ) : (
          <span />
        )}
        {showControls && !failed && (
          <div data-slot="temporal-loom-controls" className="flex flex-wrap gap-2">
            <button type="button" id="temporal-loom-surge" data-slot="temporal-loom-surge" onClick={surge} className={CONTROL_CLASS}>
              <kbd className={KEY_CLASS}>Click</kbd> send a surge
            </button>
            <button type="button" data-slot="temporal-loom-orbit" aria-pressed={orbiting} onClick={orbit} className={CONTROL_CLASS}>
              <kbd className={KEY_CLASS}>O</kbd> {orbiting ? 'exit orbit' : 'orbit'}
            </button>
            <button type="button" data-slot="temporal-loom-replay" onClick={replay} className={CONTROL_CLASS}>
              <kbd className={KEY_CLASS}>R</kbd> replay
            </button>
          </div>
        )}
      </div>
      {children && <div className="pointer-events-none absolute inset-0">{children}</div>}
    </div>
  );
});

export default TemporalLoom;
