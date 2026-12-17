import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle, ArrowDown, ArrowLeft, ArrowUp, Check, Columns3, Command, Download, Eye, Gauge,
  GraduationCap, Key, LayoutDashboard, Plus, RefreshCw, Rows3, ScrollText,
  Search, Shield, Table2, Terminal, X,
} from 'lucide-react';
import ChandraMark from '../brand/ChandraMark';
import RowInspector from './RowInspector';
import SchemaStudio from './SchemaStudio';
import SqlEditor from './SqlEditor';
import OverviewDashboard from './OverviewDashboard';
import ApiKeysManager from './ApiKeysManager';
import LogsExplorer from './LogsExplorer';
import QueryPerformance from './QueryPerformance';
import TrainingPanel from './TrainingPanel';
import AdminCommandPalette from './AdminCommandPalette';
import {
  TableDataGrid, TableDefinitionView, TablePaginationFooter, TableSelectionBar,
  isNumType, shortType,
} from './AdminTableView';
import { AUTO_MS, n } from './adminHelpers';
import { BTN, ICON_BTN, KBD, T } from './studioKit';
import { copyToClipboard } from '../../lib/clipboard';
import Modal, { ModalBody, ModalFooter, isModalOpen } from '../ui/Modal';
import { Button } from '../ui/kit';

// These tables have their own section (API Keys, Logs), so they are not listed twice in the Table Editor.
const DEDICATED = { api_keys: 'keys', error_logs: 'logs' };
const HIDDEN_TABLES = Object.keys(DEDICATED);
const PLAIN_SECTIONS = ['overview', 'sql', 'schema', 'perf', 'training'];

function parseRouteTab(tab) {
  if (tab === 'keys' || tab === 'api_keys') return { section: 'keys', table: null };
  if (tab === 'error_logs' || tab === 'logs') return { section: 'logs', table: null };
  if (PLAIN_SECTIONS.includes(tab)) return { section: tab, table: null };
  return { section: 'tables', table: HIDDEN_TABLES.includes(tab) ? 'extractions' : tab || 'extractions' };
}

const PREFS_KEY = 'studio:prefs:v1';
function loadPrefs() {
  try { return JSON.parse(localStorage.getItem(PREFS_KEY)) || {}; } catch { return {}; }
}

/* A cell renders by type via AdminTableView.Cell */

/* ------------------------------------------------------------------ */
/* Page                                                                */
/* ------------------------------------------------------------------ */
export default function AdminDatabasePage({ onBack, notify, initialTab = 'extractions', onTabChange }) {
  const initRoute = parseRouteTab(initialTab);
  const startTable = initRoute.table || 'extractions';
  const prefs = useMemo(loadPrefs, []);

  const [section, setSection] = useState(initRoute.section);
  const [schema, setSchema] = useState(null);
  const [tableFilter, setTableFilter] = useState('');
  const [openTabs, setOpenTabs] = useState(() => [startTable]);
  const [activeTable, setActiveTable] = useState(startTable);
  const [viewMode, setViewMode] = useState('data'); // data | definition

  const [rowsData, setRowsData] = useState({ rows: [], total: 0 });
  const [loadingRows, setLoadingRows] = useState(false);
  const [search, setSearch] = useState('');
  const dq = useDeferredValue(search);
  const [sort, setSort] = useState({ key: 'id', dir: 'desc' });
  const [page, setPage] = useState(0);
  const [pageSize, setPageSize] = useState(prefs.pageSize || 100);
  const [density, setDensity] = useState(prefs.density || 'compact'); // compact | comfortable
  const [hiddenCols, setHiddenCols] = useState(prefs.hiddenCols || {}); // { table: [col, ...] }
  const [checked, setChecked] = useState(() => new Set());
  const [focusIdx, setFocusIdx] = useState(-1);
  const [live, setLive] = useState(false);
  const [error, setError] = useState('');
  const [seenErrorCount, setSeenErrorCount] = useState(() => {
    try { return Number(localStorage.getItem('chandra_logs_seen_count') || 0) || 0; } catch { return 0; }
  });
  const [lastUpdated, setLastUpdated] = useState(null);
  const [, setTick] = useState(0);
  const [queryHistory, setQueryHistory] = useState([]);
  const [loadingSchema, setLoadingSchema] = useState(false);
  const [sqlSeed, setSqlSeed] = useState(null);
  const rowsReq = useRef(0);

  const [inspectRow, setInspectRow] = useState(null);
  const [insertOpen, setInsertOpen] = useState(false);
  const [insertValues, setInsertValues] = useState({});
  const [insertTried, setInsertTried] = useState(false);
  const [inserting, setInserting] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [copiedSql, setCopiedSql] = useState(false);
  const [colMenu, setColMenu] = useState(false);

  const [paletteOpen, setPaletteOpen] = useState(false);
  const [paletteQ, setPaletteQ] = useState('');
  const [paletteIdx, setPaletteIdx] = useState(0);

  const searchRef = useRef(null);
  const colMenuRef = useRef(null);
  const paletteRef = useRef(null);

  /* ---------- persist view preferences ---------- */
  useEffect(() => {
    try { localStorage.setItem(PREFS_KEY, JSON.stringify({ pageSize, density, hiddenCols })); } catch { /* storage unavailable */ }
  }, [pageSize, density, hiddenCols]);

  /* ---------- data loading ---------- */
  const loadSchema = useCallback(async ({ quiet = false } = {}) => {
    if (!quiet) setLoadingSchema(true);
    try {
      const res = await fetch('/api/admin/schema', { cache: 'no-store' });
      if (res.status === 403) throw new Error('You need the "admin" group in Authentik to open Studio.');
      if (!res.ok) throw new Error(`Could not load schema (${res.status}).`);
      setSchema(await res.json());
      setError('');
    } catch (e) {
      setError(e.message || 'Could not load schema.');
    } finally {
      if (!quiet) setLoadingSchema(false);
    }
  }, []);

  // manual: keep the skeleton visible long enough to notice. quiet: background poll, no skeleton.
  const loadRows = useCallback(async (tbl = activeTable, { manual = false, quiet = false } = {}) => {
    if (!tbl) return;
    const req = ++rowsReq.current;
    if (!quiet) setLoadingRows(true);
    const started = Date.now();
    try {
      const qs = new URLSearchParams({
        limit: String(pageSize), offset: String(page * pageSize), search: dq.trim(),
        sort_col: sort.key, sort_dir: sort.dir,
      });
      const res = await fetch(`/api/admin/tables/${encodeURIComponent(tbl)}/rows?${qs}`, { cache: 'no-store' });
      if (!res.ok) {
        const b = await res.json().catch(() => ({}));
        throw new Error(b.detail || `Could not load ${tbl} (${res.status})`);
      }
      const body = await res.json();
      if (manual) await new Promise((r) => setTimeout(r, Math.max(0, 450 - (Date.now() - started))));
      if (req !== rowsReq.current) return;
      setRowsData({ rows: body.rows || [], total: body.total ?? 0 });
      setLastUpdated(Date.now());
      if (!quiet) { setChecked(new Set()); setFocusIdx(-1); }
      setError('');
    } catch (e) {
      if (req === rowsReq.current) setError(e.message || 'Could not load rows.');
    } finally {
      if (req === rowsReq.current) setLoadingRows(false);
    }
  }, [activeTable, pageSize, page, dq, sort]);

  useEffect(() => { loadSchema(); }, [loadSchema]);
  useEffect(() => { if (section === 'tables') loadRows(activeTable); }, [section, activeTable, loadRows]);

  // "Live" keeps schema counts fresh everywhere; the active section polls its own data.
  useEffect(() => {
    if (!live) return undefined;
    const id = setInterval(() => {
      loadSchema({ quiet: true });
      if (section === 'tables') loadRows(activeTable, { quiet: true });
    }, AUTO_MS);
    return () => clearInterval(id);
  }, [live, section, activeTable, loadSchema, loadRows]);

  // keeps "Updated 12s ago" honest
  useEffect(() => {
    const id = setInterval(() => setTick((t) => t + 1), 5000);
    return () => clearInterval(id);
  }, []);

  /* ---------- derived ---------- */
  const tables = schema?.tables || [];
  const visibleTables = useMemo(
    () => tables.filter((t) => !HIDDEN_TABLES.includes(t.name)),
    [tables],
  );
  const filteredTables = useMemo(
    () => visibleTables.filter((t) => t.name.toLowerCase().includes(tableFilter.toLowerCase())),
    [visibleTables, tableFilter],
  );
  const baseTables = filteredTables.filter((t) => t.type !== 'view');
  const viewTables = filteredTables.filter((t) => t.type === 'view');
  const currentMeta = useMemo(() => tables.find((t) => t.name === activeTable) || null, [tables, activeTable]);
  const errorCount = useMemo(() => tables.find((t) => t.name === 'error_logs')?.row_count ?? 0, [tables]);
  const unreadErrorCount = section === 'logs' ? 0 : Math.max(0, errorCount - seenErrorCount);

  useEffect(() => {
    if (errorCount < seenErrorCount || (section === 'logs' && errorCount !== seenErrorCount)) {
      setSeenErrorCount(errorCount);
      try { localStorage.setItem('chandra_logs_seen_count', String(errorCount)); } catch { /* ignore */ }
    }
  }, [section, errorCount, seenErrorCount]);
  const allCols = currentMeta?.columns || [];
  const hiddenHere = hiddenCols[activeTable] || [];
  const cols = useMemo(() => allCols.filter((c) => !hiddenHere.includes(c.name)), [allCols, hiddenHere]);
  const fkMap = useMemo(() => {
    const m = {};
    (currentMeta?.foreign_keys || []).forEach((f) => { m[f.from] = f; });
    return m;
  }, [currentMeta]);
  const inspectable = currentMeta?.type === 'table';
  const totalPages = Math.max(1, Math.ceil((rowsData.total || 0) / pageSize));
  const rows = rowsData.rows;
  const rangeStart = rowsData.total === 0 ? 0 : page * pageSize + 1;
  const rangeEnd = Math.min(rowsData.total, page * pageSize + rows.length);

  // If the sort column does not exist on the newly opened table, fall back to its primary key.
  useEffect(() => {
    if (!allCols.length || allCols.some((c) => c.name === sort.key)) return;
    const pk = allCols.find((c) => c.pk > 0) || allCols[0];
    setSort({ key: pk.name, dir: 'desc' });
  }, [allCols, sort.key]);

  /* ---------- navigation ---------- */
  const goSection = useCallback((s) => {
    setSection(s);
    setInspectRow(null);
    if (s === 'logs' && errorCount > seenErrorCount) {
      setSeenErrorCount(errorCount);
      try { localStorage.setItem('chandra_logs_seen_count', String(errorCount)); } catch { /* ignore */ }
    }
    if (s === 'keys') onTabChange?.('keys');
    else if (s === 'logs') onTabChange?.('error_logs');
    else if (s === 'tables') onTabChange?.(activeTable || 'extractions');
    else onTabChange?.(s);
  }, [onTabChange, activeTable, errorCount, seenErrorCount]);

  useEffect(() => {
    const r = parseRouteTab(initialTab);
    setSection(r.section);
    if (r.table) {
      setOpenTabs((prev) => (prev.includes(r.table) ? prev : [...prev, r.table]));
      setActiveTable(r.table);
    }
  }, [initialTab]);

  const openTable = useCallback((name) => {
    if (DEDICATED[name]) { goSection(DEDICATED[name]); return; }
    setSection('tables');
    setViewMode('data');
    setOpenTabs((prev) => (prev.includes(name) ? prev : [...prev, name]));
    setActiveTable(name);
    setPage(0);
    setSearch('');
    setChecked(new Set());
    setFocusIdx(-1);
    setInspectRow(null);
    onTabChange?.(name);
  }, [onTabChange, goSection]);

  const navigate = useCallback((target) => {
    if (target.startsWith('table:')) openTable(target.slice(6));
    else goSection(target);
  }, [openTable, goSection]);

  const closeTab = (name, e) => {
    e?.stopPropagation();
    if (openTabs.length < 2) return;
    const idx = openTabs.indexOf(name);
    const next = openTabs.filter((t) => t !== name);
    setOpenTabs(next);
    if (activeTable === name) openTable(next[Math.min(idx, next.length - 1)]);
  };

  const addQueryRun = useCallback((r) => setQueryHistory((h) => [r, ...h].slice(0, 100)), []);

  /* ---------- grid interactions ---------- */
  const rowKey = (r) => r.id ?? r._rowid;
  const allChecked = rows.length > 0 && rows.every((r) => checked.has(rowKey(r)));
  const toggleAll = () => setChecked(allChecked ? new Set() : new Set(rows.map(rowKey)));
  const toggleOne = (k) => setChecked((prev) => {
    const next = new Set(prev);
    if (next.has(k)) next.delete(k); else next.add(k);
    return next;
  });
  const toggleSort = (col) => {
    setPage(0);
    setSort((s) => (s.key === col ? { key: col, dir: s.dir === 'asc' ? 'desc' : 'asc' } : { key: col, dir: 'desc' }));
  };
  const toggleColumn = (name) => setHiddenCols((h) => {
    const cur = h[activeTable] || [];
    const next = cur.includes(name) ? cur.filter((x) => x !== name) : [...cur, name];
    return { ...h, [activeTable]: next };
  });
  const copyCell = async (val) => {
    if (val == null) return;
    await copyToClipboard(String(val));
    notify?.('Copied cell value');
  };

  /* ---------- mutations ---------- */
  const missingRequired = cols.length || allCols.length
    ? allCols.filter((c) => c.notnull && !c.pk && c.default == null && !String(insertValues[c.name] ?? '').trim())
    : [];

  const handleInsert = async (e) => {
    e.preventDefault();
    setInsertTried(true);
    if (missingRequired.length) return;
    setInserting(true);
    try {
      const res = await fetch(`/api/admin/tables/${encodeURIComponent(activeTable)}/rows`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ values: insertValues }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.detail || `Insert failed (${res.status})`);
      notify?.(`Added a row to ${activeTable}`);
      setInsertOpen(false);
      setInsertValues({});
      await Promise.all([loadSchema(), loadRows(activeTable)]);
    } catch (err) {
      notify?.(err.message || 'Insert failed');
    } finally {
      setInserting(false);
    }
  };

  const handleUpdateCell = async (row, col, rawVal) => {
    const rowId = row?.id ?? row?._rowid;
    if (rowId == null) return;
    let nextVal = rawVal;
    if (nextVal !== null && /INT|REAL|NUM|FLOAT|DOUBLE|DECIMAL/i.test(col.type || '')) {
      if (String(nextVal).trim() === '') nextVal = null;
      else if (!Number.isNaN(Number(nextVal))) nextVal = Number(nextVal);
    } else if (nextVal !== null && /BOOL/i.test(col.type || '')) {
      const low = String(nextVal).trim().toLowerCase();
      if (low === 'true' || low === '1') nextVal = true;
      else if (low === 'false' || low === '0') nextVal = false;
    }
    const res = await fetch(`/api/admin/tables/${encodeURIComponent(activeTable)}/rows/${encodeURIComponent(rowId)}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ values: { [col.name]: nextVal } }),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) {
      notify?.(body.detail || `Update failed (${res.status})`);
      throw new Error(body.detail || 'Update failed');
    }
    notify?.(`Updated ${col.name}`);
    await loadRows(activeTable, { quiet: true });
    if (inspectRow && (inspectRow.id ?? inspectRow._rowid) === rowId) {
      setInspectRow((prev) => (prev ? { ...prev, [col.name]: nextVal } : null));
    }
  };

  const handleDeleteSelected = async () => {
    setDeleting(true);
    const ids = [...checked];
    try {
      const results = await Promise.allSettled(ids.map(async (id) => {
        const res = await fetch(`/api/admin/tables/${encodeURIComponent(activeTable)}/rows/${id}`, { method: 'DELETE' });
        if (!res.ok) {
          const b = await res.json().catch(() => ({}));
          throw new Error(b.detail || `Failed deleting row #${id}`);
        }
        return id;
      }));
      const failed = results.filter((r) => r.status === 'rejected');
      const okCount = ids.length - failed.length;
      if (failed.length) {
        notify?.(`Deleted ${okCount} of ${ids.length} rows. ${failed[0].reason?.message || 'Some rows failed.'}`);
      } else {
        notify?.(`Deleted ${okCount} row${okCount === 1 ? '' : 's'} from ${activeTable}`);
      }
      setConfirmDelete(false);
      setChecked(new Set());
      setInspectRow(null);
      await Promise.all([loadSchema(), loadRows(activeTable)]);
    } finally {
      setDeleting(false);
    }
  };

  const exportCsv = (onlySelected = false) => {
    const source = onlySelected ? rows.filter((r) => checked.has(rowKey(r))) : rows;
    if (!source.length) return;
    const names = (cols.length ? cols : allCols).map((c) => c.name);
    const keys = names.length ? names : Object.keys(source[0]).filter((k) => !k.startsWith('_'));
    const esc = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const csv = [keys.map(esc).join(','), ...source.map((r) => keys.map((c) => esc(r[c])).join(','))].join('\n');
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
    a.download = `${activeTable}.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
    notify?.(`Exported ${source.length} row${source.length === 1 ? '' : 's'} from ${activeTable}`);
  };

  const openInsert = () => { setInsertValues({}); setInsertTried(false); setInsertOpen(true); };
  const refreshActive = () => { loadSchema(); if (section === 'tables') loadRows(activeTable, { manual: true }); };

  /* ---------- command palette ---------- */
  const paletteItems = useMemo(() => {
    const go = [
      { id: 's-overview', label: 'Overview', hint: 'Go to', Icon: LayoutDashboard, run: () => goSection('overview') },
      { id: 's-tables', label: 'Table Editor', hint: 'Go to', Icon: Table2, run: () => goSection('tables') },
      { id: 's-sql', label: 'SQL Editor', hint: 'Go to', Icon: Terminal, run: () => goSection('sql') },
      { id: 's-keys', label: 'API Keys', hint: 'Go to', Icon: Key, run: () => goSection('keys') },
      { id: 's-logs', label: 'Logs', hint: 'Go to', Icon: ScrollText, run: () => goSection('logs') },
      { id: 's-perf', label: 'Query performance', hint: 'Go to', Icon: Gauge, run: () => goSection('perf') },
      { id: 's-train', label: 'Self-Training', hint: 'Go to', Icon: GraduationCap, run: () => goSection('training') },
    ];
    const actions = [
      { id: 'a-new', label: 'New table', hint: 'Action', Icon: Plus, run: () => goSection('schema') },
      { id: 'a-live', label: live ? 'Turn live updates off' : 'Turn live updates on', hint: 'Action', Icon: RefreshCw, run: () => setLive((v) => !v) },
      { id: 'a-refresh', label: 'Refresh data', hint: 'Action', Icon: RefreshCw, run: refreshActive },
    ];
    const tbl = visibleTables.map((t) => ({
      id: `t-${t.name}`, label: t.name, hint: `${n(t.row_count ?? 0)} rows`, Icon: Table2, mono: true, run: () => openTable(t.name),
    }));
    const all = [...go, ...actions, ...tbl];
    const q = paletteQ.trim().toLowerCase();
    return q ? all.filter((i) => i.label.toLowerCase().includes(q)) : all;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [paletteQ, visibleTables, live, goSection, openTable]);

  const runPalette = (item) => { if (!item) return; setPaletteOpen(false); item.run(); };

  useEffect(() => { setPaletteIdx(0); }, [paletteQ, paletteOpen]);
  useEffect(() => { if (paletteOpen) { setPaletteQ(''); setTimeout(() => paletteRef.current?.focus(), 0); } }, [paletteOpen]);

  /* ---------- close popovers on outside click ---------- */
  useEffect(() => {
    if (!colMenu) return undefined;
    const h = (e) => { if (colMenuRef.current && !colMenuRef.current.contains(e.target)) setColMenu(false); };
    document.addEventListener('mousedown', h);
    return () => document.removeEventListener('mousedown', h);
  }, [colMenu]);

  /* ---------- keyboard ---------- */
  useEffect(() => {
    const onKey = (e) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        if (isModalOpen()) return;
        e.preventDefault();
        setPaletteOpen((v) => !v);
        return;
      }
      if (paletteOpen) { if (e.key === 'Escape') setPaletteOpen(false); return; }
      if (section !== 'tables' || viewMode !== 'data') return;
      if (e.metaKey || e.ctrlKey || e.altKey || isModalOpen()) return;
      const el = document.activeElement;
      const typing = ['INPUT', 'TEXTAREA', 'SELECT'].includes(el?.tagName);
      if (e.key === 'Escape') {
        if (colMenu) setColMenu(false);
        else if (typing) (search ? setSearch('') : el.blur());
        else if (inspectRow) setInspectRow(null);
        else if (checked.size) setChecked(new Set());
        else onBack?.();
        return;
      }
      if (typing) return;
      if (e.key === '/') { e.preventDefault(); searchRef.current?.focus(); }
      else if (e.key === 'ArrowDown' || e.key === 'j') { e.preventDefault(); setFocusIdx((i) => Math.min(rows.length - 1, i + 1)); }
      else if (e.key === 'ArrowUp' || e.key === 'k') { e.preventDefault(); setFocusIdx((i) => Math.max(0, i - 1)); }
      else if (e.key === 'Enter' && focusIdx >= 0 && inspectable) setInspectRow(rows[focusIdx]);
      else if ((e.key === 'x' || e.key === ' ') && focusIdx >= 0) { e.preventDefault(); toggleOne(rowKey(rows[focusIdx])); }
      else if (e.key === ']' && page + 1 < totalPages) setPage((p) => p + 1);
      else if (e.key === '[' && page > 0) setPage((p) => p - 1);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [section, viewMode, search, inspectRow, checked, onBack, paletteOpen, colMenu, rows, focusIdx, inspectable, page, totalPages]);

  useEffect(() => {
    if (focusIdx < 0) return;
    document.querySelector(`[data-row-idx="${focusIdx}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [focusIdx]);

  /* ---------- small view helpers ---------- */
  const railBtn = (active, label, Icon, onClick, badge) => (
    <button
      onClick={onClick}
      aria-label={label}
      aria-current={active ? 'page' : undefined}
      className={`group relative grid h-9 w-9 place-items-center rounded-md transition ${T.focus} ${
        active ? `${T.selected} ${T.ink}` : `${T.muted} ${T.hover} hover:text-[#18181b] dark:hover:text-white`
      }`}
    >
      {active && <span className="absolute -left-[7px] h-4 w-[3px] rounded-r bg-[#d97736]" />}
      <Icon size={17} />
      {badge > 0 && (
        <span className="absolute -right-0.5 -top-0.5 min-w-[15px] rounded-full bg-[#ef4444] px-1 text-center font-mono text-[9px] font-bold leading-[15px] text-white">
          {badge}
        </span>
      )}
      <span className="pointer-events-none absolute left-full z-50 ml-2 hidden whitespace-nowrap rounded-md bg-[#18181b] px-2 py-1 text-[11px] font-medium text-white shadow-lg group-hover:block group-focus-visible:block dark:bg-[#ededed] dark:text-[#18181b]">
        {label}
      </span>
    </button>
  );

  const tableRow = (t) => {
    const active = activeTable === t.name;
    return (
      <button
        key={t.name}
        onClick={() => openTable(t.name)}
        className={`group flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs transition ${T.focus} ${
          active ? `${T.selected} ${T.ink}` : `${T.muted} ${T.hover} hover:text-[#18181b] dark:hover:text-[#ededed]`
        }`}
      >
        {t.type === 'view' ? <Eye size={13} className={active ? 'text-[#d97736]' : ''} /> : <Table2 size={13} className={active ? 'text-[#d97736]' : ''} />}
        <span className="min-w-0 flex-1 truncate font-mono text-[12px]">{t.name}</span>
        {t.core && <Shield size={10} className="flex-none opacity-60" title="Core Loomi table" />}
        <span className="font-mono text-[10px] tabular-nums opacity-70">{n(t.row_count ?? 0)}</span>
      </button>
    );
  };

  const rowPad = density === 'compact' ? 'py-1' : 'py-2.5';
  const hasFilter = dq.trim().length > 0;

  /* ================================================================== */
  return (
    <div className={`flex min-h-0 flex-1 flex-col ${T.base} ${T.ink}`}>
      {/* ================= Top header ================= */}
      <header className={`flex h-12 flex-none items-center justify-between gap-3 border-b ${T.line} ${T.panel} px-3 text-xs`}>
        <div className="flex min-w-0 items-center gap-2">
          <button onClick={onBack} title="Back to Loomi (Esc)" className={`${BTN} h-8`}>
            <ArrowLeft size={13} />
            <span className="hidden sm:inline">App</span>
          </button>
          <ChandraMark size={18} flow={false} className="!text-[#d97736]" />
          <nav aria-label="Breadcrumb" className="flex min-w-0 items-center gap-1.5">
            <span className="truncate font-semibold">Team Everest NGO</span>
            <span className={`rounded border ${T.line} px-1.5 py-px text-[9px] font-semibold ${T.muted}`}>Pro</span>
            <span className="text-[#d4d4d8] dark:text-[#404040]">/</span>
            <span className={`hidden font-medium sm:inline ${T.soft}`}>Loomi</span>
            <span className="hidden text-[#d4d4d8] dark:text-[#404040] sm:inline">/</span>
            <span className={`hidden font-mono text-[11px] sm:inline ${T.muted}`}>chandra.db</span>
          </nav>
          <span className="flex items-center gap-1.5 rounded-full border border-[#d97736]/30 bg-[#d97736]/10 px-2 py-0.5 text-[10px] font-semibold text-[#c26327] dark:text-[#e8883f]">
            <span className="h-1.5 w-1.5 rounded-full bg-[#d97736]" />
            Production
          </span>
        </div>

        <div className="flex items-center gap-2">
          <button
            onClick={() => setPaletteOpen(true)}
            className={`${BTN} hidden w-56 justify-between ${T.muted} md:inline-flex`}
            aria-label="Open command palette"
          >
            <span className="flex items-center gap-1.5"><Search size={13} /> Jump to…</span>
            <span className="flex items-center gap-0.5"><kbd className={KBD}>Ctrl</kbd><kbd className={KBD}>K</kbd></span>
          </button>
          <button onClick={() => setPaletteOpen(true)} className={`${ICON_BTN} md:hidden`} aria-label="Open command palette">
            <Command size={14} />
          </button>
          <button
            onClick={() => setLive((v) => !v)}
            aria-pressed={live}
            title={live ? 'Live updates on' : 'Turn on live updates'}
            className={`inline-flex h-8 items-center gap-1.5 rounded-md border px-2.5 text-[11px] font-medium transition ${T.focus} ${
              live ? 'border-[#d97736]/40 bg-[#d97736]/10 text-[#c26327] dark:text-[#e8883f]' : `${T.field} ${T.fieldHover} ${T.muted}`
            }`}
          >
            <span className={`h-1.5 w-1.5 rounded-full ${live ? 'animate-pulse bg-[#d97736]' : 'bg-[#a1a1aa]'}`} />
            Live
          </button>
          <button onClick={refreshActive} title="Refresh" aria-label="Refresh" className={ICON_BTN}>
            <RefreshCw size={13} className={loadingRows || loadingSchema ? 'animate-spin' : ''} />
          </button>
        </div>
      </header>

      {/* ================= Body ================= */}
      <div className="flex min-h-0 flex-1">
        {/* Icon rail */}
        <aside className={`flex w-12 flex-none flex-col items-center gap-1.5 border-r ${T.line} ${T.panel} py-2.5`}>
          {railBtn(section === 'overview', 'Overview', LayoutDashboard, () => goSection('overview'))}
          {railBtn(section === 'tables', 'Table Editor', Table2, () => goSection('tables'))}
          {railBtn(section === 'sql' || section === 'schema', 'SQL Editor', Terminal, () => goSection('sql'))}
          <div className={`my-1 h-px w-6 ${T.selected}`} />
          {railBtn(section === 'keys', 'API Keys', Key, () => goSection('keys'))}
          {railBtn(section === 'logs', 'Logs', ScrollText, () => goSection('logs'), unreadErrorCount)}
          {railBtn(section === 'perf', 'Query performance', Gauge, () => goSection('perf'))}
          {railBtn(section === 'training', 'Self-Training', GraduationCap, () => goSection('training'))}
        </aside>

        {/* Table list */}
        {section === 'tables' && (
          <aside className={`hidden w-60 flex-none flex-col border-r ${T.line} ${T.panel} md:flex`}>
            <div className="flex items-center justify-between px-3 pb-1 pt-3">
              <p className="text-[13px] font-semibold">Tables</p>
              <span className={`font-mono text-[10px] ${T.muted}`}>{schema?.database === 'postgres' ? 'public · postgres' : 'main · sqlite'}</span>
            </div>
            <div className="space-y-2 p-2.5">
              <div className="relative">
                <Search size={13} className={`pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 ${T.muted}`} />
                <input
                  value={tableFilter}
                  onChange={(e) => setTableFilter(e.target.value)}
                  placeholder="Find a table"
                  aria-label="Find a table"
                  className={`h-8 w-full rounded-md ${T.field} pl-8 pr-2.5 text-xs placeholder:text-[#a1a1aa] focus:border-[#d97736] focus:outline-none`}
                />
              </div>
              <button
                onClick={() => goSection('schema')}
                className={`flex h-8 w-full items-center gap-1.5 rounded-md border border-dashed border-[#d4d4d8] px-2.5 text-xs font-medium transition hover:border-[#d97736]/60 hover:bg-[#d97736]/5 dark:border-[#333] ${T.focus}`}
              >
                <Plus size={14} className="text-[#d97736]" />
                New table
              </button>
            </div>

            <div className="min-h-0 flex-1 overflow-y-auto px-1.5 pb-3">
              {!schema && Array.from({ length: 8 }, (_, i) => (
                <div key={i} className="mx-1 my-1.5 h-6 animate-pulse rounded-md bg-[#ececee] dark:bg-[#1f1f1f]" />
              ))}
              {schema && filteredTables.length === 0 && (
                <div className={`px-3 py-8 text-center text-xs ${T.muted}`}>
                  <p>No table matches “{tableFilter}”.</p>
                  <button onClick={() => setTableFilter('')} className="mt-2 font-medium text-[#c26327] hover:underline dark:text-[#e8883f]">Clear search</button>
                </div>
              )}
              {baseTables.map(tableRow)}
              {viewTables.length > 0 && (
                <>
                  <p className={`px-2 pb-1 pt-3 text-[11px] font-medium ${T.muted}`}>Views</p>
                  {viewTables.map(tableRow)}
                </>
              )}
            </div>
          </aside>
        )}

        {/* ================= Workspace: one section at a time ================= */}
        {section === 'overview' && <OverviewDashboard live={live} onNavigate={navigate} />}
        {section === 'keys' && <ApiKeysManager live={live} notify={notify} />}
        {section === 'logs' && <LogsExplorer live={live} />}
        {section === 'perf' && <QueryPerformance live={live} history={queryHistory} />}
        {section === 'training' && <TrainingPanel live={live} notify={notify} />}

        {/* SQL editor stays mounted so tabs and results survive switching sections */}
        <div className={section === 'sql' ? 'flex min-w-0 flex-1' : 'hidden'}>
          <SqlEditor seed={sqlSeed} onQueryRun={addQueryRun} onSchemaChange={loadSchema} notify={notify} />
        </div>

        {section === 'schema' && (
          <div className={`flex min-w-0 flex-1 flex-col ${T.base}`}>
            <SchemaStudio
              tables={tables}
              onClose={() => goSection('tables')}
              onCreated={(tbl) => { loadSchema(); openTable(tbl); }}
              onOpenSql={(sql, name) => { setSqlSeed({ id: Date.now(), sql, name }); goSection('sql'); }}
              onQueryRun={addQueryRun}
              notify={notify}
            />
          </div>
        )}

        {section === 'tables' && (
          <main className={`relative flex min-w-0 flex-1 flex-col ${T.base}`}>
            {/* Open table tabs */}
            <div role="tablist" className={`flex h-10 flex-none items-end gap-0.5 overflow-x-auto border-b ${T.line} ${T.panel} px-2`}>
              {openTabs.map((tbl) => {
                const active = tbl === activeTable;
                return (
                  <div
                    key={tbl}
                    onClick={() => openTable(tbl)}
                    onAuxClick={(e) => { if (e.button === 1) closeTab(tbl, e); }}
                    role="tab"
                    tabIndex={0}
                    onKeyDown={(e) => { if (e.key === 'Enter') openTable(tbl); }}
                    aria-selected={active}
                    className={`group flex h-9 cursor-pointer items-center gap-2 rounded-t-md border-b-2 px-3 font-mono text-xs transition ${T.focus} ${
                      active ? `border-[#d97736] ${T.base} ${T.ink}` : `border-transparent ${T.muted} ${T.hover}`
                    }`}
                  >
                    <Table2 size={12} className={active ? 'text-[#d97736]' : ''} />
                    <span>{tbl}</span>
                    {openTabs.length > 1 && (
                      <button
                        onClick={(e) => closeTab(tbl, e)}
                        aria-label={`Close ${tbl}`}
                        className="rounded p-0.5 opacity-0 transition hover:bg-[#e4e4e7] group-hover:opacity-100 focus-visible:opacity-100 dark:hover:bg-[#2a2a2a]"
                      >
                        <X size={11} />
                      </button>
                    )}
                  </div>
                );
              })}
            </div>

            {/* Toolbar */}
            <div className={`flex flex-none flex-wrap items-center justify-between gap-2 border-b ${T.line} ${T.panel} px-3 py-2`}>
              <div className="flex min-w-0 flex-1 items-center gap-2">
                <div className="relative max-w-md flex-1">
                  <Search size={13} className={`pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 ${T.muted}`} />
                  <input
                    ref={searchRef}
                    value={search}
                    onChange={(e) => { setPage(0); setSearch(e.target.value); }}
                    placeholder={`Search ${activeTable}${cols.length ? ` by ${cols.slice(0, 3).map((c) => c.name).join(', ')}` : ''}`}
                    aria-label={`Search ${activeTable}`}
                    className={`h-8 w-full rounded-md ${T.field} pl-8 pr-14 font-mono text-xs placeholder:font-sans placeholder:text-[#a1a1aa] focus:border-[#d97736] focus:outline-none`}
                  />
                  {search ? (
                    <button onClick={() => setSearch('')} aria-label="Clear search" className={`absolute right-2 top-1/2 -translate-y-1/2 ${T.muted} hover:text-[#18181b] dark:hover:text-white`}>
                      <X size={12} />
                    </button>
                  ) : (
                    <kbd className={`${KBD} absolute right-2 top-1/2 -translate-y-1/2`}>/</kbd>
                  )}
                </div>
                <button
                  onClick={() => toggleSort(sort.key)}
                  title="Reverse sort order"
                  className={BTN}
                >
                  {sort.dir === 'asc' ? <ArrowUp size={12} /> : <ArrowDown size={12} />}
                  <span className="font-mono">{sort.key}</span>
                </button>
              </div>

              <div className="flex items-center gap-2">
                <button
                  onClick={() => setDensity((d) => (d === 'compact' ? 'comfortable' : 'compact'))}
                  title={`Row height: ${density}`}
                  aria-label="Toggle row density"
                  className={ICON_BTN}
                >
                  <Rows3 size={14} />
                </button>
                <div className="relative" ref={colMenuRef}>
                  <button
                    onClick={() => setColMenu((v) => !v)}
                    aria-expanded={colMenu}
                    className={`${BTN} ${hiddenHere.length ? 'border-[#d97736]/50' : ''}`}
                  >
                    <Columns3 size={13} />
                    <span className="hidden sm:inline">Columns</span>
                    {hiddenHere.length > 0 && <span className="rounded-full bg-[#d97736] px-1.5 text-[10px] text-white">{hiddenHere.length} hidden</span>}
                  </button>
                  {colMenu && (
                    <div className={`absolute right-0 top-9 z-30 max-h-72 w-56 overflow-y-auto rounded-lg border p-1.5 shadow-xl ${T.line} ${T.base}`}>
                      {allCols.map((c) => (
                        <label key={c.name} className={`flex cursor-pointer items-center gap-2 rounded px-2 py-1.5 text-xs ${T.hover}`}>
                          <input
                            type="checkbox"
                            checked={!hiddenHere.includes(c.name)}
                            onChange={() => toggleColumn(c.name)}
                            className="accent-[#d97736]"
                          />
                          <span className="min-w-0 flex-1 truncate font-mono">{c.name}</span>
                          <span className={`text-[10px] ${T.muted}`}>{shortType(c.type)}</span>
                        </label>
                      ))}
                      {hiddenHere.length > 0 && (
                        <button
                          onClick={() => setHiddenCols((h) => ({ ...h, [activeTable]: [] }))}
                          className="mt-1 w-full rounded px-2 py-1.5 text-left text-xs font-medium text-[#c26327] hover:underline dark:text-[#e8883f]"
                        >
                          Show all columns
                        </button>
                      )}
                    </div>
                  )}
                </div>
                <button onClick={() => exportCsv(false)} disabled={!rows.length} className={BTN} title="Export this page as CSV">
                  <Download size={13} />
                  <span className="hidden sm:inline">Export CSV</span>
                </button>
                {currentMeta?.type === 'table' && (
                  <button
                    onClick={openInsert}
                    className={`inline-flex h-8 items-center gap-1.5 rounded-md bg-[#c26327] px-3 text-xs font-semibold text-white shadow-sm transition hover:bg-[#d97736] ${T.focus}`}
                  >
                    <Plus size={14} />
                    Add row
                  </button>
                )}
              </div>
            </div>

            {error && (
              <div role="alert" className="flex items-center gap-2 border-b border-[#ef4444]/30 bg-[#ef4444]/10 px-4 py-2 text-xs text-[#dc2626] dark:text-[#fca5a5]">
                <AlertTriangle size={14} className="flex-none" />
                <span className="min-w-0 flex-1">{error}</span>
                <button onClick={refreshActive} className="font-semibold underline-offset-2 hover:underline">Try again</button>
                <button onClick={() => setError('')} aria-label="Dismiss error" className="opacity-70 hover:opacity-100"><X size={13} /></button>
              </div>
            )}

            {(loadingRows || loadingSchema) && <div className="h-0.5 flex-none animate-pulse bg-[#d97736]/70" />}

            {/* Data grid or definition */}
            {viewMode === 'definition' ? (
              <div className="min-h-0 flex-1 space-y-5 overflow-y-auto p-5">
                <TableDefinitionView
                  currentMeta={currentMeta}
                  fkMap={fkMap}
                  openTable={openTable}
                  onEditSql={() => { setSqlSeed({ id: Date.now(), sql: `SELECT * FROM ${currentMeta.name} LIMIT 100;`, name: currentMeta.name }); goSection('sql'); }}
                  copiedSql={copiedSql}
                  setCopiedSql={setCopiedSql}
                />
              </div>
            ) : (
              <TableDataGrid
                cols={cols}
                fkMap={fkMap}
                sort={sort}
                toggleSort={toggleSort}
                allChecked={allChecked}
                toggleAll={toggleAll}
                loadingRows={loadingRows}
                rows={rows}
                hasFilter={hasFilter}
                dq={dq}
                activeTable={activeTable}
                setSearch={setSearch}
                currentMeta={currentMeta}
                openInsert={openInsert}
                rowKey={rowKey}
                checked={checked}
                focusIdx={focusIdx}
                setFocusIdx={setFocusIdx}
                inspectable={inspectable}
                setInspectRow={setInspectRow}
                toggleOne={toggleOne}
                rowPad={rowPad}
                copyCell={copyCell}
                openTable={openTable}
                onUpdateCell={handleUpdateCell}
              />
            )}

            <TableSelectionBar
              count={viewMode === 'data' ? checked.size : 0}
              onExport={() => exportCsv(true)}
              onDelete={() => setConfirmDelete(true)}
              onClear={() => setChecked(new Set())}
            />

            <TablePaginationFooter
              page={page}
              totalPages={totalPages}
              setPage={setPage}
              pageSize={pageSize}
              setPageSize={setPageSize}
              rangeStart={rangeStart}
              rangeEnd={rangeEnd}
              total={rowsData.total}
              lastUpdated={lastUpdated}
              viewMode={viewMode}
              setViewMode={setViewMode}
            />
          </main>
        )}

        {/* Slide-over detail drawer */}
        {section === 'tables' && inspectRow && inspectable && (
          <RowInspector
            table={activeTable}
            row={inspectRow}
            columns={allCols}
            fkMap={fkMap}
            onClose={() => setInspectRow(null)}
            onDelete={() => { setChecked(new Set([rowKey(inspectRow)])); setConfirmDelete(true); }}
            onSaved={async (updated) => {
              setInspectRow(updated);
              await loadRows(activeTable, { quiet: true });
            }}
            notify={notify}
          />
        )}
      </div>

      <AdminCommandPalette
        open={paletteOpen}
        onClose={() => setPaletteOpen(false)}
        query={paletteQ}
        setQuery={setPaletteQ}
        idx={paletteIdx}
        setIdx={setPaletteIdx}
        items={paletteItems}
        onRun={runPalette}
        inputRef={paletteRef}
      />

      {/* ================= Add row modal ================= */}
      <Modal open={insertOpen} onClose={() => setInsertOpen(false)} title={`Add a row to ${activeTable}`} size="md">
        <form onSubmit={handleInsert} noValidate>
          <ModalBody className="space-y-3">
            {allCols.map((c) => {
              const missing = insertTried && missingRequired.some((m) => m.name === c.name);
              return (
                <label key={c.name} className="block space-y-1">
                  <div className="flex items-center justify-between font-mono text-xs">
                    <span className="text-ink">
                      {c.name} {c.notnull && !c.pk && c.default == null ? <span className="text-danger" title="Required">*</span> : null}
                    </span>
                    <span className="text-[10.5px] text-muted">{shortType(c.type)}{c.pk ? ' · primary key' : ''}</span>
                  </div>
                  <input
                    value={insertValues[c.name] ?? ''}
                    onChange={(e) => setInsertValues((v) => ({ ...v, [c.name]: e.target.value }))}
                    inputMode={isNumType(c.type) ? 'decimal' : undefined}
                    aria-invalid={missing}
                    placeholder={c.pk ? 'Generated automatically' : c.default ?? 'NULL'}
                    className={`h-9 w-full rounded-lg border bg-surface px-3 font-mono text-xs text-ink focus:outline-none ${missing ? 'border-danger' : 'border-line focus:border-accent'}`}
                  />
                  {missing && <p className="text-[11px] text-danger">{c.name} is required.</p>}
                </label>
              );
            })}
          </ModalBody>
          <ModalFooter>
            <Button variant="ghost" size="sm" onClick={() => setInsertOpen(false)}>Cancel</Button>
            <Button type="submit" size="sm" loading={inserting}>Save row</Button>
          </ModalFooter>
        </form>
      </Modal>

      {/* ================= Delete confirm modal ================= */}
      <Modal open={confirmDelete} onClose={() => !deleting && setConfirmDelete(false)} title={`Delete ${checked.size} row${checked.size === 1 ? '' : 's'}?`} size="sm">
        <ModalBody>
          <p className="text-xs text-muted">
            This permanently removes the selected {checked.size === 1 ? 'row' : 'rows'} from <strong className="font-mono text-ink">{activeTable}</strong>.
            We take an automatic backup first.
          </p>
        </ModalBody>
        <ModalFooter>
          <Button variant="ghost" size="sm" disabled={deleting} onClick={() => setConfirmDelete(false)}>Cancel</Button>
          <Button variant="danger" size="sm" loading={deleting} onClick={handleDeleteSelected}>
            Delete {checked.size} row{checked.size === 1 ? '' : 's'}
          </Button>
        </ModalFooter>
      </Modal>
    </div>
  );
}