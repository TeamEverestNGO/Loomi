import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle, ArrowDown, ArrowLeft, ArrowUp, ChevronRight, ChevronsUpDown, Database, Download,
  Gauge, Inbox, Key, Layers, PanelLeftClose, PanelLeftOpen, RefreshCw, Rows3, Rows4, Search,
  ShieldCheck, Trash2, Users, X,
} from 'lucide-react';
import ExtractionPanel from './admin/ExtractionPanel';
import SchemaStudio from './admin/SchemaStudio';
import { AUTO_MS, DAYS, Kbd, PAGE_SIZE, TABS, ago, dayKey, duration, focus, ghostBtn, modelBar, n, parseDate } from './admin/adminHelpers';
import { copyToClipboard } from '../lib/clipboard';
import Modal, { ModalBody, ModalFooter, isModalOpen } from './ui/Modal';
import { Button } from './ui/kit';

const DENSE_KEY = 'chandra.admin.dense.v1';
const RAIL_KEY = 'chandra.admin.rail.v1';
const STALE_MS = 2 * 60 * 1000;
const BULK_TYPING_THRESHOLD = 10;

function readFlag(key, fallback) {
  try {
    const v = localStorage.getItem(key);
    return v == null ? fallback : v === '1';
  } catch { return fallback; }
}
function writeFlag(key, on) {
  try { localStorage.setItem(key, on ? '1' : '0'); } catch {}
}

/** Compact stat tile for the sidebar. Jumps to the matching table when `onClick` is given. */
function Mini({ icon: Icon, label, onClick, children }) {
  const cls = 'hv-glass-card !rounded-xl block w-full px-3 py-2.5 text-left';
  const head = (
    <div className="flex items-center gap-1.5 text-[11px] font-medium text-muted">
      <Icon size={12} /> {label}
      {onClick && <ChevronRight size={11} className="ml-auto opacity-0 transition group-hover:translate-x-0.5 group-hover:opacity-70 group-focus-visible:opacity-70" />}
    </div>
  );
  if (!onClick) return <div className={cls}>{head}{children}</div>;
  return (
    <button type="button" onClick={onClick} title={`Open ${label.toLowerCase()}`} className={`group cursor-pointer transition hover:border-accent/50 ${cls} ${focus}`}>
      {head}{children}
    </button>
  );
}

export default function AdminDatabasePage({ onBack, notify, initialTab = 'extractions', onTabChange }) {
  const validInitial = TABS[initialTab] ? initialTab : 'extractions';
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [updatedAt, setUpdatedAt] = useState(null);
  const [now, setNow] = useState(() => Date.now());
  const [live, setLive] = useState(false);
  const [dense, setDense] = useState(() => readFlag(DENSE_KEY, false));
  const [railOpen, setRailOpen] = useState(() => readFlag(RAIL_KEY, true));
  const [schemaMode, setSchemaMode] = useState(false);

  const [tab, setTab] = useState(validInitial);
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState('all');
  const [sort, setSort] = useState(TABS[validInitial].defaultSort);
  const [visible, setVisible] = useState(PAGE_SIZE);
  const [selectedId, setSelectedId] = useState(null);
  const [checked, setChecked] = useState(() => new Set());
  const [copied, setCopied] = useState('');
  const [confirmTarget, setConfirmTarget] = useState(null);
  const [confirmText, setConfirmText] = useState('');
  const [deleting, setDeleting] = useState(false);

  const searchRef = useRef(null);
  const scrollRef = useRef(null);
  const sentinelRef = useRef(null);
  const copyTimer = useRef(null);
  const def = TABS[tab];
  const q = search.trim().toLowerCase();
  const dq = useDeferredValue(q);
  const tabIds = Object.keys(TABS);

  /* ---------- data ---------- */
  const fetchDatabase = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch('/api/admin/database');
      if (res.status === 403) throw new Error('You need the "admin" group in Authentik to view the database.');
      if (!res.ok) throw new Error(`The server could not load the database (${res.status}).`);
      setData(await res.json());
      setUpdatedAt(Date.now());
    } catch (err) {
      setError(err.message || 'Could not load the database.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { fetchDatabase(); }, [fetchDatabase]);
  useEffect(() => { const id = setInterval(() => setNow(Date.now()), 30000); return () => clearInterval(id); }, []);
  useEffect(() => {
    if (!live) return;
    const id = setInterval(fetchDatabase, AUTO_MS);
    return () => clearInterval(id);
  }, [live, fetchDatabase]);
  useEffect(() => () => clearTimeout(copyTimer.current), []);

  const resetView = useCallback((t) => {
    setTab(t);
    setSearch('');
    setFilter('all');
    setSort(TABS[t].defaultSort);
    setVisible(PAGE_SIZE);
    setSelectedId(null);
    setChecked(new Set());
    scrollRef.current?.scrollTo({ top: 0 });
  }, []);

  /* Follow the parent's tab only when the parent changes it (not when the user switches locally). */
  useEffect(() => { resetView(TABS[initialTab] ? initialTab : 'extractions'); }, [initialTab, resetView]);

  const switchTab = useCallback((t) => {
    setSchemaMode(false);
    resetView(t);
    onTabChange?.(t);
  }, [resetView, onTabChange]);

  const tabFor = (dataKey) => Object.entries(TABS).find(([, t]) => t.dataKey === dataKey)?.[0];
  const jumpTo = (dataKey) => {
    const id = tabFor(dataKey);
    return id ? () => { if (id !== tab) switchTab(id); } : undefined;
  };

  const toggleDense = () => setDense((v) => { writeFlag(DENSE_KEY, !v); return !v; });
  const toggleRail = () => setRailOpen((v) => { writeFlag(RAIL_KEY, !v); return !v; });

  /* ---------- delete ---------- */
  const askConfirm = (target) => { setConfirmText(''); setConfirmTarget(target); };
  const needsTyping = confirmTarget?.mode === 'clear' || (confirmTarget?.mode === 'bulk' && confirmTarget.ids.length >= BULK_TYPING_THRESHOLD);
  const typedOk = !needsTyping || confirmText.trim().toLowerCase() === String(confirmTarget?.table || '').toLowerCase();

  const handleDeleteConfirm = useCallback(async () => {
    if (!confirmTarget || deleting || !typedOk) return;
    setDeleting(true);
    try {
      if (confirmTarget.mode === 'bulk') {
        let ok = 0;
        const failed = [];
        for (const id of confirmTarget.ids) {
          try {
            const res = await fetch(`/api/admin/database/${confirmTarget.table}/${id}`, { method: 'DELETE' });
            if (!res.ok) throw new Error(String(res.status));
            ok += 1;
          } catch { failed.push(id); }
        }
        if (confirmTarget.ids.includes(selectedId)) setSelectedId(null);
        setChecked(new Set(failed));
        setConfirmTarget(null);
        notify?.(
          failed.length
            ? `Deleted ${ok}, but ${failed.length} could not be deleted. They are still selected.`
            : `Deleted ${ok} record${ok === 1 ? '' : 's'}`,
          failed.length ? 'error' : undefined
        );
        await fetchDatabase();
        return;
      }
      const url = confirmTarget.mode === 'clear'
        ? `/api/admin/database/${confirmTarget.table}`
        : `/api/admin/database/${confirmTarget.table}/${confirmTarget.id}`;
      const res = await fetch(url, { method: 'DELETE' });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.detail || `Delete failed (${res.status})`);
      if (confirmTarget.mode === 'clear') { setSelectedId(null); setChecked(new Set()); }
      else {
        if (confirmTarget.id === selectedId) setSelectedId(null);
        setChecked((prev) => { const next = new Set(prev); next.delete(confirmTarget.id); return next; });
      }
      setConfirmTarget(null);
      notify?.(
        confirmTarget.mode === 'clear'
          ? `Cleared ${body.deleted ?? 0} row(s) from ${confirmTarget.table}`
          : `Deleted #${confirmTarget.id}`
      );
      await fetchDatabase();
    } catch (err) {
      notify?.(err.message || 'Could not delete', 'error');
    } finally {
      setDeleting(false);
    }
  }, [confirmTarget, deleting, typedOk, selectedId, notify, fetchDatabase]);

  /* ---------- derived rows ---------- */
  const perUser = useMemo(() => {
    const m = {};
    (data?.extractions || []).forEach((r) => {
      const u = (m[r.username] ||= { c: 0, t: 0 });
      u.c += 1;
      u.t += Number(r.total_tokens) || 0;
    });
    return m;
  }, [data]);

  const allRows = useMemo(() => {
    const base = data?.[def.dataKey] || [];
    if (tab !== 'users') return base;
    return base.map((u) => ({ ...u, _extractions: perUser[u.username]?.c || 0, _tokens: perUser[u.username]?.t || 0 }));
  }, [data, def, tab, perUser]);

  const filterOptions = useMemo(() => {
    const counts = {};
    allRows.forEach((r) => {
      const k = def.filterOf(r);
      if (k) counts[k] = (counts[k] || 0) + 1;
    });
    return Object.entries(counts).sort((a, b) => a[0].localeCompare(b[0]));
  }, [allRows, def]);

  const rows = useMemo(() => {
    const out = allRows.filter((r) => {
      if (filter !== 'all' && def.filterOf(r) !== filter) return false;
      if (!dq) return true;
      if (String(r.id).includes(dq)) return true;
      return def.searchIn.some((f) => String(r[f] ?? '').toLowerCase().includes(dq));
    });
    const dir = sort.dir === 'asc' ? 1 : -1;
    return [...out].sort((a, b) => {
      const av = a[sort.key];
      const bv = b[sort.key];
      if (av == null && bv == null) return 0;
      if (av == null) return 1;
      if (bv == null) return -1;
      if (typeof av === 'number' || typeof av === 'boolean') return (Number(av) - Number(bv)) * dir;
      return String(av).localeCompare(String(bv), undefined, { numeric: true }) * dir;
    });
  }, [allRows, dq, filter, sort, def]);

  useEffect(() => { setVisible(PAGE_SIZE); }, [search, filter, sort]);

  useEffect(() => {
    setChecked((prev) => {
      if (!prev.size) return prev;
      const ids = new Set(rows.map((r) => r.id));
      const next = new Set([...prev].filter((id) => ids.has(id)));
      return next.size === prev.size ? prev : next;
    });
  }, [rows]);

  const shown = rows.slice(0, visible);
  const selectedIndex = tab === 'extractions' ? rows.findIndex((r) => r.id === selectedId) : -1;
  const selected = selectedIndex >= 0 ? rows[selectedIndex] : null;

  useEffect(() => {
    if (selectedIndex >= visible) setVisible(selectedIndex + PAGE_SIZE);
  }, [selectedIndex, visible]);

  useEffect(() => {
    if (selectedId == null) return;
    const frame = requestAnimationFrame(() => {
      scrollRef.current?.querySelector(`tr[data-row-id="${selectedId}"]`)?.scrollIntoView({ block: 'nearest' });
    });
    return () => cancelAnimationFrame(frame);
  }, [selectedId]);

  const hasMore = rows.length > visible;
  useEffect(() => {
    const el = sentinelRef.current;
    const root = scrollRef.current;
    if (!hasMore || !el || !root || typeof IntersectionObserver === 'undefined') return;
    const io = new IntersectionObserver((entries) => {
      if (entries[0].isIntersecting) setVisible((v) => v + PAGE_SIZE);
    }, { root, rootMargin: '240px' });
    io.observe(el);
    return () => io.disconnect();
  }, [hasMore, visible, tab, data]);

  const ctx = useMemo(
    () => ({
      now, q: dq,
      maxTokens: Math.max(1, rows.reduce((m, r) => Math.max(m, Number(r.total_tokens) || 0), 0)),
      maxKeyTokens: Math.max(1, rows.reduce((m, r) => Math.max(m, Number(r.token_count) || 0), 0)),
    }),
    [now, dq, rows]
  );

  const toggleSort = (key) =>
    setSort((s) => (s.key === key ? { key, dir: s.dir === 'asc' ? 'desc' : 'asc' } : { key, dir: key === 'id' || key.includes('name') ? 'asc' : 'desc' }));

  const step = useCallback((delta) => {
    if (selectedIndex < 0) return;
    const next = rows[selectedIndex + delta];
    if (next) setSelectedId(next.id);
  }, [rows, selectedIndex]);

  /* ---------- selection ---------- */
  const allChecked = rows.length > 0 && rows.every((r) => checked.has(r.id));
  const someChecked = checked.size > 0 && !allChecked;
  const toggleChecked = (id) =>
    setChecked((prev) => { const next = new Set(prev); next.has(id) ? next.delete(id) : next.add(id); return next; });
  const toggleAll = () => setChecked(allChecked ? new Set() : new Set(rows.map((r) => r.id)));
  const checkedRows = useMemo(() => rows.filter((r) => checked.has(r.id)), [rows, checked]);

  /* ---------- keyboard ---------- */
  useEffect(() => {
    const onKey = (e) => {
      if (e.metaKey || e.ctrlKey || e.altKey || isModalOpen()) return;
      const el = document.activeElement;
      const typing = ['INPUT', 'TEXTAREA', 'SELECT'].includes(el?.tagName);
      if (e.key === 'Escape') {
        if (typing) (search ? setSearch('') : el.blur());
        else if (selected) setSelectedId(null);
        else if (checked.size) setChecked(new Set());
        else onBack?.();
      } else if (typing) return;
      else if (e.key === '/') { e.preventDefault(); searchRef.current?.focus(); }
      else if (e.key === '[') { e.preventDefault(); toggleRail(); }
      else if (['1', '2', '3'].includes(e.key)) {
        const id = tabIds[Number(e.key) - 1];
        if (id) switchTab(id);
      } else if (selected && ['ArrowDown', 'ArrowUp', 'j', 'k'].includes(e.key)) {
        e.preventDefault();
        step(e.key === 'ArrowDown' || e.key === 'j' ? 1 : -1);
      } else if (selected && e.key === 'x') {
        e.preventDefault();
        toggleChecked(selected.id);
      } else if (!selected && tab === 'extractions' && (e.key === 'j' || e.key === 'ArrowDown') && rows[0]) {
        e.preventDefault();
        setSelectedId(rows[0].id);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [confirmTarget, deleting, selected, step, search, onBack, switchTab, tab, rows, checked]);

  const onTabKeyDown = (e) => {
    const fwd = e.key === 'ArrowRight' || e.key === 'ArrowDown';
    const back = e.key === 'ArrowLeft' || e.key === 'ArrowUp';
    if (!fwd && !back) return;
    e.preventDefault();
    const i = tabIds.indexOf(tab);
    const next = tabIds[(i + (fwd ? 1 : -1) + tabIds.length) % tabIds.length];
    switchTab(next);
    setTimeout(() => {
      const cands = [document.getElementById(`db-tab-${next}`), document.getElementById(`db-mtab-${next}`)];
      cands.find((c) => c && c.offsetParent !== null)?.focus();
    }, 0);
  };

  /* ---------- copy / export ---------- */
  const copyText = async (text, label) => {
    const ok = await copyToClipboard(text);
    if (!ok) { notify?.('Could not copy. Check clipboard permission.', 'error'); return; }
    notify?.(`Copied ${label}`);
    setCopied(label);
    clearTimeout(copyTimer.current);
    copyTimer.current = setTimeout(() => setCopied(''), 1800);
  };

  const download = (content, filename, type) => {
    const url = URL.createObjectURL(new Blob([content], { type }));
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const exportCsv = (list = rows) => {
    const header = def.csv.map(([label]) => label);
    const body = list.map((r) => def.csv.map(([, acc]) => (typeof acc === 'function' ? acc(r) : r[acc])));
    const esc = (c) => `"${String(c ?? '').replace(/"/g, '""')}"`;
    const filename = `chandra-${def.dataKey}.csv`;
    download('\ufeff' + [header, ...body].map((row) => row.map(esc).join(',')).join('\n'), filename, 'text/csv;charset=utf-8');
    notify?.(`Exported ${list.length} row${list.length === 1 ? '' : 's'} to ${filename}`);
  };

  /* ---------- usage stats ---------- */
  const summary = data?.summary;
  const usage = useMemo(() => {
    const byModel = {};
    let took = 0;
    let count = 0;
    const perDay = Array(DAYS).fill(0);
    const keys = {};
    const today = new Date();
    for (let i = 0; i < DAYS; i++) {
      const d = new Date(today);
      d.setDate(today.getDate() - (DAYS - 1 - i));
      keys[dayKey(d)] = i;
    }
    (data?.extractions || []).forEach((r) => {
      byModel[r.model] = (byModel[r.model] || 0) + (Number(r.total_tokens) || 0);
      if (r.took_seconds != null) { took += Number(r.took_seconds) || 0; count += 1; }
      const d = parseDate(r.created_at);
      if (d && keys[dayKey(d)] != null) perDay[keys[dayKey(d)]] += 1;
    });
    const total = Object.values(byModel).reduce((a, b) => a + b, 0);
    const week = perDay.slice(-7).reduce((a, b) => a + b, 0);
    const prevWeek = DAYS >= 14 ? perDay.slice(-14, -7).reduce((a, b) => a + b, 0) : null;
    return { total, perDay, week, prevWeek, models: Object.entries(byModel).sort((a, b) => b[1] - a[1]), avgTook: count ? took / count : null };
  }, [data]);

  const trend = usage.prevWeek == null ? null : usage.week - usage.prevWeek;
  const admins = (data?.users || []).filter((u) => u.role === 'admin').length;
  const maxDay = Math.max(1, ...usage.perDay);
  const hasFilters = !!(search || filter !== 'all');
  const clearFilters = () => { setSearch(''); setFilter('all'); };
  const refreshing = loading && !!data;
  const stale = !!updatedAt && !live && now - updatedAt > STALE_MS;
  const colCount = def.columns.length + 2;
  const rowsLabel = !data ? 'Loading…' : rows.length === allRows.length ? `${n(allRows.length)} rows` : `${n(rows.length)} of ${n(allRows.length)} rows`;

  const skeleton = <div className="mt-2 h-6 w-16 animate-pulse rounded bg-sunk" />;

  const tabButton = (id, t, i, { rail, mobile }) => {
    const Icon = t.icon;
    const active = tab === id;
    const count = data?.[t.dataKey]?.length ?? 0;
    if (mobile) {
      return (
        <button key={id} id={`db-mtab-${id}`} role="tab" aria-selected={active} tabIndex={active ? 0 : -1} onClick={() => switchTab(id)}
          className={`inline-flex flex-none items-center gap-2 rounded-lg px-3 py-1.5 text-xs font-semibold transition ${focus} ${active ? 'bg-surface text-ink shadow-sm' : 'text-muted hover:text-ink'}`}>
          <Icon size={13} className={active ? 'text-accent' : ''} />{t.label}
          <span className={`rounded px-1.5 font-mono text-[10px] ${active ? 'bg-accent/15 text-accent' : 'bg-surface/70'}`}>{count}</span>
        </button>
      );
    }
    return (
      <button key={id} id={`db-tab-${id}`} role="tab" aria-selected={active} tabIndex={active ? 0 : -1} onClick={() => switchTab(id)}
        title={`${t.label} (${i + 1})`} aria-label={rail ? undefined : `${t.label}, ${count} rows`}
        className={`group relative flex w-full items-center rounded-xl text-sm font-semibold transition ${focus} ${rail ? 'gap-3 px-3 py-2.5' : 'h-11 justify-center'} ${active ? 'bg-surface text-ink shadow-sm ring-1 ring-accent/30' : 'text-muted hover:bg-sunk/70 hover:text-ink'}`}>
        <span className={`grid h-7 w-7 flex-none place-items-center rounded-lg ${active ? 'bg-accent text-white' : 'bg-sunk text-muted group-hover:text-ink'}`}><Icon size={14} /></span>
        {rail && (
          <>
            <span className="min-w-0 flex-1 truncate text-left">{t.label}</span>
            <span className={`rounded-md px-1.5 py-0.5 font-mono text-[10px] ${active ? 'bg-accent/15 text-accent' : 'bg-sunk text-muted'}`}>{count}</span>
            <span className="hidden xl:block"><Kbd>{i + 1}</Kbd></span>
          </>
        )}
        {!rail && count > 0 && (
          <span className="absolute -right-0.5 -top-0.5 min-w-[16px] rounded-full bg-accent px-1 text-center font-mono text-[9px] font-bold leading-4 text-white">{count > 99 ? '99+' : count}</span>
        )}
      </button>
    );
  };

  return (
    <div className="relative flex min-h-0 flex-1 bg-canvas/88 backdrop-blur-xl">
      {refreshing && <div aria-hidden className="absolute inset-x-0 top-0 z-30 h-0.5 animate-pulse bg-accent" />}

      {/* ================= left rail ================= */}
      <aside
        aria-label="Database navigation"
        className={`hidden flex-none flex-col border-r border-line/50 bg-surface/80 backdrop-blur-md transition-[width] duration-200 md:flex ${railOpen ? 'w-72' : 'w-[4.5rem]'}`}>
        <div className={`flex flex-none items-center gap-2.5 px-3 pb-3 pt-4 ${railOpen ? '' : 'flex-col'}`}>
          <div className="grid h-10 w-10 flex-none place-items-center rounded-xl bg-accent text-white shadow-md shadow-accent/30"><Database size={19} /></div>
          {railOpen && (
            <div className="min-w-0 flex-1">
              <h2 className="text-base font-bold leading-tight tracking-tight text-ink">Database</h2>
              <p className="font-mono text-[10px] font-semibold text-muted">chandra.db</p>
            </div>
          )}
          <button onClick={toggleRail} aria-label={railOpen ? 'Collapse sidebar' : 'Expand sidebar'} title={`${railOpen ? 'Collapse' : 'Expand'} sidebar ([)`}
            className={`grid h-8 w-8 flex-none place-items-center rounded-lg text-muted transition hover:bg-sunk hover:text-ink ${focus}`}>
            {railOpen ? <PanelLeftClose size={16} /> : <PanelLeftOpen size={16} />}
          </button>
        </div>

        <div className="flex-none px-2.5 pb-2">
          <button
            onClick={onBack}
            title="Back to home (Esc)"
            aria-label="Back to home"
            className={`${ghostBtn} ${railOpen ? 'h-9 w-full justify-start px-3' : 'mx-auto h-9 w-9 justify-center'}`}>
            <ArrowLeft size={14} className="flex-none" />
            {railOpen && <span>Back to home</span>}
          </button>
        </div>

        <nav role="tablist" aria-label="Tables" aria-orientation="vertical" onKeyDown={onTabKeyDown} className="flex flex-none flex-col gap-1 px-2.5">
          {Object.entries(TABS).map(([id, t], i) => tabButton(id, t, i, { rail: railOpen }))}
          <button onClick={() => setSchemaMode(true)} title="Schema view, builder & SQL editor" aria-pressed={schemaMode}
            className={`group relative flex w-full items-center rounded-xl text-sm font-semibold transition ${focus} ${railOpen ? 'gap-3 px-3 py-2.5' : 'h-11 justify-center'} ${schemaMode ? 'bg-surface text-ink shadow-sm ring-1 ring-accent/30' : 'text-muted hover:bg-sunk/70 hover:text-ink'}`}>
            <span className={`grid h-7 w-7 flex-none place-items-center rounded-lg ${schemaMode ? 'bg-accent text-white' : 'bg-sunk text-muted group-hover:text-ink'}`}><Database size={14} /></span>
            {railOpen && <span className="min-w-0 flex-1 truncate text-left">Schema &amp; SQL</span>}
          </button>
        </nav>

        {railOpen ? (
          <div className="mt-4 flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto px-2.5 pb-2">
            <p className="px-1.5 text-[11px] font-semibold text-muted">Overview</p>

            <Mini icon={Layers} label="Extractions" onClick={data ? jumpTo('extractions') : undefined}>
              {data ? (
                <>
                  <div className="mt-1.5 flex items-end justify-between gap-3">
                    <p className="font-mono text-xl font-bold leading-none tabular-nums text-ink">{n(summary?.extractions_count)}</p>
                    <div className="flex h-6 w-24 items-end gap-[2px]" role="img" aria-label={`Extractions per day, last ${DAYS} days`}>
                      {usage.perDay.map((v, i) => (
                        <span key={i} title={`${v} extraction${v === 1 ? '' : 's'}`} className={`flex-1 rounded-sm ${i === DAYS - 1 ? 'bg-accent' : 'bg-accent/30'}`} style={{ height: `${Math.max(10, (v / maxDay) * 100)}%` }} />
                      ))}
                    </div>
                  </div>
                  <p className="mt-1.5 flex flex-wrap items-center gap-x-1.5 text-[11px] text-muted">
                    <span>{usage.week} this week{usage.avgTook != null && `, ${duration(usage.avgTook)} avg`}</span>
                    {trend != null && trend !== 0 && (
                      <span className={`inline-flex items-center gap-0.5 font-semibold ${trend > 0 ? 'text-ok' : 'text-muted'}`}>
                        {trend > 0 ? <ArrowUp size={10} /> : <ArrowDown size={10} />}{Math.abs(trend)}
                      </span>
                    )}
                  </p>
                </>
              ) : skeleton}
            </Mini>

            <Mini icon={Gauge} label="Tokens processed" onClick={data ? jumpTo('extractions') : undefined}>
              {data ? (
                <>
                  <p className="mt-1.5 font-mono text-xl font-bold leading-none tabular-nums text-accent">{n(summary?.total_tokens)}</p>
                  {usage.total > 0 && (
                    <div className="mt-2">
                      <div className="flex h-1.5 gap-px overflow-hidden rounded-full bg-sunk">
                        {usage.models.map(([m, t]) => (
                          <div key={m} className={modelBar(m)} style={{ width: `${(t / usage.total) * 100}%` }} title={`${m}: ${n(t)}`} />
                        ))}
                      </div>
                      <p className="mt-1.5 flex flex-wrap gap-x-2.5 gap-y-0.5 text-[10.5px] text-muted">
                        {usage.models.map(([m, t]) => (
                          <span key={m} className="inline-flex items-center gap-1">
                            <span className={`h-1.5 w-1.5 rounded-full ${modelBar(m)}`} />
                            {m} {Math.round((t / usage.total) * 100)}%
                          </span>
                        ))}
                      </p>
                    </div>
                  )}
                </>
              ) : skeleton}
            </Mini>

            <div className="grid grid-cols-2 gap-2">
              <Mini icon={Key} label="Keys" onClick={data ? jumpTo('api_keys') : undefined}>
                {data ? (
                  <>
                    <p className="mt-1.5 font-mono text-xl font-bold leading-none tabular-nums text-ok">{n(summary?.api_keys_count)}</p>
                    <p className="mt-1.5 text-[10.5px] text-muted">of {data.api_keys?.length ?? 0} created</p>
                  </>
                ) : skeleton}
              </Mini>
              <Mini icon={Users} label="Users" onClick={data ? jumpTo('users') : undefined}>
                {data ? (
                  <>
                    <p className="mt-1.5 font-mono text-xl font-bold leading-none tabular-nums text-ink">{n(summary?.users_count)}</p>
                    <p className="mt-1.5 text-[10.5px] text-muted">{admins} admin{admins === 1 ? '' : 's'}</p>
                  </>
                ) : skeleton}
              </Mini>
            </div>
          </div>
        ) : <div className="flex-1" />}

        {/* rail footer: live status + the one dangerous action */}
        <div className={`flex-none border-t border-white/45 p-2.5 dark:border-white/10 ${railOpen ? 'space-y-2' : 'flex flex-col items-center gap-2'}`}>
          <button onClick={() => setLive((v) => !v)} aria-pressed={live} title={live ? 'Auto-refresh is on. Click to turn off.' : 'Turn on auto-refresh'}
            className={`${ghostBtn} ${railOpen ? 'h-9 w-full justify-between px-3' : 'h-9 w-9 justify-center'} ${live ? '!border-ok/50 !bg-ok/10 !text-ok' : ''}`}>
            <span className="inline-flex items-center gap-2">
              <span className="relative grid h-2 w-2 place-items-center">
                {live && <span className="absolute h-2 w-2 animate-ping rounded-full bg-ok/60 motion-reduce:animate-none" />}
                <span className={`h-2 w-2 rounded-full ${live ? 'bg-ok' : 'bg-muted/50'}`} />
              </span>
              {railOpen && 'Auto-refresh'}
            </span>
            {railOpen && <span className="text-[10px] font-medium opacity-70">{live ? 'Every 30s' : 'Off'}</span>}
          </button>

          {railOpen && (
            <p className="flex flex-wrap items-center gap-x-2 gap-y-1 px-1 text-[11px] text-muted" aria-live="polite">
              <span>{updatedAt ? `Updated ${ago(new Date(updatedAt).toISOString(), now)}` : 'Loading latest data…'}</span>
              {stale && (
                <button onClick={fetchDatabase} className={`rounded-full bg-warn/15 px-2 py-0.5 text-[10px] font-semibold text-warn hover:underline ${focus}`}>Out of date. Refresh</button>
              )}
            </p>
          )}

          <div className={railOpen ? 'flex items-center justify-between gap-2' : ''}>
            <span className={`inline-flex items-center gap-1 rounded-md bg-ok/15 px-2 py-0.5 text-[10px] font-semibold text-ok ${railOpen ? '' : 'hidden'}`}><ShieldCheck size={10} /> Admin only</span>
            <button
              onClick={() => askConfirm({ mode: 'clear', table: tab, count: allRows.length })}
              disabled={allRows.length === 0} title={`Delete every row in ${def.label}`} aria-label={`Clear ${def.label} table`}
              className={`inline-flex h-8 items-center justify-center gap-1.5 rounded-lg text-xs font-semibold text-danger transition hover:bg-danger/10 disabled:opacity-40 ${railOpen ? 'px-2.5' : 'w-9'} ${focus}`}>
              <Trash2 size={13} />{railOpen && 'Clear table'}
            </button>
          </div>
        </div>
      </aside>

      {schemaMode && <SchemaStudio onClose={() => setSchemaMode(false)} notify={notify} />}

      {/* ================= main column ================= */}
      <section className={`flex min-w-0 flex-1 flex-col ${schemaMode ? 'hidden' : ''}`}>
        {/* slim top bar */}
        <div className="flex flex-none flex-wrap items-center gap-x-3 gap-y-2 border-b border-white/45 px-4 py-3 dark:border-white/10 sm:px-6">
          <button onClick={onBack} aria-label="Back to home" title="Back to home (Esc)" className={`grid h-9 w-9 flex-none place-items-center rounded-lg border border-line bg-surface text-muted transition hover:border-accent hover:text-ink md:hidden ${focus}`}>
            <ArrowLeft size={16} />
          </button>
          <div className="min-w-0 flex-none">
            <h2 className="truncate text-base font-bold tracking-tight text-ink">{def.label}</h2>
            <p className="text-xs text-muted" role="status">{rowsLabel}</p>
          </div>

          <div className="relative order-last w-full min-w-0 sm:order-none sm:w-auto sm:max-w-xl sm:flex-1">
            <Search size={14} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted" />
            <input
              ref={searchRef} type="text" aria-label="Search rows" aria-keyshortcuts="/" value={search} onChange={(e) => setSearch(e.target.value)}
              placeholder={tab === 'extractions' ? 'Search files, users, extracted text' : `Search ${def.label.toLowerCase()}`}
              className="h-10 w-full rounded-xl border border-line bg-surface/80 pl-9 pr-9 text-sm text-ink shadow-sm transition-colors placeholder:text-muted focus:border-accent focus:bg-surface focus:outline-none focus:ring-2 focus:ring-accent/20"
            />
            {search ? (
              <button onClick={() => { setSearch(''); searchRef.current?.focus(); }} aria-label="Clear search" className="absolute right-3 top-1/2 -translate-y-1/2 text-muted hover:text-ink"><X size={14} /></button>
            ) : (
              <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2"><Kbd>/</Kbd></span>
            )}
          </div>

          <div className="ml-auto flex flex-none items-center gap-1.5">
            <button onClick={toggleDense} aria-pressed={dense} title={dense ? 'Switch to comfortable rows' : 'Switch to compact rows'} aria-label="Toggle row density" className={`h-9 w-9 justify-center ${ghostBtn}`}>
              {dense ? <Rows3 size={14} /> : <Rows4 size={14} />}
            </button>
            <button onClick={() => exportCsv()} disabled={rows.length === 0} title={`Export ${rows.length} rows to CSV`} className={`h-9 px-3 ${ghostBtn}`}>
              <Download size={13} /><span className="hidden lg:inline">Export CSV</span>
            </button>
            <button onClick={fetchDatabase} disabled={loading} className={`h-9 px-3 ${ghostBtn}`} title="Refresh data">
              <RefreshCw size={13} className={loading ? 'animate-spin' : ''} />
              <span className="hidden lg:inline">{loading ? 'Refreshing…' : 'Refresh'}</span>
            </button>
          </div>
        </div>

        {/* phone / narrow: tables become a scrolling strip because the sidebar is hidden */}
        <div role="tablist" aria-label="Tables" onKeyDown={onTabKeyDown} className="flex flex-none items-center gap-1 overflow-x-auto border-b border-white/45 px-4 py-2 [scrollbar-width:none] dark:border-white/10 md:hidden">
          {Object.entries(TABS).map(([id, t], i) => tabButton(id, t, i, { mobile: true }))}
        </div>

        {/* filters */}
        {(filterOptions.length > 1 || hasFilters) && (
          <div className="flex flex-none flex-wrap items-center justify-between gap-2 border-b border-white/45 px-4 py-2 dark:border-white/10 sm:px-6">
            <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Filter rows">
              {filterOptions.length > 1 && [['all', allRows.length], ...filterOptions].map(([key, count]) => {
                const on = filter === key;
                return (
                  <button
                    key={key} onClick={() => setFilter(key)} aria-pressed={on}
                    className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-semibold transition ${focus} ${on ? 'border-accent bg-accent/10 text-accent' : 'border-line text-muted hover:border-accent/50 hover:text-ink'}`}>
                    {key === 'all' ? 'All' : key}
                    <span className="font-mono text-[10px] opacity-70">{count}</span>
                  </button>
                );
              })}
            </div>
            {hasFilters && (
              <p className="flex items-center gap-2 text-[11px] text-muted">
                <span><span className="font-semibold text-ink">{rows.length}</span> of {allRows.length} match</span>
                <button onClick={clearFilters} className={`rounded font-semibold text-accent hover:underline ${focus}`}>Clear all</button>
              </p>
            )}
          </div>
        )}

        {/* table + detail panel */}
        <div className="relative flex min-h-0 flex-1">
          <div className="relative flex min-w-0 flex-1 flex-col">
            <div ref={scrollRef} className="min-h-0 flex-1 overflow-auto">
              {error && (
                <div role="alert" className="m-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-danger/30 bg-danger/10 p-4 sm:m-6">
                  <div className="flex items-start gap-3">
                    <AlertTriangle size={16} className="mt-0.5 flex-none text-danger" />
                    <div>
                      <p className="text-sm font-semibold text-danger">{data ? 'Could not refresh the database' : 'Could not load the database'}</p>
                      <p className="mt-0.5 text-xs text-danger/90">{error}{data && ' The data below is from the last successful load.'}</p>
                    </div>
                  </div>
                  <button onClick={fetchDatabase} disabled={loading} className="flex-none rounded-lg bg-danger px-3 py-1.5 text-xs font-bold text-white hover:opacity-90 disabled:opacity-60">Try again</button>
                </div>
              )}

              {loading && !data && (
                <div className="space-y-2 p-6" role="status" aria-label="Loading database">
                  {[...Array(10)].map((_, i) => <div key={i} className="h-10 animate-pulse rounded-lg bg-sunk" style={{ opacity: 1 - i * 0.08 }} />)}
                </div>
              )}

              {data && (
                <table className="w-full min-w-[900px] text-left text-xs">
                  <thead className="hv-chrome-bar sticky top-0 z-10 border-b border-accent/15 !rounded-none !shadow-none">
                    <tr>
                      <th scope="col" className="w-10 py-0 pl-4 pr-0">
                        <input
                          type="checkbox" aria-label={allChecked ? 'Deselect all rows' : 'Select all rows'}
                          checked={allChecked} disabled={rows.length === 0}
                          ref={(el) => { if (el) el.indeterminate = someChecked; }}
                          onChange={toggleAll} className={`h-3.5 w-3.5 cursor-pointer accent-accent ${focus}`}
                        />
                      </th>
                      {def.columns.map((c) => {
                        const on = sort.key === c.key;
                        return (
                          <th key={c.key} scope="col" aria-sort={on ? (sort.dir === 'asc' ? 'ascending' : 'descending') : 'none'} className={`px-4 py-0 ${c.align === 'right' ? 'text-right' : ''}`}>
                            <button onClick={() => toggleSort(c.key)} className={`inline-flex items-center gap-1 py-2.5 text-xs font-semibold transition-colors hover:text-ink ${focus} ${on ? 'text-accent' : 'text-muted'}`}>
                              {c.label}
                              {on ? (sort.dir === 'asc' ? <ArrowUp size={11} /> : <ArrowDown size={11} />) : <ChevronsUpDown size={11} className="opacity-40" />}
                            </button>
                          </th>
                        );
                      })}
                      <th scope="col" className="w-20 px-4 py-2.5 text-right text-xs font-semibold text-muted"><span className="sr-only">Actions</span></th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line/50 font-mono text-[11px]">
                    {shown.length === 0 ? (
                      <tr>
                        <td colSpan={colCount} className="py-20 text-center">
                          <div className="mx-auto grid h-12 w-12 place-items-center rounded-2xl bg-sunk text-muted"><Inbox size={22} /></div>
                          <p className="mt-3 font-sans text-sm font-semibold text-ink">{allRows.length === 0 ? 'This table is empty' : def.empty}</p>
                          <p className="mt-1 font-sans text-xs text-muted">{allRows.length === 0 ? 'Rows will appear here as soon as they are created.' : 'Try a different word or remove a filter.'}</p>
                          {hasFilters && <button onClick={clearFilters} className={`mt-3 rounded-lg border border-line px-3 py-1.5 font-sans text-xs font-semibold text-accent hover:border-accent ${focus}`}>Clear search and filters</button>}
                        </td>
                      </tr>
                    ) : (
                      shown.map((r) => {
                        const clickable = tab === 'extractions';
                        const isSel = clickable && r.id === selectedId;
                        const isChk = checked.has(r.id);
                        const marker = isSel ? 'border-accent' : isChk ? 'border-accent/60' : 'border-transparent group-hover:border-accent/40 group-focus-visible:border-accent/40';
                        return (
                          <tr
                            key={r.id} data-row-id={r.id} tabIndex={clickable ? 0 : undefined} aria-selected={clickable ? isSel : undefined}
                            onClick={clickable ? () => setSelectedId(r.id) : undefined}
                            onKeyDown={clickable ? (e) => { if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); setSelectedId(r.id); } } : undefined}
                            className={`group transition-colors ${clickable ? 'cursor-pointer focus-visible:outline-none' : ''} ${isSel ? 'bg-accent/10' : isChk ? 'bg-accent/5' : 'hover:bg-sunk/60 focus-visible:bg-sunk/60'}`}>
                            <td className={`w-10 border-l-[3px] pl-3.5 pr-0 ${marker}`} onClick={(e) => e.stopPropagation()}>
                              <input
                                type="checkbox" checked={isChk} onChange={() => toggleChecked(r.id)} aria-label={`Select #${r.id}`}
                                className={`h-3.5 w-3.5 cursor-pointer accent-accent transition-opacity ${isChk ? '' : 'opacity-40 group-hover:opacity-100 group-focus-within:opacity-100 [@media(hover:none)]:opacity-100'} ${focus}`}
                              />
                            </td>
                            {def.columns.map((c) => (
                              <td key={c.key} className={`px-4 ${dense ? 'py-1.5' : 'py-3'} ${c.align === 'right' ? 'text-right' : ''}`}>
                                {c.render(r, ctx)}
                              </td>
                            ))}
                            <td className="px-4 text-right">
                              <div className="inline-flex items-center justify-end gap-1">
                                <button
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    askConfirm({ mode: 'row', table: tab, id: r.id, label: r.filename || r.name || r.username || `#${r.id}` });
                                  }}
                                  title={`Delete #${r.id}`} aria-label={`Delete #${r.id}`}
                                  className={`grid h-7 w-7 place-items-center rounded-md text-muted opacity-0 transition hover:bg-danger/10 hover:text-danger focus-visible:opacity-100 group-focus-within:opacity-100 group-hover:opacity-100 [@media(hover:none)]:opacity-100 ${focus}`}>
                                  <Trash2 size={13} />
                                </button>
                                {clickable && <span className="text-muted/50 transition group-hover:translate-x-0.5 group-hover:text-accent"><ChevronRight size={14} /></span>}
                              </div>
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              )}

              {data && hasMore && (
                <div className="flex flex-col items-center gap-1.5 p-4 pb-20">
                  <div ref={sentinelRef} aria-hidden className="h-px w-full" />
                  <button onClick={() => setVisible((v) => v + PAGE_SIZE)} className={`px-4 py-1.5 text-ink ${ghostBtn}`}>Show {Math.min(PAGE_SIZE, rows.length - visible)} more</button>
                  <span className="text-[11px] text-muted">{rows.length - visible} not shown yet</span>
                </div>
              )}
            </div>

            {checked.size > 0 && (
              <div className="pointer-events-none absolute inset-x-0 bottom-4 z-20 flex justify-center px-4">
                <div role="toolbar" aria-label="Bulk actions" className="pointer-events-auto flex animate-fadeIn flex-wrap items-center gap-1.5 rounded-2xl border border-line bg-surface px-2.5 py-2 shadow-xl">
                  <span className="px-2 text-xs font-semibold text-ink" role="status">{checked.size} selected</span>
                  <button onClick={() => exportCsv(checkedRows)} className={`h-8 px-2.5 ${ghostBtn}`}><Download size={13} /> Export</button>
                  <button
                    onClick={() => askConfirm({ mode: 'bulk', table: tab, ids: checkedRows.map((r) => r.id) })}
                    className={`inline-flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-xs font-semibold text-danger transition hover:bg-danger/10 ${focus}`}>
                    <Trash2 size={13} /> Delete
                  </button>
                  <button onClick={() => setChecked(new Set())} aria-label="Clear selection" title="Clear selection (Esc)" className={`grid h-8 w-8 place-items-center rounded-lg text-muted transition hover:bg-sunk hover:text-ink ${focus}`}>
                    <X size={14} />
                  </button>
                </div>
              </div>
            )}
          </div>

          {selected && (
            <div className="absolute inset-0 z-20 flex animate-fadeIn justify-end lg:static lg:z-auto lg:flex-none">
              <div className="absolute inset-0 bg-canvas/60 backdrop-blur-[2px] lg:hidden" onClick={() => setSelectedId(null)} />
              <ExtractionPanel
                key={selected.id} rec={selected} index={selectedIndex} total={rows.length} copied={copied} q={dq}
                onPrev={() => step(-1)} onNext={() => step(1)} onClose={() => setSelectedId(null)}
                onDelete={() => askConfirm({ mode: 'row', table: 'extractions', id: selected.id, label: selected.filename || `#${selected.id}` })}
                onCopy={() => copyText(selected.text || '', 'text')}
                onCopyJson={() => copyText(JSON.stringify(selected, null, 2), 'record')}
                onDownload={() => download(selected.text || '', `${(selected.filename || `extraction-${selected.id}`).replace(/\.[^.]+$/, '')}.md`, 'text/markdown;charset=utf-8')}
              />
            </div>
          )}
        </div>

        <footer className="hv-chrome-bar flex flex-none items-center justify-between gap-3 border-t border-accent/15 px-4 py-2 text-[11px] text-muted !rounded-none !shadow-none sm:px-6">
          <span className="font-mono">
            {data ? `Showing ${shown.length} of ${rows.length}${rows.length !== allRows.length ? ` (filtered from ${allRows.length})` : ''} rows` : 'Loading…'}
          </span>
          <span className="hidden items-center gap-3 sm:inline-flex">
            <span className="inline-flex items-center gap-1.5"><Kbd>/</Kbd> search</span>
            <span className="inline-flex items-center gap-1.5"><Kbd>1</Kbd><Kbd>2</Kbd><Kbd>3</Kbd> tables</span>
            <span className="inline-flex items-center gap-1.5"><Kbd>j</Kbd><Kbd>k</Kbd> browse</span>
            <span className="inline-flex items-center gap-1.5"><Kbd>x</Kbd> select</span>
            <span className="inline-flex items-center gap-1.5"><Kbd>[</Kbd> sidebar</span>
            <span className="inline-flex items-center gap-1.5"><Kbd>Esc</Kbd> back</span>
          </span>
        </footer>
      </section>

      {/* ================= confirm dialog ================= */}
      <Modal
        open={!!confirmTarget}
        onClose={() => { if (!deleting) setConfirmTarget(null); }}
        dismissible={!deleting}
        size="sm"
        icon={Trash2}
        title={
          confirmTarget?.mode === 'clear' ? `Clear the ${confirmTarget?.table} table?`
            : confirmTarget?.mode === 'bulk' ? `Delete ${confirmTarget?.ids.length} record${confirmTarget?.ids.length === 1 ? '' : 's'}?`
            : `Delete record #${confirmTarget?.id}?`
        }>
        <ModalBody>
          <p className="text-xs leading-relaxed text-muted">
            {confirmTarget?.mode === 'clear'
              ? `This permanently deletes all ${confirmTarget?.count} row(s) in "${confirmTarget?.table}"${confirmTarget?.table === 'users' ? ', except your active admin account' : ''}. You can’t undo this.`
              : confirmTarget?.mode === 'bulk'
                ? `This permanently deletes the ${confirmTarget?.ids.length} selected row(s) from "${confirmTarget?.table}". You can’t undo this.`
                : `This permanently deletes "${confirmTarget?.label}" from ${confirmTarget?.table}. You can’t undo this.`}
          </p>

          {needsTyping && (
            <div>
              <label htmlFor="confirm-input" className="text-xs font-medium text-ink">
                Type <span className="rounded bg-sunk px-1 py-0.5 font-mono text-[11px]">{confirmTarget?.table}</span> to confirm
              </label>
              <input
                id="confirm-input"
                data-autofocus
                value={confirmText}
                onChange={(e) => setConfirmText(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Enter') handleDeleteConfirm(); }}
                autoComplete="off"
                spellCheck={false}
                className="mt-1.5 h-8 w-full rounded-lg border border-line bg-sunk/60 px-2.5 font-mono text-xs text-ink focus:border-danger focus:bg-surface focus:outline-none focus:ring-2 focus:ring-danger/20"
              />
            </div>
          )}
        </ModalBody>
        <ModalFooter>
          <Button variant="ghost" size="sm" data-autofocus={!needsTyping || undefined} onClick={() => setConfirmTarget(null)} disabled={deleting}>
            Cancel
          </Button>
          <Button variant="danger" size="sm" loading={deleting} disabled={!typedOk} onClick={handleDeleteConfirm}>
            {deleting ? 'Deleting…' : confirmTarget?.mode === 'clear' ? 'Clear table' : 'Delete'}
          </Button>
        </ModalFooter>
      </Modal>
    </div>
  );
}