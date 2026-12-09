import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle, ArrowLeft, Check, Code2, Copy, Database, KeyRound, Link2, Loader2, Play, Plus,
  RefreshCw, Search, Shield, Table2, Trash2, Wrench,
} from 'lucide-react';
import { Button } from '../ui/kit';
import { focus, n } from './adminHelpers';
import { copyToClipboard } from '../../lib/clipboard';

const TYPES = ['INTEGER', 'TEXT', 'REAL', 'NUMERIC', 'BLOB', 'BOOLEAN', 'TIMESTAMP', 'DATE'];
const IDENT = /^[A-Za-z_][A-Za-z0-9_]*$/;
const q = (s) => (IDENT.test(s) ? s : `"${String(s).replace(/"/g, '""')}"`);
const newCol = (over = {}) => ({ key: Math.random().toString(36).slice(2), name: '', type: 'TEXT', pk: false, autoinc: false, notnull: false, unique: false, dflt: '', fkTable: '', fkCol: '', ...over });

const SNIPPETS = [
  { label: 'List tables', sql: "SELECT name, type FROM sqlite_master WHERE type IN ('table','view') ORDER BY name;" },
  { label: 'Chats per user', sql: 'SELECT u.username, count(e.id) AS chats, sum(e.total_tokens) AS tokens\nFROM users u LEFT JOIN extractions e ON e.user_id = u.id\nGROUP BY u.id ORDER BY chats DESC;' },
  { label: 'Create table', sql: 'CREATE TABLE IF NOT EXISTS my_table (\n  id INTEGER PRIMARY KEY AUTOINCREMENT,\n  name TEXT NOT NULL,\n  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP\n);' },
  { label: 'Add column', sql: 'ALTER TABLE my_table ADD COLUMN notes TEXT;' },
  { label: 'Create index', sql: 'CREATE INDEX IF NOT EXISTS idx_my_table_name ON my_table(name);' },
];

function buildCreateSql(table, cols, ifNotExists) {
  const valid = cols.filter((c) => c.name.trim());
  if (!table.trim() || !valid.length) return '';
  const pkCols = valid.filter((c) => c.pk);
  const singlePk = pkCols.length === 1;
  const lines = valid.map((c) => {
    const parts = [q(c.name.trim()), c.type];
    if (c.pk && singlePk) {
      parts.push('PRIMARY KEY');
      if (c.autoinc && c.type === 'INTEGER') parts.push('AUTOINCREMENT');
    }
    if (c.notnull && !(c.pk && singlePk)) parts.push('NOT NULL');
    if (c.unique && !c.pk) parts.push('UNIQUE');
    const d = c.dflt.trim();
    if (d) {
      const raw = /^(-?\d+(\.\d+)?|NULL|CURRENT_TIMESTAMP|CURRENT_DATE|CURRENT_TIME|TRUE|FALSE)$/i.test(d) || /^'.*'$/.test(d) || /^\(.*\)$/.test(d);
      parts.push(`DEFAULT ${raw ? d : `'${d.replace(/'/g, "''")}'`}`);
    }
    if (c.fkTable && c.fkCol) parts.push(`REFERENCES ${q(c.fkTable)}(${q(c.fkCol)})`);
    return '  ' + parts.join(' ');
  });
  if (pkCols.length > 1) lines.push(`  PRIMARY KEY (${pkCols.map((c) => q(c.name.trim())).join(', ')})`);
  return `CREATE TABLE ${ifNotExists ? 'IF NOT EXISTS ' : ''}${q(table.trim())} (\n${lines.join(',\n')}\n);`;
}

async function postSql(sql) {
  const res = await fetch('/api/admin/sql', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ sql }) });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.detail || `Server error (${res.status})`);
  return body;
}

const Pill = ({ children, tone = 'muted', title }) => {
  const tones = {
    muted: 'bg-sunk text-muted', accent: 'bg-accent/15 text-accent', ok: 'bg-ok/15 text-ok',
    warn: 'bg-marker/15 text-marker', danger: 'bg-danger/15 text-danger',
  };
  return <span title={title} className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 font-mono text-[10px] font-semibold ${tones[tone]}`}>{children}</span>;
};

/* ============ Schema view: columns, keys, indexes and CREATE statement for one table ============ */
function TableView({ t, onOpenTable, onQuery }) {
  const [copied, setCopied] = useState(false);
  if (!t) return <p className="p-8 text-center text-sm text-muted">Pick a table on the left to see its schema.</p>;
  const fkOf = (col) => t.foreign_keys.find((f) => f.from === col);
  return (
    <div className="space-y-5 p-5">
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="font-mono text-lg font-bold text-ink">{t.name}</h3>
        <Pill tone={t.type === 'view' ? 'warn' : 'accent'}>{t.type}</Pill>
        {t.core && <Pill tone="muted" title="Used by Loomi itself. DROP and destructive ALTER are blocked."><Shield size={10} />core</Pill>}
        <span className="text-xs text-muted">{t.row_count == null ? '—' : `${n(t.row_count)} rows`} · {t.columns.length} columns</span>
        <div className="ml-auto flex gap-2">
          <Button variant="outline" size="sm" icon={Play} onClick={() => onQuery(`SELECT * FROM ${q(t.name)} ORDER BY rowid DESC LIMIT 100;`, true)}>Browse rows</Button>
          <Button variant="outline" size="sm" icon={Code2} onClick={() => onQuery(`ALTER TABLE ${q(t.name)} ADD COLUMN new_column TEXT;`, false)}>Add column</Button>
        </div>
      </div>

      <div className="overflow-hidden rounded-xl border border-line/70 bg-surface/70">
        <table className="w-full text-left text-xs">
          <thead className="bg-sunk/60 text-[11px] text-muted">
            <tr><th className="px-3 py-2">#</th><th className="px-3 py-2">Column</th><th className="px-3 py-2">Type</th><th className="px-3 py-2">Constraints</th><th className="px-3 py-2">Default</th><th className="px-3 py-2">References</th></tr>
          </thead>
          <tbody>
            {t.columns.map((c) => {
              const fk = fkOf(c.name);
              return (
                <tr key={c.cid} className="border-t border-line/50">
                  <td className="px-3 py-2 font-mono text-muted">{c.cid}</td>
                  <td className="px-3 py-2 font-mono font-semibold text-ink">
                    <span className="inline-flex items-center gap-1.5">{c.pk ? <KeyRound size={12} className="text-marker" /> : null}{c.name}</span>
                  </td>
                  <td className="px-3 py-2 font-mono text-accent">{c.type || 'ANY'}</td>
                  <td className="px-3 py-2"><span className="flex flex-wrap gap-1">
                    {c.pk ? <Pill tone="warn">PK</Pill> : null}
                    {c.notnull ? <Pill>NOT NULL</Pill> : null}
                    {t.indexes.some((i) => i.unique && i.columns.length === 1 && i.columns[0] === c.name) ? <Pill tone="ok">UNIQUE</Pill> : null}
                  </span></td>
                  <td className="px-3 py-2 font-mono text-muted">{c.default ?? ''}</td>
                  <td className="px-3 py-2">
                    {fk && (
                      <button onClick={() => onOpenTable(fk.table)} className={`inline-flex items-center gap-1 font-mono text-accent hover:underline ${focus}`}>
                        <Link2 size={11} />{fk.table}.{fk.to}
                      </button>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {t.indexes.length > 0 && (
        <div>
          <p className="mb-2 text-xs font-semibold text-muted">Indexes</p>
          <div className="flex flex-wrap gap-2">
            {t.indexes.map((i) => (
              <span key={i.name} className="rounded-lg border border-line/60 bg-surface/70 px-2.5 py-1.5 font-mono text-[11px] text-ink">
                {i.unique && <span className="mr-1 text-ok">UNIQUE</span>}{i.name} <span className="text-muted">({i.columns.join(', ')})</span>
              </span>
            ))}
          </div>
        </div>
      )}

      {t.sql && (
        <div>
          <div className="mb-2 flex items-center justify-between">
            <p className="text-xs font-semibold text-muted">CREATE statement</p>
            <button onClick={async () => { await copyToClipboard(t.sql); setCopied(true); setTimeout(() => setCopied(false), 1200); }}
              className={`inline-flex items-center gap-1 text-xs text-muted hover:text-ink ${focus}`}>
              {copied ? <Check size={12} /> : <Copy size={12} />}{copied ? 'Copied' : 'Copy'}
            </button>
          </div>
          <pre className="overflow-x-auto rounded-xl border border-line/60 bg-[#1b1410] p-4 font-mono text-[12px] leading-relaxed text-[#f4efe6]">{t.sql}</pre>
        </div>
      )}
    </div>
  );
}

/* ============ Schema builder: form -> CREATE TABLE ============ */
function Builder({ tables, onRun, running }) {
  const [table, setTable] = useState('');
  const [ifNot, setIfNot] = useState(true);
  const [cols, setCols] = useState(() => [
    newCol({ name: 'id', type: 'INTEGER', pk: true, autoinc: true }),
    newCol({ name: 'name', type: 'TEXT', notnull: true }),
    newCol({ name: 'created_at', type: 'TIMESTAMP', dflt: 'CURRENT_TIMESTAMP' }),
  ]);
  const sql = useMemo(() => buildCreateSql(table, cols, ifNot), [table, cols, ifNot]);
  const set = (key, patch) => setCols((cs) => cs.map((c) => (c.key === key ? { ...c, ...patch } : c)));
  const nameErr = table && !IDENT.test(table) ? 'Use letters, numbers and _ only, starting with a letter.' : tables.some((t) => t.name.toLowerCase() === table.toLowerCase()) && !ifNot ? 'A table with this name already exists.' : '';
  const input = `h-8 rounded-lg border border-line bg-surface px-2 text-xs text-ink ${focus}`;

  return (
    <div className="space-y-4 p-5">
      <div className="flex flex-wrap items-end gap-3">
        <label className="flex flex-col gap-1">
          <span className="text-xs font-semibold text-muted">Table name</span>
          <input value={table} onChange={(e) => setTable(e.target.value)} placeholder="e.g. home_visits" className={`${input} w-64 font-mono`} />
        </label>
        <label className="flex items-center gap-2 pb-1.5 text-xs text-muted">
          <input type="checkbox" checked={ifNot} onChange={(e) => setIfNot(e.target.checked)} /> IF NOT EXISTS
        </label>
      </div>
      {nameErr && <p className="text-xs text-danger">{nameErr}</p>}

      <div className="overflow-x-auto rounded-xl border border-line/70 bg-surface/70">
        <table className="w-full text-left text-xs">
          <thead className="bg-sunk/60 text-[11px] text-muted">
            <tr>
              <th className="px-2 py-2">Column</th><th className="px-2 py-2">Type</th><th className="px-2 py-2 text-center">PK</th>
              <th className="px-2 py-2 text-center">Auto</th><th className="px-2 py-2 text-center">Not null</th><th className="px-2 py-2 text-center">Unique</th>
              <th className="px-2 py-2">Default</th><th className="px-2 py-2">References</th><th className="px-2 py-2" />
            </tr>
          </thead>
          <tbody>
            {cols.map((c) => {
              const fkCols = tables.find((t) => t.name === c.fkTable)?.columns || [];
              return (
                <tr key={c.key} className="border-t border-line/50">
                  <td className="px-2 py-1.5"><input value={c.name} onChange={(e) => set(c.key, { name: e.target.value })} placeholder="column_name" className={`${input} w-36 font-mono ${c.name && !IDENT.test(c.name) ? '!border-danger' : ''}`} /></td>
                  <td className="px-2 py-1.5">
                    <select value={c.type} onChange={(e) => set(c.key, { type: e.target.value })} className={`${input} font-mono`}>
                      {TYPES.map((t) => <option key={t}>{t}</option>)}
                    </select>
                  </td>
                  <td className="px-2 py-1.5 text-center"><input type="checkbox" checked={c.pk} onChange={(e) => set(c.key, { pk: e.target.checked })} /></td>
                  <td className="px-2 py-1.5 text-center"><input type="checkbox" disabled={!c.pk || c.type !== 'INTEGER'} checked={c.autoinc} onChange={(e) => set(c.key, { autoinc: e.target.checked })} /></td>
                  <td className="px-2 py-1.5 text-center"><input type="checkbox" checked={c.notnull} onChange={(e) => set(c.key, { notnull: e.target.checked })} /></td>
                  <td className="px-2 py-1.5 text-center"><input type="checkbox" checked={c.unique} onChange={(e) => set(c.key, { unique: e.target.checked })} /></td>
                  <td className="px-2 py-1.5"><input value={c.dflt} onChange={(e) => set(c.key, { dflt: e.target.value })} placeholder="—" className={`${input} w-32 font-mono`} /></td>
                  <td className="px-2 py-1.5">
                    <div className="flex gap-1">
                      <select value={c.fkTable} onChange={(e) => set(c.key, { fkTable: e.target.value, fkCol: '' })} className={`${input} w-28`}>
                        <option value="">—</option>
                        {tables.filter((t) => t.type === 'table').map((t) => <option key={t.name}>{t.name}</option>)}
                      </select>
                      {c.fkTable && (
                        <select value={c.fkCol} onChange={(e) => set(c.key, { fkCol: e.target.value })} className={`${input} w-24`}>
                          <option value="">column</option>
                          {fkCols.map((fc) => <option key={fc.name}>{fc.name}</option>)}
                        </select>
                      )}
                    </div>
                  </td>
                  <td className="px-2 py-1.5">
                    <button onClick={() => setCols((cs) => cs.filter((x) => x.key !== c.key))} aria-label="Remove column" className={`grid h-7 w-7 place-items-center rounded-lg text-muted hover:bg-danger/10 hover:text-danger ${focus}`}><Trash2 size={13} /></button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <Button variant="soft" size="sm" icon={Plus} onClick={() => setCols((cs) => [...cs, newCol()])}>Add column</Button>

      <div>
        <p className="mb-2 text-xs font-semibold text-muted">Generated SQL</p>
        <pre className="min-h-[60px] overflow-x-auto rounded-xl border border-line/60 bg-[#1b1410] p-4 font-mono text-[12px] leading-relaxed text-[#f4efe6]">{sql || '-- Enter a table name and at least one column'}</pre>
      </div>
      <div className="flex gap-2">
        <Button icon={Database} loading={running} disabled={!sql || !!nameErr || cols.some((c) => c.name && !IDENT.test(c.name))} onClick={() => onRun(sql, { thenOpen: table.trim() })}>Create table</Button>
        <Button variant="outline" icon={Code2} disabled={!sql} onClick={() => onRun(sql, { editOnly: true })}>Open in SQL editor</Button>
      </div>
    </div>
  );
}

/* ============ SQL console ============ */
function SqlConsole({ sql, setSql, onRun, running, result, error }) {
  const ref = useRef(null);
  useEffect(() => { ref.current?.focus(); }, []);
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3 p-5">
      <div className="flex flex-wrap gap-1.5">
        {SNIPPETS.map((s) => (
          <button key={s.label} onClick={() => setSql(s.sql)} className={`rounded-full border border-line bg-surface px-2.5 py-1 text-[11px] font-semibold text-muted hover:border-accent hover:text-ink ${focus}`}>{s.label}</button>
        ))}
      </div>
      <textarea
        ref={ref}
        value={sql}
        onChange={(e) => setSql(e.target.value)}
        onKeyDown={(e) => { if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') { e.preventDefault(); onRun(sql); } }}
        spellCheck={false}
        rows={8}
        placeholder="SELECT * FROM users;"
        className={`w-full resize-y rounded-xl border border-line bg-[#1b1410] p-4 font-mono text-[12.5px] leading-relaxed text-[#f4efe6] placeholder:text-[#f4efe6]/40 ${focus}`}
      />
      <div className="flex flex-wrap items-center gap-3">
        <Button icon={Play} loading={running} disabled={!sql.trim()} onClick={() => onRun(sql)}>Run</Button>
        <span className="text-[11px] text-muted">Ctrl/⌘ + Enter · one statement at a time · writes take an automatic backup first</span>
      </div>

      {error && (
        <div className="flex items-start gap-2 rounded-xl border border-danger/40 bg-danger/10 p-3 text-xs text-danger">
          <AlertTriangle size={14} className="mt-0.5 flex-none" /><span className="font-mono">{error}</span>
        </div>
      )}
      {result?.kind === 'write' && (
        <div className="rounded-xl border border-ok/40 bg-ok/10 p-3 text-xs text-ok">
          Done · {n(result.changes)} row(s) changed · {result.took_ms} ms{result.backup ? ` · backup: ${result.backup}` : ''}
        </div>
      )}
      {result?.kind === 'rows' && (
        <div className="min-h-0 flex-1 overflow-auto rounded-xl border border-line/70 bg-surface/70">
          <p className="sticky left-0 top-0 z-10 border-b border-line/60 bg-surface/95 px-3 py-1.5 text-[11px] text-muted">
            {n(result.rows.length)} row(s){result.truncated ? ' (first 500 shown)' : ''} · {result.took_ms} ms
          </p>
          <table className="w-full text-left text-xs">
            <thead className="sticky top-7 bg-sunk text-[11px] text-muted">
              <tr>{result.columns.map((c) => <th key={c} className="whitespace-nowrap px-3 py-2 font-mono">{c}</th>)}</tr>
            </thead>
            <tbody>
              {result.rows.map((r, i) => (
                <tr key={i} className="border-t border-line/40">
                  {r.map((v, j) => (
                    <td key={j} className="max-w-[320px] truncate px-3 py-1.5 font-mono text-ink" title={v == null ? 'NULL' : String(v)}>
                      {v == null ? <span className="text-muted/60">NULL</span> : String(v)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

/* ============ Page ============ */
export default function SchemaStudio({ onClose, notify }) {
  const [schema, setSchema] = useState(null);
  const [loadErr, setLoadErr] = useState('');
  const [selected, setSelected] = useState('');
  const [mode, setMode] = useState('view'); // view | builder | sql
  const [filter, setFilter] = useState('');
  const [sql, setSql] = useState('');
  const [running, setRunning] = useState(false);
  const [result, setResult] = useState(null);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setLoadErr('');
    try {
      const res = await fetch('/api/admin/schema');
      if (!res.ok) throw new Error(res.status === 403 ? 'Admins only.' : `Could not load schema (${res.status}).`);
      const body = await res.json();
      setSchema(body);
      setSelected((s) => s || body.tables.find((t) => t.type === 'table')?.name || '');
    } catch (e) { setLoadErr(e.message); }
  }, []);
  useEffect(() => { load(); }, [load]);

  const tables = schema?.tables || [];
  const shown = tables.filter((t) => t.name.toLowerCase().includes(filter.toLowerCase()));
  const current = tables.find((t) => t.name === selected);

  const run = useCallback(async (text, opts = {}) => {
    if (opts.editOnly) { setSql(text); setMode('sql'); setResult(null); setError(''); return; }
    setRunning(true); setError(''); setResult(null);
    try {
      const res = await postSql(text);
      setResult(res);
      if (res.kind === 'write') {
        notify?.(`SQL ran · ${res.changes} row(s) changed${res.backup ? ' · backup saved' : ''}`);
        await load();
        if (opts.thenOpen) { setSelected(opts.thenOpen); setMode('view'); }
      }
    } catch (e) {
      setError(e.message);
      if (mode !== 'sql') { setSql(text); setMode('sql'); }
    } finally { setRunning(false); }
  }, [load, notify, mode]);

  const openQuery = (text, autorun) => { setSql(text); setMode('sql'); setResult(null); setError(''); if (autorun) run(text); };

  const tabBtn = (id, label, Icon) => (
    <button onClick={() => setMode(id)} role="tab" aria-selected={mode === id}
      className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition ${focus} ${mode === id ? 'bg-surface text-ink shadow-sm ring-1 ring-accent/30' : 'text-muted hover:text-ink'}`}>
      <Icon size={13} className={mode === id ? 'text-accent' : ''} />{label}
    </button>
  );

  return (
    <section className="flex min-w-0 flex-1 flex-col">
      <div className="flex flex-none flex-wrap items-center gap-3 border-b border-white/45 px-4 py-3 dark:border-white/10 sm:px-6">
        <button onClick={onClose} aria-label="Back to tables" title="Back to tables" className={`grid h-9 w-9 place-items-center rounded-lg border border-line bg-surface text-muted hover:border-accent hover:text-ink ${focus}`}><ArrowLeft size={16} /></button>
        <div className="min-w-0">
          <h2 className="text-base font-bold tracking-tight text-ink">Schema</h2>
          <p className="text-xs text-muted">{schema ? `${tables.length} tables & views · ${schema.database}` : 'Loading…'}</p>
        </div>
        <div role="tablist" className="ml-2 flex gap-1 rounded-xl bg-sunk/70 p-1">
          {tabBtn('view', 'Schema view', Table2)}
          {tabBtn('builder', 'Schema builder', Wrench)}
          {tabBtn('sql', 'SQL editor', Code2)}
        </div>
        <button onClick={load} title="Reload schema" className={`ml-auto grid h-9 w-9 place-items-center rounded-lg border border-line bg-surface text-muted hover:text-ink ${focus}`}><RefreshCw size={14} /></button>
      </div>

      {loadErr ? (
        <p className="p-8 text-center text-sm text-danger">{loadErr}</p>
      ) : !schema ? (
        <div className="grid flex-1 place-items-center"><Loader2 className="animate-spin text-muted" /></div>
      ) : (
        <div className="flex min-h-0 flex-1">
          {mode === 'view' && (
            <div className="flex w-60 flex-none flex-col border-r border-line/50">
              <div className="relative p-2.5">
                <Search size={13} className="pointer-events-none absolute left-5 top-1/2 -translate-y-1/2 text-muted" />
                <input value={filter} onChange={(e) => setFilter(e.target.value)} placeholder="Filter tables" className={`h-8 w-full rounded-lg border border-line bg-surface pl-7 pr-2 text-xs ${focus}`} />
              </div>
              <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-3">
                {shown.map((t) => (
                  <button key={t.name} onClick={() => setSelected(t.name)}
                    className={`flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs transition ${focus} ${selected === t.name ? 'bg-surface font-semibold text-ink shadow-sm ring-1 ring-accent/30' : 'text-muted hover:bg-sunk/70 hover:text-ink'}`}>
                    <Table2 size={13} className={selected === t.name ? 'text-accent' : ''} />
                    <span className="min-w-0 flex-1 truncate font-mono">{t.name}</span>
                    {t.core && <Shield size={10} className="text-muted/70" />}
                    <span className="font-mono text-[10px] text-muted">{t.row_count ?? '—'}</span>
                  </button>
                ))}
              </div>
            </div>
          )}
          <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-y-auto">
            {mode === 'view' && <TableView t={current} onOpenTable={setSelected} onQuery={openQuery} />}
            {mode === 'builder' && <Builder tables={tables} onRun={run} running={running} />}
            {mode === 'sql' && <SqlConsole sql={sql} setSql={setSql} onRun={run} running={running} result={result} error={error} />}
          </div>
        </div>
      )}
    </section>
  );
}
