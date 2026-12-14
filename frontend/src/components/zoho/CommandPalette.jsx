import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, Bot, CornerDownLeft, LayoutDashboard, ListChecks, Plus, Search, SearchX, Sparkles } from 'lucide-react';

const isMac = typeof navigator !== 'undefined' && /mac|iphone|ipad/i.test(navigator.platform || navigator.userAgent || '');
export const MOD_KEY = isMac ? '⌘' : 'Ctrl';

/**
 * Quick switcher (⌘K / Ctrl+K). Jump to any skill or agent, switch tab, create one, or go back.
 *   open, onClose, skills, agents, activeSlug, onSelect(slug), onTab(id), onCreate(kind), onBack?
 */
export default function CommandPalette({ open, onClose, skills, agents, activeSlug, onSelect, onTab, onCreate, onBack }) {
  const [q, setQ] = useState('');
  const [idx, setIdx] = useState(0);
  const inputRef = useRef(null);
  const listRef = useRef(null);

  const items = useMemo(() => {
    const all = [
      ...skills.map((p) => ({ id: `s:${p.slug}`, group: 'Skills', label: p.name, hint: p.slug === activeSlug ? 'Current' : 'Open', icon: Sparkles, tone: 'text-accent', run: () => onSelect(p.slug) })),
      ...agents.map((p) => ({ id: `a:${p.slug}`, group: 'Agents', label: p.name, hint: p.slug === activeSlug ? 'Current' : 'Open', icon: Bot, tone: 'text-violet', run: () => onSelect(p.slug) })),
      { id: 'tab:dashboard', group: 'Go to', label: 'Dashboard', hint: 'Tab', icon: LayoutDashboard, run: () => onTab('dashboard') },
      { id: 'tab:extractions', group: 'Go to', label: 'Extractions list', hint: 'Tab', icon: ListChecks, run: () => onTab('extractions') },
      { id: 'new:skill', group: 'Create', label: 'New skill', hint: 'One document, one result', icon: Plus, run: () => onCreate('skill') },
      { id: 'new:agent', group: 'Create', label: 'New agent', hint: 'Several subagents', icon: Plus, run: () => onCreate('agent') },
      ...(onBack ? [{ id: 'back', group: 'Go to', label: 'Back to Loomi', hint: '', icon: ArrowLeft, run: onBack }] : []),
    ];
    const n = q.trim().toLowerCase();
    return n ? all.filter((i) => i.label.toLowerCase().includes(n) || i.group.toLowerCase().includes(n)) : all;
  }, [q, skills, agents, activeSlug, onSelect, onTab, onCreate, onBack]);

  useEffect(() => { if (open) { setQ(''); setIdx(0); setTimeout(() => inputRef.current?.focus(), 0); } }, [open]);
  useEffect(() => { setIdx(0); }, [q]);
  useEffect(() => { listRef.current?.querySelector('[data-active="true"]')?.scrollIntoView({ block: 'nearest' }); }, [idx]);

  if (!open) return null;

  const run = (item) => { onClose(); item?.run(); };
  const onKeyDown = (e) => {
    if (e.key === 'Escape') { e.preventDefault(); onClose(); }
    else if (e.key === 'ArrowDown') { e.preventDefault(); setIdx((i) => (items.length ? (i + 1) % items.length : 0)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setIdx((i) => (items.length ? (i - 1 + items.length) % items.length : 0)); }
    else if (e.key === 'Enter') { e.preventDefault(); run(items[idx]); }
  };

  let lastGroup = null;
  return (
    <div className="fixed inset-0 z-[100] grid place-items-start justify-items-center bg-ink/30 px-4 pt-[12vh] backdrop-blur-[2px]" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div role="dialog" aria-modal="true" aria-label="Quick switcher" onKeyDown={onKeyDown}
        className="w-full max-w-lg overflow-hidden rounded-2xl border border-line bg-surface shadow-2xl">
        <div className="flex items-center gap-3 border-b border-line/70 px-4">
          <Search size={16} className="flex-none text-muted" />
          <input ref={inputRef} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Jump to a skill, agent or action…"
            role="combobox" aria-expanded="true" aria-controls="cmd-list" aria-activedescendant={items[idx] ? `cmd-${items[idx].id}` : undefined}
            className="h-12 w-full bg-transparent text-sm text-ink placeholder:text-muted focus:outline-none" />
          <kbd className="flex-none rounded border border-line px-1.5 py-0.5 font-mono text-[10px] text-muted">Esc</kbd>
        </div>
        <ul id="cmd-list" ref={listRef} role="listbox" className="max-h-[50vh] overflow-y-auto p-2">
          {items.length === 0 && (
            <li className="px-4 py-10 text-center text-xs text-muted">
              <SearchX size={18} className="mx-auto mb-2" />Nothing matches “{q.trim()}”.
            </li>
          )}
          {items.map((it, i) => {
            const header = it.group !== lastGroup;
            lastGroup = it.group;
            const Icon = it.icon;
            const on = i === idx;
            return (
              <li key={it.id} role="presentation">
                {header && <p className="px-3 pb-1 pt-2.5 text-[11px] font-semibold text-muted">{it.group}</p>}
                <button id={`cmd-${it.id}`} role="option" aria-selected={on} data-active={on} type="button"
                  onMouseMove={() => setIdx(i)} onClick={() => run(it)}
                  className={`flex w-full items-center gap-3 rounded-xl px-3 py-2 text-left text-[13px] transition ${on ? 'bg-accent/12 text-ink' : 'text-ink/85'}`}>
                  <span className={`grid h-7 w-7 flex-none place-items-center rounded-lg bg-sunk ${it.tone || 'text-muted'}`}><Icon size={14} /></span>
                  <span className="min-w-0 flex-1 truncate font-medium">{it.label}</span>
                  {it.hint && <span className="flex-none text-[11px] text-muted">{it.hint}</span>}
                  {on && <CornerDownLeft size={13} className="flex-none text-accent" />}
                </button>
              </li>
            );
          })}
        </ul>
        <div className="flex items-center gap-4 border-t border-line/70 bg-sunk/40 px-4 py-2 text-[11px] text-muted">
          <span><kbd className="font-mono">↑↓</kbd> move</span>
          <span><kbd className="font-mono">↵</kbd> open</span>
          <span className="ml-auto">{MOD_KEY} K anywhere</span>
        </div>
      </div>
    </div>
  );
}