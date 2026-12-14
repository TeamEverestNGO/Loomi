import { useEffect, useState } from 'react';
import {
  Filter,
  Maximize2,
  RotateCcw,
  RotateCw,
  ScanLine,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { getCategoryMeta, prettyLabel } from '../../lib/parse';

const ToolButton = ({ label, onClick, on, children, shortcut }) => (
  <button
    onClick={onClick}
    aria-label={label}
    title={shortcut ? `${label} (${shortcut})` : label}
    aria-pressed={on}
    className={`grid h-8 w-8 place-items-center rounded-full border transition-all backdrop-blur-md ${
      on
        ? 'border-accent bg-accent/15 text-accent shadow-sm'
        : 'border-accent/20 bg-white/40 dark:bg-white/10 text-muted hover:border-accent/50 hover:text-ink active:scale-95'
    }`}>
    {children}
  </button>
);

export default function ScanPane({ job, blocks, active, setActive }) {
  const [zoom, setZoom] = useState(1);
  const [rotation, setRotation] = useState(0);
  const [overlay, setOverlay] = useState(true);
  const [activeCategory, setActiveCategory] = useState('ALL');
  const [hoveredBox, setHoveredBox] = useState(null);

  // Keyboard shortcuts within scan viewer
  useEffect(() => {
    const onKey = (e) => {
      if (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA') return;
      if (e.key === 'o' || e.key === 'O') setOverlay((v) => !v);
      if (e.key === 'r' || e.key === 'R') {
        if (e.shiftKey) setRotation((r) => (r - 90 + 360) % 360);
        else setRotation((r) => (r + 90) % 360);
      }
      if (e.key === '+' || e.key === '=') setZoom((z) => Math.min(4, +(z + 0.25).toFixed(2)));
      if (e.key === '-' || e.key === '_') setZoom((z) => Math.max(0.5, +(z - 0.25).toFixed(2)));
      if (e.key === '0') setZoom(1);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  if (!job.url) {
    return (
      <div className="grid place-items-center border-line bg-sunk/50 p-8 text-center text-sm text-muted lg:border-r">
        <div className="max-w-xs space-y-2">
          <p className="font-semibold text-ink">PDF Document Preview</p>
          <p className="text-xs">
            Extracted text and structured tables are rendered in the panel on the right.
          </p>
        </div>
      </div>
    );
  }

  // Extract unique categories from blocks
  const categories = [
    'ALL',
    ...new Set(
      blocks
        .filter((b) => b.box)
        .map((b) => getCategoryMeta(b.label).name)
    ),
  ];

  const visibleBlocks = blocks.filter((b) => {
    if (!b.box) return false;
    if (activeCategory === 'ALL') return true;
    return getCategoryMeta(b.label).name === activeCategory;
  });

  return (
    <section className="flex min-h-[340px] min-w-0 flex-col border-accent/15 bg-transparent lg:border-r">
      {/* Top Toolbar */}
      <div className="hv-chrome-bar !rounded-none !shadow-none flex flex-wrap items-center gap-1.5 border-b border-accent/15 px-3 py-2">
        {/* Zoom Group */}
        <ToolButton
          label="Zoom out"
          shortcut="-"
          onClick={() => setZoom((z) => Math.max(0.5, +(z - 0.25).toFixed(2)))}>
          <ZoomOut size={15} />
        </ToolButton>

        <span className="w-12 text-center font-mono text-xs font-semibold text-muted">
          {Math.round(zoom * 100)}%
        </span>

        <ToolButton
          label="Zoom in"
          shortcut="+"
          onClick={() => setZoom((z) => Math.min(4, +(z + 0.25).toFixed(2)))}>
          <ZoomIn size={15} />
        </ToolButton>

        <ToolButton label="Reset zoom" shortcut="0" onClick={() => setZoom(1)}>
          <Maximize2 size={14} />
        </ToolButton>

        <span className="h-4 w-px bg-line mx-1" />

        {/* Rotation Group */}
        <ToolButton
          label="Rotate counter-clockwise"
          shortcut="Shift+R"
          onClick={() => setRotation((r) => (r - 90 + 360) % 360)}>
          <RotateCcw size={14} />
        </ToolButton>

        <ToolButton
          label="Rotate clockwise"
          shortcut="R"
          onClick={() => setRotation((r) => (r + 90) % 360)}>
          <RotateCw size={14} />
        </ToolButton>

        <span className="h-4 w-px bg-line mx-1" />

        {/* Overlay Toggle */}
        <ToolButton
          label={overlay ? 'Hide bounding boxes' : 'Show bounding boxes'}
          shortcut="O"
          on={overlay}
          onClick={() => setOverlay((o) => !o)}>
          <ScanLine size={15} />
        </ToolButton>

        {/* Category Filter Pills (if multiple categories exist) */}
        {categories.length > 2 && overlay && (
          <div className="ml-auto hidden xl:flex items-center gap-1">
            <Filter size={12} className="text-muted mr-1" />
            {categories.map((cat) => (
              <button
                key={cat}
                onClick={() => setActiveCategory(cat)}
                className={`rounded-md px-2 py-0.5 font-mono text-[10px] font-semibold transition-all ${
                  activeCategory === cat
                    ? 'bg-accent text-accent-ink shadow-sm'
                    : 'bg-surface border border-line text-muted hover:text-ink'
                }`}>
                {cat}
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Canvas Viewport */}
      <div className="relative min-h-0 flex-1 overflow-auto p-4 flex items-center justify-center">
        <div
          className="relative transition-transform duration-200 ease-out origin-center"
          style={{
            width: `${zoom * 100}%`,
            maxWidth: `${Math.max(100, zoom * 100)}%`,
            transform: `rotate(${rotation}deg)`,
          }}>
          <div className="relative overflow-hidden rounded-xl border border-line/80 bg-white shadow-md leading-[0]">
            <img
              src={job.url}
              alt={job.file?.name || 'Document scan'}
              className="block w-full object-contain pointer-events-none select-none"
              draggable={false}
            />

            {/* Bounding Box Highlights */}
            {overlay &&
              visibleBlocks.map((b) => {
                const [x0, y0, x1, y1] = b.box;
                const left = Math.min(x0, x1) / 10;
                const top = Math.min(y0, y1) / 10;
                const width = Math.max(0.5, Math.abs(x1 - x0)) / 10;
                const height = Math.max(0.5, Math.abs(y1 - y0)) / 10;
                const isSelected = active === b.idx;
                const meta = getCategoryMeta(b.label);

                return (
                  <div
                    key={b.idx}
                    role="button"
                    tabIndex={0}
                    aria-label={`${meta.name}: ${prettyLabel(b.label)}`}
                    onMouseEnter={() => {
                      setActive(b.idx, 'scan');
                      setHoveredBox({ b, meta, left, top });
                    }}
                    onMouseLeave={() => {
                      setActive(null);
                      setHoveredBox(null);
                    }}
                    onClick={() => setActive(b.idx, 'scan')}
                    className={`absolute rounded transition-all cursor-pointer ${
                      isSelected
                        ? `z-30 border-2 ${meta.activeBorder} ${meta.activeBg} shadow-lg ring-2 ring-accent/40`
                        : `border ${meta.border} ${meta.bg} hover:border-2 hover:${meta.activeBorder} hover:z-20`
                    }`}
                    style={{
                      left: `${left}%`,
                      top: `${top}%`,
                      width: `${width}%`,
                      height: `${height}%`,
                    }}>
                    {/* Small category tag chip on active */}
                    {isSelected && (
                      <span className="absolute -top-5 left-0 z-40 rounded bg-ink px-1.5 py-0.5 font-mono text-[9px] font-bold text-canvas shadow-md whitespace-nowrap">
                        {meta.name} #{b.idx + 1}
                      </span>
                    )}
                  </div>
                );
              })}
          </div>
        </div>

        {/* Floating Tooltip when hovering over a box */}
        {hoveredBox && (
          <div
            className="pointer-events-none fixed z-50 rounded-lg border border-line bg-surface/95 px-3 py-1.5 shadow-xl backdrop-blur-md text-xs"
            style={{
              bottom: '24px',
              left: '50%',
              transform: 'translateX(-50%)',
            }}>
            <div className="flex items-center gap-2">
              <span
                className="h-2 w-2 rounded-full"
                style={{ backgroundColor: hoveredBox.meta.color }}
              />
              <span className="font-bold text-ink">{hoveredBox.meta.name}</span>
              <span className="font-mono text-[10px] text-muted">
                [{hoveredBox.b.box.join(', ')}]
              </span>
            </div>
            {hoveredBox.b.plain && (
              <p className="mt-1 max-w-sm truncate text-[11px] text-muted">
                {hoveredBox.b.plain.slice(0, 90)}...
              </p>
            )}
          </div>
        )}
      </div>
    </section>
  );
}
