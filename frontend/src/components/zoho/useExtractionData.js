import { useCallback, useDeferredValue, useEffect, useMemo, useState } from 'react';

/** Fetch JSON from `url`, poll quietly in the background, expose reload(). */
export function useExtractionData(url, { interval = 10000, enabled = true } = {}) {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = useCallback(async (quiet = false) => {
    if (!quiet) setLoading(true);
    try {
      const res = await fetch(url, { cache: 'no-store' });
      if (!res.ok) throw new Error(`Failed to load data (${res.status})`);
      setData(await res.json());
      setError('');
    } catch (e) {
      setError(e.message || 'Could not load data.');
    } finally {
      setLoading(false);
    }
  }, [url]);

  useEffect(() => { load(); }, [load]);
  useEffect(() => {
    if (!enabled || !interval) return undefined;
    const id = setInterval(() => load(true), interval);
    return () => clearInterval(id);
  }, [enabled, interval, load]);

  return { data, loading, error, reload: load };
}

/**
 * One list-view brain for every extractions table: filter chips + search + sort + pagination.
 *   filterFns: { completed: (r) => boolean, ... }   ('all' is built in)
 *   sorts:     { newest: { label, fn }, ... }
 */
export function useListView(records, { searchKeys = [], filterFns = {}, sorts = {}, defaultSort, pageSize = 25 } = {}) {
  const [filter, setFilterRaw] = useState('all');
  const [search, setSearchRaw] = useState('');
  const [sort, setSortRaw] = useState(defaultSort || Object.keys(sorts)[0]);
  const [page, setPage] = useState(0);
  const dq = useDeferredValue(search);

  const all = useMemo(() => {
    const q = dq.trim().toLowerCase();
    const out = records.filter((r) => {
      if (filter !== 'all' && filterFns[filter] && !filterFns[filter](r)) return false;
      if (!q) return true;
      return searchKeys.some((k) => String(r[k] ?? '').toLowerCase().includes(q));
    });
    return sorts[sort] ? out.sort(sorts[sort].fn) : out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [records, filter, dq, sort]);

  const pages = Math.max(1, Math.ceil(all.length / pageSize));
  const cur = Math.min(page, pages - 1);
  const rows = all.slice(cur * pageSize, cur * pageSize + pageSize);

  return {
    filter, setFilter: (f) => { setFilterRaw(f); setPage(0); },
    search, setSearch: (s) => { setSearchRaw(s); setPage(0); },
    sort, setSort: (s) => { setSortRaw(s); setPage(0); }, sorts,
    all, rows, total: all.length, sourceTotal: records.length,
    page: cur, pages, setPage: (p) => setPage(Math.max(0, Math.min(pages - 1, p))),
    from: all.length ? cur * pageSize + 1 : 0,
    to: Math.min(all.length, (cur + 1) * pageSize),
  };
}