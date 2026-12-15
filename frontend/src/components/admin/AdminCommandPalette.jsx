import { CornerDownLeft, Search } from 'lucide-react';
import { KBD, T } from './studioKit';

export default function AdminCommandPalette({
  open, onClose, query, setQuery, idx, setIdx, items, onRun, inputRef,
}) {
  if (!open) return null;
  return (
    <div
      className="fixed inset-0 z-[60] flex items-start justify-center bg-black/40 px-4 pt-[14vh] backdrop-blur-[2px]"
      onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}
      role="dialog"
      aria-modal="true"
      aria-label="Command palette"
    >
      <div className={`w-full max-w-lg overflow-hidden rounded-xl border shadow-2xl ${T.line} ${T.base}`}>
        <div className={`flex items-center gap-2 border-b px-3 ${T.line}`}>
          <Search size={15} className={T.muted} />
          <input
            ref={inputRef}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'ArrowDown') { e.preventDefault(); setIdx((i) => Math.min(items.length - 1, i + 1)); }
              else if (e.key === 'ArrowUp') { e.preventDefault(); setIdx((i) => Math.max(0, i - 1)); }
              else if (e.key === 'Enter') { e.preventDefault(); onRun(items[idx]); }
              else if (e.key === 'Escape') onClose();
            }}
            placeholder="Jump to a table, section or action"
            aria-label="Command palette search"
            className="h-12 flex-1 bg-transparent text-sm outline-none placeholder:text-[#a1a1aa]"
          />
          <kbd className={KBD}>Esc</kbd>
        </div>
        <ul className="max-h-80 overflow-y-auto p-1.5" role="listbox">
          {items.length === 0 && (
            <li className={`px-3 py-8 text-center text-xs ${T.muted}`}>Nothing matches “{query}”.</li>
          )}
          {items.map((item, i) => (
            <li
              key={item.id}
              role="option"
              aria-selected={i === idx}
              onMouseEnter={() => setIdx(i)}
              onClick={() => onRun(item)}
              ref={i === idx ? (el) => el?.scrollIntoView({ block: 'nearest' }) : undefined}
              className={`flex cursor-pointer items-center gap-2.5 rounded-md px-2.5 py-2 text-xs ${i === idx ? T.selected : ''}`}
            >
              <item.Icon size={14} className={i === idx ? 'text-[#d97736]' : T.muted} />
              <span className={`flex-1 truncate ${item.mono ? 'font-mono' : 'font-medium'}`}>{item.label}</span>
              <span className={`text-[11px] ${T.muted}`}>{item.hint}</span>
              {i === idx && <CornerDownLeft size={12} className={T.muted} />}
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
