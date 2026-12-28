import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft, Ban, ChevronLeft, ChevronRight, Download, ExternalLink, Image as ImageIcon,
  Loader2, RefreshCw, Search, X,
} from 'lucide-react';

const STATUS_META = {
  approved: { label: 'In library', dot: 'bg-ok' },
  rejected: { label: 'Not used', dot: 'bg-danger' },
};
const KIND_LABELS = { person: 'Person', back: 'Background', chat: 'Chat' };

const focusRing =
  'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent';
const btn = `inline-flex h-9 items-center justify-center gap-1.5 rounded-lg border border-line bg-surface px-3 text-xs font-semibold text-ink hover:bg-sunk disabled:opacity-40 ${focusRing}`;
const dangerBtn = `${btn} !border-danger/40 !text-danger hover:!bg-danger/10`;

// Checkerboard so cut-out people and pale backgrounds keep visible edges.
const checker = {
  backgroundImage: 'repeating-conic-gradient(rgba(128,128,128,.12) 0 25%, transparent 0 50%)',
  backgroundSize: '18px 18px',
};

const normStatus = (s) => (s === 'rejected' ? 'rejected' : 'approved');
const statusOf = (p) => STATUS_META[normStatus(p.status)];
const kindOf = (p) => KIND_LABELS[p.kind] || p.kind;

function formatDate(ts, withTime) {
  const d = new Date(Number(ts) * 1000);
  if (!ts || Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString(undefined, {
    year: 'numeric', month: 'short', day: 'numeric',
    ...(withTime && { hour: '2-digit', minute: '2-digit' }),
  });
}

function Status({ picture }) {
  const s = statusOf(picture);
  return (
    <span className="inline-flex items-center gap-1.5 text-xs font-medium text-ink">
      <span className={`h-2 w-2 rounded-full ${s.dot}`} aria-hidden="true" />
      {s.label}
    </span>
  );
}

function Picture({ picture, className = '' }) {
  const [failed, setFailed] = useState(false);
  if (!picture.has_image || failed) {
    return <span className="text-xs text-muted">Image file unavailable</span>;
  }
  return (
    <img
      src={`/api/pictures/${picture.id}/image`}
      alt={`${kindOf(picture)} for ${picture.event || 'certificate'}`}
      loading="lazy"
      onError={() => setFailed(true)}
      className={`max-h-full max-w-full object-contain ${className}`}
    />
  );
}

// Native <dialog>: traps focus and handles Escape.
function Modal({ label, onClose, onKeyDown, className, children }) {
  const ref = useRef(null);
  useEffect(() => {
    const el = ref.current;
    const previous = document.activeElement;
    el.showModal();
    return () => {
      el.close();
      previous?.focus?.();
    };
  }, []);
  return (
    <dialog
      ref={ref}
      aria-label={label}
      onKeyDown={onKeyDown}
      onCancel={(e) => { e.preventDefault(); onClose(); }}
      onClose={(e) => { if (!e.currentTarget.open) onClose(); }}
      onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}
      className={`m-auto w-[calc(100%-2rem)] rounded-2xl border border-line bg-surface p-0 text-ink shadow-2xl backdrop:bg-black/60 ${className}`}>
      {children}
    </dialog>
  );
}

function Segmented({ label, value, onChange, options }) {
  return (
    <div role="group" aria-label={label} className="flex max-w-full gap-1 overflow-x-auto rounded-xl bg-sunk/70 p-1">
      {options.map(([id, text, count]) => (
        <button
          key={id}
          type="button"
          aria-pressed={value === id}
          onClick={() => onChange(id)}
          className={`whitespace-nowrap rounded-lg px-3 py-1.5 text-xs font-semibold ${focusRing} ${
            value === id ? 'bg-surface text-ink shadow-sm' : 'text-muted hover:text-ink'
          }`}>
          {text} <span className="ml-1 tabular-nums opacity-60">{count}</span>
        </button>
      ))}
    </div>
  );
}

export default function PicturesGalleryPage({ user, onBack, notify }) {
  const [pictures, setPictures] = useState(null);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [status, setStatus] = useState('all');
  const [kind, setKind] = useState('all');
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState('newest');
  const [openId, setOpenId] = useState(null);
  const [confirmPic, setConfirmPic] = useState(null);
  const [submitting, setSubmitting] = useState(false);
  const isAdmin = user?.role === 'admin';

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError('');
    try {
      const res = await fetch('/api/pictures', { credentials: 'include' });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.detail || `Failed to load pictures (${res.status})`);
      }
      const data = await res.json();
      setPictures(Array.isArray(data.pictures) ? data.pictures : []);
    } catch (err) {
      const message = err.message || 'Could not load pictures';
      setLoadError(message);
      notify?.(message, 'error');
    } finally {
      setLoading(false);
    }
  }, [notify]);

  useEffect(() => { load(); }, [load]);

  // Each filter's counts reflect the search and the other filter.
  const { filtered, statusCounts, kindCounts } = useMemo(() => {
    const q = query.trim().toLowerCase();
    const found = (pictures || []).filter((p) =>
      [p.event, p.who, ...(p.words || []), `#${p.id}`].join(' ').toLowerCase().includes(q));
    const byKind = found.filter((p) => kind === 'all' || p.kind === kind);
    const byStatus = found.filter((p) => status === 'all' || normStatus(p.status) === status);
    const count = (list, key, val) => (val === 'all' ? list.length : list.filter((p) => (key === 'status' ? normStatus(p[key]) : p[key]) === val).length);
    const dir = sort === 'newest' ? -1 : 1;
    return {
      filtered: byKind
        .filter((p) => status === 'all' || normStatus(p.status) === status)
        .sort((a, b) => dir * ((Number(a.made) || 0) - (Number(b.made) || 0))),
      statusCounts: (v) => count(byKind, 'status', v),
      kindCounts: (v) => count(byStatus, 'kind', v),
    };
  }, [pictures, query, status, kind, sort]);

  const open = pictures?.find((p) => p.id === openId);
  const index = filtered.findIndex((p) => p.id === openId);
  const step = (by) => {
    const next = filtered[index + by];
    if (next) setOpenId(next.id);
  };
  const hasFilters = query || status !== 'all' || kind !== 'all';
  const clearFilters = () => { setQuery(''); setStatus('all'); setKind('all'); };
  const closeConfirm = () => { if (!submitting) setConfirmPic(null); };

  const reject = async () => {
    const target = confirmPic;
    setSubmitting(true);
    try {
      const res = await fetch(`/api/pictures/${target.id}/reject`, { method: 'POST', credentials: 'include' });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.detail || `Request failed (${res.status})`);
      }
      // If the picture leaves the current view, move on to its neighbour.
      if (openId === target.id && status !== 'all' && status !== 'rejected') {
        setOpenId((filtered[index + 1] || filtered[index - 1])?.id ?? null);
      }
      setPictures((prev) => prev.map((p) => (p.id === target.id ? { ...p, status: 'rejected' } : p)));
      notify?.('Marked as Not used', 'success');
      setConfirmPic(null);
    } catch (err) {
      notify?.(err.message || 'Could not update picture', 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const empty = (title, text, action, onAction) => (
    <div className="mx-auto max-w-sm py-20 text-center">
      <ImageIcon size={32} className="mx-auto mb-3 text-muted/60" />
      <p className="text-sm font-semibold text-ink">{title}</p>
      <p className="mt-1 text-xs text-muted">{text}</p>
      {action && <button type="button" onClick={onAction} className={`${btn} mt-4`}>{action}</button>}
    </div>
  );

  return (
    <div className="flex h-full min-h-0 flex-1 flex-col overflow-hidden bg-surface">
      <header className="flex-none space-y-3 border-b border-line px-4 py-3 sm:px-8">
        <div className="flex items-center gap-3">
          
          <div className="min-w-0 flex-1">
            <h1 className="truncate font-display text-xl font-bold tracking-tight text-ink">Image Library</h1>
            <p className="truncate text-xs text-muted">Generated images from chat and volunteer certificates</p>
          </div>
          <button type="button" onClick={load} disabled={loading} className={btn}>
            <RefreshCw size={14} className={loading ? 'animate-spin' : ''} />
            <span className="hidden sm:inline">Refresh</span>
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Segmented
            label="Status" value={status} onChange={setStatus}
            options={[['all', 'All', statusCounts('all')],
              ...Object.entries(STATUS_META).map(([id, m]) => [id, m.label, statusCounts(id)])]}
          />
          <Segmented
            label="Kind" value={kind} onChange={setKind}
            options={[['all', 'All', kindCounts('all')], ['person', 'People', kindCounts('person')],
              ['back', 'Backgrounds', kindCounts('back')], ['chat', 'Chat', kindCounts('chat')]]}
          />
          <label className="relative min-w-[12rem] flex-1">
            <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-muted" />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              aria-label="Search pictures"
              placeholder="Search event, person or word"
              className={`h-9 w-full rounded-lg border border-line bg-surface pl-9 pr-3 text-xs text-ink ${focusRing}`}
            />
          </label>
          <select value={sort} onChange={(e) => setSort(e.target.value)} aria-label="Sort by date" className={btn}>
            <option value="newest">Newest first</option>
            <option value="oldest">Oldest first</option>
          </select>
        </div>
      </header>

      <main className="min-h-0 flex-1 overflow-y-auto px-4 py-5 sm:px-8">
        {pictures === null ? (
          loadError ? empty('Pictures didn’t load', loadError, 'Try again', load) : (
            <div role="status" aria-label="Loading pictures" className="grid grid-cols-[repeat(auto-fill,minmax(14rem,1fr))] gap-4">
              {Array.from({ length: 8 }, (_, i) => (
                <div key={i} className="aspect-[4/5] rounded-xl bg-sunk motion-safe:animate-pulse" />
              ))}
            </div>
          )
        ) : filtered.length === 0 ? (
          hasFilters
            ? empty('Nothing matches', 'Try another search or filter.', 'Clear filters', clearFilters)
            : empty('No pictures yet', 'Generated certificate pictures will appear here.')
        ) : (
          <ul className="grid grid-cols-[repeat(auto-fill,minmax(14rem,1fr))] gap-x-4 gap-y-6">
            {filtered.map((p) => (
              <li key={p.id} className="min-w-0">
                <button
                  type="button"
                  onClick={() => setOpenId(p.id)}
                  className={`block w-full rounded-xl text-left ${focusRing}`}>
                  <span
                    style={checker}
                    className="flex aspect-square items-center justify-center overflow-hidden rounded-xl border border-line bg-sunk/50 p-3 hover:border-accent">
                    <Picture picture={p} className={p.status === 'rejected' ? 'opacity-40 grayscale' : ''} />
                  </span>
                  <span className="mt-2 block truncate text-sm font-semibold text-ink">{p.event || 'Untitled event'}</span>
                  <span className="block truncate text-xs text-muted">{p.who || 'No name'}, {formatDate(p.made)}</span>
                  <span className="mt-1 flex items-center justify-between gap-2">
                    <Status picture={p} />
                    <span className="text-xs text-muted">{kindOf(p)}</span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </main>

      {open && (
        <Modal
          label={`${kindOf(open)} for ${open.event || 'certificate'}`}
          onClose={() => setOpenId(null)}
          onKeyDown={(e) => {
            if (e.key === 'ArrowLeft') step(-1);
            if (e.key === 'ArrowRight') step(1);
          }}
          className="max-h-[90vh] max-w-4xl overflow-y-auto">
          <div className="grid md:grid-cols-[3fr_2fr]">
            <div style={checker} className="flex h-[45vh] items-center justify-center bg-sunk/50 p-4 md:h-[70vh]">
              <Picture key={open.id} picture={open} />
            </div>
            <div className="flex flex-col gap-4 p-5">
              <div className="flex items-start justify-between gap-3">
                <h2 className="font-display text-lg font-bold">{open.event || 'Untitled event'}</h2>
                <button type="button" autoFocus aria-label="Close" onClick={() => setOpenId(null)} className={`${btn} w-9 flex-none !px-0`}>
                  <X size={16} />
                </button>
              </div>
              <Status picture={open} />
              <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-xs">
                <dt className="text-muted">Who</dt><dd>{open.who || '—'}</dd>
                <dt className="text-muted">Made</dt><dd>{formatDate(open.made, true)}</dd>
                <dt className="text-muted">Kind</dt><dd>{kindOf(open)}</dd>
                <dt className="text-muted">ID</dt><dd>#{open.id}</dd>
              </dl>
              {open.words?.length > 0 && (
                <ul aria-label="Words" className="flex flex-wrap gap-1.5">
                  {open.words.map((w, i) => (
                    <li key={i}>
                      <button
                        type="button"
                        title={`Show pictures matching ${w}`}
                        onClick={() => { setQuery(String(w)); setOpenId(null); }}
                        className={`rounded-md bg-sunk px-2 py-1 text-xs hover:text-accent ${focusRing}`}>
                        {w}
                      </button>
                    </li>
                  ))}
                </ul>
              )}
              <div className="mt-auto flex flex-wrap gap-2">
                {open.has_image && (
                  <a href={`/api/pictures/${open.id}/image`} download={`loomi-image-${open.id}.png`} className={btn}>
                    <Download size={13} /> Download
                  </a>
                )}
                {open.design_url && (
                  <a href={open.design_url} target="_blank" rel="noreferrer" className={btn}>
                    Open in Canva <ExternalLink size={13} />
                  </a>
                )}
                {isAdmin && open.status !== 'rejected' && (
                  <button type="button" onClick={() => setConfirmPic(open)} className={dangerBtn}>
                    <Ban size={13} /> Do not use again
                  </button>
                )}
              </div>
              <div className="flex items-center justify-between border-t border-line pt-3">
                <button type="button" onClick={() => step(-1)} disabled={index <= 0} className={btn}>
                  <ChevronLeft size={14} /> Previous
                </button>
                <span className="text-xs tabular-nums text-muted">
                  {index >= 0 && `${index + 1} of ${filtered.length}`}
                </span>
                <button type="button" onClick={() => step(1)} disabled={index < 0 || index >= filtered.length - 1} className={btn}>
                  Next <ChevronRight size={14} />
                </button>
              </div>
            </div>
          </div>
        </Modal>
      )}

      {confirmPic && (
        <Modal label="Mark picture as Not used" onClose={closeConfirm} className="max-w-md">
          <div className="p-5">
            <h2 className="font-display text-base font-bold">Stop using this picture?</h2>
            <p className="mt-2 text-sm text-muted">
              Picture #{confirmPic.id} for {confirmPic.event || 'this event'} will be marked Not used, and
              Loomi will never pick it again. No files or database rows are deleted.
            </p>
            <div className="mt-5 flex justify-end gap-2">
              <button type="button" autoFocus onClick={closeConfirm} disabled={submitting} className={btn}>Cancel</button>
              <button type="button" onClick={reject} disabled={submitting} className={dangerBtn}>
                {submitting && <Loader2 size={13} className="animate-spin" />}
                Do not use again
              </button>
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
}