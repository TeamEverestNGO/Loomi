// Ignore markup characters and whitespace so models are judged on the words only.
export const normalize = (s) => (s || '').replace(/[|*_#`]/g, ' ').replace(/\s+/g, ' ').trim();

function lev(a, b) {
  const n = a.length, m = b.length;
  if (!n) return m;
  if (!m) return n;
  let prev = new Uint32Array(m + 1), cur = new Uint32Array(m + 1);
  for (let j = 0; j <= m; j++) prev[j] = j;
  for (let i = 1; i <= n; i++) {
    cur[0] = i;
    for (let j = 1; j <= m; j++) {
      const c = a[i - 1] === b[j - 1] ? 0 : 1;
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + c);
    }
    [prev, cur] = [cur, prev];
  }
  return prev[m];
}

const numbers = (s) => (s.match(/\d[\d,]*(?:\.\d+)?/g) || []).map((x) => x.replace(/,/g, ''));

export function score(refRaw, hypRaw) {
  const ref = normalize(refRaw), hyp = normalize(hypRaw);
  const rw = ref.split(' ').filter(Boolean), hw = hyp.split(' ').filter(Boolean);
  const pool = numbers(hyp);
  const rn = numbers(ref);
  let hit = 0;
  rn.forEach((x) => { const i = pool.indexOf(x); if (i >= 0) { hit++; pool.splice(i, 1); } });
  return {
    cer: lev(ref, hyp) / Math.max(ref.length, 1),
    wer: lev(rw, hw) / Math.max(rw.length, 1),
    numHit: hit,
    numTotal: rn.length,
  };
}

const scoreMemo = new Map();
export function scoreCached(ref, hyp) {
  const k = ref + '\u0000' + hyp;
  if (!scoreMemo.has(k)) {
    if (scoreMemo.size > 300) scoreMemo.clear();
    scoreMemo.set(k, score(ref, hyp));
  }
  return scoreMemo.get(k);
}

/** Hypothesis words flagged when they differ from the reference. */
export function markWords(refRaw, hypRaw) {
  const r = normalize(refRaw).split(' ').filter(Boolean);
  const h = normalize(hypRaw).split(' ').filter(Boolean);
  const n = r.length, m = h.length;
  const d = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1));
  for (let i = 0; i <= n; i++) d[i][0] = i;
  for (let j = 0; j <= m; j++) d[0][j] = j;
  for (let i = 1; i <= n; i++)
    for (let j = 1; j <= m; j++)
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (r[i - 1] === h[j - 1] ? 0 : 1));
  const bad = new Array(m).fill(false);
  let i = n, j = m;
  while (j > 0) {
    if (i > 0 && d[i][j] === d[i - 1][j - 1] + (r[i - 1] === h[j - 1] ? 0 : 1)) {
      if (r[i - 1] !== h[j - 1]) bad[j - 1] = true;
      i--; j--;
    } else if (i > 0 && d[i][j] === d[i - 1][j] + 1) {
      i--;
    } else {
      bad[j - 1] = true; j--;
    }
  }
  return h.map((w, k) => ({ w, bad: bad[k] }));
}
