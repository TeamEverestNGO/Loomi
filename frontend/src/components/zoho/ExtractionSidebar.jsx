'use client';

import { useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  Bot,
  ChevronLeft,
  ChevronRight,
  CornerDownLeft,
  FileText,
  FolderOpen,
  Pin,
  PinOff,
  Plus,
  Search,
  SearchX,
  Sparkles,
  X,
} from 'lucide-react';

const STORAGE_KEY = 'loomi_zoho_sidebar_collapsed';
const GROUPS_KEY = 'loomi_zoho_sidebar_groups';
const PINS_KEY = 'loomi_zoho_sidebar_pins';

const SIDEBAR_ID = 'extraction-sidebar';

const KIND = {
  skill: {
    Icon: Sparkles,
    label: 'skill',
    title: 'Skills',
    blurb: 'One document, one result',
    row: 'bg-accent/10 ring-1 ring-inset ring-accent/30',
    bar: 'bg-accent',
    iconOn: 'bg-accent text-accent-ink shadow-md shadow-accent/30',
    iconOff: 'bg-accent/10 text-accent group-hover:bg-accent/20',
    add: 'text-accent hover:bg-accent/15',
    dashed: 'border-accent/35 hover:border-accent hover:bg-accent/10',
    dot: 'bg-accent',
  },
  agent: {
    Icon: Bot,
    label: 'agent',
    title: 'Agents',
    blurb: 'Several subagents, one record',
    row: 'bg-violet/10 ring-1 ring-inset ring-violet/30',
    bar: 'bg-violet',
    iconOn: 'bg-violet text-white shadow-md shadow-violet/30',
    iconOff: 'bg-violet/10 text-violet group-hover:bg-violet/20',
    add: 'text-violet hover:bg-violet/15',
    dashed: 'border-violet/35 hover:border-violet hover:bg-violet/10',
    dot: 'bg-violet',
  },
};

/** Loomi mark: a small plain weave (threads passing over and under). Inherits text color. */
function LoomMark({ size = 20, className = '' }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      aria-hidden="true"
      className={className}
    >
      <path d="M3 7H9.8M14.2 7H21M3 12H4.8M9.2 12H14.8M19.2 12H21M3 17H9.8M14.2 17H21M7 3V4.8M7 9.2V14.8M7 19.2V21M12 3V9.8M12 14.2V21M17 3V4.8M17 9.2V14.8M17 19.2V21" />
    </svg>
  );
}

const FOCUS = 'focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent';

const readStored = (key, fallback) => {
  try {
    const v = localStorage.getItem(key);
    return v === null ? fallback : JSON.parse(v);
  } catch {
    return fallback;
  }
};

/**
 * State that survives reloads. Storage failures are ignored.
 *
 * The first render always uses `fallback`, so server and client markup match
 * (no hydration warning). The saved value is applied right after mount.
 * `ready` turns true once that has happened.
 */
function useStored(key, fallback) {
  const [value, setValue] = useState(fallback);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    setValue(readStored(key, fallback));
    setReady(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  useEffect(() => {
    if (!ready) return; // never overwrite the saved value with the fallback
    try {
      localStorage.setItem(key, JSON.stringify(value));
    } catch {
      /* private mode, quota, etc. */
    }
  }, [key, value, ready]);

  return [value, setValue, ready];
}

function describe(p, kind) {
  if (kind === 'agent') {
    const n = p.steps?.length || 0;
    return { text: n ? `${n} subagent${n === 1 ? '' : 's'}` : 'Multiple subagents', steps: n };
  }
  const src = String(p.source_report || '').trim();
  if (!src) return { text: 'Single document', Icon: FileText };
  if (src.startsWith('http')) {
    const m = src.match(/\/folder\/([A-Za-z0-9_-]+)/);
    return { text: m ? `WorkDrive folder ${m[1].slice(0, 6)}…` : 'WorkDrive folder', Icon: FolderOpen };
  }
  return { text: src, Icon: FileText };
}

/** Highlights the part of `text` that matches the search query. */
function Highlight({ text, q }) {
  const needle = q.trim();
  if (!needle) return text;
  const i = text.toLowerCase().indexOf(needle.toLowerCase());
  if (i < 0) return text;
  return (
    <>
      {text.slice(0, i)}
      <mark className="rounded-sm bg-accent/25 text-inherit">{text.slice(i, i + needle.length)}</mark>
      {text.slice(i + needle.length)}
    </>
  );
}

/** A tiny chain of nodes: one per subagent, so an agent's size reads at a glance. */
function StepChain({ count }) {
  const shown = Math.min(count, 5);
  return (
    <span aria-hidden="true" className="flex items-center">
      {Array.from({ length: shown }, (_, i) => (
        <span key={i} className="flex items-center">
          {i > 0 && <span className="h-px w-1.5 bg-violet/40" />}
          <span className="h-1.5 w-1.5 rounded-full bg-violet/70" />
        </span>
      ))}
    </span>
  );
}

function Row({ p, kind, on, pinned, q, isTopMatch, onSelect, onTogglePin }) {
  const k = KIND[kind];
  const info = describe(p, kind);
  const ref = useRef(null);

  useEffect(() => {
    if (on) ref.current?.scrollIntoView({ block: 'nearest' });
  }, [on]);

  return (
    <li className={`group relative rounded-xl transition-colors ${on ? k.row : 'hover:bg-sunk/70'}`}>
      {on && <span className={`absolute inset-y-2.5 left-0 w-[3px] rounded-r-full ${k.bar}`} />}
      <button
        ref={ref}
        data-row
        onClick={() => onSelect(p.slug)}
        aria-current={on ? 'page' : undefined}
        className={`flex w-full items-center gap-3 rounded-xl py-2 pl-3 pr-9 text-left ${FOCUS}`}
      >
        <span className={`grid h-8 w-8 flex-none place-items-center rounded-lg transition ${on ? k.iconOn : k.iconOff}`}>
          <k.Icon size={15} />
        </span>
        <span className="min-w-0 flex-1">
          <span className={`block truncate text-[13px] leading-tight ${on ? 'font-bold text-ink' : 'font-semibold text-ink/85'}`}>
            <Highlight text={p.name} q={q} />
          </span>
          <span className="mt-1 flex items-center gap-1.5 text-[11px] leading-none text-muted">
            {info.steps > 0 && <StepChain count={info.steps} />}
            {info.Icon && <info.Icon size={11} className="flex-none" />}
            <span className="truncate py-px">
              <Highlight text={info.text} q={q} />
            </span>
          </span>
        </span>
      </button>

      {isTopMatch ? (
        <CornerDownLeft size={13} aria-hidden="true" className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-muted" />
      ) : (
        <button
          onClick={() => onTogglePin(p.slug)}
          aria-label={`${pinned ? 'Unpin' : 'Pin'} ${p.name}`}
          className={`absolute right-2 top-1/2 grid h-6 w-6 -translate-y-1/2 place-items-center rounded-md text-muted opacity-0 transition hover:bg-surface hover:text-ink focus-visible:opacity-100 group-hover:opacity-100 [@media(hover:none)]:opacity-100 ${FOCUS}`}
        >
          {pinned ? <PinOff size={13} /> : <Pin size={13} />}
        </button>
      )}
    </li>
  );
}

function Section({ title, blurb, count, open, onToggle, action, children }) {
  return (
    <section aria-label={title}>
      <div className="flex items-center gap-2 px-1 pb-1.5 pt-3">
        <button onClick={onToggle} aria-expanded={open} className={`group flex min-w-0 flex-1 items-start gap-1.5 rounded-md text-left ${FOCUS}`}>
          <ChevronRight
            size={14}
            className={`mt-0.5 flex-none text-muted transition-transform motion-reduce:transition-none ${open ? 'rotate-90' : ''}`}
          />
          <span className="min-w-0">
            <span className="flex items-baseline gap-1.5">
              <span className="text-[13px] font-extrabold text-ink">{title}</span>
              <span className="text-[11px] tabular-nums text-muted">{count}</span>
            </span>
            {blurb && <span className="block truncate text-[11px] text-muted">{blurb}</span>}
          </span>
        </button>
        {action}
      </div>
      {children}
    </section>
  );
}

/** Icon button for the collapsed rail. No hover text; the aria-label is for screen readers. */
function RailButton({ label, className = '', children, ...rest }) {
  return (
    <button
      {...rest}
      data-rail
      aria-label={label}
      className={`group relative grid h-9 w-9 flex-none place-items-center rounded-lg transition ${FOCUS} ${className}`}
    >
      {children}
    </button>
  );
}

export function ExtractionSidebar({ skills, agents, active, onSelect, onCreate, onBack }) {
  const [q, setQ] = useState('');
  // Stored as 1/0 so existing saved preferences keep working.
  const [collapsedFlag, setCollapsedFlag, ready] = useStored(STORAGE_KEY, 0);
  const [groups, setGroups] = useStored(GROUPS_KEY, { skills: true, agents: true });
  const [pins, setPins] = useStored(PINS_KEY, []);
  const collapsed = collapsedFlag === 1;

  const asideRef = useRef(null);
  const toggleRef = useRef(null);
  const searchRef = useRef(null);
  const navRef = useRef(null);
  const railRef = useRef(null);
  const wantsSearch = useRef(false);
  const keyRef = useRef(null);

  // Animate width only after the saved state has been applied,
  // so a reload doesn't visibly slide from expanded to collapsed.
  const [animate, setAnimate] = useState(false);
  useEffect(() => {
    if (!ready) return;
    let b;
    const a = requestAnimationFrame(() => {
      b = requestAnimationFrame(() => setAnimate(true));
    });
    return () => {
      cancelAnimationFrame(a);
      cancelAnimationFrame(b);
    };
  }, [ready]);

  const setCollapsed = (v) => {
    // The focused control is about to unmount, so hand focus to the toggle.
    const el = document.activeElement;
    if (el && el !== toggleRef.current && asideRef.current?.contains(el)) toggleRef.current?.focus();
    setCollapsedFlag(v ? 1 : 0);
    if (v) setQ('');
  };

  const openSearch = () => {
    if (collapsed) {
      wantsSearch.current = true;
      setCollapsed(false);
    } else {
      searchRef.current?.focus();
      searchRef.current?.select();
    }
  };

  useEffect(() => {
    if (!collapsed && wantsSearch.current) {
      wantsSearch.current = false;
      searchRef.current?.focus();
    }
  }, [collapsed]);

  // "/" or Cmd/Ctrl+K: search. "[": collapse or expand.
  // The handler lives in a ref so the listener is attached once, not every render.
  keyRef.current = (e) => {
    if (!asideRef.current?.offsetParent) return; // hidden on small screens
    if (e.repeat) return; // holding a key must not flicker the sidebar
    const el = document.activeElement;
    const typing = el?.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(el?.tagName);
    const mod = e.metaKey || e.ctrlKey;
    if ((mod && e.key.toLowerCase() === 'k') || (e.key === '/' && !mod && !e.altKey && !typing)) {
      e.preventDefault();
      openSearch();
    } else if (e.key === '[' && !mod && !e.altKey && !typing) {
      setCollapsed(!collapsed);
    }
  };

  useEffect(() => {
    const onKey = (e) => keyRef.current?.(e);
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const needle = q.trim().toLowerCase();
  const searching = needle.length > 0;

  const all = [
    ...skills.map((p) => ({ p, kind: 'skill' })),
    ...agents.map((p) => ({ p, kind: 'agent' })),
  ];
  const matches = ({ p, kind }) =>
    !searching || p.name.toLowerCase().includes(needle) || describe(p, kind).text.toLowerCase().includes(needle);
  const isPinned = ({ p }) => pins.includes(p.slug);

  const pinned = all.filter((x) => isPinned(x) && matches(x));
  const byKind = (kind) => all.filter((x) => x.kind === kind && !isPinned(x) && matches(x));
  const lists = { skill: byKind('skill'), agent: byKind('agent') };

  const topMatch = searching ? (pinned[0] || lists.skill[0] || lists.agent[0])?.p.slug : null;
  const found = pinned.length + lists.skill.length + lists.agent.length;

  const togglePin = (slug) => setPins((c) => (c.includes(slug) ? c.filter((s) => s !== slug) : [...c, slug]));

  // Up and Down walk the list; Up from the first row returns to search.
  const moveFocus = (e) => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    const rows = [...(navRef.current?.querySelectorAll('[data-row]') || [])];
    if (!rows.length) return;
    e.preventDefault();
    const i = rows.indexOf(document.activeElement);
    const next = e.key === 'ArrowDown' ? i + 1 : i - 1;
    if (next < 0) searchRef.current?.focus();
    else rows[Math.min(next, rows.length - 1)].focus();
  };

  // Up and Down walk the collapsed rail, so keyboard users needn't Tab through every icon.
  const moveRailFocus = (e) => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    const items = [...(railRef.current?.querySelectorAll('[data-rail]') || [])];
    if (!items.length) return;
    e.preventDefault();
    const i = items.indexOf(document.activeElement);
    const next = e.key === 'ArrowDown' ? i + 1 : i - 1;
    items[Math.max(0, Math.min(next, items.length - 1))].focus();
  };

  const rows = (list) =>
    list.map(({ p, kind }) => (
      <Row
        key={p.slug}
        p={p}
        kind={kind}
        q={q}
        on={active === p.slug}
        pinned={pins.includes(p.slug)}
        isTopMatch={topMatch === p.slug}
        onSelect={onSelect}
        onTogglePin={togglePin}
      />
    ));

  return (
    <aside
      ref={asideRef}
      id={SIDEBAR_ID}
      aria-label="Extraction pipelines"
      className={`hv-sidebar relative z-20 hidden h-full min-h-0 flex-none flex-col md:flex ${
        animate ? 'transition-[width] duration-200 ease-out motion-reduce:transition-none' : ''
      } ${collapsed ? 'w-[60px]' : 'w-72'}`}
    >
      {/* The toggle sits outside the clipped wrapper so it can overflow the edge. */}
      <button
        ref={toggleRef}
        onClick={() => setCollapsed(!collapsed)}
        aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
        aria-expanded={!collapsed}
        aria-controls={SIDEBAR_ID}
        className="absolute -right-3 top-[60px] z-30 grid h-6 w-6 place-items-center rounded-full border border-line bg-surface text-muted shadow-md transition hover:scale-110 hover:border-accent hover:text-accent focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent"
      >
        {collapsed ? <ChevronRight size={14} /> : <ChevronLeft size={14} />}
      </button>

      {/* Clips content while the width animates; each layout keeps a fixed width so it never squishes. */}
      <div className="flex h-full min-h-0 flex-1 flex-col overflow-hidden">
        {collapsed ? (
          <div ref={railRef} onKeyDown={moveRailFocus} className="flex h-full min-h-0 w-[60px] flex-none flex-col">
            <div className="flex flex-col items-center gap-1 border-b border-line/50 py-2.5">
              <RailButton label="Expand sidebar" onClick={() => setCollapsed(false)} className="bg-accent text-accent-ink">
                <LoomMark size={20} />
              </RailButton>
              <RailButton label="Back to Loomi" onClick={onBack} className="text-muted hover:bg-sunk hover:text-ink">
                <ArrowLeft size={15} />
              </RailButton>
              <RailButton label="Search" onClick={openSearch} className="text-muted hover:bg-sunk hover:text-ink">
                <Search size={15} />
              </RailButton>
            </div>
            <nav
              aria-label="Skills and agents"
              className="flex min-h-0 flex-1 flex-col items-center gap-1 overflow-y-auto py-2.5 [scrollbar-width:none]"
            >
              {['skill', 'agent'].map((kind, n) => {
                const k = KIND[kind];
                const list = [...pinned, ...lists[kind]].filter((x) => x.kind === kind);
                return (
                  <div key={kind} className={`flex flex-col items-center gap-1 ${n ? 'mt-1.5 border-t border-line pt-2.5' : ''}`}>
                    {list.map(({ p }) => {
                      const on = active === p.slug;
                      const isPin = pins.includes(p.slug);
                      return (
                        <RailButton
                          key={p.slug}
                          label={isPin ? `${p.name} (pinned)` : p.name}
                          onClick={() => onSelect(p.slug)}
                          aria-current={on ? 'page' : undefined}
                          className={on ? k.iconOn : k.iconOff}
                        >
                          <k.Icon size={16} />
                          {on && <span className={`absolute -left-3 inset-y-2 w-[3px] rounded-r-full ${k.bar}`} />}
                          {isPin && (
                            <span
                              aria-hidden="true"
                              className="absolute -right-1 -top-1 grid h-4 w-4 place-items-center rounded-full bg-surface text-ink shadow ring-1 ring-line"
                            >
                              <Pin size={9} />
                            </span>
                          )}
                        </RailButton>
                      );
                    })}
                    <RailButton label={`New ${k.label}`} onClick={() => onCreate(kind)} className={`border border-dashed ${k.add} ${k.dashed}`}>
                      <Plus size={14} />
                    </RailButton>
                  </div>
                );
              })}
            </nav>
          </div>
        ) : (
          <div className="flex h-full min-h-0 w-72 flex-none flex-col">
            <header className="px-3 pt-3">
              <div className="flex items-center justify-between">
                <button onClick={onBack} className={`group flex items-center gap-1.5 rounded-lg px-1.5 py-1 text-xs font-semibold text-muted transition hover:bg-sunk/60 hover:text-ink ${FOCUS}`}>
                  <ArrowLeft size={13} className="transition-transform group-hover:-translate-x-0.5 motion-reduce:transition-none" />
                  Back to Loomi
                </button>
              </div>

              <div className="mt-3 flex items-center gap-3 px-1">
                <span className="grid h-10 w-10 flex-none place-items-center rounded-xl bg-accent text-accent-ink">
                  <LoomMark size={22} />
                </span>
                <div className="min-w-0">
                  <p className="truncate text-base font-extrabold leading-tight tracking-tight text-ink">Zoho Extractions</p>
                  <p className="truncate text-[11px] text-muted">Documents to structured data</p>
                </div>
              </div>

              <div className="relative mt-3">
                <Search size={14} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted" />
                <input
                  ref={searchRef}
                  value={q}
                  onChange={(e) => setQ(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Escape') {
                      if (q) setQ('');
                      else e.currentTarget.blur();
                    } else if (e.key === 'Enter' && topMatch && !e.nativeEvent.isComposing) {
                      onSelect(topMatch);
                    } else moveFocus(e);
                  }}
                  aria-label="Find a skill or agent"
                  placeholder="Find a skill or agent"
                  className="h-9 w-full rounded-xl border border-transparent bg-sunk pl-9 pr-9 text-[13px] text-ink placeholder:text-muted transition focus:border-accent focus:bg-surface focus:outline-none focus:ring-4 focus:ring-accent/15"
                />
                {q ? (
                  <button
                    onClick={() => { setQ(''); searchRef.current?.focus(); }}
                    aria-label="Clear search"
                    className={`absolute right-2 top-1/2 grid h-5 w-5 -translate-y-1/2 place-items-center rounded text-muted hover:text-ink ${FOCUS}`}
                  >
                    <X size={13} />
                  </button>
                ) : (
                  <kbd className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 rounded border border-line bg-surface px-1.5 font-mono text-[10px] text-muted">/</kbd>
                )}
              </div>
              <p role="status" className="sr-only">{searching ? `${found} result${found === 1 ? '' : 's'}` : ''}</p>
            </header>

            <nav ref={navRef} aria-label="Skills and agents" onKeyDown={moveFocus} className="min-h-0 flex-1 overflow-y-auto px-3 pb-4">
              {searching && found === 0 ? (
                <div className="px-4 py-10 text-center text-xs text-muted">
                  <SearchX size={22} className="mx-auto mb-2" />
                  <p className="font-bold text-ink">Nothing matches “{q.trim()}”</p>
                  <p className="mt-1">Check the spelling, or create it.</p>
                  <div className="mt-3 flex justify-center gap-2">
                    {['skill', 'agent'].map((kind) => (
                      <button key={kind} onClick={() => onCreate(kind)} className={`rounded-lg border border-dashed px-2.5 py-1.5 font-bold transition ${KIND[kind].add} ${KIND[kind].dashed} ${FOCUS}`}>
                        New {kind}
                      </button>
                    ))}
                  </div>
                </div>
              ) : (
                <>
                  {pinned.length > 0 && (
                    <section aria-label="Pinned">
                      <p className="flex items-center gap-1.5 px-1 pb-1.5 pt-3 text-[13px] font-extrabold text-ink">
                        <Pin size={13} className="text-muted" /> Pinned
                      </p>
                      <ul className="space-y-0.5">{rows(pinned)}</ul>
                    </section>
                  )}

                  {['skill', 'agent'].map((kind) => {
                    const k = KIND[kind];
                    const key = `${kind}s`;
                    const list = lists[kind];
                    const total = kind === 'skill' ? skills.length : agents.length;
                    if (searching && list.length === 0) return null;
                    // Searching reveals everything; a closed group still shows the open page.
                    const open = searching || groups[key] !== false;
                    const visible = open ? list : list.filter((x) => x.p.slug === active);
                    return (
                      <Section
                        key={kind}
                        title={k.title}
                        blurb={k.blurb}
                        count={searching ? `${list.length} of ${total}` : total}
                        open={open}
                        onToggle={() => setGroups((g) => ({ ...g, [key]: g[key] === false }))}
                        action={
                          <button onClick={() => onCreate(kind)} aria-label={`New ${k.label}`} className={`grid h-7 w-7 flex-none place-items-center rounded-lg transition ${k.add} ${FOCUS}`}>
                            <Plus size={16} />
                          </button>
                        }
                      >
                        <ul className="space-y-0.5">{rows(visible)}</ul>
                        {open && total === 0 && (
                          <button onClick={() => onCreate(kind)} className={`w-full rounded-xl border border-dashed px-3 py-4 text-center text-xs text-muted transition ${k.dashed} ${FOCUS}`}>
                            No {k.title.toLowerCase()} yet. <strong className="block text-ink">Create your first {k.label}</strong>
                          </button>
                        )}
                      </Section>
                    );
                  })}
                </>
              )}
            </nav>
          </div>
        )}
      </div>
    </aside>
  );
}

/** Mobile pipeline picker (sidebar is hidden < md). `agents` and `onCreate` are optional. */
export function PipelineSwitcher({ pipelines, active, onSelect, agents = [], onCreate }) {
  const activeRef = useRef(null);
  const agentSlugs = new Set(agents.map((a) => a.slug));

  useEffect(() => {
    activeRef.current?.scrollIntoView({ block: 'nearest', inline: 'center', behavior: 'smooth' });
  }, [active]);

  return (
    <nav aria-label="Pipelines" className="-mx-1 flex gap-1.5 overflow-x-auto px-1 pb-3 pt-1 md:hidden [scrollbar-width:none]">
      {pipelines.map((p) => {
        const on = active === p.slug;
        const kind = agentSlugs.has(p.slug) ? 'agent' : 'skill';
        const k = KIND[kind];
        return (
          <button
            key={p.slug}
            ref={on ? activeRef : null}
            aria-current={on ? 'page' : undefined}
            onClick={() => onSelect(p.slug)}
            className={`flex min-h-9 flex-none items-center gap-1.5 rounded-full border px-3.5 text-xs font-bold transition ${FOCUS} ${
              on ? `border-transparent ${k.iconOn}` : 'border-line bg-surface text-muted active:bg-sunk'
            }`}
          >
            {agents.length > 0 && <k.Icon size={13} />}
            {p.name}
          </button>
        );
      })}
      {onCreate && (
        <button onClick={() => onCreate('skill')} aria-label="New skill" className={`grid h-9 w-9 flex-none place-items-center rounded-full border border-dashed border-line text-muted ${FOCUS}`}>
          <Plus size={14} />
        </button>
      )}
    </nav>
  );
}