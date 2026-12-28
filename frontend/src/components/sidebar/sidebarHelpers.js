import { FileText, Key, MessageSquare, Mic } from 'lucide-react';

export const focus = 'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent';
export const iconBtn = `grid h-8 w-8 flex-none place-items-center rounded-lg text-muted transition-colors hover:bg-ink/[0.06] hover:text-ink disabled:opacity-50 ${focus}`;
export const miniBtn = `grid h-6 w-6 place-items-center rounded-md text-muted transition-colors hover:bg-ink/[0.08] hover:text-ink ${focus}`;
export const rowBase = `flex h-8 w-full items-center gap-2.5 rounded-lg text-left text-[13px] transition-colors ${focus}`;
export const rowActive = 'bg-ink/[0.07] font-medium text-ink';
export const rowIdle = 'text-ink/85 hover:bg-ink/[0.045]';
export const gradient = 'linear-gradient(135deg, rgb(var(--accent)), rgb(var(--gradient-end)))';

export const parseDate = (s) => {
  if (!s) return null;
  const raw = String(s).trim();
  const hasTz = /(?:Z|[+-]\d{2}:?\d{2})$/i.test(raw);
  const d = new Date((raw.includes('T') ? raw : raw.replace(' ', 'T')) + (hasTz ? '' : 'Z'));
  return isNaN(d) ? null : d;
};

export const timeAgo = (s) => {
  const d = parseDate(s);
  if (!d) return s ? s.slice(0, 10) : '—';
  const sec = Math.max(0, (Date.now() - d.getTime()) / 1000);
  if (sec < 60) return 'just now';
  if (sec < 3600) return `${Math.floor(sec / 60)}m ago`;
  if (sec < 86400) return `${Math.floor(sec / 3600)}h ago`;
  if (sec < 86400 * 30) return `${Math.floor(sec / 86400)}d ago`;
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
};

export const dayGroup = (s) => {
  const d = parseDate(s);
  if (!d) return 'Earlier';
  const start = (x) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const diff = Math.round((start(new Date()) - start(d)) / 86400000);
  return diff <= 0 ? 'Today' : diff === 1 ? 'Yesterday' : diff < 8 ? 'Previous 7 days' : 'Earlier';
};

export const num = (v) => (v == null || v === '' ? '—' : Number(v).toLocaleString());

export const isApiRow = (row) =>
  row?.api_key_id != null || /(-api|openai-v1)/i.test(String(row?.method || ''));

export const rowType = (row) => {
  const m = String(row?.method || '');
  if (m === 'text-chat' || m === 'web-answer') return { icon: MessageSquare, tone: 'text-violet', label: 'Chat' };
  if (m.startsWith('audio-') || m === 'web-transcript') return { icon: Mic, tone: 'text-cyan', label: 'Transcript' };
  if (isApiRow(row)) return { icon: Key, tone: 'text-accent', label: row.api_key_name ? `API (${row.api_key_name})` : 'API request' };
  return { icon: FileText, tone: 'text-muted', label: 'Extraction' };
};

const norm = (v) => String(v ?? '').trim().toLowerCase();
const local = (v) => norm(v).split('@')[0];
export const ownedBy = (row, user) => {
  if (!user) return true;
  if (row.user_id != null && user.id != null) return String(row.user_id) === String(user.id);
  if (row.username == null) return true;
  const ids = [user.username, user.email].filter(Boolean).map(norm);
  const owner = norm(row.username);
  return ids.includes(owner) || ids.map(local).includes(local(owner));
};

export const jobState = (job) => {
  const runs = Object.values(job?.runs || {});
  if (runs.some((r) => r.status === 'running' || r.status === 'queued')) return 'running';
  if (runs.length && runs.every((r) => r.status === 'error')) return 'error';
  if ((job?.reference || '').trim()) return 'scored';
  return runs.length ? 'done' : 'idle';
};

export const JOB_LABEL = { running: 'Processing…', error: 'Failed', scored: 'Scored', done: 'Done', idle: 'Waiting' };

export const readStars = (key) => {
  try {
    const v = JSON.parse(localStorage.getItem(key) || '[]');
    return new Set(Array.isArray(v) ? v : []);
  } catch {
    return new Set();
  }
};

export const SB_CSS = `
.sb-tip[data-tip]:hover::after,.sb-tip[data-tip]:focus-visible::after{content:attr(data-tip);position:absolute;left:calc(100% + 10px);top:50%;transform:translateY(-50%);
  white-space:nowrap;padding:4px 8px;border-radius:7px;font-size:12px;font-weight:500;line-height:1.3;pointer-events:none;z-index:60;
  background:rgb(var(--ink, 38 36 33));color:rgb(var(--surface, 255 255 255));box-shadow:0 6px 18px rgb(0 0 0 / .18)}
.sb-actions{opacity:0;transition:opacity .12s}
.sb-row:hover .sb-actions,.sb-row:focus-within .sb-actions,.sb-row[data-menu] .sb-actions{opacity:1}
@media (hover:none){.sb-actions{opacity:1}}
.sb-fade{overflow:hidden;white-space:nowrap;-webkit-mask-image:linear-gradient(90deg,#000 82%,transparent);mask-image:linear-gradient(90deg,#000 82%,transparent)}
@keyframes sb-pop{from{opacity:0;transform:scale(.97) translateY(3px)}to{opacity:1;transform:none}}
.sb-pop{animation:sb-pop .14s ease-out both}
@media (prefers-reduced-motion:reduce){.sb-pop{animation:none}}
`;
