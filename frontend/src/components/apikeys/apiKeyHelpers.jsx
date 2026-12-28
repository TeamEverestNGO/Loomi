import { Check, Copy, Search, X } from 'lucide-react';

export const NAME_IDEAS = ['Mobile app', 'n8n workflow', 'Accounting bot', 'Local script'];
export const MODEL_CHOICES = [['chandra', 'Chandra 2']];
const DAY = 86400000;

export const focusRing = 'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent';

export const parseDate = (s) => {
  if (!s) return null;
  const raw = String(s).trim();
  const hasTz = /(?:Z|[+-]\d{2}:?\d{2})$/i.test(raw);
  const d = new Date((raw.includes('T') ? raw : raw.replace(' ', 'T')) + (hasTz ? '' : 'Z'));
  return isNaN(d) ? null : d;
};

export const formatDateTime = (s) => {
  const d = parseDate(s);
  if (!d) return s || '—';
  return d.toLocaleString(undefined, { year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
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
  const diff = Math.round((start(new Date()) - start(d)) / DAY);
  return diff <= 0 ? 'Today' : diff === 1 ? 'Yesterday' : 'Earlier';
};

export const duration = (v) => {
  const s = Number(v);
  if (v == null || isNaN(s)) return '—';
  if (s < 60) return `${s.toFixed(s < 10 ? 1 : 0)}s`;
  return `${Math.floor(s / 60)}m ${Math.round(s % 60)}s`;
};

export const pickText = (rec) => rec?.text ?? rec?.markdown ?? rec?.result ?? rec?.output ?? rec?.content ?? '';
export const num = (v) => (v == null || v === '' ? '—' : typeof v === 'number' ? v.toLocaleString() : v);

export const modelTone = (m) =>
  String(m || '').startsWith('skill:') || m === 'chandra'
    ? 'bg-accent/15 text-accent'
    : m === 'dots' ? 'bg-ok/15 text-ok' : 'bg-marker/20 text-ink';

export const modelBar = (m) =>
  String(m || '').startsWith('skill:') || m === 'chandra'
    ? 'bg-accent'
    : m === 'dots' ? 'bg-ok' : 'bg-marker';

export const keyHealth = (k) => {
  if (!Number(k.request_count)) return { tone: 'bg-marker', label: 'Never used' };
  const d = parseDate(k.last_used_at);
  if (d && Date.now() - d.getTime() < DAY) return { tone: 'bg-ok', label: 'Used in the last 24 hours' };
  return { tone: 'bg-muted/50', label: 'Idle' };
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

export const paperDoc = (html) =>
  `<!doctype html><meta charset="utf-8">` +
  `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:">` +
  `<style>body{margin:0;padding:16px;font:13px/1.6 system-ui,sans-serif;color:#1d1c1a;background:#fff}` +
  `table{width:100%;border-collapse:collapse;margin:8px 0}th,td{border:1px solid #d8d5ce;padding:6px 8px;text-align:left;vertical-align:top}` +
  `th{background:#f4f2ed}img{max-width:100%}p{margin:0 0 8px}</style>${html}`;

export const Skeleton = ({ className = '' }) => <div className={`skeleton ${className}`} />;
export const Kbd = ({ children }) => (
  <kbd className="rounded border border-line bg-sunk px-1.5 py-px font-mono text-[10px] font-semibold text-muted">{children}</kbd>
);

export function Stat({ icon: Icon, label, value, tone = 'text-ink' }) {
  return (
    <div className="rounded-xl border border-line bg-sunk/40 px-3.5 py-3">
      <div className="flex items-center gap-1.5 text-[11px] font-medium text-muted"><Icon size={13} />{label}</div>
      <p className={`mt-1 truncate font-mono text-base font-bold leading-tight tabular-nums ${tone}`}>{value}</p>
    </div>
  );
}

export function CopyButton({ onClick, copied, label = 'Copy', className = '' }) {
  return (
    <button
      type="button" onClick={onClick}
      className={`inline-flex items-center gap-1.5 rounded-lg border border-line bg-surface px-2.5 py-1 text-[11px] font-semibold text-ink transition-colors hover:border-accent hover:text-accent ${focusRing} ${className}`}>
      {copied ? <Check size={12} className="text-ok" /> : <Copy size={12} />}
      <span>{copied ? 'Copied' : label}</span>
    </button>
  );
}

export function SearchBox({ value, onChange, placeholder, label }) {
  return (
    <div className="relative">
      <Search size={13} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted" />
      <input
        type="text" value={value} aria-label={label || placeholder} onChange={(e) => onChange(e.target.value)} placeholder={placeholder}
        className="h-9 w-full rounded-xl border border-line bg-sunk/50 pl-8 pr-8 text-xs text-ink placeholder:text-muted focus:border-accent focus:bg-surface focus:outline-none"
      />
      {value && (
        <button onClick={() => onChange('')} aria-label="Clear search" className="absolute right-2.5 top-1/2 -translate-y-1/2 text-muted hover:text-ink">
          <X size={12} />
        </button>
      )}
    </div>
  );
}

export function EmptyState({ icon: Icon, title, children, action }) {
  return (
    <div className="flex flex-col items-center gap-2 rounded-xl border border-dashed border-line bg-dots px-6 py-10 text-center">
      <div className="grid h-11 w-11 place-items-center rounded-full bg-sunk text-muted"><Icon size={18} /></div>
      <p className="text-sm font-semibold text-ink">{title}</p>
      <p className="max-w-xs text-xs text-muted">{children}</p>
      {action}
    </div>
  );
}

export function CodeBlock({ code, token }) {
  const parts = token ? code.split(token) : [code];
  return (
    <pre className="overflow-x-auto bg-sunk/30 p-4 font-mono text-xs leading-relaxed text-ink">
      {parts.flatMap((p, i) =>
        i < parts.length - 1 ? [p, <mark key={i} className="rounded bg-marker/25 px-0.5 font-semibold text-inherit">{token}</mark>] : [p]
      )}
    </pre>
  );
}
