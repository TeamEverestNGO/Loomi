import { useState } from 'react';
import { ArrowLeft, Bot, Plus, Search, Sparkles, Workflow } from 'lucide-react';

const TINT = {
  accent: { on: 'border-accent/40 bg-accent/10 shadow-md', bar: 'bg-accent', iconOn: 'bg-accent text-white shadow-lg', iconOff: 'bg-accent/12 text-accent group-hover:scale-105' },
  violet: { on: 'border-violet/40 bg-violet/10 shadow-md', bar: 'bg-violet', iconOn: 'bg-violet text-white shadow-lg', iconOff: 'bg-violet/12 text-violet group-hover:scale-105' },
};

function Item({ p, kind, on, onSelect }) {
  const agent = kind === 'agent';
  const Icon = agent ? Bot : Sparkles;
  const t = TINT[agent ? 'violet' : 'accent'];
  return (
    <button onClick={() => onSelect(p.slug)} aria-current={on ? 'page' : undefined}
      className={`group relative flex w-full items-center gap-3 overflow-hidden rounded-2xl border px-3 py-2.5 text-left transition ${on ? t.on : 'border-transparent hover:border-line hover:bg-surface hover:shadow-sm'}`}>
      {on && <span className={`absolute inset-y-2 left-0 w-1 rounded-r-full ${t.bar}`} />}
      <span className={`grid h-10 w-10 flex-none place-items-center rounded-xl transition ${on ? t.iconOn : t.iconOff}`}><Icon size={18} /></span>
      <span className="min-w-0 flex-1">
        <span className={`block truncate text-[13px] font-bold ${on ? 'text-ink' : 'text-ink/80'}`}>{p.name}</span>
        <span className="block truncate text-[10.5px] text-muted">{agent ? `${p.steps?.length || 3} subagents` : 'Single document'}{p.source_report ? ` · ${p.source_report}` : ''}</span>
      </span>
    </button>
  );
}

function Group({ title, kind, items, active, onSelect, onCreate }) {
  const agent = kind === 'agent';
  return (
    <div>
      <div className="mb-2 flex items-center justify-between px-1">
        <p className="text-[11px] font-extrabold uppercase tracking-[0.14em] text-muted">{title} <span className="ml-1 rounded-full bg-sunk px-1.5 py-0.5 font-mono text-[10px]">{items.length}</span></p>
        <button onClick={onCreate} className={`inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-bold ${agent ? 'bg-violet/12 text-violet hover:bg-violet/20' : 'bg-accent/12 text-accent hover:bg-accent/20'}`}>
          <Plus size={12} /> New
        </button>
      </div>
      <div className="space-y-1.5">
        {items.length === 0 && <p className="rounded-xl border border-dashed border-line px-3 py-4 text-center text-[11px] text-muted">Nothing here yet.<br />Click <strong>New</strong> to create one.</p>}
        {items.map((p) => <Item key={p.slug} p={p} kind={kind} on={active === p.slug} onSelect={onSelect} />)}
      </div>
    </div>
  );
}

export function ExtractionSidebar({ skills, agents, active, onSelect, onCreate, onBack }) {
  const [q, setQ] = useState('');
  const f = (list) => list.filter((p) => p.name.toLowerCase().includes(q.trim().toLowerCase()));
  return (
    <aside className="hidden w-72 flex-none flex-col border-r border-line/70 bg-gradient-to-b from-accent/10 via-surface to-surface md:flex">
      <div className="relative overflow-hidden px-5 pb-4 pt-5">
        <div className="pointer-events-none absolute -left-10 -top-10 h-32 w-32 rounded-full bg-accent/25 blur-3xl" />
        <div className="relative flex items-center gap-3">
          <span className="grid h-11 w-11 place-items-center rounded-2xl bg-accent text-accent-ink shadow-lg"><Workflow size={20} /></span>
          <div>
            <p className="text-base font-extrabold leading-tight tracking-tight text-ink">Zoho Extractions</p>
            <p className="text-[11px] text-muted">Documents → structured data</p>
          </div>
        </div>
        <button onClick={onBack} className="relative mt-4 flex w-full items-center gap-2 rounded-xl border border-line bg-surface px-3 py-2 text-xs font-bold text-muted shadow-sm transition hover:border-accent hover:text-ink">
          <ArrowLeft size={14} /> Back to Loomi
        </button>
      </div>
      <div className="px-4 pb-3">
        <div className="relative">
          <Search size={14} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted" />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find a skill or agent…" className="h-9 w-full rounded-xl border border-line bg-surface pl-8 pr-3 text-xs text-ink placeholder:text-muted focus:border-accent focus:outline-none" />
        </div>
      </div>
      <nav className="flex-1 space-y-6 overflow-y-auto px-4 pb-4">
        <Group title="Skills" kind="skill" items={f(skills)} active={active} onSelect={onSelect} onCreate={() => onCreate('skill')} />
        <Group title="Agents" kind="agent" items={f(agents)} active={active} onSelect={onSelect} onCreate={() => onCreate('agent')} />
      </nav>
      <div className="m-4 rounded-2xl border border-line/70 bg-surface p-3.5 text-[11px] leading-relaxed text-muted shadow-sm">
        <p><span className="font-bold text-accent">Skill</span> — one document, one result.</p>
        <p className="mt-1"><span className="font-bold text-violet">Agent</span> — several subagents on one Zoho record.</p>
      </div>
    </aside>
  );
}

/** Mobile pipeline picker (sidebar is hidden < md). */
export function PipelineSwitcher({ pipelines, active, onSelect }) {
  return (
    <div className="-mx-1 flex gap-1.5 overflow-x-auto px-1 pb-3 md:hidden">
      {pipelines.map((p) => (
        <button key={p.slug} onClick={() => onSelect(p.slug)}
          className={`flex-none rounded-full border px-3.5 py-1.5 text-xs font-bold ${active === p.slug ? 'border-accent bg-accent text-accent-ink shadow' : 'border-line bg-surface text-muted'}`}>{p.name}</button>
      ))}
    </div>
  );
}