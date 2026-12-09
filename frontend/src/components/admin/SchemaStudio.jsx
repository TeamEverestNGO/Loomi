import { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, ArrowLeft, Code2, Database, Plus, Trash2 } from 'lucide-react';
import { Button } from '../ui/kit';
import { focus } from './adminHelpers';

const TYPES = ['INTEGER', 'TEXT', 'REAL', 'NUMERIC', 'BLOB', 'BOOLEAN', 'TIMESTAMP', 'DATE'];
const IDENT = /^[A-Za-z_][A-Za-z0-9_]*$/;
const q = (s) => (IDENT.test(s) ? s : `"${String(s).replace(/"/g, '""')}"`);
const newCol = (over = {}) => ({ key: Math.random().toString(36).slice(2), name: '', type: 'TEXT', pk: false, autoinc: false, notnull: false, unique: false, dflt: '', fkTable: '', fkCol: '', ...over });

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
  const res = await fetch('/api/admin/sql', { method: 'POST', cache: 'no-store', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ sql }) });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.detail || `Server error (${res.status})`);
  return body;
}

/* New-table builder: form -> CREATE TABLE. The SQL editor lives in SqlEditor.jsx. */
export default function SchemaStudio({ tables = [], onClose, onCreated, onOpenSql, onQueryRun, notify }) {
  const [table, setTable] = useState('');
  const [ifNot, setIfNot] = useState(true);
  const [cols, setCols] = useState(() => [
    newCol({ name: 'id', type: 'INTEGER', pk: true, autoinc: true }),
    newCol({ name: 'name', type: 'TEXT', notnull: true }),
    newCol({ name: 'created_at', type: 'TIMESTAMP', dflt: 'CURRENT_TIMESTAMP' }),
  ]);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => { setError(''); }, [table, cols, ifNot]);

  const sql = useMemo(() => buildCreateSql(table, cols, ifNot), [table, cols, ifNot]);
  const set = (key, patch) => setCols((cs) => cs.map((c) => (c.key === key ? { ...c, ...patch } : c)));
  const nameErr = table && !IDENT.test(table) ? 'Use letters, numbers and _ only, starting with a letter.' : tables.some((t) => t.name.toLowerCase() === table.toLowerCase()) && !ifNot ? 'A table with this name already exists.' : '';
  const input = `h-8 rounded-lg border border-line bg-surface px-2 text-xs text-ink ${focus}`;

  const create = async () => {
    setRunning(true); setError('');
    try {
      const res = await postSql(sql);
      onQueryRun?.({ sql, took_ms: res.took_ms ?? 0, kind: res.kind, ok: true, at: Date.now(), count: res.changes });
      notify?.(`Created table ${table.trim()}${res.backup ? ' · backup saved' : ''}`);
      onCreated?.(table.trim());
    } catch (e) {
      setError(e.message);
      onQueryRun?.({ sql, took_ms: 0, ok: false, at: Date.now() });
    } finally { setRunning(false); }
  };

  return (
    <section className="flex min-w-0 flex-1 flex-col">
      <div className="flex flex-none items-center gap-3 border-b border-[#e4e4e7] dark:border-[#262626] bg-[#f8f9fa] dark:bg-[#171717] px-4 py-3">
        <button onClick={onClose} aria-label="Back to tables" title="Back to tables" className={`grid h-8 w-8 place-items-center rounded-lg border border-line bg-surface text-muted hover:border-accent hover:text-ink ${focus}`}><ArrowLeft size={15} /></button>
        <div>
          <h2 className="text-sm font-bold tracking-tight text-ink">New table</h2>
          <p className="text-xs text-muted">Define columns, then create it with one click.</p>
        </div>
      </div>

      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-5">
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
                    <td className="px-2 py-1.5"><select value={c.type} onChange={(e) => set(c.key, { type: e.target.value })} className={`${input} font-mono`}>{TYPES.map((t) => <option key={t}>{t}</option>)}</select></td>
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
                    <td className="px-2 py-1.5"><button onClick={() => setCols((cs) => cs.filter((x) => x.key !== c.key))} aria-label="Remove column" className={`grid h-7 w-7 place-items-center rounded-lg text-muted hover:bg-danger/10 hover:text-danger ${focus}`}><Trash2 size={13} /></button></td>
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
        {error && (
          <div className="flex items-start gap-2 rounded-xl border border-danger/40 bg-danger/10 p-3 text-xs text-danger"><AlertTriangle size={14} className="mt-0.5 flex-none" /><span className="font-mono">{error}</span></div>
        )}
        <div className="flex gap-2">
          <Button icon={Database} loading={running} disabled={!sql || !!nameErr || cols.some((c) => c.name && !IDENT.test(c.name))} onClick={create}>Create table</Button>
          <Button variant="outline" icon={Code2} disabled={!sql} onClick={() => onOpenSql?.(sql, `Create ${table.trim() || 'table'}`)}>Open in SQL editor</Button>
        </div>
      </div>
    </section>
  );
}