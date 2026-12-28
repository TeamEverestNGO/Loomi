import { FileText, Mic, Table2 } from 'lucide-react';
import { parseCached } from '../../lib/parse';

export const focus = 'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent';
export const pillBtn = 'pill-btn';
export const iconBtn = `grid h-8 w-8 flex-none place-items-center rounded-lg text-muted transition hover:bg-sunk hover:text-ink disabled:pointer-events-none disabled:opacity-40 ${focus}`;

export const num = (v) => (v == null || v === '' || isNaN(Number(v)) ? '—' : Number(v).toLocaleString());
export const duration = (v) => {
  const s = Number(v);
  if (v == null || v === '' || isNaN(s)) return '—';
  if (s < 60) return `${s.toFixed(s < 10 ? 1 : 0)}s`;
  return `${Math.floor(s / 60)}m ${Math.round(s % 60)}s`;
};
export const fullDate = (s) => {
  if (!s) return '';
  const raw = String(s).trim();
  const hasTz = /(?:Z|[+-]\d{2}:?\d{2})$/i.test(raw);
  const d = new Date((raw.includes('T') ? raw : raw.replace(' ', 'T')) + (hasTz ? '' : 'Z'));
  return isNaN(d) ? s : d.toLocaleString();
};
export const pickText = (r) => r?.text ?? r?.markdown ?? r?.result ?? r?.output ?? r?.content ?? '';
export const wordCount = (t) => (t.trim() ? t.trim().split(/\s+/).length : 0);
export const stripExt = (n) => String(n || '').replace(/\.[^.]+$/, '') || 'Extraction';
export const isWide = () => typeof window !== 'undefined' && !!window.matchMedia?.('(min-width: 1024px)').matches;
export const isTyping = (t) => !!t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName || ''));
export const reducedMotion = () => typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

const csvCell = (c) => (/[",\n]/.test(String(c)) ? `"${String(c).replace(/"/g, '""')}"` : String(c));
export const toCsv = (headers, rows) => [headers, ...rows].map((r) => r.map(csvCell).join(',')).join('\n');
export const downloadBlob = (content, name, type) => {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
};

export const metaLine = (model, tokens, took) =>
  [model, tokens > 0 ? `${num(tokens)} tok` : null, took != null && took !== '' ? duration(took) : null].filter(Boolean).join(' · ');

/* ─── artifact classification & naming rules ─────────────────────────── */

const ARTIFACT_RULES = {
  extraction: { chars: 420, lines: 8 },
  chat: { chars: 1100, lines: 18 },
};
export const hasTable = (t) => /<table[\s>]/i.test(t) || (String(t).match(/^\s*\|.*\|\s*$/gm) || []).length >= 3;

export function shouldBeArtifact(text, extraction) {
  const t = String(text || '');
  if (!t.trim()) return false;
  if (hasTable(t)) return true;
  const rule = extraction ? ARTIFACT_RULES.extraction : ARTIFACT_RULES.chat;
  return t.length >= rule.chars || t.split('\n').length >= rule.lines;
}

export function titleFrom(plain, fallback) {
  const lines = String(plain || '').split('\n').map((l) => l.trim()).filter(Boolean);
  const heading = lines.find((l) => /^#{1,3}\s+/.test(l));
  const t = (heading || lines[0] || '').replace(/^#{1,6}\s*/, '').replace(/<[^>]+>/g, '').replace(/[*_`|#>]/g, '').trim();
  if (t.length < 3) return fallback;
  return t.length > 56 ? `${t.slice(0, 54).trimEnd()}…` : t;
}

export const kindOf = (text, extraction, audio) => (audio ? 'Transcript' : hasTable(text) ? 'Table' : extraction ? 'Extraction' : 'Document');
const KIND_ICONS = { Transcript: Mic, Table: Table2 };
export const kindIcon = (kind) => KIND_ICONS[kind] || FileText;

const headingOf = (plain) => {
  const h = String(plain || '').split('\n').map((l) => l.trim()).find((l) => /^#{1,3}\s+\S/.test(l));
  const t = h ? h.replace(/^#{1,6}\s*/, '').replace(/[*_`]/g, '').trim() : '';
  return t.length > 60 ? `${t.slice(0, 58).trimEnd()}…` : t;
};
const looksRandom = (name) =>
  /^[\d\s_.-]{8,}$/.test(name) || /^(img|dsc|pxl|photo|image|scan|screenshot|whatsapp image)[\s_-]/i.test(name);
export const slugify = (s) => String(s || 'document').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'document';

export const extractionTitle = (plain, kind, count, name, noun = 'files') => {
  const h = headingOf(plain);
  if (h) return h;
  const what = kind === 'Table' ? 'Table' : kind === 'Transcript' ? 'Transcript' : 'Text';
  if (count > 1) return `${what} from ${count} ${noun}`;
  const base = stripExt(name);
  if (!name || looksRandom(base)) return kind === 'Table' ? 'Extracted table' : kind === 'Transcript' ? 'Transcript' : 'Extracted text';
  return base;
};

/* ─── panel split ratio persistence ──────────────────────────────────── */

export const RATIO_KEY = 'cx.panelRatio.v1';
export const DEFAULT_RATIO = 0.6;
export const readRatio = () => {
  try {
    const v = Number(localStorage.getItem(RATIO_KEY));
    return v > 0.2 && v < 0.9 ? v : DEFAULT_RATIO;
  } catch {
    return DEFAULT_RATIO;
  }
};
export const saveRatio = (r) => {
  try { localStorage.setItem(RATIO_KEY, String(r)); } catch {}
};
export const clampRatio = (r, width) => {
  const min = Math.max(0.3, 380 / width);
  const max = Math.min(0.78, 1 - 340 / width);
  return Math.min(max, Math.max(min, r));
};

/* ─── conversation mappers ───────────────────────────────────────────── */

export const publicModel = (label, fallback = 'Assistant') =>
  !label || /chandra|whisper|ocr/i.test(label) ? fallback : label;

const asKind = (kind, { isAudio, isTextChat }) =>
  kind || (isTextChat ? 'answer' : isAudio ? 'transcript' : 'extraction');

export function jobToConversation(job, modelsOrLabelFor, prompt = '') {
  const resolveLabel = typeof modelsOrLabelFor === 'function'
    ? modelsOrLabelFor
    : (id) => (modelsOrLabelFor || []).find((m) => m.id === id)?.label || id;
  const kind = asKind(job.kind, job);
  const textModelLabel = publicModel(resolveLabel(job.textModel), 'Assistant');
  return {
    id: job.id,
    extractionId: job.extractionId || null,
    kind,
    isTextChat: !!job.isTextChat,
    generateImage: !!job.generateImage,
    imageLayout: job.imageLayout || undefined,
    isAudio: !!job.isAudio,
    isExtractionView: kind === 'extraction' || kind === 'transcript',
    filename: job.file?.name || 'Receipt',
    fileCount: job.files?.length || 1,
    imageUrl: job.isAudio ? null : (job.url || null),
    imageUrls: job.isAudio ? [] : (job.imageUrls?.length ? job.imageUrls : job.url ? [job.url] : []),
    audioUrl: job.isAudio ? (job.url || null) : null,
    audioFiles: job.isAudio && job.files?.length
      ? job.files.map((f, i) => ({ name: f.name, size: f.size, type: f.type, url: job.mediaUrls?.[i] || (i === 0 ? job.url : null) }))
      : [],
    prompt: prompt || job.prompt || '',
    createdAt: null,
    retryable: !job.isSample,
    messages: [],
    results: Object.entries(job.runs || {}).map(([id, run]) => {
      const text = run.text || '';
      const fallback = id === 'main' ? textModelLabel : publicModel(resolveLabel(id), textModelLabel);
      return {
        id,
        label: publicModel(run.label, fallback),
        status: run.status || 'queued',
        text,
        plain: text ? parseCached(text).plain || text : '',
        sources: run.sources || [],
        took: run.took,
        elapsed: run.elapsed,
        error: run.error,
        steps: run.steps,
        totalTokens: run.totalTokens ?? run.total_tokens ?? run.usage?.total_tokens,
      };
    }),
  };
}

export function recordToConversation(rec) {
  const text = pickText(rec);
  const plain = text ? parseCached(text).plain || text : '';
  const isApi = rec.api_key_id != null || /(-api|openai-v1)/i.test(String(rec.method || ''));
  const kind = rec.meta?.kind
    || (rec.method === 'text-chat' || rec.method === 'web-answer' ? 'answer'
    : /audio|transcript/.test(rec.method || '') ? 'transcript'
    : /answer/.test(rec.method || '') ? 'answer' : 'extraction');
  return {
    id: rec.id,
    extractionId: rec.id,
    kind,
    isTextChat: kind === 'answer' && !rec.meta?.attachments?.length,
    isAudio: kind === 'transcript',
    isApi,
    apiKeyName: rec.api_key_name || '',
    method: rec.method || '',
    filename: rec.filename || `Extraction ${rec.id}`,
    fileCount: rec.meta?.attachments?.length || 1,
    imageUrl: null,
    imageUrls: [],
    prompt: rec.prompt || '',
    createdAt: rec.created_at,
    retryable: false,
    messages: Array.isArray(rec.messages) ? rec.messages : [],
    results: [
      {
        id: 'main',
        label: publicModel(rec.model, 'Assistant'),
        status: 'done',
        text,
        plain,
        took: rec.took_seconds,
        sources: rec.meta?.sources || [],
        steps: rec.meta?.steps,
        totalTokens: rec.total_tokens,
        promptTokens: rec.prompt_tokens,
        completionTokens: rec.completion_tokens,
      },
    ],
  };
}

const MULTI_SECTION_RE = /^##\s+(Audio|File)\s+\d+:\s*(.+)$/gm;
const FULL_TRANSCRIPT_HDR_RE = /(?:^|\n)---\s*\n+###\s+Full Timestamped Transcript[^\n]*\n+/;

/** Split a combined multi-file or multi-audio response into one artifact object per file. */
export function splitMultiArtifacts(baseArt, mediaList = []) {
  if (!baseArt?.text) return baseArt ? [baseArt] : [];
  const raw = String(baseArt.text);
  const splitIdx = raw.search(MULTI_SECTION_RE);
  if (splitIdx < 0) return [baseArt];

  const matches = [...raw.matchAll(new RegExp(MULTI_SECTION_RE.source, 'gm'))];
  if (matches.length < 2) return [baseArt];

  const out = [];
  const hdrMatch = raw.match(FULL_TRANSCRIPT_HDR_RE);
  const preambleRaw = hdrMatch ? raw.slice(0, hdrMatch.index).trim() : raw.slice(0, splitIdx).replace(/\n+---\s*$/, '').trim();
  if (preambleRaw) {
    const preamblePlain = parseCached(preambleRaw).plain || preambleRaw;
    const summaryKind = hasTable(preambleRaw) ? 'Table' : 'Document';
    out.push({
      ...baseArt,
      key: `${baseArt.key}:summary`,
      sourceKey: baseArt.key,
      editKey: `${baseArt.editKey}:summary`,
      title: titleFrom(preamblePlain, 'Summary & Timeline'),
      kind: summaryKind,
      text: preambleRaw,
      plain: preamblePlain,
      big: true,
      audio: false,
      extraction: summaryKind === 'Table',
      mediaUrl: null,
      filename: slugify(titleFrom(preamblePlain, `${baseArt.filename}-summary`)),
    });
  }

  matches.forEach((m, idx) => {
    const start = m.index + m[0].length;
    const end = idx + 1 < matches.length ? matches[idx + 1].index : raw.length;
    const secBody = raw.slice(start, end).replace(/\n+---\s*$/, '').trim();
    const isAudioSec = m[1].toLowerCase() === 'audio' || !!baseArt.audio;
    const rawHeader = m[2].trim();
    const cleanName = isAudioSec ? rawHeader.replace(/\s*\([^)]*,\s*[\d:]+\)\s*$/, '').trim() : rawHeader;
    const title = stripExt(cleanName) || `${m[1]} ${idx + 1}`;
    const secPlain = parseCached(secBody).plain || secBody;
    const secKind = kindOf(secBody, !isAudioSec, isAudioSec);
    const mediaItem = mediaList[idx] || null;
    const imgItem = baseArt.images?.[idx] ? [baseArt.images[idx]] : baseArt.images || [];
    out.push({
      ...baseArt,
      key: `${baseArt.key}:part:${idx}`,
      sourceKey: baseArt.key,
      editKey: `${baseArt.editKey}:part:${idx}`,
      title,
      kind: secKind,
      text: secBody,
      plain: secPlain,
      big: isAudioSec ? true : shouldBeArtifact(secBody, true),
      audio: isAudioSec,
      extraction: !isAudioSec,
      images: imgItem,
      mediaUrl: isAudioSec ? (mediaItem?.url || mediaItem?.media || (idx === 0 ? baseArt.mediaUrl : null)) : null,
      mediaName: cleanName || mediaItem?.name || title,
      filename: slugify(title),
    });
  });

  return out;
}

/** Generate a unique progress ID and poll /api/ocr/progress/:id until stopped. */
export function startProgressPoll(prefix = 'p', onSteps) {
  const id = `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  let stopped = false;
  const pollOnce = async () => {
    if (stopped) return;
    try {
      const pr = await fetch(`/api/ocr/progress/${id}`);
      if (pr.ok) {
        const pd = await pr.json();
        if (!stopped && Array.isArray(pd.steps) && pd.steps.length) onSteps?.(pd.steps);
      }
    } catch {
      /* ignore transient poll failures */
    }
  };
  const timer = setInterval(pollOnce, 600);
  const stop = async () => {
    stopped = true;
    clearInterval(timer);
    try {
      const pr = await fetch(`/api/ocr/progress/${id}`);
      if (pr.ok) {
        const pd = await pr.json();
        if (Array.isArray(pd.steps) && pd.steps.length) return pd.steps;
      }
    } catch {
      /* ignore */
    }
    return null;
  };
  return { id, stop };
}

/**
 * Submit FormData to /api/messages using async_mode=true so Cloudflare's 100s timeout
 * never cuts off multi-page extractions, polling /api/ocr/progress/:id until done.
 */
export async function submitMessageWithPolling(fd, progressId, onSteps) {
  fd.set('async_mode', 'true');
  fd.set('progress_id', progressId);
  const res = await fetch('/api/messages', { method: 'POST', body: fd });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.detail || data.error || res.statusText);
  if (!data.async) return data;

  const pid = data.progress_id || progressId;
  const deadline = Date.now() + 15 * 60 * 1000;
  while (Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 900));
    try {
      const pr = await fetch(`/api/ocr/progress/${encodeURIComponent(pid)}`);
      if (!pr.ok) continue;
      const pd = await pr.json().catch(() => ({}));
      if (Array.isArray(pd.steps) && pd.steps.length) onSteps?.(pd.steps);
      if (pd.done) {
        if (pd.error) throw new Error(pd.error);
        if (pd.result) return pd.result;
        throw new Error('Extraction finished without a result.');
      }
    } catch (err) {
      if (err?.message && !/fetch|network/i.test(err.message)) throw err;
    }
  }
  throw new Error('Extraction timed out after 15 minutes.');
}
