import { ChevronRight } from 'lucide-react';

/**
 * PageNavbar — common top header for Zoho Extractions and other Loomi views.
 *
 * What makes it different:
 *  - A tone-coloured dot-grid field fades in from the right, so every skill/agent screen has its own colour identity.
 *  - A thin tone-coloured rule runs along the top edge.
 *  - A subtitle like "WorkDrive folder → Loomi DB" is drawn as a source → destination flow, not a grey sentence.
 *  - On scroll the bar condenses: breadcrumb and subtitle fold away, the icon and title shrink, and the page gets more room.
 *
 * Props (all optional except title):
 *   top, icon, iconTone, breadcrumb[], title, badge, subtitle, actions, tabs, bottom,
 *   elevated (true once the page below has scrolled → condensed mode), loading, className
 */
const TONE = {
  accent: { tile: 'bg-accent/12 text-accent ring-accent/25', rule: 'from-accent', field: 'text-accent', glow: 'bg-accent/25', chip: 'border-accent/25 bg-accent/8 text-ink' },
  violet: { tile: 'bg-violet/12 text-violet ring-violet/25', rule: 'from-violet', field: 'text-violet', glow: 'bg-violet/25', chip: 'border-violet/25 bg-violet/8 text-ink' },
  ok: { tile: 'bg-ok/12 text-ok ring-ok/25', rule: 'from-ok', field: 'text-ok', glow: 'bg-ok/25', chip: 'border-ok/25 bg-ok/8 text-ink' },
  marker: { tile: 'bg-marker/12 text-marker ring-marker/25', rule: 'from-marker', field: 'text-marker', glow: 'bg-marker/25', chip: 'border-marker/25 bg-marker/8 text-ink' },
  muted: { tile: 'bg-sunk text-muted ring-line', rule: 'from-muted', field: 'text-muted', glow: 'bg-sunk', chip: 'border-line bg-sunk text-ink' },
};

const FADE = 'linear-gradient(to left, rgba(0,0,0,0.9), rgba(0,0,0,0) 65%)';

/** Folds its children away smoothly without needing a fixed height. */
function Fold({ open, children }) {
  return (
    <div className={`grid transition-[grid-template-rows,opacity] duration-300 ease-out motion-reduce:transition-none ${open ? 'grid-rows-[1fr] opacity-100' : 'grid-rows-[0fr] opacity-0'}`}>
      <div className="min-h-0 overflow-hidden">{children}</div>
    </div>
  );
}

/** "A → B → C" becomes chips joined by arrows. Anything else stays plain text. */
function Flow({ text, chip }) {
  const parts = String(text).split(/\s+→\s+/).filter(Boolean);
  if (parts.length < 2) {
    return <p className="mt-1 max-w-[70ch] truncate text-xs text-muted" title={text}>{text}</p>;
  }
  return (
    <p className="mt-1.5 flex min-w-0 flex-wrap items-center gap-1.5 text-[11px]" title={text}>
      {parts.map((part, i) => (
        <span key={i} className="inline-flex min-w-0 items-center gap-1.5">
          {i > 0 && <span aria-hidden="true" className="text-muted">→</span>}
          <span className={`max-w-[26ch] truncate rounded-md border px-2 py-0.5 font-medium ${i === 0 ? chip : 'border-line bg-surface text-muted'}`}>{part}</span>
        </span>
      ))}
    </p>
  );
}

export default function PageNavbar({
  top,
  icon: Icon,
  iconTone = 'accent',
  breadcrumb,
  title,
  badge,
  subtitle,
  actions,
  tabs,
  bottom,
  elevated = false,
  loading = false,
  className = '',
}) {
  const t = TONE[iconTone] || TONE.accent;
  const compact = elevated;

  return (
    <header
      className={`relative z-20 flex-none overflow-hidden border-b bg-surface/75 px-4 backdrop-blur-xl transition-shadow duration-300 sm:px-8 ${
        compact ? 'border-line shadow-[0_10px_24px_-16px_rgba(0,0,0,0.4)]' : 'border-line/80'
      } ${className}`}
    >
      {/* identity rule along the top edge */}
      <span aria-hidden="true" className={`pointer-events-none absolute inset-x-0 top-0 h-[3px] bg-gradient-to-r ${t.rule} via-transparent to-transparent opacity-80`} />

      {/* dot-grid field, fading in from the right */}
      <span
        aria-hidden="true"
        className={`pointer-events-none absolute inset-0 opacity-[0.16] ${t.field} transition-opacity duration-300 ${compact ? 'opacity-[0.07]' : ''}`}
        style={{
          backgroundImage: 'radial-gradient(currentColor 1px, transparent 1.2px)',
          backgroundSize: '14px 14px',
          WebkitMaskImage: FADE,
          maskImage: FADE,
        }}
      />
      <span aria-hidden="true" className={`pointer-events-none absolute -right-16 -top-20 h-56 w-56 rounded-full blur-3xl ${t.glow} opacity-40`} />

      <div className="relative pt-3 sm:pt-4">
        {top}

        <Fold open={!compact && breadcrumb?.length > 0}>
          <nav aria-label="Breadcrumb" className="mb-2.5 hidden items-center gap-1 text-[11px] font-medium text-muted sm:flex">
            {breadcrumb?.map((b, i) => (
              <span key={i} className="inline-flex items-center gap-1">
                {i > 0 && <ChevronRight size={11} className="opacity-60" />}
                <span className={i === breadcrumb.length - 1 ? 'rounded-md bg-sunk px-1.5 py-0.5 text-ink/80' : ''}>{b}</span>
              </span>
            ))}
          </nav>
        </Fold>

        <div className={`flex flex-wrap items-center justify-between gap-3 transition-[padding] duration-300 ${compact ? 'pb-2.5' : 'pb-4'}`}>
          <div className="flex min-w-0 items-center gap-4">
            {Icon && (
              <div className="relative flex-none">
                <div className={`grid place-items-center rounded-2xl ring-1 transition-all duration-300 ${t.tile} ${compact ? 'h-9 w-9' : 'h-14 w-14'}`}>
                  <Icon size={compact ? 16 : 24} />
                </div>
              </div>
            )}
            <div className="min-w-0">
              {loading ? (
                <div className="space-y-2" aria-hidden="true">
                  <div className="h-6 w-44 animate-pulse rounded bg-sunk motion-reduce:animate-none" />
                  <div className="h-3 w-60 animate-pulse rounded bg-sunk motion-reduce:animate-none" />
                </div>
              ) : (
                <>
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                    <h1 className={`truncate font-semibold tracking-tight text-ink transition-[font-size] duration-300 ${compact ? 'text-base' : 'text-2xl sm:text-[28px] sm:leading-9'}`}>{title}</h1>
                    {badge}
                  </div>
                  {subtitle && (
                    <Fold open={!compact}>
                      <Flow text={subtitle} chip={t.chip} />
                    </Fold>
                  )}
                </>
              )}
            </div>
          </div>
          {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
        </div>

        {tabs}
        {bottom}
      </div>
    </header>
  );
}