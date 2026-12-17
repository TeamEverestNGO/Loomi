import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle, AlignLeft, ChevronDown, ChevronRight, Download, FileCode2, Heart, Play, Plus, Search, Trash2, X,
} from 'lucide-react';
import { n } from './adminHelpers';

/* ------------------------------------------------------------------ */
/* storage + helpers                                                   */
/* ------------------------------------------------------------------ */
const KEY = 'loomi.sql.queries.v1';
const readSaved = () => { try { return JSON.parse(localStorage.getItem(KEY) || '[]'); } catch { return []; } };
const writeSaved = (list) => { try { localStorage.setItem(KEY, JSON.stringify(list)); } catch { /* storage full or blocked */ } };
const uid = () => Math.random().toString(36).slice(2, 10);
const DEFAULT_NAME = 'Untitled query';

const TEMPLATES = [
  { name: 'List tables', sql: "SELECT table_name, table_type FROM information_schema.tables WHERE table_schema = 'public' ORDER BY table_name;" },
  { name: 'Chats per user', sql: 'SELECT u.username, count(e.id) AS chats, sum(e.total_tokens) AS tokens\nFROM users u LEFT JOIN extractions e ON e.user_id = u.id\nGROUP BY u.id ORDER BY chats DESC;' },
  { name: 'Slowest extractions', sql: 'SELECT id, filename, model, took_seconds, total_tokens\nFROM extractions\nWHERE took_seconds IS NOT NULL\nORDER BY took_seconds DESC\nLIMIT 20;' },
  { name: 'Create table', sql: 'CREATE TABLE IF NOT EXISTS my_table (\n  id INTEGER PRIMARY KEY AUTOINCREMENT,\n  name TEXT NOT NULL,\n  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP\n);' },
  { name: 'Add column', sql: 'ALTER TABLE my_table ADD COLUMN notes TEXT;' },
  { name: 'Create index', sql: 'CREATE INDEX IF NOT EXISTS idx_my_table_name ON my_table(name);' },
];

async function postSql(sql) {
  const res = await fetch('/api/admin/sql', { method: 'POST', cache: 'no-store', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ sql }) });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.detail || `Server error (${res.status})`);
  return body;
}

const KW = 'SELECT|FROM|WHERE|GROUP|BY|ORDER|LIMIT|OFFSET|INSERT|INTO|VALUES|UPDATE|SET|DELETE|CREATE|TABLE|ALTER|ADD|COLUMN|DROP|INDEX|UNIQUE|PRIMARY|KEY|FOREIGN|REFERENCES|NOT|NULL|DEFAULT|AND|OR|IN|IS|LIKE|BETWEEN|AS|ON|JOIN|LEFT|RIGHT|INNER|OUTER|CROSS|UNION|ALL|DISTINCT|HAVING|CASE|WHEN|THEN|ELSE|END|IF|EXISTS|COUNT|SUM|AVG|MIN|MAX|ASC|DESC|WITH|PRAGMA|VIEW|AUTOINCREMENT|INTEGER|TEXT|REAL|BLOB|NUMERIC|BOOLEAN|TIMESTAMP|DATE|CURRENT_TIMESTAMP';
const TOKEN = new RegExp(`(--[^\\n]*)|('(?:[^']|'')*'?)|("(?:[^"]|"")*"?)|\\b(\\d+(?:\\.\\d+)?)\\b|\\b(${KW})\\b`, 'gi');

function highlight(src) {
  const out = [];
  let last = 0;
  let m;
  TOKEN.lastIndex = 0;
  while ((m = TOKEN.exec(src))) {
    if (m.index > last) out.push(src.slice(last, m.index));
    const cls = m[1] ? 'text-[#6b7280] italic' : m[2] ? 'text-[#98c379]' : m[3] ? 'text-[#e5c07b]' : m[4] ? 'text-[#d19a66]' : 'text-[#c678dd]';
    out.push(<span key={m.index} className={cls}>{m[0]}</span>);
    last = m.index + m[0].length;
    if (m[0].length === 0) TOKEN.lastIndex += 1;
  }
  if (last < src.length) out.push(src.slice(last));
  return out;
}

const CLAUSES = /\b(FROM|WHERE|GROUP BY|ORDER BY|HAVING|LIMIT|LEFT JOIN|RIGHT JOIN|INNER JOIN|JOIN|UNION ALL|UNION|VALUES|SET)\b/gi;
function formatSql(sql) {
  if (sql.includes('--')) return sql; // never mangle comments
  return sql.split(/('(?:[^']|'')*')/).map((part, i) => {
    if (i % 2) return part;
    return part.replace(/\s+/g, ' ')
      .replace(new RegExp(`\\b(${KW})\\b`, 'gi'), (w) => w.toUpperCase())
      .replace(CLAUSES, '\n$1');
  }).join('').trim();
}

const isNumCol = (rows, j) => rows.length > 0 && rows.every((r) => r[j] == null || (r[j] !== '' && !Number.isNaN(Number(r[j]))));

/* ------------------------------------------------------------------ */
/* code area: line numbers + syntax colours over a plain textarea      */
/* ------------------------------------------------------------------ */
function CodeArea({ value, onChange, onRun, onSave, taRef }) {
  const [scroll, setScroll] = useState({ x: 0, y: 0 });
  const lines = value.split('\n').length;
  const nodes = useMemo(() => highlight(value), [value]);
  const shared = 'font-mono text-[13px] leading-5 p-3';

  const onKeyDown = (e) => {
    const mod = e.metaKey || e.ctrlKey;
    if (mod && e.key === 'Enter') { e.preventDefault(); onRun(); }
    else if (mod && e.key.toLowerCase() === 's') { e.preventDefault(); onSave(); }
    else if (e.key === 'Tab') {
      e.preventDefault();
      const t = e.target;
      const { selectionStart: s, selectionEnd: en } = t;
      onChange(`${value.slice(0, s)}  ${value.slice(en)}`);
      requestAnimationFrame(() => { t.selectionStart = t.selectionEnd = s + 2; });
    }
  };

  return (
    <div className="relative flex min-h-0 flex-1 overflow-hidden bg-[#fafafa] dark:bg-[#161616]">
      <div className="absolute inset-y-0 left-0 w-12 select-none overflow-hidden border-r border-[#e4e4e7] dark:border-[#222] bg-[#f4f4f5] dark:bg-[#161616]">
        <div style={{ transform: `translateY(${-scroll.y}px)` }} className={`${shared} pr-3 text-right text-[#a1a1aa] dark:text-[#52525b]`}>
          {Array.from({ length: lines }, (_, i) => <div key={i}>{i + 1}</div>)}
        </div>
      </div>
      <div className="relative ml-12 min-w-0 flex-1">
        {!value && <div className={`pointer-events-none absolute inset-0 ${shared} text-[#a1a1aa] dark:text-[#52525b]`}>Hit ⌘ + Enter to run, or just start typing</div>}
        <pre aria-hidden className="pointer-events-none absolute inset-0 m-0 overflow-hidden whitespace-pre text-[#3f3f46] dark:text-[#d4d4d8]">
          <code className={`block ${shared}`} style={{ transform: `translate(${-scroll.x}px, ${-scroll.y}px)`, tabSize: 2 }}>{nodes}{'\n'}</code>
        </pre>
        <textarea
          ref={taRef}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          onKeyDown={onKeyDown}
          onScroll={(e) => setScroll({ x: e.target.scrollLeft, y: e.target.scrollTop })}
          spellCheck={false}
          wrap="off"
          aria-label="SQL query"
          style={{ tabSize: 2 }}
          className={`absolute inset-0 h-full w-full resize-none overflow-auto whitespace-pre bg-transparent text-transparent caret-[#18181b] dark:caret-white outline-none selection:bg-[#d97736]/25 ${shared}`}
        />
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* results                                                             */
/* ------------------------------------------------------------------ */
const SkeletonRows = () => (
  <div className="space-y-2 p-4" aria-label="Running query">
    {Array.from({ length: 6 }, (_, i) => <div key={i} className="h-5 animate-pulse rounded bg-[#f4f4f5] dark:bg-[#222]" style={{ width: `${95 - i * 9}%` }} />)}
  </div>
);

function exportCsv(result) {
  const esc = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const csv = [result.columns.map(esc).join(','), ...result.rows.map((r) => r.map(esc).join(','))].join('\n');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
  a.download = 'query-result.csv';
  a.click();
  URL.revokeObjectURL(a.href);
}

function ChartView({ result }) {
  const numeric = result.columns.map((_, j) => isNumCol(result.rows, j));
  const firstNum = numeric.findIndex(Boolean);
  const [x, setX] = useState(() => Math.max(0, result.columns.findIndex((_, j) => !numeric[j])));
  const [y, setY] = useState(Math.max(0, firstNum));
  if (firstNum < 0) return <p className="p-6 text-xs text-[#71717a] dark:text-[#737373]">This result has no numeric column to chart. Try a query with a count or sum.</p>;
  const rows = result.rows.slice(0, 30);
  const max = Math.max(1, ...rows.map((r) => Math.abs(Number(r[y]) || 0)));
  const sel = 'h-7 rounded-md border border-[#d4d4d8] dark:border-[#2e2e2e] bg-white dark:bg-[#1f1f1f] px-2 text-xs text-[#18181b] dark:text-[#ededed]';
  return (
    <div className="p-4">
      <div className="mb-3 flex items-center gap-3 text-xs text-[#71717a] dark:text-[#8f8f8f]">
        <label className="flex items-center gap-1.5">Label<select value={x} onChange={(e) => setX(Number(e.target.value))} className={sel}>{result.columns.map((c, j) => <option key={c} value={j}>{c}</option>)}</select></label>
        <label className="flex items-center gap-1.5">Value<select value={y} onChange={(e) => setY(Number(e.target.value))} className={sel}>{result.columns.map((c, j) => numeric[j] && <option key={c} value={j}>{c}</option>)}</select></label>
        {result.rows.length > 30 && <span>first 30 rows</span>}
      </div>
      <div className="space-y-1.5">
        {rows.map((r, i) => (
          <div key={i} className="flex items-center gap-3 text-xs">
            <span className="w-40 flex-none truncate text-right font-mono text-[#a1a1aa] dark:text-[#52525b] dark:text-[#a1a1aa]" title={String(r[x] ?? '')}>{r[x] == null ? 'NULL' : String(r[x])}</span>
            <span className="h-4 flex-1 overflow-hidden rounded-sm bg-[#f4f4f5] dark:bg-[#1c1c1c]"><span className="block h-full rounded-sm bg-[#d97736]/80" style={{ width: `${Math.max(1, (Math.abs(Number(r[y]) || 0) / max) * 100)}%` }} /></span>
            <span className="w-20 flex-none font-mono tabular-nums text-[#3f3f46] dark:text-[#d4d4d8]">{n(r[y])}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* main                                                                */
/* ------------------------------------------------------------------ */
const newTab = (over = {}) => ({ id: uid(), name: DEFAULT_NAME, sql: '', savedId: null, ...over });

export default function SqlEditor({ seed, onQueryRun, onSchemaChange, notify }) {
  const [saved, setSaved] = useState(readSaved);
  const [tabs, setTabs] = useState(() => [newTab()]);
  const [activeId, setActiveId] = useState(() => tabs[0].id);
  const [runs, setRuns] = useState({}); // tabId -> { running, result, error }
  const [q, setQ] = useState('');
  const [open, setOpen] = useState({ templates: false, fav: true, priv: true });
  const [outTab, setOutTab] = useState('results');
  const [resH, setResH] = useState(300);
  const [renaming, setRenaming] = useState(null);
  const taRef = useRef(null);
  const wrapRef = useRef(null);

  const tab = tabs.find((t) => t.id === activeId) || tabs[0];
  const run = runs[tab.id] || {};
  const savedItem = saved.find((s) => s.id === tab.savedId);
  const dirty = savedItem ? savedItem.sql !== tab.sql : tab.sql.trim().length > 0;

  const persist = useCallback((list) => { setSaved(list); writeSaved(list); }, []);
  const patchTab = useCallback((id, patch) => setTabs((ts) => ts.map((t) => (t.id === id ? { ...t, ...patch } : t))), []);

  // Open SQL handed over from elsewhere (e.g. "Open in SQL editor")
  const seedId = seed?.id;
  useEffect(() => {
    if (!seedId) return;
    const t = newTab({ sql: seed.sql, name: seed.name || DEFAULT_NAME });
    setTabs((ts) => [...ts, t]);
    setActiveId(t.id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [seedId]);

  const openNew = (sql = '', name = DEFAULT_NAME) => { const t = newTab({ sql, name }); setTabs((ts) => [...ts, t]); setActiveId(t.id); };
  const openSaved = (s) => {
    const existing = tabs.find((t) => t.savedId === s.id);
    if (existing) { setActiveId(existing.id); return; }
    const t = newTab({ name: s.name, sql: s.sql, savedId: s.id });
    setTabs((ts) => [...ts, t]);
    setActiveId(t.id);
  };
  const closeTab = (id) => {
    setTabs((ts) => {
      const next = ts.filter((t) => t.id !== id);
      if (!next.length) { const t = newTab(); setActiveId(t.id); return [t]; }
      if (id === activeId) setActiveId(next[next.length - 1].id);
      return next;
    });
  };

  const save = useCallback((extra = {}) => {
    if (!tab.sql.trim()) { notify?.('Write a query before saving'); return null; }
    const name = tab.name === DEFAULT_NAME ? tab.sql.replace(/\s+/g, ' ').trim().slice(0, 40) : tab.name;
    const base = savedItem || { id: uid(), fav: false };
    const item = { ...base, name, sql: tab.sql, updated: Date.now(), ...extra };
    persist(savedItem ? saved.map((s) => (s.id === item.id ? item : s)) : [item, ...saved]);
    patchTab(tab.id, { savedId: item.id, name });
    notify?.(`Saved "${name}"`);
    return item;
  }, [tab, savedItem, saved, persist, patchTab, notify]);

  const toggleFav = () => save({ fav: !(savedItem?.fav) });
  const removeSaved = (id) => {
    persist(saved.filter((s) => s.id !== id));
    setTabs((ts) => ts.map((t) => (t.savedId === id ? { ...t, savedId: null } : t)));
  };

  const execute = useCallback(async () => {
    const ta = taRef.current;
    const picked = ta && ta.selectionStart !== ta.selectionEnd ? ta.value.slice(ta.selectionStart, ta.selectionEnd) : tab.sql;
    const text = picked.trim();
    if (!text) return;
    const id = tab.id;
    setRuns((r) => ({ ...r, [id]: { running: true } }));
    setOutTab('results');
    const started = Date.now();
    try {
      const [res] = await Promise.all([postSql(text), new Promise((r) => setTimeout(r, 250))]);
      setRuns((r) => ({ ...r, [id]: { result: res } }));
      onQueryRun?.({ sql: text, took_ms: res.took_ms ?? Date.now() - started, kind: res.kind, ok: true, at: Date.now(), count: res.kind === 'rows' ? res.rows.length : res.changes });
      if (res.kind === 'write') { notify?.(`SQL ran · ${res.changes} row(s) changed${res.backup ? ' · backup saved' : ''}`); onSchemaChange?.(); }
    } catch (e) {
      setRuns((r) => ({ ...r, [id]: { error: e.message } }));
      onQueryRun?.({ sql: text, took_ms: 0, ok: false, at: Date.now() });
    }
  }, [tab, onQueryRun, onSchemaChange, notify]);

  const startDrag = (e) => {
    e.preventDefault();
    const move = (ev) => {
      const box = wrapRef.current?.getBoundingClientRect();
      if (box) setResH(Math.min(box.height - 160, Math.max(120, box.bottom - ev.clientY)));
    };
    const up = () => { window.removeEventListener('mousemove', move); window.removeEventListener('mouseup', up); };
    window.addEventListener('mousemove', move);
    window.addEventListener('mouseup', up);
  };

  const match = (s) => !q.trim() || s.name.toLowerCase().includes(q.trim().toLowerCase());
  const favs = saved.filter((s) => s.fav && match(s));
  const priv = saved.filter(match);
  const tpls = TEMPLATES.filter(match);

  const group = (id, label, count, children) => (
    <div className="border-b border-[#e4e4e7] dark:border-[#222] py-1">
      <button onClick={() => setOpen((o) => ({ ...o, [id]: !o[id] }))} className="flex w-full items-center gap-1.5 px-3 py-2 text-left font-mono text-[11px] tracking-wide text-[#a1a1aa] dark:text-[#52525b] dark:text-[#a1a1aa] hover:text-[#18181b] dark:hover:text-white">
        {open[id] ? <ChevronDown size={13} /> : <ChevronRight size={13} />}{label}{count != null && <span className="text-[#71717a] dark:text-[#737373]">({count})</span>}
      </button>
      {open[id] && <div className="px-1.5 pb-1">{children}</div>}
    </div>
  );
  const item = (key, name, onClick, active, onDelete) => (
    <div key={key} className={`group flex items-center gap-2 rounded-md px-1.5 ${active ? 'bg-[#e4e4e7] dark:bg-[#262626]' : 'hover:bg-white dark:bg-[#1f1f1f]'}`}>
      <button onClick={onClick} className="flex min-w-0 flex-1 items-center gap-2 py-1.5 text-left">
        <span className="grid h-5 w-6 flex-none place-items-center rounded border border-[#333] font-mono text-[8px] font-bold text-[#71717a] dark:text-[#8f8f8f]">SQL</span>
        <span className={`truncate text-xs ${active ? 'text-[#18181b] dark:text-white' : 'text-[#52525b] dark:text-[#c4c4cc]'}`}>{name}</span>
      </button>
      {onDelete && <button onClick={onDelete} aria-label={`Delete ${name}`} className="hidden h-5 w-5 flex-none place-items-center rounded text-[#71717a] dark:text-[#737373] hover:text-[#dc2626] dark:text-[#fca5a5] group-hover:grid"><Trash2 size={12} /></button>}
    </div>
  );
  const none = (t) => <p className="px-3 py-2 text-[11px] text-[#a1a1aa] dark:text-[#52525b]">{t}</p>;

  const r = run.result;
  return (
    <div className="flex min-h-0 min-w-0 flex-1 bg-white dark:bg-[#121212] text-[#18181b] dark:text-[#ededed]">
      {/* ---------- query list ---------- */}
      <aside className="hidden w-72 flex-none flex-col border-r border-[#e4e4e7] dark:border-[#262626] bg-[#f8f9fa] dark:bg-[#171717] md:flex">
        <div className="border-b border-[#e4e4e7] dark:border-[#262626] px-4 py-3"><p className="text-[13px] font-semibold">SQL Editor</p></div>
        <div className="flex items-center gap-2 border-b border-[#e4e4e7] dark:border-[#262626] p-3">
          <div className="relative flex-1">
            <Search size={13} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-[#71717a] dark:text-[#737373]" />
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search queries..." className="h-8 w-full rounded-md border border-[#d4d4d8] dark:border-[#2e2e2e] bg-white dark:bg-[#121212] pl-8 pr-2 text-xs placeholder:text-[#a1a1aa] dark:text-[#52525b] focus:border-[#d97736] focus:outline-none" />
          </div>
          <button onClick={() => openNew()} title="New query" aria-label="New query" className="grid h-8 w-8 flex-none place-items-center rounded-md border border-[#d4d4d8] dark:border-[#2e2e2e] bg-white dark:bg-[#1f1f1f] text-[#3f3f46] dark:text-[#d4d4d8] hover:border-[#d97736]/60"><Plus size={14} /></button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto">
          {group('templates', 'TEMPLATES', tpls.length, tpls.length ? tpls.map((t) => item(t.name, t.name, () => openNew(t.sql, t.name), false)) : none('No matches'))}
          {group('fav', 'FAVORITES', favs.length, favs.length ? favs.map((s) => item(s.id, s.name, () => openSaved(s), s.id === tab.savedId, () => removeSaved(s.id))) : none('Tap the heart on a saved query'))}
          {group('priv', 'PRIVATE', priv.length, priv.length ? priv.map((s) => item(s.id, s.name, () => openSaved(s), s.id === tab.savedId, () => removeSaved(s.id))) : none(saved.length ? 'No matches' : 'Saved queries show up here'))}
        </div>
        <p className="border-t border-[#e4e4e7] dark:border-[#262626] px-4 py-2.5 text-[11px] text-[#a1a1aa] dark:text-[#52525b]">Saved queries live in this browser.</p>
      </aside>

      {/* ---------- editor + results ---------- */}
      <div ref={wrapRef} className="flex min-h-0 min-w-0 flex-1 flex-col">
        <div className="flex h-10 flex-none items-end overflow-x-auto border-b border-[#e4e4e7] dark:border-[#262626] bg-[#f8f9fa] dark:bg-[#171717]">
          {tabs.map((t) => {
            const active = t.id === tab.id;
            const sv = saved.find((s) => s.id === t.savedId);
            const d = sv ? sv.sql !== t.sql : t.sql.trim().length > 0;
            return (
              <div key={t.id} onClick={() => setActiveId(t.id)} className={`group flex h-9 max-w-[220px] flex-none cursor-pointer items-center gap-2 border-r border-[#e4e4e7] dark:border-[#262626] px-3 text-xs ${active ? 'border-t-2 border-t-[#d97736] bg-white dark:bg-[#121212] text-white' : 'border-t-2 border-t-transparent text-[#71717a] dark:text-[#8f8f8f] hover:text-[#3f3f46] dark:text-[#d4d4d8]'}`}>
                <FileCode2 size={13} className={active ? 'text-[#d97736]' : ''} />
                {renaming === t.id ? (
                  <input autoFocus defaultValue={t.name} onClick={(e) => e.stopPropagation()}
                    onBlur={(e) => { const name = e.target.value.trim() || t.name; patchTab(t.id, { name }); if (sv) persist(saved.map((s) => (s.id === sv.id ? { ...s, name } : s))); setRenaming(null); }}
                    onKeyDown={(e) => { if (e.key === 'Enter') e.target.blur(); if (e.key === 'Escape') setRenaming(null); }}
                    className="w-32 rounded border border-[#d97736] bg-white dark:bg-[#121212] px-1 text-xs text-white outline-none" />
                ) : (
                  <span onDoubleClick={() => setRenaming(t.id)} title="Double-click to rename" className="truncate">{t.name}</span>
                )}
                {d && <span className="h-1.5 w-1.5 flex-none rounded-full bg-[#eab308]" title="Unsaved changes" />}
                <button onClick={(e) => { e.stopPropagation(); closeTab(t.id); }} aria-label={`Close ${t.name}`} className="flex-none rounded p-0.5 text-[#71717a] dark:text-[#737373] opacity-0 hover:bg-[#e4e4e7] dark:hover:bg-[#2a2a2a] hover:text-[#18181b] dark:hover:text-white group-hover:opacity-100"><X size={11} /></button>
              </div>
            );
          })}
          <button onClick={() => openNew()} className="inline-flex h-9 flex-none items-center gap-1.5 px-3 text-xs text-[#a1a1aa] dark:text-[#52525b] dark:text-[#a1a1aa] hover:text-[#18181b] dark:hover:text-white"><Plus size={13} />New</button>
        </div>

        <div className="flex h-11 flex-none items-center justify-end gap-2 border-b border-[#e4e4e7] dark:border-[#262626] bg-white dark:bg-[#121212] px-3">
          <button onClick={toggleFav} title={savedItem?.fav ? 'Remove favorite' : 'Add to favorites'} aria-label="Favorite" className={`grid h-7 w-7 place-items-center rounded-md hover:bg-white dark:bg-[#1f1f1f] ${savedItem?.fav ? 'text-[#ef4444]' : 'text-[#a1a1aa] dark:text-[#52525b] dark:text-[#a1a1aa] hover:text-[#18181b] dark:hover:text-white'}`}><Heart size={14} fill={savedItem?.fav ? 'currentColor' : 'none'} /></button>
          <button onClick={() => { const f = formatSql(tab.sql); if (f === tab.sql && tab.sql.includes('--')) notify?.('Formatting skipped: remove comments first'); else patchTab(tab.id, { sql: f }); }} title="Format query" aria-label="Format query" className="grid h-7 w-7 place-items-center rounded-md text-[#a1a1aa] dark:text-[#52525b] dark:text-[#a1a1aa] hover:bg-white dark:bg-[#1f1f1f] hover:text-[#18181b] dark:hover:text-white"><AlignLeft size={14} /></button>
          <button onClick={() => save()} disabled={!dirty} className="inline-flex h-7 items-center gap-1.5 rounded-md border border-[#d4d4d8] dark:border-[#2e2e2e] bg-white dark:bg-[#1f1f1f] px-3 text-xs text-[#3f3f46] dark:text-[#d4d4d8] hover:border-[#a1a1aa] dark:hover:border-[#404040] disabled:opacity-40">Save <span className="font-mono text-[10px] text-[#71717a] dark:text-[#737373]">⌘S</span></button>
          <button onClick={execute} disabled={!tab.sql.trim() || run.running} className="inline-flex h-7 items-center gap-1.5 rounded-md bg-[#c26327] px-3 text-xs font-semibold text-white hover:bg-[#d97736] disabled:opacity-50"><Play size={12} fill="currentColor" />Run <span className="font-mono text-[10px] opacity-70">⌘↵</span></button>
        </div>

        <CodeArea value={tab.sql} onChange={(sql) => patchTab(tab.id, { sql })} onRun={execute} onSave={() => save()} taRef={taRef} />

        <div onMouseDown={startDrag} role="separator" aria-orientation="horizontal" className="h-1 flex-none cursor-row-resize bg-[#e4e4e7] dark:bg-[#262626] hover:bg-[#d97736]/60" />
        <div style={{ height: resH }} className="flex flex-none flex-col bg-white dark:bg-[#121212]">
          <div className="flex h-10 flex-none items-center justify-between border-b border-[#e4e4e7] dark:border-[#262626] px-4">
            <div className="flex gap-4 text-xs">
              {['results', 'chart'].map((t) => (
                <button key={t} onClick={() => setOutTab(t)} className={`h-10 border-b-2 px-0.5 font-medium capitalize ${outTab === t ? 'border-[#d97736] text-[#18181b] dark:text-white' : 'border-transparent text-[#71717a] dark:text-[#8f8f8f] hover:text-[#3f3f46] dark:hover:text-[#d4d4d8]'}`}>{t}</button>
              ))}
            </div>
            {r?.kind === 'rows' && (
              <div className="flex items-center gap-3 text-[11px] text-[#71717a] dark:text-[#8f8f8f]">
                <span>{n(r.rows.length)} row(s){r.truncated ? ' (first 500)' : ''} · {r.took_ms} ms</span>
                <button onClick={() => exportCsv(r)} className="inline-flex items-center gap-1 hover:text-[#18181b] dark:hover:text-white"><Download size={12} />CSV</button>
              </div>
            )}
          </div>
          <div className="min-h-0 flex-1 overflow-auto">
            {run.running ? <SkeletonRows /> : run.error ? (
              <div className="m-4 flex items-start gap-2 rounded-md border border-[#ef4444]/30 bg-[#ef4444]/10 p-3 text-xs text-[#dc2626] dark:text-[#fca5a5]"><AlertTriangle size={14} className="mt-0.5 flex-none" /><span className="font-mono">{run.error}</span></div>
            ) : !r ? (
              <p className="px-4 py-3 text-sm text-[#a1a1aa] dark:text-[#52525b] dark:text-[#a1a1aa]">Click <kbd className="rounded border border-[#333] bg-[#f4f4f5] dark:bg-[#1c1c1c] px-1.5 py-0.5 font-mono text-[11px]">Run</kbd> to execute your query</p>
            ) : r.kind === 'write' ? (
              <p className="m-4 rounded-md border border-[#d97736]/30 bg-[#d97736]/10 p-3 text-xs text-[#d97736]">Success. {n(r.changes)} row(s) changed · {r.took_ms} ms{r.backup ? ` · backup: ${r.backup}` : ''}</p>
            ) : outTab === 'chart' ? (
              <ChartView key={tab.id + r.took_ms} result={r} />
            ) : r.rows.length === 0 ? (
              <p className="px-4 py-3 text-sm text-[#a1a1aa] dark:text-[#52525b] dark:text-[#a1a1aa]">Success. No rows returned.</p>
            ) : (
              <table className="w-full border-collapse text-left font-mono text-[12px]">
                <thead className="sticky top-0 bg-[#f8f9fa] dark:bg-[#171717]"><tr>{r.columns.map((c) => <th key={c} className="whitespace-nowrap border-b border-r border-[#e4e4e7] dark:border-[#262626] px-3 py-2 font-medium text-[#18181b] dark:text-[#ededed]">{c}</th>)}</tr></thead>
                <tbody>
                  {r.rows.map((row, i) => (
                    <tr key={i} className="border-b border-[#f0f0f2] dark:border-[#202020] hover:bg-[#f8f9fa] dark:hover:bg-[#1a1a1a]">
                      {row.map((v, j) => <td key={j} className="max-w-[320px] truncate border-r border-[#e4e4e7] dark:border-[#222] px-3 py-1.5 text-[#3f3f46] dark:text-[#d4d4d8]" title={v == null ? 'NULL' : String(v)}>{v == null ? <span className="text-[#a1a1aa] dark:text-[#52525b]">NULL</span> : String(v).replace(/\s+/g, ' ')}</td>)}
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}