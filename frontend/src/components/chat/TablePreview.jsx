import { useMemo, useState } from 'react';
import { ChevronDown, ChevronUp, Copy, Download, Search } from 'lucide-react';
import { downloadBlob, focus, pillBtn, stripExt, toCsv } from './chatUtils';
import { parseTableData } from './tableParser';
import { copyToClipboard } from '../../lib/clipboard';

const isNumericCell = (v) => /^[₹$€£]?\s*[-+]?\d[\d,]*(\.\d+)?\s*%?$/.test(String(v).trim());
const toNumber = (v) => Number(String(v).replace(/[^\d.-]/g, '')) || 0;
const isBlank = (v) => !v || v === '—' || v === '-';

export default function TablePreview({ rawHtml, plainText, filename, notify }) {
  const { headers, rows } = useMemo(() => parseTableData(rawHtml, plainText), [rawHtml, plainText]);
  const [q, setQ] = useState('');
  const [sort, setSort] = useState(null);

  const numericCols = useMemo(
    () =>
      headers.map((_, c) => {
        const vals = rows.map((r) => r[c]).filter((v) => !isBlank(v));
        return vals.length > 0 && vals.filter(isNumericCell).length / vals.length >= 0.8;
      }),
    [headers, rows]
  );

  const shown = useMemo(() => {
    const needle = q.trim().toLowerCase();
    let out = needle ? rows.filter((r) => r.some((c) => String(c).toLowerCase().includes(needle))) : rows;
    if (sort) {
      const { col, dir } = sort;
      out = [...out].sort((a, b) => {
        const x = a[col] ?? '';
        const y = b[col] ?? '';
        if (isBlank(x) !== isBlank(y)) return isBlank(x) ? 1 : -1;
        const cmp = numericCols[col]
          ? toNumber(x) - toNumber(y)
          : String(x).localeCompare(String(y), undefined, { numeric: true, sensitivity: 'base' });
        return dir === 'asc' ? cmp : -cmp;
      });
    }
    return out;
  }, [rows, q, sort, numericCols]);

  const toggleSort = (c) =>
    setSort((s) => (!s || s.col !== c ? { col: c, dir: 'asc' } : s.dir === 'asc' ? { col: c, dir: 'desc' } : null));

  if (!rows.length) {
    return (
      <div className="px-4 py-12 text-center">
        <p className="text-sm font-medium text-ink">No table found in this text</p>
        <p className="mt-1 text-xs text-muted">Ask for “the line items as a table” in a follow-up, then check here again.</p>
      </div>
    );
  }

  const copyCsv = async () => {
    const ok = await copyToClipboard(toCsv(headers, shown));
    if (ok) notify?.('Copied as CSV');
    else notify?.('Could not copy. Check clipboard permission.', 'error');
  };

  return (
    <div className="flex h-full flex-col">
      <div className="flex flex-none flex-wrap items-center justify-between gap-2 border-b border-line/50 px-3 py-2">
        <label className="relative flex min-w-[10rem] flex-1 items-center sm:max-w-xs">
          <Search size={13} className="pointer-events-none absolute left-2.5 text-muted" />
          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Filter rows"
            aria-label="Filter rows"
            className={`h-8 w-full rounded-lg border border-line/70 bg-sunk/50 pl-8 pr-3 text-xs text-ink placeholder:text-muted/70 focus:border-accent focus:outline-none ${focus}`}
          />
        </label>
        <div className="flex items-center gap-1">
          <span className="mr-1 font-mono text-[11px] text-muted">
            {shown.length === rows.length ? `${rows.length} rows` : `${shown.length} of ${rows.length}`} · {headers.length} cols
          </span>
          <button onClick={copyCsv} className={pillBtn}><Copy size={12} /> CSV</button>
          <button
            onClick={() => downloadBlob(toCsv(headers, shown), `${stripExt(filename)}.csv`, 'text/csv;charset=utf-8')}
            className={pillBtn}>
            <Download size={12} /> Download
          </button>
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-auto">
        <table className="w-full border-separate border-spacing-0 text-left text-[12.5px] leading-snug">
          <thead>
            <tr>
              {headers.map((h, c) => {
                const on = sort?.col === c;
                return (
                  <th
                    key={c}
                    scope="col"
                    aria-sort={on ? (sort.dir === 'asc' ? 'ascending' : 'descending') : 'none'}
                    className={`sticky top-0 z-[1] whitespace-nowrap border-b border-line/70 bg-sunk px-3 py-2 font-semibold ${c > 0 ? 'border-l border-l-line/40' : ''}`}>
                    <button
                      type="button"
                      onClick={() => toggleSort(c)}
                      title="Sort"
                      className={`inline-flex items-center gap-1 !border-0 !bg-transparent !p-0 text-[11.5px] font-semibold transition-colors hover:text-ink ${on ? 'text-ink' : 'text-muted'} ${focus}`}>
                      {h}
                      {on ? (sort.dir === 'asc' ? <ChevronUp size={12} /> : <ChevronDown size={12} />) : <ChevronDown size={12} className="opacity-25" />}
                    </button>
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {shown.map((r, ri) => (
              <tr key={ri} className="hover:bg-accent/5">
                {r.map((cell, c) => (
                  <td
                    key={c}
                    className={`border-b border-line/50 px-3 py-2 align-top ${c > 0 ? 'border-l border-l-line/30' : ''} ${
                      numericCols[c]
                        ? 'whitespace-nowrap font-mono tabular-nums text-ink'
                        : String(cell).length <= 28
                          ? 'whitespace-nowrap text-ink/90'
                          : 'min-w-[14rem] break-words text-ink/90'
                    }`}>
                    {isBlank(cell) ? <span className="text-muted/50">—</span> : cell}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
