import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  Bot,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Plus,
  Search,
  SearchX,
  Sparkles,
  Workflow,
  X,
} from 'lucide-react';

const STORAGE_KEY = 'loomi_zoho_sidebar_collapsed';
const GROUPS_KEY = 'loomi_zoho_sidebar_groups';

const TINT = {
  accent: {
    on: 'border-accent/40 bg-accent/12 shadow-sm ring-1 ring-accent/20',
    bar: 'bg-accent',
    iconOn: 'bg-accent text-white shadow-md shadow-accent/25',
    iconOff: 'bg-accent/12 text-accent group-hover:bg-accent/20 group-hover:scale-105',
    newBtn: 'bg-accent/12 text-accent hover:bg-accent/20',
    dashed: 'border-accent/35 text-accent hover:bg-accent/10',
  },
  violet: {
    on: 'border-violet/40 bg-violet/12 shadow-sm ring-1 ring-violet/20',
    bar: 'bg-violet',
    iconOn: 'bg-violet text-white shadow-md shadow-violet/25',
    iconOff: 'bg-violet/12 text-violet group-hover:bg-violet/20 group-hover:scale-105',
    newBtn: 'bg-violet/12 text-violet hover:bg-violet/20',
    dashed: 'border-violet/35 text-violet hover:bg-violet/10',
  },
};

const readJson = (key, fallback) => {
  try {
    const v = localStorage.getItem(key);
    return v ? JSON.parse(v) : fallback;
  } catch {
    return fallback;
  }
};

function formatSourceHint(p, agent) {
  if (agent) return `${p.steps?.length || 3} subagents`;
  const src = String(p.source_report || '').trim();
  if (!src) return 'Single document';
  if (src.startsWith('http')) {
    const m = src.match(/\/folder\/([A-Za-z0-9_-]+)/);
    return m ? `WorkDrive · ${m[1].slice(0, 8)}…` : 'WorkDrive folder';
  }
  return `Single document · ${src}`;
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
      <mark className="rounded bg-accent/20 px-0.5 text-inherit">{text.slice(i, i + needle.length)}</mark>
      {text.slice(i + needle.length)}
    </>
  );
}

function Item({ p, kind, on, collapsed, onSelect, q }) {
  const agent = kind === 'agent';
  const Icon = agent ? Bot : Sparkles;
  const t = TINT[agent ? 'violet' : 'accent'];
  const sub = formatSourceHint(p, agent);

  if (collapsed) {
    return (
      <button
        onClick={() => onSelect(p.slug)}
        title={`${p.name} — ${sub}`}
        aria-label={p.name}
        aria-current={on ? 'page' : undefined}
        className={`group relative mx-auto flex h-11 w-11 items-center justify-center rounded-2xl border transition-all duration-200 focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent ${
          on ? t.on : 'border-transparent hover:border-line hover:bg-surface hover:shadow-sm'
        }`}
      >
        {on && <span className={`absolute -left-2 inset-y-2 w-1 rounded-r-full ${t.bar}`} />}
        <span className={`grid h-9 w-9 place-items-center rounded-xl transition-transform ${on ? t.iconOn : t.iconOff}`}>
          <Icon size={17} />
        </span>
      </button>
    );
  }

  return (
    <button
      onClick={() => onSelect(p.slug)}
      aria-current={on ? 'page' : undefined}
      className={`group relative flex w-full items-center gap-3 overflow-hidden rounded-2xl border px-3 py-2.5 text-left transition-all duration-200 focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent ${
        on ? t.on : 'border-transparent hover:border-line/80 hover:bg-surface/90 hover:shadow-sm'
      }`}
    >
      {on && <span className={`absolute inset-y-2 left-0 w-1 rounded-r-full ${t.bar}`} />}
      <span className={`grid h-9 w-9 flex-none place-items-center rounded-xl transition-transform ${on ? t.iconOn : t.iconOff}`}>
        <Icon size={16} />
      </span>
      <span className="min-w-0 flex-1">
        <span className={`block truncate text-[13px] font-bold ${on ? 'text-ink' : 'text-ink/85'}`}>
          <Highlight text={p.name} q={q} />
        </span>
        <span className="block truncate text-[10.5px] text-muted">{sub}</span>
      </span>
    </button>
  );
}

function Group({ title, kind, items, total, active, collapsed, open, onToggle, onSelect, onCreate, q }) {
  const agent = kind === 'agent';
  const t = TINT[agent ? 'violet' : 'accent'];
  const label = agent ? 'Agent' : 'Skill';
  const searching = q.trim().length > 0;
  // While searching, always show matches so nothing hides behind a collapsed group.
  const expanded = open || searching;

  if (collapsed) {
    return (
      <div className="flex flex-col items-center gap-1.5">
        <span className="text-[9px] font-extrabold uppercase tracking-widest text-muted/70">{agent ? 'Agents' : 'Skills'}</span>
        {items.map((p) => (
          <Item key={p.slug} p={p} kind={kind} on={active === p.slug} collapsed onSelect={onSelect} q={q} />
        ))}
        <button
          onClick={onCreate}
          title={`New ${label}`}
          aria-label={`New ${label}`}
          className={`mx-auto grid h-8 w-8 place-items-center rounded-xl border border-dashed transition ${t.dashed}`}
        >
          <Plus size={14} />
        </button>
      </div>
    );
  }

  // Hide an empty group entirely while searching; it only adds noise.
  if (searching && items.length === 0) return null;

  return (
    <section aria-label={title}>
      <div className="mb-2 flex items-center justify-between px-1">
        <button
          onClick={onToggle}
          aria-expanded={expanded}
          className="inline-flex items-center gap-1 rounded-md text-[11px] font-extrabold uppercase tracking-[0.14em] text-muted transition hover:text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent"
        >
          {expanded ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
          {title}
          <span className="ml-1 rounded-full bg-sunk px-1.5 py-px font-mono text-[10px] text-muted">
            {searching ? `${items.length}/${total}` : total}
          </span>
        </button>
        <button
          onClick={onCreate}
          className={`inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-bold transition focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent ${t.newBtn}`}
        >
          <Plus size={12} /> New {label.toLowerCase()}
        </button>
      </div>
      {expanded && (
        <div className="space-y-1">
          {items.length === 0 && (
            <button
              onClick={onCreate}
              className={`w-full rounded-xl border border-dashed px-3 py-4 text-center text-[11px] text-muted transition ${t.dashed}`}
            >
              No {title.toLowerCase()} yet.
              <br />
              <strong>Create the first {label.toLowerCase()}</strong>
            </button>
          )}
          {items.map((p) => (
            <Item key={p.slug} p={p} kind={kind} on={active === p.slug} collapsed={false} onSelect={onSelect} q={q} />
          ))}
        </div>
      )}
    </section>
  );
}

export function ExtractionSidebar({ skills, agents, active, onSelect, onCreate, onBack }) {
  const [q, setQ] = useState('');
  const searchRef = useRef(null);
  const [collapsed, setCollapsed] = useState(() => {
    try {
      return localStorage.getItem(STORAGE_KEY) === '1';
    } catch {
      return false;
    }
  });
  const [groups, setGroups] = useState(() => readJson(GROUPS_KEY, { skills: true, agents: true }));

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, collapsed ? '1' : '0');
    } catch {
      /* ignore storage errors */
    }
  }, [collapsed]);

  useEffect(() => {
    try {
      localStorage.setItem(GROUPS_KEY, JSON.stringify(groups));
    } catch {
      /* ignore storage errors */
    }
  }, [groups]);

  // "/" focuses search (expands the sidebar first if needed). Esc clears it.
  useEffect(() => {
    const onKey = (e) => {
      const tag = document.activeElement?.tagName;
      if (e.key === '/' && !e.metaKey && !e.ctrlKey && !e.altKey && !['INPUT', 'TEXTAREA', 'SELECT'].includes(tag)) {
        e.preventDefault();
        setCollapsed(false);
        setTimeout(() => searchRef.current?.focus(), 0);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const needle = q.trim().toLowerCase();
  const f = (list) => (needle ? list.filter((p) => p.name.toLowerCase().includes(needle)) : list);
  const fSkills = useMemo(() => f(skills), [skills, needle]); // eslint-disable-line react-hooks/exhaustive-deps
  const fAgents = useMemo(() => f(agents), [agents, needle]); // eslint-disable-line react-hooks/exhaustive-deps
  const noResults = needle && fSkills.length === 0 && fAgents.length === 0;

  return (
    <aside
      aria-label="Extraction pipelines"
      className={`relative hidden flex-none flex-col border-r border-line/70 bg-surface transition-[width] duration-300 ease-out motion-reduce:transition-none md:flex ${
        collapsed ? 'w-[76px]' : 'w-72'
      }`}
    >
      {/* Edge toggle: sits on the sidebar's right border */}
      <button
        onClick={() => setCollapsed((v) => !v)}
        title={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
        aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
        aria-expanded={!collapsed}
        className="absolute -right-3 top-[72px] z-30 grid h-6 w-6 place-items-center rounded-full border border-line bg-surface text-muted shadow-md transition hover:scale-110 hover:border-accent hover:text-accent focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent"
      >
        {collapsed ? <ChevronRight size={14} /> : <ChevronLeft size={14} />}
      </button>

      {/* Brand + back */}
      <div className={`relative overflow-hidden ${collapsed ? 'px-3 pb-3 pt-4' : 'px-4 pb-3 pt-4'}`}>
        

        {collapsed ? (
          <div className="relative flex flex-col items-center gap-2.5">
            <span className="grid h-10 w-10 place-items-center rounded-2xl bg-accent text-accent-ink shadow-md shadow-accent/25">
              <Workflow size={18} />
            </span>
            <button
              onClick={onBack}
              title="Back to Loomi"
              aria-label="Back to Loomi"
              className="grid h-8 w-8 place-items-center rounded-full bg-sunk text-muted transition hover:bg-accent/15 hover:text-accent focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent"
            >
              <ArrowLeft size={14} />
            </button>
            <button
              onClick={() => { setCollapsed(false); setTimeout(() => searchRef.current?.focus(), 320); }}
              title="Search (/)"
              aria-label="Search pipelines"
              className="grid h-7 w-7 place-items-center rounded-lg border border-line/80 bg-surface text-muted transition hover:border-accent hover:text-ink"
            >
              <Search size={13} />
            </button>
          </div>
        ) : (
          <div className="relative">
            <div className="flex items-center gap-2.5">
              <span className="grid h-10 w-10 flex-none place-items-center rounded-2xl bg-accent text-accent-ink shadow-md shadow-accent/25">
                <Workflow size={18} />
              </span>
              <div className="min-w-0">
                <p className="truncate text-[15px] font-extrabold leading-tight tracking-tight text-ink">Zoho Extractions</p>
                <p className="truncate text-[11px] text-muted">Documents → structured data</p>
              </div>
            </div>
            <button
              onClick={onBack}
              className="group mt-3 flex w-full items-center gap-2.5 rounded-xl px-1.5 py-1.5 text-left text-xs font-semibold text-muted transition hover:bg-sunk/70 hover:text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent"
            >
              <span className="grid h-6 w-6 flex-none place-items-center rounded-full bg-sunk text-muted transition group-hover:bg-accent/15 group-hover:text-accent">
                <ArrowLeft size={13} className="transition-transform group-hover:-translate-x-0.5 motion-reduce:transition-none" />
              </span>
              Back to Loomi
            </button>
          </div>
        )}
      </div>

      {/* Search (expanded only) */}
      {!collapsed && (
        <div className="px-4 pb-3">
          <div className="relative">
            <Search size={14} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted" />
            <input
              ref={searchRef}
              value={q}
              onChange={(e) => setQ(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Escape') { setQ(''); e.currentTarget.blur(); }
                if (e.key === 'Enter') {
                  const first = fSkills[0] || fAgents[0];
                  if (first) onSelect(first.slug);
                }
              }}
              aria-label="Find a skill or agent"
              placeholder="Find a skill or agent…"
              className="h-9 w-full rounded-xl border border-line bg-surface/90 pl-8 pr-9 text-xs text-ink placeholder:text-muted transition focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/20"
            />
            {q ? (
              <button
                onClick={() => setQ('')}
                aria-label="Clear filter"
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-muted hover:text-ink"
              >
                <X size={13} />
              </button>
            ) : (
              <kbd className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 rounded border border-line px-1.5 font-mono text-[10px] text-muted">/</kbd>
            )}
          </div>
        </div>
      )}

      {/* Navigation groups */}
      <nav aria-label="Skills and agents" className={`flex-1 space-y-5 overflow-y-auto pb-4 ${collapsed ? 'px-2 pt-1' : 'px-4'}`}>
        {noResults && !collapsed ? (
          <div className="rounded-2xl border border-dashed border-line px-4 py-8 text-center text-[11px] text-muted">
            <SearchX size={18} className="mx-auto mb-2 text-muted" />
            <p className="font-semibold text-ink">No match for “{q.trim()}”</p>
            <button onClick={() => setQ('')} className="mt-1.5 font-bold text-accent hover:underline">Clear search</button>
          </div>
        ) : (
          <>
            <Group
              title="Skills"
              kind="skill"
              items={fSkills}
              total={skills.length}
              active={active}
              collapsed={collapsed}
              open={groups.skills}
              onToggle={() => setGroups((g) => ({ ...g, skills: !g.skills }))}
              onSelect={onSelect}
              onCreate={() => onCreate('skill')}
              q={q}
            />
            <Group
              title="Agents"
              kind="agent"
              items={fAgents}
              total={agents.length}
              active={active}
              collapsed={collapsed}
              open={groups.agents}
              onToggle={() => setGroups((g) => ({ ...g, agents: !g.agents }))}
              onSelect={onSelect}
              onCreate={() => onCreate('agent')}
              q={q}
            />
          </>
        )}
      </nav>

      {/* Footer legend (expanded only) */}
      {!collapsed && (
        <div className="m-3.5 rounded-2xl border border-line/70 bg-surface/90 p-3 text-[11px] leading-relaxed text-muted shadow-sm">
          <p>
            <span className="font-bold text-accent">Skill</span>: one document, one result.
          </p>
          <p className="mt-0.5">
            <span className="font-bold text-violet">Agent</span>: several subagents on one record.
          </p>
        </div>
      )}
    </aside>
  );
}

/** Mobile pipeline picker (sidebar is hidden < md). */
export function PipelineSwitcher({ pipelines, active, onSelect }) {
  const activeRef = useRef(null);

  useEffect(() => {
    activeRef.current?.scrollIntoView({ block: 'nearest', inline: 'center', behavior: 'smooth' });
  }, [active]);

  return (
    <div role="tablist" aria-label="Pipelines" className="-mx-1 flex gap-1.5 overflow-x-auto px-1 pb-3 md:hidden [scrollbar-width:none]">
      {pipelines.map((p) => {
        const on = active === p.slug;
        return (
          <button
            key={p.slug}
            ref={on ? activeRef : null}
            role="tab"
            aria-selected={on}
            onClick={() => onSelect(p.slug)}
            className={`flex-none rounded-full border px-3.5 py-1.5 text-xs font-bold transition ${
              on ? 'border-accent bg-accent text-accent-ink shadow' : 'border-line bg-surface text-muted active:bg-sunk'
            }`}
          >
            {p.name}
          </button>
        );
      })}
    </div>
  );
}