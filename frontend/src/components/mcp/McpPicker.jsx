import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, Plug, Settings2 } from 'lucide-react';

const focus =
  'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent';

export default function McpPicker({
  connectors = [],
  selectedIds = [],
  onToggle,
  onManage,
}) {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState({ right: 16, top: 0, openUp: false });
  const rootRef = useRef(null);
  const menuRef = useRef(null);

  const enabledConnectors = connectors.filter((c) => c.enabled !== false);
  const activeCount = selectedIds.filter((id) => enabledConnectors.some((c) => c.id === id)).length;

  const updatePosition = () => {
    if (!rootRef.current) return;
    const r = rootRef.current.getBoundingClientRect();
    const openUp = window.innerHeight - r.bottom < 280;
    setPos({
      right: Math.max(8, window.innerWidth - r.right),
      ...(openUp ? { bottom: window.innerHeight - r.top + 8 } : { top: r.bottom + 8 }),
      openUp,
    });
  };

  useEffect(() => {
    if (!open) return;
    updatePosition();
    const onDown = (e) => {
      if (rootRef.current?.contains(e.target) || menuRef.current?.contains(e.target)) return;
      setOpen(false);
    };
    const onKey = (e) => { if (e.key === 'Escape') setOpen(false); };
    const onMove = () => updatePosition();
    document.addEventListener('mousedown', onDown);
    window.addEventListener('keydown', onKey);
    window.addEventListener('resize', onMove);
    window.addEventListener('scroll', onMove, true);
    return () => {
      document.removeEventListener('mousedown', onDown);
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('resize', onMove);
      window.removeEventListener('scroll', onMove, true);
    };
  }, [open]);

  const menu = open && typeof document !== 'undefined'
    ? createPortal(
        <div
          ref={menuRef}
          role="dialog"
          aria-label="MCP connectors"
          className={`fixed z-[9999] w-64 max-h-[min(22rem,70vh)] overflow-y-auto rounded-2xl p-2 animate-scaleIn ${
            pos.openUp ? 'origin-bottom-right' : 'origin-top-right'
          }`}
          style={{
            right: `${pos.right}px`,
            ...(pos.openUp ? { bottom: `${pos.bottom}px` } : { top: `${pos.top}px` }),
            background: 'linear-gradient(165deg, rgba(80, 52, 36, 0.96), rgba(52, 33, 22, 0.98))',
            backdropFilter: 'blur(28px) saturate(1.5)',
            WebkitBackdropFilter: 'blur(28px) saturate(1.5)',
            boxShadow: 'inset 0 1px 0 rgba(255, 240, 224, 0.24), inset 0 0 0 1px rgba(222, 178, 138, 0.30), 0 22px 50px -12px rgba(32, 18, 10, 0.6)',
          }}>
          <p className="px-2.5 pb-1 pt-1 text-[10.5px] font-semibold tracking-wide text-[#dec0a4]/80">
            MCP Connectors
          </p>
          {enabledConnectors.length === 0 ? (
            <p className="px-2.5 py-2 text-xs text-[#faf3eb]/70">
              No active connectors yet. Add Zoho MCP or Notion MCP below.
            </p>
          ) : (
            enabledConnectors.map((c) => {
              const selected = selectedIds.includes(c.id);
              const tCount = Array.isArray(c.cached_tools) ? c.cached_tools.length : 0;
              return (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => onToggle?.(c.id)}
                  className={`flex w-full items-center gap-2 rounded-xl px-2.5 py-1.5 text-left text-[12.5px] font-medium transition-colors ${focus} ${
                    selected ? 'bg-white/15 text-white font-semibold' : 'text-[#faf3eb]/90 hover:bg-white/10 hover:text-white'
                  }`}>
                  <span className="grid h-4 w-4 flex-none place-items-center text-[#ecc8a2]">
                    {selected ? <Check size={13} strokeWidth={2.5} /> : <Plug size={11} />}
                  </span>
                  <span className="min-w-0 flex-1 truncate">{c.name}</span>
                  {tCount > 0 && <span className="font-mono text-[10px] text-[#dec0a4]/75">{tCount}</span>}
                </button>
              );
            })
          )}
          {onManage && (
            <div className="mt-1 border-t border-white/10 pt-1">
              <button
                type="button"
                onClick={() => { setOpen(false); onManage(); }}
                className={`flex w-full items-center gap-2 rounded-xl px-2.5 py-1.5 text-left text-[12px] font-medium text-[#ecc8a2] hover:bg-white/10 ${focus}`}>
                <Settings2 size={12} />
                <span>Manage MCP connectors…</span>
              </button>
            </div>
          )}
        </div>,
        document.body
      )
    : null;

  return (
    <div ref={rootRef} className="relative">
      <button
        type="button"
        onClick={() => {
          if (!enabledConnectors.length && onManage) { onManage(); return; }
          if (!open) updatePosition();
          setOpen((v) => !v);
        }}
        aria-expanded={open}
        title={activeCount > 0 ? `${activeCount} MCP connector(s) active` : 'Connect Zoho, Notion, or custom MCP tools'}
        className={`inline-flex h-8 flex-none items-center gap-1 rounded-full border px-2.5 text-[11px] font-semibold transition-colors ${focus} ${
          activeCount > 0
            ? 'border-accent/60 bg-accent/15 text-accent shadow-sm'
            : 'border-accent/20 bg-accent/[0.06] text-muted hover:border-accent/40 hover:text-accent'
        }`}>
        <Plug size={12} />
        <span className="hidden sm:inline">{activeCount > 0 ? `MCP · ${activeCount}` : 'MCP'}</span>
      </button>
      {menu}
    </div>
  );
}
