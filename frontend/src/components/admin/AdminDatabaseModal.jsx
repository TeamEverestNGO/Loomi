import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle, ArrowDown, ArrowLeft, ArrowRight, ArrowUp, Check, Code2, Copy, Download, Gauge, GraduationCap, Key,
  KeyRound, LayoutDashboard, Link2, Plus, RefreshCw, ScrollText, Search, Shield, Table2, Terminal,
  Trash2, X,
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
import { AUTO_MS, n } from './adminHelpers';
import { copyToClipboard } from '../../lib/clipboard';
import Modal, { ModalBody, ModalFooter, isModalOpen } from '../ui/Modal';
import { Button } from '../ui/kit';

const SHORT_TYPES = {
  INTEGER: 'int8', TEXT: 'text', REAL: 'float8', NUMERIC: 'numeric',
  BLOB: 'bytea', BOOLEAN: 'bool', TIMESTAMP: 'timestamptz', DATE: 'date',
};
const shortType = (t) => SHORT_TYPES[String(t || '').toUpperCase()] || (t ? String(t).toLowerCase() : 'text');

// These tables have their own section (API Keys, Logs), so they are not listed twice in the Table Editor.
const DEDICATED = { api_keys: 'keys', error_logs: 'logs' };
const HIDDEN_TABLES = Object.keys(DEDICATED);

function cellPreview(v) {
  if (v === null || v === undefined) return <span className="text-[#a1a1aa] dark:text-[#52525b]">NULL</span>;
  if (typeof v === 'boolean') return <span className="text-[#d97736]">{String(v)}</span>;
  const s = String(v).replace(/\s+/g, ' ').trim();
  return s.length > 90 ? `${s.slice(0, 90)}…` : s;
}

const NON_TABLE_SECTIONS = ['keys', 'api_keys', 'logs', 'error_logs', 'overview', 'sql', 'schema', 'perf'];

function parseRouteTab(tab) {
  if (tab === 'keys' || tab === 'api_keys') return { section: 'keys', table: null };
  if (tab === 'error_logs' || tab === 'logs') return { section: 'logs', table: null };
  if (['overview', 'sql', 'schema', 'perf'].includes(tab)) return { section: tab, table: null };
  return { section: 'tables', table: HIDDEN_TABLES.includes(tab) ? 'extractions' : tab || 'extractions' };
}

export default function AdminDatabasePage({ onBack, notify, initialTab = 'extractions', onTabChange }) {
  const initRoute = parseRouteTab(initialTab);
  const startSection = initRoute.section;
  const startTable = initRoute.table || 'extractions';

  // overview | tables | sql | schema (new table) | keys | logs | perf
  const [section, setSection] = useState(startSection);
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
  const [pageSize, setPageSize] = useState(100);
  const [checked, setChecked] = useState(() => new Set());
  const [live, setLive] = useState(false);
  const [error, setError] = useState('');
  const [queryHistory, setQueryHistory] = useState([]); // SQL editor runs -> Query performance
  const [loadingSchema, setLoadingSchema] = useState(false);
  const [sqlSeed, setSqlSeed] = useState(null); // { id, sql, name } handed to the SQL editor
  const rowsReq = useRef(0);

  const [inspectRow, setInspectRow] = useState(null); // extraction row
  const [insertOpen, setInsertOpen] = useState(false);
  const [insertValues, setInsertValues] = useState({});
  const [inserting, setInserting] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [copiedSql, setCopiedSql] = useState(false);

  const searchRef = useRef(null);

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
      if (req !== rowsReq.current) return; // a newer request replaced this one
      setRowsData({ rows: body.rows || [], total: body.total ?? 0 });
      if (!quiet) setChecked(new Set());
      setError('');
    } catch (e) {
      if (req === rowsReq.current) setError(e.message || 'Could not load rows.');
    } finally {
      if (req === rowsReq.current) setLoadingRows(false);
    }
  }, [activeTable, pageSize, page, dq, sort]);

  useEffect(() => { loadSchema(); }, [loadSchema]);
  useEffect(() => { if (section === 'tables') loadRows(activeTable); }, [section, activeTable, loadRows]);

  // "Live" keeps the schema counts fresh everywhere; the active section polls its own data.
  useEffect(() => {
    if (!live) return undefined;
    const id = setInterval(() => { loadSchema({ quiet: true }); if (section === 'tables') loadRows(activeTable, { quiet: true }); }, AUTO_MS);
    return () => clearInterval(id);
  }, [live, section, activeTable, loadSchema, loadRows]);

  useEffect(() => {
    const onKey = (e) => {
      if (section !== 'tables') return;
      if (e.metaKey || e.ctrlKey || e.altKey || isModalOpen()) return;
      const el = document.activeElement;
      const typing = ['INPUT', 'TEXTAREA', 'SELECT'].includes(el?.tagName);
      if (e.key === 'Escape') {
        if (typing) (search ? setSearch('') : el.blur());
        else if (inspectRow) setInspectRow(null);
        else if (checked.size) setChecked(new Set());
        else onBack?.();
      } else if (typing) return;
      else if (e.key === '/') { e.preventDefault(); searchRef.current?.focus(); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [section, search, inspectRow, checked, onBack]);

  const tables = schema?.tables || [];
  const filteredTables = useMemo(
    () => tables.filter((t) => !HIDDEN_TABLES.includes(t.name) && t.name.toLowerCase().includes(tableFilter.toLowerCase())),
    [tables, tableFilter],
  );
  const currentMeta = useMemo(() => tables.find((t) => t.name === activeTable) || null, [tables, activeTable]);
  const errorCount = useMemo(() => tables.find((t) => t.name === 'error_logs')?.row_count ?? 0, [tables]);

  const goSection = useCallback((s) => {
    setSection(s);
    setInspectRow(null);
    if (s === 'keys') onTabChange?.('keys');
    else if (s === 'logs') onTabChange?.('error_logs');
    else if (s === 'tables') onTabChange?.(activeTable || 'extractions');
    else onTabChange?.(s);
  }, [onTabChange, activeTable]);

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
    setOpenTabs((prev) => (prev.includes(name) ? prev : [...prev, name]));
    setActiveTable(name);
    setPage(0);
    setSearch('');
    setChecked(new Set());
    setInspectRow(null);
    onTabChange?.(name);
  }, [onTabChange, goSection]);

  // Overview cards send 'table:<name>' or a section id.
  const navigate = useCallback((target) => {
    if (target.startsWith('table:')) openTable(target.slice(6));
    else goSection(target);
  }, [openTable, goSection]);

  const addQueryRun = useCallback((r) => setQueryHistory((h) => [r, ...h].slice(0, 100)), []);

  const closeTab = (name, e) => {
    e.stopPropagation();
    setOpenTabs((prev) => {
      const next = prev.filter((t) => t !== name);
      if (activeTable === name) {
        const fallback = next[next.length - 1] || tables.find((t) => !HIDDEN_TABLES.includes(t.name))?.name || 'extractions';
        setActiveTable(fallback);
        if (!next.length) return [fallback];
      }
      return next;
    });
  };

  const toggleSort = (col) => {
    setPage(0);
    setSort((s) => (s.key === col ? { key: col, dir: s.dir === 'asc' ? 'desc' : 'asc' } : { key: col, dir: 'desc' }));
  };

  const rowKey = (r) => r.id ?? r._rowid;
  const rows = rowsData.rows;
  const allChecked = rows.length > 0 && rows.every((r) => checked.has(rowKey(r)));
  const toggleAll = () => setChecked(allChecked ? new Set() : new Set(rows.map(rowKey)));
  const toggleOne = (k) => setChecked((prev) => {
    const next = new Set(prev);
    next.has(k) ? next.delete(k) : next.add(k);
    return next;
  });

  const handleInsert = async (e) => {
    e.preventDefault();
    setInserting(true);
    try {
      const res = await fetch(`/api/admin/tables/${encodeURIComponent(activeTable)}/rows`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ values: insertValues }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.detail || `Insert failed (${res.status})`);
      notify?.(`Inserted row into ${activeTable}`);
      setInsertOpen(false);
      setInsertValues({});
      await Promise.all([loadSchema(), loadRows(activeTable)]);
    } catch (err) {
      notify?.(err.message || 'Insert failed');
    } finally {
      setInserting(false);
    }
  };

  const handleDeleteSelected = async () => {
    setDeleting(true);
    try {
      const ids = [...checked];
      for (const id of ids) {
        const res = await fetch(`/api/admin/tables/${encodeURIComponent(activeTable)}/rows/${id}`, { method: 'DELETE' });
        if (!res.ok) {
          const b = await res.json().catch(() => ({}));
          throw new Error(b.detail || `Failed deleting row #${id}`);
        }
      }
      notify?.(`Deleted ${ids.length} row(s) from ${activeTable}`);
      setConfirmDelete(false);
      setChecked(new Set());
      setInspectRow(null);
      await Promise.all([loadSchema(), loadRows(activeTable)]);
    } catch (err) {
      notify?.(err.message || 'Delete failed');
    } finally {
      setDeleting(false);
    }
  };

  const exportCsv = () => {
    if (!rows.length) return;
    const cols = currentMeta?.columns?.map((c) => c.name) || Object.keys(rows[0]).filter((k) => !k.startsWith('_'));
    const esc = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const csv = [cols.map(esc).join(','), ...rows.map((r) => cols.map((c) => esc(r[c])).join(','))].join('\n');
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
    a.download = `${activeTable}.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
    notify?.(`Exported ${rows.length} rows from ${activeTable}`);
  };

  const cols = currentMeta?.columns || [];
  const fkMap = useMemo(() => {
    const m = {};
    (currentMeta?.foreign_keys || []).forEach((f) => { m[f.from] = f; });
    return m;
  }, [currentMeta]);
  const totalPages = Math.max(1, Math.ceil((rowsData.total || 0) / pageSize));
  const inspectable = currentMeta?.type === 'table';

  const railBtn = (active, label, Icon, onClick, badge) => (
    <button
      onClick={onClick}
      title={label}
      aria-label={label}
      className={`relative grid h-9 w-9 place-items-center rounded-md transition ${
        active ? 'bg-[#e4e4e7] dark:bg-[#262626] text-[#18181b] dark:text-[#ededed]' : 'text-[#71717a] dark:text-[#737373] hover:bg-white dark:bg-[#1f1f1f] hover:text-[#3f3f46] dark:text-[#d4d4d8]'
      }`}
    >
      <Icon size={17} />
      {badge > 0 && (
        <span className="absolute -right-0.5 -top-0.5 min-w-[15px] rounded-full bg-[#ef4444] px-1 text-center font-mono text-[9px] font-bold leading-[15px] text-white">
          {badge > 99 ? '99+' : badge}
        </span>
      )}
    </button>
  );

  const refreshActive = () => { loadSchema(); if (section === 'tables') loadRows(activeTable, { manual: true }); };

  return (
    <div className="flex min-h-0 flex-1 flex-col bg-white text-[#18181b] dark:bg-[#121212] dark:text-[#ededed]">
      {/* ================= Top Studio Header ================= */}
      <header className="flex h-11 flex-none items-center justify-between border-b border-[#e4e4e7] dark:border-[#262626] bg-[#f8f9fa] dark:bg-[#171717] px-3 text-xs">
        <div className="flex min-w-0 items-center gap-2">
          <button
            onClick={onBack}
            title="Back to Loomi (Esc)"
            className="inline-flex h-7 items-center gap-1.5 rounded-md border border-[#d4d4d8] dark:border-[#2e2e2e] bg-white dark:bg-[#1f1f1f] px-2 text-[11px] font-medium text-[#3f3f46] dark:text-[#d4d4d8] transition hover:border-[#a1a1aa] dark:hover:border-[#404040] hover:text-[#18181b] dark:hover:text-[#18181b] dark:text-white"
          >
            <ArrowLeft size={13} />
            <span className="hidden sm:inline">App</span>
          </button>
          <ChandraMark size={18} flow={false} className="!text-[#d97736]" />
          <span className="font-semibold text-[#18181b] dark:text-[#ededed]">Team Everest NGO</span>
          <span className="rounded border border-[#d4d4d8] dark:border-[#2e2e2e] bg-[#f4f4f5] dark:bg-[#222] px-1.5 py-0.5 font-mono text-[9px] font-semibold text-[#a1a1aa] dark:text-[#52525b] dark:text-[#a1a1aa]">PRO</span>
          <span className="text-[#d4d4d8] dark:text-[#404040]">/</span>
          <span className="hidden font-medium text-[#3f3f46] dark:text-[#d4d4d8] sm:inline">Loomi</span>
          <span className="hidden text-[#d4d4d8] dark:text-[#404040] sm:inline">/</span>
          <span className="font-mono text-[11px] text-[#a1a1aa] dark:text-[#52525b] dark:text-[#a1a1aa]">chandra.db</span>
          <span className="rounded-full border border-[#d97736]/30 bg-[#d97736]/10 px-2 py-0.5 font-mono text-[9px] font-semibold text-[#d97736]">
            PRODUCTION
          </span>
        </div>

        <div className="flex items-center gap-2">
          <button
            onClick={() => setLive((v) => !v)}
            className={`inline-flex h-7 items-center gap-1.5 rounded-md border px-2.5 text-[11px] font-medium transition ${
              live ? 'border-[#d97736]/40 bg-[#d97736]/10 text-[#d97736]' : 'border-[#d4d4d8] dark:border-[#2e2e2e] bg-white dark:bg-[#1f1f1f] text-[#a1a1aa] dark:text-[#52525b] dark:text-[#a1a1aa] hover:text-[#18181b] dark:hover:text-[#18181b] dark:text-white'
            }`}
          >
            <span className={`h-1.5 w-1.5 rounded-full ${live ? 'animate-pulse bg-[#d97736]' : 'bg-[#52525b]'}`} />
            Live
          </button>
          {section === 'tables' && (
            <button
              onClick={refreshActive}
              title="Refresh"
              className="grid h-7 w-7 place-items-center rounded-md border border-[#d4d4d8] dark:border-[#2e2e2e] bg-white dark:bg-[#1f1f1f] text-[#a1a1aa] dark:text-[#52525b] dark:text-[#a1a1aa] hover:text-[#18181b] dark:hover:text-[#18181b] dark:text-white"
            >
              <RefreshCw size={13} className={loadingRows || loadingSchema ? 'animate-spin' : ''} />
            </button>
          )}
        </div>
      </header>

      {/* ================= Studio Body ================= */}
      <div className="flex min-h-0 flex-1">
        {/* Icon rail: one entry per job, nothing listed twice */}
        <aside className="flex w-12 flex-none flex-col items-center gap-1.5 border-r border-[#e4e4e7] dark:border-[#262626] bg-[#f8f9fa] dark:bg-[#171717] py-2.5">
          {railBtn(section === 'overview', 'Overview', LayoutDashboard, () => goSection('overview'))}
          {railBtn(section === 'tables', 'Table Editor', Table2, () => goSection('tables'))}
          {railBtn(section === 'sql' || section === 'schema', 'SQL Editor', Terminal, () => goSection('sql'))}
          <div className="my-1 h-px w-6 bg-[#e4e4e7] dark:bg-[#262626]" />
          {railBtn(section === 'keys', 'API Keys', Key, () => goSection('keys'))}
          {railBtn(section === 'logs', 'Logs', ScrollText, () => goSection('logs'), errorCount)}
          {railBtn(section === 'perf', 'Query performance', Gauge, () => goSection('perf'))}
          {railBtn(section === 'training', 'Self-Training', GraduationCap, () => goSection('training'))}
        </aside>

        {/* Table list (Table Editor only) */}
        {section === 'tables' && (
          <aside className="hidden w-60 flex-none flex-col border-r border-[#e4e4e7] dark:border-[#262626] bg-[#f8f9fa] dark:bg-[#171717] md:flex">
            <div className="border-b border-[#e4e4e7] dark:border-[#262626] px-3 py-2.5">
              <p className="text-[13px] font-semibold text-[#18181b] dark:text-[#ededed]">Table Editor</p>
            </div>
            <div className="space-y-2 border-b border-[#e4e4e7] dark:border-[#262626] p-2.5">
              <div className="flex h-8 items-center justify-between rounded-md border border-[#d4d4d8] dark:border-[#2e2e2e] bg-white dark:bg-[#1f1f1f] px-2.5 text-xs text-[#a1a1aa] dark:text-[#52525b] dark:text-[#a1a1aa]">
                <span>schema <strong className="font-mono text-[#18181b] dark:text-[#ededed]">main</strong></span>
                <span className="font-mono text-[10px] text-[#71717a] dark:text-[#737373]">sqlite</span>
              </div>
              <button
                onClick={() => goSection('schema')}
                className="flex h-8 w-full items-center gap-1.5 rounded-md border border-[#d4d4d8] dark:border-[#2e2e2e] bg-white dark:bg-[#1f1f1f] px-2.5 text-xs font-medium text-[#18181b] dark:text-[#ededed] transition hover:border-[#d97736]/50 hover:bg-[#e4e4e7] dark:bg-[#262626]"
              >
                <Plus size={14} className="text-[#d97736]" />
                <span>New table</span>
              </button>
              <div className="relative">
                <Search size={13} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-[#71717a] dark:text-[#737373]" />
                <input
                  value={tableFilter}
                  onChange={(e) => setTableFilter(e.target.value)}
                  placeholder="Search tables..."
                  className="h-8 w-full rounded-md border border-[#d4d4d8] dark:border-[#2e2e2e] bg-white dark:bg-[#121212] pl-8 pr-2.5 text-xs text-[#18181b] dark:text-[#ededed] placeholder:text-[#a1a1aa] dark:text-[#52525b] focus:border-[#d97736] focus:outline-none"
                />
              </div>
            </div>

            <div className="min-h-0 flex-1 overflow-y-auto px-1.5 py-2">
              {!schema && Array.from({ length: 8 }, (_, i) => <div key={i} className="mx-1 my-1.5 h-6 animate-pulse rounded-md bg-white dark:bg-[#1f1f1f]" />)}
              {filteredTables.map((t) => {
                const active = activeTable === t.name;
                return (
                  <button
                    key={t.name}
                    onClick={() => openTable(t.name)}
                    className={`group flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs transition ${
                      active ? 'bg-[#e4e4e7] dark:bg-[#262626] text-[#18181b] dark:text-white' : 'text-[#a1a1aa] dark:text-[#52525b] dark:text-[#a1a1aa] hover:bg-white dark:bg-[#1f1f1f] hover:text-[#18181b] dark:text-[#ededed]'
                    }`}
                  >
                    <Table2 size={13} className={active ? 'text-[#d97736]' : 'text-[#71717a] dark:text-[#737373]'} />
                    <span className="min-w-0 flex-1 truncate font-mono text-[12px]">{t.name}</span>
                    {t.core && <Shield size={10} className="flex-none text-[#a1a1aa] dark:text-[#52525b]" title="Core Loomi table" />}
                    <span className="font-mono text-[10px] text-[#71717a] dark:text-[#737373]">{t.row_count ?? 0}</span>
                  </button>
                );
              })}
            </div>
          </aside>
        )}

        {/* ================= Main Workspace: exactly one section at a time ================= */}
        {section === 'overview' && <OverviewDashboard live={live} onNavigate={navigate} />}
        {section === 'keys' && <ApiKeysManager live={live} notify={notify} />}
        {section === 'logs' && <LogsExplorer live={live} />}
        {section === 'perf' && <QueryPerformance live={live} history={queryHistory} />}
        {section === 'training' && <TrainingPanel live={live} notify={notify} />}

        {/* The SQL editor stays mounted so open tabs and results survive switching sections */}
        <div className={section === 'sql' ? 'flex min-w-0 flex-1' : 'hidden'}>
          <SqlEditor seed={sqlSeed} onQueryRun={addQueryRun} onSchemaChange={loadSchema} notify={notify} />
        </div>

        {section === 'schema' && (
          <div className="flex min-w-0 flex-1 flex-col bg-white dark:bg-[#121212]">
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
          <main className="flex min-w-0 flex-1 flex-col bg-white dark:bg-[#121212]">
            {/* Open table tabs */}
            <div className="flex h-10 flex-none items-center gap-0.5 overflow-x-auto border-b border-[#e4e4e7] dark:border-[#262626] bg-[#f8f9fa] dark:bg-[#171717] px-2">
              {openTabs.map((tbl) => {
                const active = tbl === activeTable;
                return (
                  <div
                    key={tbl}
                    onClick={() => openTable(tbl)}
                    role="tab"
                    aria-selected={active}
                    className={`group flex h-8 cursor-pointer items-center gap-2 rounded-t-md border-b-2 px-3 font-mono text-xs transition ${
                      active ? 'border-[#d97736] bg-white text-[#18181b] dark:bg-[#121212] dark:text-[#ededed]' : 'border-transparent text-[#71717a] dark:text-[#737373] hover:bg-white dark:bg-[#1f1f1f] hover:text-[#3f3f46] dark:text-[#d4d4d8]'
                    }`}
                  >
                    <Table2 size={12} className={active ? 'text-[#d97736]' : 'text-[#71717a] dark:text-[#737373]'} />
                    <span>{tbl}</span>
                    {openTabs.length > 1 && (
                      <button
                        onClick={(e) => closeTab(tbl, e)}
                        aria-label={`Close ${tbl}`}
                        className="rounded p-0.5 text-[#71717a] dark:text-[#737373] opacity-70 hover:bg-[#e4e4e7] dark:hover:bg-[#2a2a2a] hover:text-[#18181b] dark:hover:text-[#18181b] dark:text-white group-hover:opacity-100"
                      >
                        <X size={11} />
                      </button>
                    )}
                  </div>
                );
              })}
            </div>

            {/* Filter & action toolbar */}
            <div className="flex flex-none flex-wrap items-center justify-between gap-2 border-b border-[#e4e4e7] dark:border-[#262626] bg-[#f8f9fa] dark:bg-[#171717] px-3 py-2">
              <div className="flex min-w-0 flex-1 items-center gap-2">
                <div className="relative max-w-md flex-1">
                  <Search size={13} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-[#71717a] dark:text-[#737373]" />
                  <input
                    ref={searchRef}
                    value={search}
                    onChange={(e) => { setPage(0); setSearch(e.target.value); }}
                    placeholder={`Filter ${activeTable} by ${cols.slice(0, 3).map((c) => c.name).join(', ') || 'text'}…`}
                    className="h-8 w-full rounded-md border border-[#d4d4d8] dark:border-[#2e2e2e] bg-white dark:bg-[#121212] pl-8 pr-7 font-mono text-xs text-[#18181b] dark:text-[#ededed] placeholder:text-[#a1a1aa] dark:text-[#52525b] focus:border-[#d97736] focus:outline-none"
                  />
                  {search && (
                    <button onClick={() => setSearch('')} className="absolute right-2 top-1/2 -translate-y-1/2 text-[#71717a] dark:text-[#737373] hover:text-[#18181b] dark:hover:text-[#18181b] dark:text-white">
                      <X size={12} />
                    </button>
                  )}
                </div>
                <button
                  onClick={() => toggleSort(sort.key)}
                  className="inline-flex h-8 items-center gap-1.5 rounded-md border border-[#d4d4d8] dark:border-[#2e2e2e] bg-white dark:bg-[#1f1f1f] px-2.5 text-xs text-[#3f3f46] dark:text-[#d4d4d8] hover:border-[#a1a1aa] dark:hover:border-[#404040]"
                >
                  {sort.dir === 'asc' ? <ArrowUp size={12} /> : <ArrowDown size={12} />}
                  <span className="font-mono">{sort.key}</span>
                </button>
              </div>

              <div className="flex items-center gap-2">
                {checked.size > 0 && (
                  <button
                    onClick={() => setConfirmDelete(true)}
                    className="inline-flex h-8 items-center gap-1.5 rounded-md border border-[#ef4444]/40 bg-[#ef4444]/15 px-2.5 text-xs font-medium text-[#dc2626] hover:bg-[#ef4444]/25 dark:text-[#fca5a5]"
                  >
                    <Trash2 size={13} />
                    Delete {checked.size}
                  </button>
                )}
                <button
                  onClick={exportCsv}
                  disabled={!rows.length}
                  className="inline-flex h-8 items-center gap-1.5 rounded-md border border-[#d4d4d8] dark:border-[#2e2e2e] bg-white dark:bg-[#1f1f1f] px-2.5 text-xs text-[#3f3f46] dark:text-[#d4d4d8] hover:border-[#a1a1aa] dark:hover:border-[#404040] disabled:opacity-40"
                >
                  <Download size={13} />
                  <span className="hidden sm:inline">CSV</span>
                </button>
                {currentMeta?.type === 'table' && (
                  <button
                    onClick={() => { setInsertValues({}); setInsertOpen(true); }}
                    className="inline-flex h-8 items-center gap-1.5 rounded-md bg-[#c26327] px-3 text-xs font-semibold text-white shadow-sm transition hover:bg-[#d97736]"
                  >
                    <Plus size={14} />
                    Insert
                  </button>
                )}
              </div>
            </div>

            {error && (
              <div className="flex items-center gap-2 border-b border-[#ef4444]/30 bg-[#ef4444]/10 px-4 py-2 text-xs text-[#dc2626] dark:text-[#fca5a5]">
                <AlertTriangle size={14} />
                <span>{error}</span>
              </div>
            )}

            {(loadingRows || loadingSchema) && <div className="h-0.5 flex-none animate-pulse bg-[#d97736]/70" />}

            {/* Data grid or definition (the only place a table's schema is shown) */}
            {viewMode === 'definition' ? (
              <div className="min-h-0 flex-1 space-y-5 overflow-y-auto p-5">
                {currentMeta ? (
                  <>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <h3 className="font-mono text-base font-bold text-[#18181b] dark:text-white">{currentMeta.name}</h3>
                        <span className="rounded bg-[#d97736]/15 px-1.5 py-0.5 font-mono text-[10px] text-[#d97736]">{currentMeta.type}</span>
                        {currentMeta.core && <span className="rounded bg-[#e4e4e7] dark:bg-[#262626] px-1.5 py-0.5 font-mono text-[10px] text-[#a1a1aa] dark:text-[#52525b] dark:text-[#a1a1aa]">core</span>}
                        <span className="text-xs text-[#71717a] dark:text-[#737373]">{n(currentMeta.row_count)} rows · {currentMeta.columns.length} columns</span>
                      </div>
                      <button
                        onClick={() => { setSqlSeed({ id: Date.now(), sql: `SELECT * FROM ${currentMeta.name} LIMIT 100;`, name: currentMeta.name }); goSection('sql'); }}
                        className="inline-flex h-8 items-center gap-1.5 rounded-md border border-[#d4d4d8] dark:border-[#2e2e2e] bg-white dark:bg-[#1f1f1f] px-3 text-xs text-[#18181b] dark:text-[#ededed] hover:border-[#d97736]"
                      >
                        <Code2 size={13} /> Edit in SQL Editor
                      </button>
                    </div>
                    <div className="overflow-hidden rounded-lg border border-[#e4e4e7] dark:border-[#262626] bg-[#f8f9fa] dark:bg-[#171717]">
                      <table className="w-full text-left font-mono text-xs">
                        <thead className="border-b border-[#e4e4e7] dark:border-[#262626] bg-[#f4f4f5] dark:bg-[#1c1c1c] text-[11px] text-[#71717a] dark:text-[#8f8f8f]">
                          <tr>
                            <th className="px-3 py-2">#</th><th className="px-3 py-2">Column</th><th className="px-3 py-2">Type</th>
                            <th className="px-3 py-2">Constraints</th><th className="px-3 py-2">Default</th><th className="px-3 py-2">Foreign Key</th>
                          </tr>
                        </thead>
                        <tbody>
                          {currentMeta.columns.map((c) => {
                            const fk = fkMap[c.name];
                            const unique = currentMeta.indexes?.some((i) => i.unique && i.columns.length === 1 && i.columns[0] === c.name);
                            return (
                              <tr key={c.cid} className="border-t border-[#e4e4e7] dark:border-[#262626]">
                                <td className="px-3 py-2 text-[#71717a] dark:text-[#737373]">{c.cid}</td>
                                <td className="px-3 py-2 font-semibold text-[#18181b] dark:text-[#ededed]">{c.name}</td>
                                <td className="px-3 py-2 text-[#d97736]">{c.type || 'ANY'}</td>
                                <td className="px-3 py-2">
                                  <span className="flex gap-1">
                                    {c.pk > 0 && <span className="rounded bg-[#eab308]/15 px-1.5 py-0.5 text-[10px] text-[#fde047]">PK</span>}
                                    {c.notnull && <span className="rounded bg-[#e4e4e7] dark:bg-[#262626] px-1.5 py-0.5 text-[10px] text-[#3f3f46] dark:text-[#d4d4d8]">NOT NULL</span>}
                                    {unique && <span className="rounded bg-[#d97736]/15 px-1.5 py-0.5 text-[10px] text-[#d97736]">UNIQUE</span>}
                                  </span>
                                </td>
                                <td className="px-3 py-2 text-[#71717a] dark:text-[#8f8f8f]">{c.default ?? '—'}</td>
                                <td className="px-3 py-2">
                                  {fk ? (
                                    <button onClick={() => openTable(fk.table)} className="inline-flex items-center gap-1 text-[#d97736] hover:underline">
                                      <Link2 size={11} /> {fk.table}.{fk.to}
                                    </button>
                                  ) : '—'}
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                    {currentMeta.indexes?.length > 0 && (
                      <div>
                        <p className="mb-1.5 text-xs font-medium text-[#71717a] dark:text-[#8f8f8f]">Indexes</p>
                        <div className="flex flex-wrap gap-2">
                          {currentMeta.indexes.map((i) => (
                            <span key={i.name} className="rounded-md border border-[#e4e4e7] dark:border-[#262626] bg-[#f8f9fa] dark:bg-[#171717] px-2.5 py-1.5 font-mono text-[11px] text-[#3f3f46] dark:text-[#d4d4d8]">
                              {i.unique && <span className="mr-1 text-[#d97736]">UNIQUE</span>}{i.name} <span className="text-[#71717a] dark:text-[#737373]">({i.columns.join(', ')})</span>
                            </span>
                          ))}
                        </div>
                      </div>
                    )}
                    {currentMeta.sql && (
                      <div>
                        <div className="mb-1.5 flex items-center justify-between">
                          <span className="text-xs font-medium text-[#71717a] dark:text-[#8f8f8f]">CREATE Definition</span>
                          <button
                            onClick={async () => { await copyToClipboard(currentMeta.sql); setCopiedSql(true); setTimeout(() => setCopiedSql(false), 1200); }}
                            className="inline-flex items-center gap-1 text-xs text-[#a1a1aa] dark:text-[#52525b] dark:text-[#a1a1aa] hover:text-[#18181b] dark:hover:text-[#18181b] dark:text-white"
                          >
                            {copiedSql ? <Check size={12} /> : <Copy size={12} />} {copiedSql ? 'Copied' : 'Copy'}
                          </button>
                        </div>
                        <pre className="overflow-x-auto rounded-lg border border-[#e4e4e7] dark:border-[#262626] bg-[#f8f9fa] dark:bg-[#171717] p-4 font-mono text-xs leading-relaxed text-[#3f3f46] dark:text-[#d4d4d8]">
                          {currentMeta.sql}
                        </pre>
                      </div>
                    )}
                  </>
                ) : (
                  <p className="text-xs text-[#71717a] dark:text-[#737373]">Select a table to inspect its definition.</p>
                )}
              </div>
            ) : (
              <div className="relative flex min-h-0 flex-1 items-start overflow-auto bg-white dark:bg-[#121212]">
                {(
                  <table className="w-full flex-none border-collapse text-left font-mono text-[12px]">
                    <thead className="sticky top-0 z-10 bg-[#f8f9fa] dark:bg-[#171717]">
                      <tr>
                        <th className="w-9 border-b border-r border-[#e4e4e7] dark:border-[#262626] px-2.5 py-2 text-center">
                          <input type="checkbox" checked={allChecked} onChange={toggleAll} className="accent-[#d97736]" />
                        </th>
                        {cols.map((c) => {
                          const fk = fkMap[c.name];
                          return (
                            <th
                              key={c.name}
                              onClick={() => toggleSort(c.name)}
                              className="cursor-pointer select-none whitespace-nowrap border-b border-r border-[#e4e4e7] dark:border-[#262626] px-3 py-2 font-medium text-[#18181b] dark:text-[#ededed] hover:bg-white dark:bg-[#1f1f1f]"
                            >
                              <div className="flex items-center gap-1.5">
                                {c.pk > 0 && <KeyRound size={11} className="text-[#d97736]" />}
                                {fk && <Link2 size={11} className="text-[#d97736]" title={`References ${fk.table}.${fk.to}`} />}
                                <span>{c.name}</span>
                                <span className="text-[10.5px] font-normal text-[#71717a] dark:text-[#737373]">{shortType(c.type)}</span>
                                {sort.key === c.name && (sort.dir === 'asc' ? <ArrowUp size={10} className="text-[#d97736]" /> : <ArrowDown size={10} className="text-[#d97736]" />)}
                              </div>
                            </th>
                          );
                        })}
                      </tr>
                    </thead>
                    <tbody>
                      {loadingRows ? Array.from({ length: 10 }, (_, i) => (
                        <tr key={`sk${i}`} className="border-b border-[#f0f0f2] dark:border-[#202020]">
                          <td className="border-r border-[#e4e4e7] dark:border-[#222] px-2.5 py-2.5"><div className="mx-auto h-3.5 w-3.5 animate-pulse rounded bg-[#f4f4f5] dark:bg-[#222]" /></td>
                          {(cols.length ? cols : [{ name: 'a' }, { name: 'b' }, { name: 'c' }, { name: 'd' }]).map((c, j) => (
                            <td key={c.name} className="border-r border-[#e4e4e7] dark:border-[#222] px-3 py-2.5"><div className="h-3.5 animate-pulse rounded bg-[#f4f4f5] dark:bg-[#222]" style={{ width: `${40 + ((i * 7 + j * 13) % 50)}%` }} /></td>
                          ))}
                        </tr>
                      )) : rows.length === 0 ? (
                        <tr>
                          <td colSpan={cols.length + 1} className="py-12 text-center text-xs text-[#71717a] dark:text-[#737373]">
                            No records in <span className="font-semibold text-[#a1a1aa] dark:text-[#52525b] dark:text-[#a1a1aa]">{activeTable}</span>.
                          </td>
                        </tr>
                      ) : rows.map((r) => {
                        const rk = rowKey(r);
                        const isSel = checked.has(rk);
                        return (
                          <tr
                            key={rk}
                            onClick={() => { if (inspectable) setInspectRow(r); }}
                            className={`border-b border-[#f0f0f2] dark:border-[#202020] transition-colors ${inspectable ? 'cursor-pointer' : ''} ${isSel ? 'bg-[#d97736]/10' : 'hover:bg-[#f8f9fa] dark:hover:bg-[#1a1a1a]'}`}
                          >
                            <td className="border-r border-[#e4e4e7] dark:border-[#222] px-2.5 py-1.5 text-center" onClick={(e) => e.stopPropagation()}>
                              <input type="checkbox" checked={isSel} onChange={() => toggleOne(rk)} className="accent-[#d97736]" />
                            </td>
                            {cols.map((c) => {
                              const fk = fkMap[c.name];
                              const val = r[c.name];
                              return (
                                <td key={c.name} className="max-w-[280px] truncate border-r border-[#e4e4e7] dark:border-[#222] px-3 py-1.5 text-[#3f3f46] dark:text-[#d4d4d8]" title={val == null ? 'NULL' : String(val)}>
                                  <div className="flex items-center justify-between gap-2">
                                    <span className="truncate">{cellPreview(val)}</span>
                                    {fk && val != null && (
                                      <button
                                        onClick={(e) => { e.stopPropagation(); openTable(fk.table); }}
                                        title={`Open ${fk.table}`}
                                        className="grid h-5 w-5 flex-none place-items-center rounded border border-[#d4d4d8] dark:border-[#2e2e2e] bg-white dark:bg-[#1f1f1f] text-[#a1a1aa] dark:text-[#52525b] dark:text-[#a1a1aa] hover:border-[#d97736] hover:text-[#d97736]"
                                      >
                                        <ArrowRight size={10} />
                                      </button>
                                    )}
                                  </div>
                                </td>
                              );
                            })}
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                )}
              </div>
            )}

            {/* Footer: pagination + Data/Definition switch */}
            <footer className="flex h-10 flex-none items-center justify-between border-t border-[#e4e4e7] dark:border-[#262626] bg-[#f8f9fa] dark:bg-[#171717] px-3 text-xs text-[#71717a] dark:text-[#8f8f8f]">
              <div className="flex items-center gap-2">
                <button
                  disabled={page === 0}
                  onClick={() => setPage((p) => Math.max(0, p - 1))}
                  className="grid h-6 w-6 place-items-center rounded border border-[#d4d4d8] dark:border-[#2e2e2e] bg-white dark:bg-[#1f1f1f] text-[#3f3f46] dark:text-[#d4d4d8] hover:border-[#a1a1aa] dark:hover:border-[#404040] disabled:opacity-35"
                >
                  <ArrowLeft size={12} />
                </button>
                <span>Page <strong className="text-[#18181b] dark:text-[#ededed]">{page + 1}</strong> of {totalPages}</span>
                <button
                  disabled={page + 1 >= totalPages}
                  onClick={() => setPage((p) => p + 1)}
                  className="grid h-6 w-6 place-items-center rounded border border-[#d4d4d8] dark:border-[#2e2e2e] bg-white dark:bg-[#1f1f1f] text-[#3f3f46] dark:text-[#d4d4d8] hover:border-[#a1a1aa] dark:hover:border-[#404040] disabled:opacity-35"
                >
                  <ArrowRight size={12} />
                </button>
                <select
                  value={pageSize}
                  onChange={(e) => { setPage(0); setPageSize(Number(e.target.value)); }}
                  className="h-6 rounded border border-[#d4d4d8] dark:border-[#2e2e2e] bg-white dark:bg-[#1f1f1f] px-1.5 font-mono text-[11px] text-[#18181b] dark:text-[#ededed]"
                >
                  <option value={50}>50 rows</option>
                  <option value={100}>100 rows</option>
                  <option value={250}>250 rows</option>
                </select>
                <span className="font-mono text-[11px]">{n(rowsData.total)} records</span>
              </div>

              <div className="flex items-center rounded-md border border-[#d4d4d8] dark:border-[#2e2e2e] bg-white dark:bg-[#121212] p-0.5 text-[11px]">
                {['data', 'definition'].map((m) => (
                  <button
                    key={m}
                    onClick={() => setViewMode(m)}
                    className={`rounded px-2.5 py-0.5 font-medium capitalize transition ${viewMode === m ? 'bg-[#e4e4e7] dark:bg-[#262626] text-[#18181b] dark:text-white' : 'text-[#71717a] dark:text-[#737373] hover:text-[#3f3f46] dark:text-[#d4d4d8]'}`}
                  >
                    {m}
                  </button>
                ))}
              </div>
            </footer>
          </main>
        )}

        {/* Slide-over detail drawer for the clicked row (any table) */}
        {section === 'tables' && inspectRow && inspectable && (
          <RowInspector
            table={activeTable}
            row={inspectRow}
            columns={cols}
            onClose={() => setInspectRow(null)}
            onDelete={() => { setChecked(new Set([rowKey(inspectRow)])); setConfirmDelete(true); }}
            notify={notify}
          />
        )}
      </div>

      {/* Insert Row Modal */}
      <Modal open={insertOpen} onClose={() => setInsertOpen(false)} title={`Insert row into ${activeTable}`} size="md">
        <form onSubmit={handleInsert}>
          <ModalBody className="space-y-3">
            {cols.map((c) => (
              <label key={c.name} className="block space-y-1">
                <div className="flex items-center justify-between font-mono text-xs">
                  <span className="text-ink">{c.name} {c.notnull && !c.pk ? <span className="text-danger">*</span> : null}</span>
                  <span className="text-[10.5px] text-muted">{shortType(c.type)}{c.pk ? ' · PK' : ''}</span>
                </div>
                <input
                  value={insertValues[c.name] ?? ''}
                  onChange={(e) => setInsertValues((v) => ({ ...v, [c.name]: e.target.value }))}
                  placeholder={c.pk ? 'Auto (leave blank)' : c.default ?? 'NULL'}
                  className="h-9 w-full rounded-lg border border-line bg-surface px-3 font-mono text-xs text-ink focus:border-accent focus:outline-none"
                />
              </label>
            ))}
          </ModalBody>
          <ModalFooter>
            <Button variant="ghost" size="sm" onClick={() => setInsertOpen(false)}>Cancel</Button>
            <Button type="submit" size="sm" loading={inserting}>Save row</Button>
          </ModalFooter>
        </form>
      </Modal>

      {/* Delete Confirm Modal */}
      <Modal open={confirmDelete} onClose={() => !deleting && setConfirmDelete(false)} title={`Delete ${checked.size} row(s)?`} size="sm">
        <ModalBody>
          <p className="text-xs text-muted">
            Selected row(s) from <strong className="font-mono text-ink">{activeTable}</strong> will be deleted permanently (an automatic backup is taken first).
          </p>
        </ModalBody>
        <ModalFooter>
          <Button variant="ghost" size="sm" disabled={deleting} onClick={() => setConfirmDelete(false)}>Cancel</Button>
          <Button variant="danger" size="sm" loading={deleting} onClick={handleDeleteSelected}>Delete</Button>
        </ModalFooter>
      </Modal>
    </div>
  );
}