import { AlertTriangle, Key, Layers, ShieldCheck, Users } from 'lucide-react';

export const PAGE_SIZE = 50;
export const DAYS = 14;
export const AUTO_MS = 30000;

export const parseDate = (s) => {
  if (!s) return null;
  const raw = String(s).trim();
  const hasTz = /(?:Z|[+-]\d{2}:?\d{2})$/i.test(raw);
  const d = new Date((raw.includes('T') ? raw : raw.replace(' ', 'T')) + (hasTz ? '' : 'Z'));
  return isNaN(d) ? null : d;
};

export const shortDate = (s) => {
  const d = parseDate(s);
  return d ? d.toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : s || '—';
};

export const longDate = (s) => {
  const d = parseDate(s);
  return d ? d.toLocaleString() : s || '—';
};

export const ago = (s, now) => {
  const d = parseDate(s);
  if (!d) return s || '—';
  const sec = Math.round((now - d.getTime()) / 1000);
  if (sec < 45) return 'just now';
  const min = Math.round(sec / 60);
  if (min < 60) return `${min} min ago`;
  const h = Math.round(min / 60);
  if (h < 24) return `${h} h ago`;
  const days = Math.round(h / 24);
  return days < 7 ? `${days} d ago` : shortDate(s);
};

export const duration = (v) => {
  const s = Number(v);
  if (v == null || isNaN(s)) return '—';
  if (s < 60) return `${s.toFixed(s < 10 ? 1 : 0)}s`;
  return `${Math.floor(s / 60)}m ${Math.round(s % 60)}s`;
};

export const n = (v) => (v == null || v === '' ? '—' : Number(v).toLocaleString());
export const compact = (v) => Intl.NumberFormat(undefined, { notation: 'compact', maximumFractionDigits: 1 }).format(Number(v) || 0);
export const dayKey = (d) => `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;

export const modelTone = (m) =>
  m === 'chandra' ? 'bg-accent/15 text-accent' : m === 'dots' ? 'bg-ok/15 text-ok' : 'bg-marker/20 text-ink';
export const modelBar = (m) => (m === 'chandra' ? 'bg-accent' : m === 'dots' ? 'bg-ok' : 'bg-marker');
export const roleTone = (r) =>
  r === 'admin' ? 'bg-accent/15 text-accent' : r === 'tech' ? 'bg-ok/15 text-ok' : 'bg-sunk text-muted';

export const focus = 'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent';
export const ghostBtn = `inline-flex items-center gap-1.5 rounded-full border border-accent/20 bg-white/45 dark:bg-white/10 text-xs font-semibold text-muted backdrop-blur-md transition hover:border-accent hover:text-ink disabled:opacity-50 ${focus}`;

export const Badge = ({ tone, children }) => (
  <span className={`inline-block rounded-md px-1.5 py-0.5 text-[11px] font-semibold ${tone}`}>{children}</span>
);
export const Kbd = ({ children }) => (
  <kbd className="rounded border border-line bg-sunk px-1.5 py-px font-mono text-[10px] font-semibold text-muted">{children}</kbd>
);

const hue = (s = '') => [...s].reduce((a, c) => (a * 31 + c.charCodeAt(0)) % 360, 7);
export const Avatar = ({ name }) => (
  <span
    className="grid h-6 w-6 flex-none place-items-center rounded-full text-[10px] font-bold uppercase"
    style={{ background: `hsl(${hue(name)} 70% 50% / .16)`, color: `hsl(${hue(name)} 55% 42%)` }}>
    {(name || '?').charAt(0)}
  </span>
);

export const Hl = ({ text, q }) => {
  const s = String(text ?? '');
  if (!q) return s;
  const i = s.toLowerCase().indexOf(q);
  if (i < 0) return s;
  return (
    <>
      {s.slice(0, i)}
      <mark className="rounded-sm bg-marker/40 px-px text-inherit">{s.slice(i, i + q.length)}</mark>
      {s.slice(i + q.length)}
    </>
  );
};

const idCol = { key: 'id', label: 'ID', render: (r) => <span className="font-semibold text-muted">#{r.id}</span> };
const dateCol = (key, label) => ({
  key,
  label,
  render: (r, ctx) => (
    <span className="whitespace-nowrap text-muted" title={longDate(r[key])}>
      {r[key] ? ago(r[key], ctx.now) : key === 'last_used_at' ? 'Never' : '—'}
    </span>
  ),
});
const userCell = (r, ctx) => (
  <span className="inline-flex max-w-[220px] items-center gap-2">
    <Avatar name={r.username} />
    <span className="truncate font-sans font-semibold text-ink" title={r.username}>
      <Hl text={r.username || 'N/A'} q={ctx.q} />
    </span>
  </span>
);
const ShareBar = ({ value, max, className }) => (
  <span className="block h-[3px] w-full overflow-hidden rounded-full bg-sunk">
    <span className={`block h-full rounded-full ${className}`} style={{ width: `${Math.max(4, Math.round(((Number(value) || 0) / Math.max(1, max)) * 100))}%` }} />
  </span>
);

export const TABS = {
  extractions: {
    label: 'Extractions', icon: Layers, dataKey: 'extractions', hotkey: '1',
    searchIn: ['filename', 'username', 'model', 'method', 'text'],
    filterOf: (r) => r.model,
    defaultSort: { key: 'id', dir: 'desc' },
    empty: 'No extractions match your search.',
    csv: [['ID', 'id'], ['User', 'username'], ['Filename', 'filename'], ['Model', 'model'], ['Method', 'method'],
      ['Prompt Tokens', 'prompt_tokens'], ['Completion Tokens', 'completion_tokens'], ['Total Tokens', 'total_tokens'],
      ['Took (s)', 'took_seconds'], ['Created At', 'created_at']],
    columns: [
      idCol,
      { key: 'username', label: 'User', render: userCell },
      { key: 'filename', label: 'File', render: (r, ctx) => <span className="block max-w-[260px] truncate font-sans font-medium text-ink" title={r.filename}><Hl text={r.filename} q={ctx.q} /></span> },
      { key: 'model', label: 'Model', render: (r) => <Badge tone={modelTone(r.model)}>{r.model}</Badge> },
      { key: 'method', label: 'Method', render: (r) => <span className="rounded bg-sunk px-1.5 py-0.5 text-muted">{r.method}</span> },
      {
        key: 'total_tokens', label: 'Tokens', align: 'right',
        render: (r, ctx) => (
          <span className="ml-auto flex w-24 flex-col items-end gap-1" title={`${n(r.prompt_tokens)} prompt + ${n(r.completion_tokens)} completion`}>
            <span className="font-bold tabular-nums text-ink">{n(r.total_tokens)}</span>
            <ShareBar value={r.total_tokens} max={ctx.maxTokens} className={modelBar(r.model)} />
          </span>
        ),
      },
      { key: 'took_seconds', label: 'Took', align: 'right', render: (r) => <span className={`tabular-nums ${Number(r.took_seconds) >= 60 ? 'font-bold text-marker' : 'text-muted'}`}>{duration(r.took_seconds)}</span> },
      dateCol('created_at', 'Created'),
    ],
  },
  api_keys: {
    label: 'API keys', icon: Key, dataKey: 'api_keys', hotkey: '2',
    searchIn: ['name', 'username', 'key_prefix'],
    filterOf: (r) => (r.is_active ? 'Active' : 'Revoked'),
    defaultSort: { key: 'id', dir: 'desc' },
    empty: 'No API keys match your search.',
    csv: [['ID', 'id'], ['User', 'username'], ['Key Name', 'name'], ['Prefix', 'key_prefix'], ['Total Tokens', 'token_count'],
      ['Requests', 'request_count'], ['Active', (r) => (r.is_active ? 'Yes' : 'No')], ['Created At', 'created_at'], ['Last Used', (r) => r.last_used_at || 'Never']],
    columns: [
      idCol,
      { key: 'username', label: 'User', render: userCell },
      { key: 'name', label: 'Key name', render: (r, ctx) => <span className="font-sans font-semibold text-ink"><Hl text={r.name} q={ctx.q} /></span> },
      { key: 'key_prefix', label: 'Prefix', render: (r) => <span className="rounded bg-sunk px-1.5 py-0.5 text-accent">{r.key_prefix}…</span> },
      {
        key: 'token_count', label: 'Tokens', align: 'right',
        render: (r, ctx) => (
          <span className="ml-auto flex w-24 flex-col items-end gap-1">
            <span className="font-bold tabular-nums text-ink">{n(r.token_count)}</span>
            <ShareBar value={r.token_count} max={ctx.maxKeyTokens} className="bg-accent" />
          </span>
        ),
      },
      { key: 'request_count', label: 'Requests', align: 'right', render: (r) => <span className="tabular-nums text-muted">{n(r.request_count)}</span> },
      {
        key: 'is_active', label: 'Status',
        render: (r) => (
          <span className={`inline-flex items-center gap-1.5 font-semibold ${r.is_active ? 'text-ok' : 'text-danger'}`}>
            <span className={`h-1.5 w-1.5 rounded-full ${r.is_active ? 'bg-ok' : 'bg-danger'}`} />
            {r.is_active ? 'Active' : 'Revoked'}
          </span>
        ),
      },
      dateCol('created_at', 'Created'),
      dateCol('last_used_at', 'Last used'),
    ],
  },
  users: {
    label: 'Users', icon: Users, dataKey: 'users', hotkey: '3',
    searchIn: ['username', 'email', 'role', 'auth_provider'],
    filterOf: (r) => r.role,
    defaultSort: { key: 'id', dir: 'asc' },
    empty: 'No users match your search.',
    csv: [['ID', 'id'], ['Username', 'username'], ['Email', 'email'], ['Role', 'role'], ['Auth Provider', 'auth_provider'],
      ['Extractions', '_extractions'], ['Tokens', '_tokens'], ['Created At', 'created_at']],
    columns: [
      idCol,
      { key: 'username', label: 'Username', render: userCell },
      { key: 'email', label: 'Email', render: (r, ctx) => <span className="text-muted"><Hl text={r.email} q={ctx.q} /></span> },
      { key: 'role', label: 'Role', render: (r) => <Badge tone={roleTone(r.role)}>{r.role}</Badge> },
      { key: 'auth_provider', label: 'Sign-in', render: (r) => <span className="inline-flex items-center gap-1.5 text-muted"><ShieldCheck size={12} className="text-ok" /> {r.auth_provider}</span> },
      { key: '_extractions', label: 'Extractions', align: 'right', render: (r) => <span className="tabular-nums text-ink">{n(r._extractions)}</span> },
      { key: '_tokens', label: 'Tokens used', align: 'right', render: (r) => <span className="font-bold tabular-nums text-ink">{compact(r._tokens)}</span> },
      dateCol('created_at', 'Joined'),
    ],
  },
  error_logs: {
    label: 'Errors & Logs', icon: AlertTriangle, dataKey: 'error_logs', hotkey: '4',
    searchIn: ['username', 'source', 'endpoint', 'filename', 'model', 'error_message', 'details'],
    filterOf: (r) => r.source || 'backend',
    defaultSort: { key: 'id', dir: 'desc' },
    empty: 'No failed processes or errors recorded.',
    csv: [['ID', 'id'], ['User', 'username'], ['Level', 'level'], ['Source', 'source'], ['Endpoint', 'endpoint'],
      ['File', 'filename'], ['Model', 'model'], ['Status', 'status_code'], ['Error', 'error_message'], ['Details', 'details'], ['Created At', 'created_at']],
    columns: [
      idCol,
      { key: 'username', label: 'User', render: (r, ctx) => (r.username ? userCell(r, ctx) : <span className="text-muted">system</span>) },
      { key: 'source', label: 'Source', render: (r) => <Badge tone="danger">{r.source || 'error'}</Badge> },
      { key: 'status_code', label: 'Status', render: (r) => <span className="font-mono font-semibold text-danger">{r.status_code || 500}</span> },
      { key: 'filename', label: 'File', render: (r, ctx) => <span className="block max-w-[180px] truncate font-sans text-ink" title={r.filename}><Hl text={r.filename || '—'} q={ctx.q} /></span> },
      { key: 'model', label: 'Model', render: (r) => <span className="text-muted">{r.model || '—'}</span> },
      { key: 'error_message', label: 'Error', render: (r, ctx) => <span className="block max-w-[320px] truncate font-sans text-danger" title={`${r.error_message || ''}\n${r.details || ''}`}><Hl text={r.error_message} q={ctx.q} /></span> },
      dateCol('created_at', 'When'),
    ],
  },
};
