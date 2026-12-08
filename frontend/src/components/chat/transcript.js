// Transcript parsing + export helpers for audio/video extractions.
//
// Understands the formats Whisper-style backends usually return:
//   [00:02 - 00:07] Okay, now we are explaining…
//   [00:02.120 --> 00:07.880] SPEAKER_00: text
//   [01:02:03 - 01:02:09] [Speaker 2] text
//   Speaker 1: [00:02 - 00:07] text            (speaker before the stamp)
//   [00:02] text                                (start only, end inferred)
// Anything without timestamps falls back to plain paragraphs.

const TS = String.raw`(?:\d{1,2}:)?\d{1,2}:\d{2}(?:[.,]\d{1,3})?`;
const RANGE_RE = new RegExp(
  String.raw`\[\s*(${TS})\s*(?:(?:-->|->|→|–|—|-|to)\s*(${TS})\s*)?\]`,
  'g',
);
const SPK = String.raw`SPEAKER[_\s-]?\d+|Speaker\s+[A-Z0-9]{1,3}|Spk\s?\d+`;
// Leading label: "[SPEAKER_00]", "**Speaker 1**", "SPEAKER_00:", "Speaker 1:"
const LEAD_SPK_RE = new RegExp(
  String.raw`^\s*(?:\[\s*(${SPK})\s*\]\s*:?|\*\*\s*(${SPK})\s*:?\s*\*\*\s*:?|(${SPK})\s*[:：])\s*`,
  'i',
);
// Trailing label that belongs to the *next* stamp: "...text\nSpeaker 2:"
const TRAIL_SPK_RE = new RegExp(
  String.raw`(?:^|[\n.!?…]\s*)\s*(?:\[\s*(${SPK})\s*\]|\*\*\s*(${SPK})\s*\*\*|(${SPK}))\s*[:：]?\s*$`,
  'i',
);

// Mid-tone hues that stay readable on both light and dark surfaces.
export const SPEAKER_COLORS = ['#D2622C', '#3F7FE8', '#16998A', '#9A5BD6', '#C4880F', '#D04A86', '#5F9A20', '#2190C8'];

export function parseTime(str) {
  if (!str) return null;
  const parts = String(str).replace(',', '.').split(':').map(Number);
  if (parts.some((n) => Number.isNaN(n))) return null;
  return parts.reduce((acc, n) => acc * 60 + n, 0);
}

function normalizeSpeaker(label) {
  if (!label) return null;
  const raw = label.replace(/\s+/g, ' ').trim();
  // pyannote / whisperX style ids are zero-based: SPEAKER_00 → Speaker 1
  const z = raw.match(/^speaker[_-](\d+)$/i) || raw.match(/^SPEAKER\s?(\d+)$/);
  if (z) return `Speaker ${Number(z[1]) + 1}`;
  const s = raw.match(/^Spk\s?(\d+)$/i);
  if (s) return `Speaker ${Number(s[1])}`;
  return raw.replace(/^speaker/i, 'Speaker');
}

const pick = (m) => (m ? m[1] || m[2] || m[3] || null : null);
const countWords = (t) => (t.match(/[\p{L}\p{N}][\p{L}\p{N}'’-]*/gu) || []).length;
const clean = (t) =>
  t
    .replace(/^\s*[:\-–•*]\s*/, '')
    .replace(/\*\*/g, '')
    .replace(/\s+/g, ' ')
    .trim();

/**
 * @returns {{
 *   segments: {i:number,start:number|null,end:number|null,text:string,speaker:string|null,words:number}[],
 *   speakers: {id:string,label:string,color:string,words:number}[],
 *   duration: number, words: number, hasTimestamps: boolean, preamble: string
 * }}
 */
export function parseTranscript(raw = '') {
  const text = String(raw || '').replace(/\r\n?/g, '\n');
  const matches = [...text.matchAll(RANGE_RE)];

  if (matches.length < 2) return plainTranscript(text);

  let preamble = text.slice(0, matches[0].index);
  let carry = pick(preamble.match(TRAIL_SPK_RE));
  if (carry) preamble = preamble.replace(TRAIL_SPK_RE, '');

  const segments = [];
  matches.forEach((m, idx) => {
    const next = matches[idx + 1];
    let body = text.slice(m.index + m[0].length, next ? next.index : text.length);
    let speaker = carry;
    carry = null;

    const lead = body.match(LEAD_SPK_RE);
    if (lead) {
      speaker = pick(lead);
      body = body.slice(lead[0].length);
    }
    if (next) {
      const trail = body.match(TRAIL_SPK_RE);
      if (trail) {
        carry = pick(trail);
        body = body.slice(0, trail.index) + (trail[0].match(/^[.!?…]/) ? trail[0][0] : '');
      }
    }
    const t = clean(body);
    if (!t) return;
    segments.push({
      i: segments.length,
      start: parseTime(m[1]),
      end: m[2] ? parseTime(m[2]) : null,
      text: t,
      speaker: normalizeSpeaker(speaker),
      words: countWords(t),
    });
  });

  // Fill missing ends, inherit speakers inside diarized transcripts.
  const diarized = segments.some((s) => s.speaker);
  let last = null;
  segments.forEach((s, i) => {
    if (s.end == null || s.end < s.start) {
      const nx = segments[i + 1];
      s.end = nx ? Math.max(s.start, nx.start) : s.start + Math.max(2, s.words * 0.4);
    }
    if (diarized) {
      if (s.speaker) last = s.speaker;
      else s.speaker = last;
    }
  });

  return finish(segments, true, preamble.trim());
}

function plainTranscript(text) {
  const body = text.replace(RANGE_RE, '').trim();
  const blocks = body.split(/\n\s*\n+/).map((b) => b.trim()).filter(Boolean);
  const chunks = blocks.length > 1 ? blocks : sentenceChunks(body);
  const segments = chunks.map((c, i) => {
    const lead = c.match(LEAD_SPK_RE);
    const t = clean(lead ? c.slice(lead[0].length) : c);
    return { i, start: null, end: null, text: t, speaker: normalizeSpeaker(pick(lead)), words: countWords(t) };
  }).filter((s) => s.text);
  return finish(segments, false, '');
}

function sentenceChunks(t, target = 70) {
  const sentences = t.replace(/\s+/g, ' ').match(/[^.!?…]+[.!?…]+["”’)]*\s*|[^.!?…]+$/g) || [];
  const out = [];
  let cur = '';
  sentences.forEach((s) => {
    cur += s;
    if (countWords(cur) >= target) { out.push(cur.trim()); cur = ''; }
  });
  if (cur.trim()) out.push(cur.trim());
  return out;
}

function finish(segments, hasTimestamps, preamble) {
  const map = new Map();
  segments.forEach((s) => {
    if (!s.speaker) return;
    if (!map.has(s.speaker)) map.set(s.speaker, { id: s.speaker, label: s.speaker, color: SPEAKER_COLORS[map.size % SPEAKER_COLORS.length], words: 0 });
    map.get(s.speaker).words += s.words;
  });
  const lastEnd = segments.length ? segments[segments.length - 1].end || 0 : 0;
  return {
    segments,
    speakers: [...map.values()],
    duration: hasTimestamps ? lastEnd : 0,
    words: segments.reduce((n, s) => n + s.words, 0),
    hasTimestamps,
    preamble,
  };
}

const endsSentence = (t) => /[.!?…]["”’)]*$/.test(t || '');

/** Group segments into readable paragraphs (new speaker, long pause, or ~40 s / ~90 words). */
export function groupParagraphs(segments, { gap = 2.5, maxSeconds = 40, maxWords = 90 } = {}) {
  const paras = [];
  let cur = null;
  segments.forEach((s) => {
    const prev = cur && segments[cur.segs[cur.segs.length - 1]];
    const timed = s.start != null && cur?.start != null;
    const split =
      !cur ||
      s.speaker !== cur.speaker ||
      s.start == null ||
      (timed && s.start - (prev.end ?? prev.start) > gap) ||
      (timed && s.start - cur.start >= maxSeconds && endsSentence(prev.text)) ||
      (cur.words >= maxWords && endsSentence(prev.text)) ||
      cur.words >= maxWords * 1.7;
    if (split) {
      cur = { id: paras.length, start: s.start, end: s.end, speaker: s.speaker, segs: [], words: 0 };
      paras.push(cur);
    }
    cur.segs.push(s.i);
    cur.end = s.end;
    cur.words += s.words;
  });
  paras.forEach((p, i) => { p.turn = i === 0 || paras[i - 1].speaker !== p.speaker; });
  return paras;
}

/** Index of the segment playing at time t (binary search on start). */
export function segmentAt(segments, t) {
  if (!segments.length || segments[0].start == null || t == null) return -1;
  let lo = 0;
  let hi = segments.length - 1;
  let ans = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (segments[mid].start <= t + 0.05) { ans = mid; lo = mid + 1; } else hi = mid - 1;
  }
  return ans;
}

/** Speech density over time, for the activity scrubber. */
export function activityBuckets(segments, duration, n = 64) {
  if (!duration || !segments.length) return [];
  const size = duration / n;
  const words = new Array(n).fill(0);
  const spk = Array.from({ length: n }, () => ({}));
  segments.forEach((s) => {
    if (s.start == null) return;
    const len = Math.max(0.25, s.end - s.start);
    const a = Math.max(0, Math.floor(s.start / size));
    const b = Math.min(n - 1, Math.floor(Math.max(s.start, s.end - 0.001) / size));
    for (let k = a; k <= b; k += 1) {
      const lo = Math.max(s.start, k * size);
      const hi = Math.min(s.start + len, (k + 1) * size);
      const share = Math.max(0, hi - lo) / len;
      words[k] += s.words * share;
      if (s.speaker) spk[k][s.speaker] = (spk[k][s.speaker] || 0) + s.words * share;
    }
  });
  const max = Math.max(...words, 1);
  return words.map((w, k) => {
    const entries = Object.entries(spk[k]);
    const speaker = entries.length ? entries.sort((x, y) => y[1] - x[1])[0][0] : null;
    return { v: w ? 0.22 + 0.78 * Math.sqrt(w / max) : 0.08, start: k * size, end: (k + 1) * size, speaker };
  });
}

// ─── time formatting ─────────────────────────────────────────────────────────

const pad = (n) => String(Math.floor(n)).padStart(2, '0');

export function clock(sec, withHours = false) {
  if (sec == null || !Number.isFinite(sec)) return '--:--';
  const s = Math.max(0, sec);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  return h || withHours ? `${h}:${pad(m)}:${pad(s % 60)}` : `${pad(m)}:${pad(s % 60)}`;
}

export function humanDuration(sec) {
  if (!sec || !Number.isFinite(sec)) return '';
  const s = Math.round(sec);
  if (s < 60) return `${s}s`;
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  return h ? `${h}h ${pad(m)}m` : `${m}m ${pad(s % 60)}s`;
}

const stamp = (sec, sep) => {
  const ms = Math.round((sec % 1) * 1000);
  return `${pad(sec / 3600)}:${pad((sec % 3600) / 60)}:${pad(sec % 60)}${sep}${String(ms).padStart(3, '0')}`;
};

// ─── exports ─────────────────────────────────────────────────────────────────

export function toPlainText(parsed, { timestamps = false } = {}) {
  const paras = groupParagraphs(parsed.segments);
  const long = parsed.duration >= 3600;
  return paras
    .map((p) => {
      const words = p.segs.map((i) => parsed.segments[i].text).join(' ');
      const head = [
        timestamps && p.start != null ? `[${clock(p.start, long)}]` : '',
        p.speaker && (p.turn || timestamps) ? `${p.speaker}:` : '',
      ].filter(Boolean).join(' ');
      return head ? `${head} ${words}` : words;
    })
    .join('\n\n');
}

export function toMarkdown(parsed, title = 'Transcript') {
  const paras = groupParagraphs(parsed.segments);
  const long = parsed.duration >= 3600;
  const body = paras
    .map((p) => {
      const words = p.segs.map((i) => parsed.segments[i].text).join(' ');
      const head = [p.speaker && p.turn ? `**${p.speaker}**` : '', p.start != null ? `\`${clock(p.start, long)}\`` : '']
        .filter(Boolean)
        .join(' · ');
      return head ? `${head}\n\n${words}` : words;
    })
    .join('\n\n');
  return `# ${title}\n\n${body}\n`;
}

export function toSrt(parsed) {
  return parsed.segments
    .filter((s) => s.start != null)
    .map((s, i) => `${i + 1}\n${stamp(s.start, ',')} --> ${stamp(s.end, ',')}\n${s.speaker ? `${s.speaker}: ` : ''}${s.text}\n`)
    .join('\n');
}

export function toVtt(parsed) {
  const cues = parsed.segments
    .filter((s) => s.start != null)
    .map((s) => `${stamp(s.start, '.')} --> ${stamp(s.end, '.')}\n${s.speaker ? `<v ${s.speaker}>` : ''}${s.text}\n`)
    .join('\n');
  return `WEBVTT\n\n${cues}`;
}

// ─── misc ────────────────────────────────────────────────────────────────────

/** Put every timestamped segment on its own line (for editing a run-on transcript). */
export function reflowTranscript(text = '') {
  const stamps = (text.match(new RegExp(RANGE_RE.source, 'g')) || []).length;
  if (stamps < 2) return text;
  // Already one segment per line? Leave it alone.
  const lined = (text.match(new RegExp(String.raw`\n[^\n\[]{0,24}${RANGE_RE.source}`, 'g')) || []).length;
  if (lined >= stamps / 2) return text;
  return text.replace(new RegExp(String.raw`[ \t]*\n?[ \t]*(${RANGE_RE.source})`, 'g'), '\n$1').replace(/^\n+/, '');
}

/** Split text into [{text, hit}] runs for a case-insensitive query. */
export function splitHits(text, q) {
  if (!q) return [{ text, hit: false }];
  const out = [];
  const lower = text.toLowerCase();
  const needle = q.toLowerCase();
  let pos = 0;
  for (;;) {
    const at = lower.indexOf(needle, pos);
    if (at === -1) break;
    if (at > pos) out.push({ text: text.slice(pos, at), hit: false });
    out.push({ text: text.slice(at, at + needle.length), hit: true });
    pos = at + needle.length;
  }
  if (pos < text.length) out.push({ text: text.slice(pos), hit: false });
  return out;
}

export function countHits(text, q) {
  if (!q) return 0;
  const lower = text.toLowerCase();
  const needle = q.toLowerCase();
  let n = 0;
  let pos = lower.indexOf(needle);
  while (pos !== -1) { n += 1; pos = lower.indexOf(needle, pos + needle.length); }
  return n;
}

const VIDEO_EXT = /\.(mp4|m4v|mov|mkv|webm|avi|wmv|mpeg|mpg)$/i;
const AUDIO_EXT = /\.(mp3|wav|m4a|ogg|oga|flac|aac|opus|wma|aiff?)$/i;
export const isVideoName = (name = '') => VIDEO_EXT.test(name);
export const isAudioName = (name = '') => AUDIO_EXT.test(name);
export const isMediaName = (name = '') => VIDEO_EXT.test(name) || AUDIO_EXT.test(name);