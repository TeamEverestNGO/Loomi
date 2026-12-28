import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle, BookOpen, Check, ChevronLeft, ChevronRight, ChevronUp, CircleDot, ClipboardList, Clock, HelpCircle, Image as ImageIcon, Loader2, LogOut,
  MessageSquare, Moon, MoreHorizontal, PanelLeft, Plug, Plus, RefreshCw, RotateCw, Search, Settings, ShieldCheck,
  SlidersHorizontal, Sparkles, Star, Sun, Trash2, X,
} from 'lucide-react';
import {
  JOB_LABEL, SB_CSS, dayGroup, focus, iconBtn, isApiRow, jobState, miniBtn, num, ownedBy,
  readStars, rowActive, rowBase, rowIdle, rowType, timeAgo,
} from './sidebarHelpers';
import { Logo, MenuItem, NavRow, RowMenu, SectionLabel, Skeleton } from './SidebarMenus';
import LoomiMark from '../brand/LoomiMark';
import SettingsModal from './SettingsModal';
import SunMoonThemeToggle, { applyDocumentTheme } from '../brand/SunMoonThemeToggle';
import AstronautLoader from '../brand/AstronautLoader';
import HangingKeychain3D from '../brand/HangingKeychain3D';
import { isModalOpen } from '../ui/Modal';

const HISTORY_LIMIT = 30;

function useDesktop() {
  const q = '(min-width: 1024px)';
  const [m, setM] = useState(() => typeof window !== 'undefined' && window.matchMedia(q).matches);
  useEffect(() => {
    const mq = window.matchMedia(q);
    const f = () => setM(mq.matches);
    mq.addEventListener('change', f);
    return () => mq.removeEventListener('change', f);
  }, []);
  return m;
}

/* Animated collapsible wrapper used by every list section. */
function Collapse({ closed, children }) {
  return (
    <div className="grid transition-[grid-template-rows] duration-200 ease-out motion-reduce:transition-none" style={{ gridTemplateRows: closed ? '0fr' : '1fr' }}>
      <div className="min-h-0 overflow-hidden" inert={closed ? '' : undefined}>
        <ul className="space-y-px pt-0.5">{children}</ul>
      </div>
    </div>
  );
}

function Kbd({ children }) {
  return (
    <kbd className="pointer-events-none flex h-5 min-w-[20px] items-center justify-center rounded border border-line/70 bg-surface px-1 font-sans text-[10.5px] font-medium text-muted">
      {children}
    </kbd>
  );
}

export default function Sidebar({
  models, user, jobs = [], activeJobId = null, onSelectJob, onRemove, onRetry, onClearAll, onClearDone,
  selectedExtractionId = null, onSelectExtraction, refreshKey = 0, open = true, onToggle, onHome,
  onOpenApiKeys, onOpenDatabase, onOpenSkills, onOpenDots, onOpenMcp, onOpenHomeVisits, onOpenPictures,
  isDatabaseActive = false, isApiKeysActive = false, isSkillsActive = false, isDotsActive = false, isMcpActive = false, isHomeVisitsActive = false, isPicturesActive = false,
  onOpenFairTest, onOpenShortcuts, onLogout, dark, onToggleTheme,
}) {
  const [history, setHistory] = useState(null);
  const [failed, setFailed] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [query, setQuery] = useState('');
  const [searchFocused, setSearchFocused] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [rowMenu, setRowMenu] = useState(null);
  const [confirmId, setConfirmId] = useState(null);
  const [deleting, setDeleting] = useState(null);
  const [deleteError, setDeleteError] = useState(null);
  const [scrolled, setScrolled] = useState(false);
  const menuRef = useRef(null);
  const triggerRef = useRef(null);
  const navRef = useRef(null);
  const searchRef = useRef(null);
  const pendingSearchFocus = useRef(false);
  const desktop = useDesktop();

  const userKey = user?.id ?? user?.username ?? 'anon';
  const starKey = `chandra.starred.v1.${userKey}`;
  const groupKey = `chandra.sbGroups.v1.${userKey}`;
  const toolsKey = `chandra.sbTools.v1.${userKey}`;
  const [starred, setStarred] = useState(() => readStars(starKey));
  const [collapsedGroups, setCollapsedGroups] = useState(() => {
    try { return JSON.parse(localStorage.getItem(groupKey) || '{}') || {}; } catch { return {}; }
  });
  const [toolsOpen, setToolsOpen] = useState(() => {
    try { return localStorage.getItem(toolsKey) !== '0'; } catch { return true; }
  });
  useEffect(() => setStarred(readStars(starKey)), [starKey]);
  useEffect(() => {
    try { setCollapsedGroups(JSON.parse(localStorage.getItem(groupKey) || '{}') || {}); } catch { setCollapsedGroups({}); }
  }, [groupKey]);
  useEffect(() => {
    try { setToolsOpen(localStorage.getItem(toolsKey) !== '0'); } catch { setToolsOpen(true); }
  }, [toolsKey]);

  const toggleGroup = (label) =>
    setCollapsedGroups((prev) => {
      const next = { ...prev, [label]: !prev[label] };
      try { localStorage.setItem(groupKey, JSON.stringify(next)); } catch {}
      return next;
    });
  const toggleTools = () =>
    setToolsOpen((o) => {
      const n = !o;
      try { localStorage.setItem(toolsKey, n ? '1' : '0'); } catch {}
      return n;
    });
  const toggleStar = (id) =>
    setStarred((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      try { localStorage.setItem(starKey, JSON.stringify([...next])); } catch {}
      return next;
    });

  const load = useCallback(async () => {
    setRefreshing(true);
    try {
      const res = await fetch(`/api/extractions?limit=${HISTORY_LIMIT}&source=chat`);
      if (!res.ok) throw new Error();
      const data = await res.json();
      setHistory(Array.isArray(data) ? data : []);
      setFailed(false);
    } catch {
      setHistory((h) => h ?? []);
      setFailed(true);
    }
    setRefreshing(false);
  }, []);

  useEffect(() => { load(); }, [load, refreshKey]);
  useEffect(() => {
    window.addEventListener('chandra:refresh-history', load);
    return () => window.removeEventListener('chandra:refresh-history', load);
  }, [load]);

  /* ---------- derived data ---------- */
  const mine = useMemo(() => (history || []).filter((r) => ownedBy(r, user)), [history, user]);
  const mineIds = useMemo(() => new Set(mine.map((r) => r.id)), [mine]);
  const needle = query.trim().toLowerCase();
  const rows = useMemo(
    () => (needle ? mine.filter((r) => String(r.filename || '').toLowerCase().includes(needle)) : mine),
    [mine, needle],
  );
  const jobRows = useMemo(() => {
    const unsavedOrLive = jobs.filter((j) => {
      const st = jobState(j);
      if (st === 'running' || st === 'idle' || st === 'error') return true;
      return !(j.extractionId && mineIds.has(j.extractionId));
    });
    return needle ? unsavedOrLive.filter((j) => String(j.file?.name || '').toLowerCase().includes(needle)) : unsavedOrLive;
  }, [jobs, mineIds, needle]);
  const runningCount = useMemo(() => jobRows.filter((j) => jobState(j) === 'running').length, [jobRows]);
  const errorCount = useMemo(() => jobRows.filter((j) => jobState(j) === 'error').length, [jobRows]);

  const starredRows = useMemo(() => rows.filter((r) => starred.has(r.id)), [rows, starred]);
  const groups = useMemo(() => {
    const out = [];
    rows.forEach((r) => {
      if (starred.has(r.id)) return;
      const g = dayGroup(r.created_at);
      const last = out[out.length - 1];
      if (last && last.label === g) last.items.push(r);
      else out.push({ label: g, items: [r] });
    });
    return out;
  }, [rows, starred]);
  const ordered = useMemo(() => [...starredRows, ...groups.flatMap((g) => g.items)], [starredRows, groups]);

  /* ---------- account menu ---------- */
  const closeAndRefocus = useCallback(() => {
    setMenuOpen(false);
    triggerRef.current?.focus();
  }, []);

  useEffect(() => {
    if (!menuOpen) return;
    menuRef.current?.querySelector('[role="menuitem"]')?.focus();
    const onDown = (e) => { if (!menuRef.current?.contains(e.target)) setMenuOpen(false); };
    const onKey = (e) => { if (e.key === 'Escape') { e.stopPropagation(); closeAndRefocus(); } };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey, true);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey, true);
    };
  }, [menuOpen, closeAndRefocus]);

  const onMenuKey = (e) => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    e.preventDefault();
    const items = Array.from(menuRef.current?.querySelectorAll('[role="menuitem"]') || []);
    const i = items.indexOf(document.activeElement);
    items[(i + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length]?.focus();
  };

  /* ---------- mobile drawer ---------- */
  const drawerOpen = !desktop && open;
  useEffect(() => {
    if (!drawerOpen) return;
    const onKey = (e) => { if (e.key === 'Escape' && !isModalOpen() && !menuOpen && !rowMenu && !confirmId) onToggle?.(); };
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    window.addEventListener('keydown', onKey);
    return () => { document.body.style.overflow = prev; window.removeEventListener('keydown', onKey); };
  }, [drawerOpen, menuOpen, rowMenu, confirmId, onToggle]);

  /* ---------- keyboard: "/" focuses search, j/k/arrows move through chats ---------- */
  const isTyping = (t) => t?.tagName === 'TEXTAREA' || t?.tagName === 'INPUT' || t?.isContentEditable;

  useEffect(() => {
    const onKey = (e) => {
      if (isModalOpen()) return;
      if (e.key !== '/' || e.metaKey || e.ctrlKey || e.altKey || isTyping(e.target)) return;
      e.preventDefault();
      if (!open) { pendingSearchFocus.current = true; onToggle?.(); }
      else searchRef.current?.focus();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onToggle]);

  useEffect(() => {
    if (open && pendingSearchFocus.current) {
      pendingSearchFocus.current = false;
      requestAnimationFrame(() => searchRef.current?.focus());
    }
  }, [open, desktop]);

  useEffect(() => {
    if (selectedExtractionId == null) return;
    const onKey = (e) => {
      if (isModalOpen()) return;
      if (isTyping(e.target) || e.metaKey || e.ctrlKey) return;
      if (menuOpen || rowMenu || confirmId) return;
      if (e.key === 'Escape') onSelectExtraction?.(null);
      else if (['j', 'k', 'ArrowDown', 'ArrowUp'].includes(e.key)) {
        e.preventDefault();
        const i = ordered.findIndex((r) => r.id === selectedExtractionId);
        const next = ordered[i + (e.key === 'j' || e.key === 'ArrowDown' ? 1 : -1)];
        if (next) onSelectExtraction?.(next.id);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [selectedExtractionId, ordered, onSelectExtraction, menuOpen, rowMenu, confirmId]);

  useEffect(() => {
    if (selectedExtractionId == null) return;
    navRef.current?.querySelector(`[data-row="${CSS.escape(String(selectedExtractionId))}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [selectedExtractionId]);

  useEffect(() => {
    if (!confirmId) return undefined;
    const onKey = (e) => { if (e.key === 'Escape') { e.stopPropagation(); setConfirmId(null); setDeleteError(null); } };
    document.addEventListener('keydown', onKey, true);
    return () => document.removeEventListener('keydown', onKey, true);
  }, [confirmId]);

  /* ---------- status + helpers ---------- */
  const chandra = (models || []).find((m) => m.id === 'chandra');
  const status = chandra == null ? 'checking' : chandra.online ? 'online' : 'offline';
  const dot = status === 'online'
    ? 'bg-ok shadow-[0_0_6px_rgb(var(--ok)/0.7)]'
    : status === 'offline' ? 'bg-danger animate-pulse' : 'bg-muted animate-pulse';
  const statusText = status === 'online' ? 'Online' : status === 'offline' ? 'Offline' : 'Checking…';
  const isAdmin = user?.role === 'admin';
  const initials = (user?.username || 'TE').slice(0, 2).toUpperCase();
  const closeMenu = (fn) => () => { setMenuOpen(false); fn?.(); };
  const afterMobile = (fn) => (...a) => {
    fn?.(...a);
    if (!desktop && open) onToggle?.();
  };

  const deleteExtraction = async (item) => {
    setDeleting(item.id);
    setDeleteError(null);
    try {
      const res = await fetch(`/api/extractions/${item.id}`, { method: 'DELETE' });
      if (!res.ok) throw new Error();
      setHistory((prev) => (prev || []).filter((r) => r.id !== item.id));
      if (starred.has(item.id)) toggleStar(item.id);
      const activeExtId = selectedExtractionId ?? jobs.find((j) => j.id === activeJobId)?.extractionId;
      if (item.id === activeExtId) onSelectExtraction?.(null);
      setConfirmId(null);
    } catch {
      setDeleteError(item.id);
    }
    setDeleting(null);
  };

  const openSearch = () => {
    if (!open) { pendingSearchFocus.current = true; onToggle?.(); }
    else searchRef.current?.focus();
  };

  const homeActive = selectedExtractionId == null && activeJobId == null && !isApiKeysActive && !isDatabaseActive && !isSkillsActive && !isDotsActive && !isMcpActive;
  const customizeActive = isDotsActive || isSkillsActive || isMcpActive;
  const customizeOpen = toolsOpen || customizeActive; // stays open while a child is active
  const hasDone = jobs.some((j) => ['done', 'scored'].includes(jobState(j)));
  const rowMenuItem = rowMenu ? mine.find((r) => r.id === rowMenu.id) : null;
  const atLimit = (history?.length || 0) >= HISTORY_LIMIT && !needle;

  /* ---------- rows ---------- */
  const historyRow = (h) => {
    const active = h.id === selectedExtractionId;
    const t = rowType(h);
    const TypeIcon = t.icon;
    const api = isApiRow(h);
    const isStarred = starred.has(h.id);

    if (confirmId === h.id) {
      const busy = deleting === h.id;
      return (
        <li key={h.id} className="sb-pop">
          <div role="alertdialog" aria-label={`Delete ${h.filename}?`} className="flex min-h-[34px] items-center gap-1 rounded-lg bg-danger/10 py-0.5 pl-2.5 pr-1">
            <span className="min-w-0 flex-1 truncate text-[12.5px] font-medium text-danger">
              {deleteError === h.id ? 'Delete failed. Try again?' : 'Delete this chat?'}
            </span>
            <button
              onClick={() => deleteExtraction(h)}
              disabled={busy}
              className={`inline-flex h-6 items-center gap-1 rounded-md bg-danger px-2 text-[11px] font-semibold text-white hover:opacity-90 disabled:opacity-60 ${focus}`}>
              {busy ? <Loader2 size={11} className="animate-spin" /> : <Trash2 size={11} />} Delete
            </button>
            <button autoFocus onClick={() => { setConfirmId(null); setDeleteError(null); }} aria-label="Cancel" className={miniBtn}>
              <X size={12} />
            </button>
          </div>
        </li>
      );
    }

    return (
      <li key={h.id} className="sb-row relative" data-menu={rowMenu?.id === h.id || undefined}>
        <button
          data-row={h.id}
          onClick={afterMobile(() => onSelectExtraction?.(h.id))}
          aria-current={active ? 'true' : undefined}
          title={`${h.filename}\n${t.label} · ${num(h.total_tokens)} tok · ${timeAgo(h.created_at)}`}
          className={`${rowBase} relative pl-2.5 pr-8 ${active ? rowActive : rowIdle}`}>
          {active && <span aria-hidden className="absolute bottom-1.5 left-0 top-1.5 w-[3px] rounded-r-full bg-accent" />}
          <span className="grid h-4 w-4 flex-none place-items-center">
            <TypeIcon size={14} className={`${active ? 'text-ink' : t.tone} opacity-80`} />
          </span>
          <span className="sb-fade min-w-0 flex-1">{h.filename}</span>
          {isStarred && <Star size={11} aria-label="Starred" className="flex-none fill-accent/80 text-accent/80" />}
          {api && (
            <span className="flex-none rounded border border-accent/35 bg-accent/12 px-1 py-[1px] font-mono text-[9px] font-semibold uppercase tracking-wide text-accent">
              API
            </span>
          )}
        </button>
        <div className="sb-actions absolute right-1 top-1/2 -translate-y-1/2">
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              const anchor = e.currentTarget;
              setRowMenu((m) => (m?.id === h.id ? null : { id: h.id, anchor }));
            }}
            aria-label={`Options for ${h.filename}`}
            aria-haspopup="menu"
            aria-expanded={rowMenu?.id === h.id}
            className={miniBtn}>
            <MoreHorizontal size={14} />
          </button>
        </div>
      </li>
    );
  };

  const section = (key, label, items, opts = {}) => {
    const isClosed = !!collapsedGroups[key] && !needle;
    return (
      <div key={key} className="mb-1.5">
        <SectionLabel collapsed={isClosed} onToggle={() => toggleGroup(key)} count={items.length} right={opts.right}>
          {label}
        </SectionLabel>
        <Collapse closed={isClosed}>{items.map(historyRow)}</Collapse>
      </div>
    );
  };

  const renderPanel = (expanded) => (
    <div className="flex h-full flex-col bg-transparent">
      {/* ---------- header ---------- */}
      <div className={`flex h-12 flex-none items-center ${expanded ? 'justify-between pl-3 pr-2' : 'justify-center'}`}>
        {expanded ? (
          <>
            <button onClick={afterMobile(onHome)} aria-label="Go to home" className={`flex min-w-0 items-center gap-2 rounded-lg py-1 pr-2 ${focus}`}>
              <Logo />
              <span className="truncate font-display text-[15px] font-semibold tracking-tight text-ink">Loomi</span>
            </button>
            <div className="flex items-center gap-1.5">
              <SunMoonThemeToggle
                theme={dark ? 'dark' : 'light'}
                onThemeChange={(next) => {
                  if ((next === 'dark') !== !!dark) onToggleTheme?.();
                }}
                size={30}
                title={dark ? 'Switch to light theme' : 'Switch to dark theme'}
              />
              {!desktop && (
                <button onClick={onToggle} aria-label="Close sidebar" title="Close sidebar" className={iconBtn}>
                  <X size={16} />
                </button>
              )}
            </div>
          </>
        ) : (
          <button onClick={onToggle} aria-label="Expand sidebar" data-tip="Expand sidebar (B)" className={`sb-tip relative grid h-8 w-8 place-items-center rounded-xl transition hover:bg-sunk/60`}>
            <LoomiMark size={20} />
          </button>
        )}
      </div>

      {/* ---------- primary actions ---------- */}
      <div className={`flex flex-none flex-col gap-1.5 pb-2 ${expanded ? 'px-2.5' : 'items-center'}`}>
        <button
          onClick={afterMobile(onHome)}
          data-tip={expanded ? undefined : 'New chat'}
          aria-label="New chat"
          aria-current={homeActive ? 'page' : undefined}
          className={`sb-tip group relative flex items-center justify-center gap-2 rounded-xl bg-accent text-[13px] font-semibold text-accent-ink shadow-sm transition-all hover:brightness-110 active:scale-[0.98] motion-reduce:transition-none ${focus} ${
            expanded ? 'h-9 w-full' : 'h-9 w-9'
          }`}>
          <Plus size={16} strokeWidth={2.6} className="transition-transform duration-200 group-hover:rotate-90 motion-reduce:transition-none" />
          {expanded && <span>New chat</span>}
        </button>

        {expanded ? (
          <div className="relative">
            <Search size={14} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-muted" />
            <input
              ref={searchRef}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onFocus={() => setSearchFocused(true)}
              onBlur={() => setSearchFocused(false)}
              onKeyDown={(e) => {
                if (e.key === 'Escape') { e.stopPropagation(); setQuery(''); e.currentTarget.blur(); }
                else if (e.key === 'ArrowDown' && ordered[0]) {
                  e.preventDefault();
                  navRef.current?.querySelector('[data-row]')?.focus();
                }
              }}
              placeholder="Search chats"
              aria-label="Search chats"
              aria-keyshortcuts="/"
              className="h-8 w-full rounded-lg border border-line/70 bg-surface/70 pl-8 pr-8 text-[13px] text-ink transition-colors placeholder:text-muted/70 hover:bg-surface focus:border-accent/60 focus:bg-surface focus:outline-none focus:ring-2 focus:ring-accent/20"
            />
            <div className="absolute right-1.5 top-1/2 -translate-y-1/2">
              {query ? (
                <button onMouseDown={(e) => e.preventDefault()} onClick={() => { setQuery(''); searchRef.current?.focus(); }} aria-label="Clear search" className={miniBtn}>
                  <X size={12} />
                </button>
              ) : !searchFocused ? (
                <Kbd>/</Kbd>
              ) : null}
            </div>
          </div>
        ) : (
          <NavRow icon={Search} label="Search" expanded={false} onClick={openSearch} />
        )}
      </div>

      {/* ---------- tools ---------- */}
      <div className={`flex flex-none flex-col gap-0.5 pb-2 ${expanded ? 'px-2' : 'items-center'}`}>
        {expanded ? (
          <>
            <p className="px-2.5 pb-0.5 pt-1 text-[11px] font-medium text-muted">Workspace</p>

            {/* Parent row */}
            <button
              onClick={toggleTools}
              aria-expanded={customizeOpen}
              aria-controls="sb-customize"
              className={`${rowBase} relative gap-2 pl-2.5 pr-2 ${customizeActive && !customizeOpen ? rowActive : rowIdle} ${focus}`}>
              <span className="grid h-4 w-4 flex-none place-items-center">
                <SlidersHorizontal size={14} className="opacity-80" />
              </span>
              <span className="min-w-0 flex-1 truncate text-left">Customize</span>
              <ChevronRight
                size={14}
                className={`flex-none text-muted transition-transform duration-200 motion-reduce:transition-none ${customizeOpen ? 'rotate-90' : ''}`}
              />
            </button>

            {/* Nested children */}
            <div
              id="sb-customize"
              className="grid transition-[grid-template-rows] duration-200 ease-out motion-reduce:transition-none"
              style={{ gridTemplateRows: customizeOpen ? '1fr' : '0fr' }}>
              <div className="min-h-0 overflow-hidden" inert={customizeOpen ? undefined : ''}>
                <div className="ml-[18px] flex flex-col gap-0.5 border-l border-line/60 pl-1.5 pt-0.5">
                  <NavRow icon={Sparkles} label="Skilled models" iconTone="text-violet" expanded active={isSkillsActive} onClick={afterMobile(onOpenSkills)} />
                  <NavRow icon={Plug} label="MCP connectors" iconTone="text-accent" expanded active={isMcpActive} onClick={afterMobile(onOpenMcp)} />
                  <NavRow icon={CircleDot} label="AI Dots" iconTone="text-accent" expanded active={isDotsActive} onClick={afterMobile(onOpenDots)} />
                </div>
              </div>
            </div>
            <NavRow icon={ClipboardList} label="Zoho Extractions" iconTone="text-ok" expanded active={isHomeVisitsActive} onClick={afterMobile(onOpenHomeVisits)} />
            <NavRow icon={ImageIcon} label="Image Library" iconTone="text-accent" expanded active={isPicturesActive} onClick={afterMobile(onOpenPictures)} />
          </>
        ) : (
          /* Collapsed rail: keep icons only, no nesting */
          <>
            <NavRow icon={Sparkles} label="Skilled models" iconTone="text-violet" expanded={false} active={isSkillsActive} onClick={afterMobile(onOpenSkills)} />
            <NavRow icon={Plug} label="MCP connectors" iconTone="text-accent" expanded={false} active={isMcpActive} onClick={afterMobile(onOpenMcp)} />
            <NavRow icon={CircleDot} label="AI Dots" iconTone="text-accent" expanded={false} active={isDotsActive} onClick={afterMobile(onOpenDots)} />
            <NavRow icon={ClipboardList} label="Zoho Extractions" iconTone="text-ok" expanded={false} active={isHomeVisitsActive} onClick={afterMobile(onOpenHomeVisits)} />
            <NavRow icon={ImageIcon} label="Image Library" iconTone="text-accent" expanded={false} active={isPicturesActive} onClick={afterMobile(onOpenPictures)} />
          </>
        )}
      </div>

      {/* ---------- history ---------- */}
      {expanded ? (
        <div className="relative min-h-0 flex-1">
          <div aria-hidden className={`pointer-events-none absolute inset-x-0 top-0 z-10 h-px bg-line/60 transition-opacity ${scrolled ? 'opacity-100' : 'opacity-0'}`} />
          <nav
            ref={navRef}
            aria-label="History"
            onScroll={(e) => setScrolled(e.currentTarget.scrollTop > 2)}
            className="h-full overflow-y-auto border-t border-line/45 px-2 pb-4 pt-2 [scrollbar-width:thin]">
            {jobRows.length > 0 && (() => {
              const isClosed = !!collapsedGroups.__session && !needle;
              return (
                <div className="mb-2">
                  <SectionLabel
                    collapsed={isClosed}
                    onToggle={() => toggleGroup('__session')}
                    count={jobRows.length}
                    right={
                      <div className="flex flex-none items-center gap-2 whitespace-nowrap text-[11px] font-medium">
                        {runningCount > 0 && (
                          <span className="inline-flex items-center gap-1 whitespace-nowrap text-accent" role="status">
                            <Loader2 size={11} className="animate-spin" /> {runningCount} running
                          </span>
                        )}
                        {runningCount === 0 && errorCount > 0 && (
                          <span className="inline-flex items-center gap-1 whitespace-nowrap text-danger"><AlertTriangle size={11} /> {errorCount} failed</span>
                        )}
                        {runningCount === 0 && onClearDone && hasDone && (
                          <button onClick={onClearDone} className={`whitespace-nowrap rounded text-muted hover:text-ink ${focus}`}>Clear done</button>
                        )}
                        {onClearAll && (
                          <button onClick={onClearAll} className={`whitespace-nowrap rounded text-muted hover:text-danger ${focus}`}>
                            {runningCount > 0 ? 'Clear' : 'Clear all'}
                          </button>
                        )}
                      </div>
                    }>
                    This session
                  </SectionLabel>
                  <Collapse closed={isClosed}>
                    {jobRows.map((j) => {
                      const active = j.id === activeJobId;
                      const st = jobState(j);
                      const name = j.file?.name || (j.isTextChat ? 'Chat' : 'Extraction');
                      return (
                        <li key={j.id} className="sb-row relative">
                          <button
                            onClick={afterMobile(() => onSelectJob?.(j.id))}
                            aria-current={active ? 'true' : undefined}
                            title={`${name}\n${JOB_LABEL[st]}`}
                            className={`${rowBase} relative pl-2.5 ${st === 'error' ? 'pr-14' : 'pr-8'} ${active ? rowActive : rowIdle}`}>
                            {active && <span aria-hidden className="absolute bottom-1.5 left-0 top-1.5 w-[3px] rounded-r-full bg-accent" />}
                            <span className="grid h-4 w-4 flex-none place-items-center">
                              {st === 'running' ? <Loader2 size={14} className="animate-spin text-accent" />
                                : st === 'error' ? <AlertTriangle size={14} className="text-danger" />
                                : st === 'idle' ? <Clock size={14} className="text-muted" />
                                : <Check size={14} className="text-ok" />}
                            </span>
                            <span className={`sb-fade min-w-0 flex-1 ${st === 'error' ? 'text-danger' : ''}`}>{name}</span>
                          </button>
                          <span className={`absolute right-1 top-1/2 flex -translate-y-1/2 items-center gap-0.5 ${st === 'error' ? '' : 'sb-actions'}`}>
                            {st === 'error' && onRetry && (
                              <button onClick={() => onRetry(j.id)} aria-label={`Retry ${name}`} title="Retry" className={miniBtn}><RotateCw size={12} /></button>
                            )}
                            {onRemove && (
                              <button onClick={() => onRemove(j.id)} aria-label={`Remove ${name}`} title="Remove from this session" className={miniBtn}><X size={13} /></button>
                            )}
                          </span>
                        </li>
                      );
                    })}
                  </Collapse>
                </div>
              );
            })()}

            {history === null || refreshing ? (
              <div className="flex items-center justify-center px-2 py-6" aria-label="Loading history">
                <AstronautLoader size="sm" sublabel={refreshing ? 'Refreshing history…' : 'Loading chats…'} className="animate-fadeIn" />
              </div>
            ) : failed && mine.length === 0 ? (
              <div role="alert" className="mx-1 mt-2 rounded-xl border border-danger/25 bg-danger/5 p-3">
                <p className="flex items-center gap-1.5 text-xs font-semibold text-danger"><AlertTriangle size={13} /> Couldn’t load your chats</p>
                <p className="mt-1 text-[11px] text-danger/80">Check your connection, then try again.</p>
                <button onClick={load} className={`mt-2 inline-flex items-center gap-1 rounded-md bg-danger px-2.5 py-1 text-[11px] font-semibold text-white hover:opacity-90 ${focus}`}>
                  <RefreshCw size={11} className={refreshing ? 'animate-spin' : ''} /> Try again
                </button>
              </div>
            ) : mine.length === 0 ? (
              jobRows.length === 0 && (
                <div className="mx-1 mt-3 flex flex-col items-center rounded-xl border border-dashed border-line/70 px-3 pb-5 pt-1 text-center">
                  <HangingKeychain3D letter="L" cameraZ={5.6} className="h-36 w-full" />
                  <p className="mt-1 text-[13px] font-medium text-ink">No chats yet</p>
                  <p className="mt-0.5 text-xs leading-relaxed text-muted">Start a new chat or drop in a file. Your extractions and transcripts will appear here.</p>
                  <button onClick={afterMobile(onHome)} className={`mt-3 inline-flex items-center gap-1 rounded-lg bg-accent/12 px-2.5 py-1 text-xs font-semibold text-accent hover:bg-accent/20 ${focus}`}>
                    <Plus size={12} strokeWidth={2.6} /> New chat
                  </button>
                </div>
              )
            ) : rows.length === 0 ? (
              <div className="px-2.5 pt-4">
                <p className="text-[13px] font-medium text-ink">No chats match “{query}”</p>
                <p className="mt-0.5 text-xs text-muted">Try a different file name.</p>
                <button onClick={() => { setQuery(''); searchRef.current?.focus(); }} className={`mt-1.5 rounded text-xs font-medium text-accent hover:underline ${focus}`}>Clear search</button>
              </div>
            ) : (
              <>
                {starredRows.length > 0 && section('__starred', 'Starred', starredRows)}
                {groups.map((g, gi) =>
                  section(g.label, g.label, g.items, {
                    right: gi === 0 && (
                      <button onClick={load} disabled={refreshing} aria-label="Refresh history" title="Refresh history" className={`${miniBtn} disabled:opacity-60`}>
                        <RefreshCw size={12} className={refreshing ? 'animate-spin' : ''} />
                      </button>
                    ),
                  }),
                )}
                {atLimit && <p className="px-2.5 pt-1 text-[11px] text-muted/80">Showing your {HISTORY_LIMIT} most recent chats.</p>}
              </>
            )}
          </nav>
        </div>
      ) : (
        <div className="flex-1" />
      )}

      {/* ---------- account ---------- */}
      <div className={`flex-none border-t border-line/60 ${expanded ? 'p-2' : 'flex flex-col items-center gap-1 py-2'}`}>
        <div className="relative" ref={menuRef}>
          <button
            ref={triggerRef}
            onClick={() => setMenuOpen((o) => !o)}
            aria-haspopup="menu"
            aria-expanded={menuOpen}
            aria-label="Account menu"
            data-tip={expanded ? undefined : `${user?.username || 'Account'} · Chandra 2 ${statusText.toLowerCase()}`}
            className={`sb-tip relative flex items-center rounded-xl transition-colors hover:bg-ink/[0.05] ${focus} ${expanded ? 'w-full gap-2.5 p-1.5' : 'p-1'} ${menuOpen ? 'bg-ink/[0.05]' : ''}`}>
            <span className="relative flex-none">
              <span className="grid h-8 w-8 place-items-center rounded-full bg-ink/85 text-[12px] font-semibold text-surface">{initials}</span>
              <span className={`absolute -bottom-0.5 -right-0.5 h-2.5 w-2.5 rounded-full ring-2 ring-canvas ${dot}`} />
            </span>
            {expanded && (
              <>
                <span className="min-w-0 flex-1 text-left">
                  <span className="block truncate text-[13px] font-medium text-ink">{user?.username || 'Account'}</span>
                  <span role="status" className="block truncate text-[11px] text-muted" title={`Chandra 2 is ${statusText.toLowerCase()}`}>
                    Chandra 2 {statusText.toLowerCase()}
                  </span>
                </span>
                <ChevronUp size={14} className={`flex-none text-muted transition-transform motion-reduce:transition-none ${menuOpen ? '' : 'rotate-180'}`} />
              </>
            )}
          </button>

          {menuOpen && (
            <div
              role="menu"
              aria-label="Account"
              onKeyDown={onMenuKey}
              className={`sb-pop absolute bottom-full z-50 mb-2 w-64 rounded-xl border border-line/70 bg-surface p-1.5 shadow-xl ${expanded ? 'left-0 right-0 w-auto' : 'left-0'}`}>
              <div className="flex items-center gap-2.5 px-2.5 pb-2.5 pt-2">
                <span className="grid h-10 w-10 flex-none place-items-center rounded-full bg-ink/85 text-[13px] font-semibold text-surface">{initials}</span>
                <div className="min-w-0">
                  <p className="truncate text-[13px] font-semibold text-ink">{user?.username || 'Account'}</p>
                  <p className="truncate text-[11.5px] text-muted">{user?.email || <span className="capitalize">{user?.role || 'user'}</span>}</p>
                </div>
                {user?.email && (
                  <span className="ml-auto flex-none rounded-md bg-ink/[0.06] px-1.5 py-0.5 text-[10.5px] font-medium capitalize text-muted">{user?.role || 'user'}</span>
                )}
              </div>
              <div className="border-t border-line/60 pt-1">
                <MenuItem icon={Settings} label="Settings" onClick={closeMenu(() => setSettingsOpen(true))} />
                <MenuItem icon={RefreshCw} label="Refresh history" onClick={closeMenu(load)} />
              </div>
              <div className="mt-1 border-t border-line/60 pt-1">
                <MenuItem icon={LogOut} label="Sign out" tone="text-danger" iconTone="text-danger" onClick={closeMenu(onLogout)} className="hover:!bg-danger/10" />
              </div>
              <p className="flex items-center gap-1.5 px-2.5 pb-1 pt-1.5 text-[11px] text-muted">
                <ShieldCheck size={11} className="text-ok" /> Signed in with Authentik
              </p>
            </div>
          )}
        </div>
      </div>
    </div>
  );

  const menus = (
    <>
      <style>{SB_CSS}</style>
      {rowMenu && rowMenuItem && (
        <RowMenu
          anchor={rowMenu.anchor}
          starred={starred.has(rowMenu.id)}
          onStar={() => { toggleStar(rowMenu.id); setRowMenu(null); }}
          onDelete={() => { setConfirmId(rowMenu.id); setDeleteError(null); setRowMenu(null); }}
          onClose={(refocus) => { if (refocus) rowMenu.anchor?.focus?.(); setRowMenu(null); }}
        />
      )}
      <SettingsModal
        open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        user={user}
        isAdmin={isAdmin}
        dark={dark}
        onToggleTheme={onToggleTheme}
        statusText={statusText}
        onOpenApiKeys={afterMobile(onOpenApiKeys)}
        onOpenDatabase={afterMobile(onOpenDatabase)}
        onOpenShortcuts={onOpenShortcuts}
        onOpenFairTest={afterMobile(onOpenFairTest)}
        onLogout={onLogout}
      />
    </>
  );

  if (desktop) {
    return (
      <aside aria-label="Sidebar" className={`hv-sidebar relative z-20 h-full flex-none transition-[width] duration-200 motion-reduce:transition-none ${open ? 'w-72' : 'w-[52px]'}`}>
        <button
          onClick={onToggle}
          title={open ? 'Collapse sidebar (B)' : 'Expand sidebar (B)'}
          aria-label={open ? 'Collapse sidebar' : 'Expand sidebar'}
          className="absolute -right-3 top-[60px] z-30 grid h-6 w-6 place-items-center rounded-full border border-line bg-surface text-muted shadow-md transition hover:scale-110 hover:border-accent hover:text-accent focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent"
        >
          {open ? <ChevronLeft size={14} /> : <ChevronRight size={14} />}
        </button>
        {menus}
        {renderPanel(open)}
      </aside>
    );
  }

  return (
    <>
      {menus}
      {!open && (
        <button onClick={onToggle} aria-label="Open sidebar" className={`${iconBtn} fixed left-3 top-3 z-30 border border-white/50 bg-surface/75 shadow-sm backdrop-blur-xl dark:border-white/15`}>
          <PanelLeft size={16} />
        </button>
      )}
      {open && (
        <div className="fixed inset-0 z-40 flex">
          <aside role="dialog" aria-modal="true" aria-label="Sidebar" className="hv-sidebar h-full w-72 max-w-[85vw] shadow-2xl animate-fadeIn">
            {renderPanel(true)}
          </aside>
          <button aria-label="Close sidebar" onClick={onToggle} className="flex-1 bg-black/30 backdrop-blur-[2px]" />
        </div>
      )}
    </>
  );
}