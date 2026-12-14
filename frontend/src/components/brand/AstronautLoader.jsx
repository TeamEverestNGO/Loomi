import { useEffect, useState } from 'react';

const ASTRONAUTS = [
  '/astronaut-loader.svg',
  '/astronaut-1.svg',
  '/astronaut-2.svg',
  '/astronaut-3.svg',
];

export default function AstronautLoader({ size = 'lg', label, sublabel, className = '' }) {
  const [idx, setIdx] = useState(() => Math.floor(Math.random() * ASTRONAUTS.length));

  useEffect(() => {
    const id = window.setInterval(() => {
      setIdx((i) => (i + 1) % ASTRONAUTS.length);
    }, 2200);
    return () => window.clearInterval(id);
  }, []);

  const sm = size === 'sm';
  const ringCls = sm ? 'h-20 w-20 border-b-[3px] border-t-[3px]' : 'h-32 w-32 border-b-4 border-t-4';
  const innerCls = sm ? 'h-16 w-16 p-1' : 'h-28 w-28 p-1.5';

  return (
    <div className={`flex flex-col items-center gap-3 ${className}`} role="status">
      <div className="relative flex items-center justify-center">
        <div className={`absolute animate-spin rounded-full border-accent ${ringCls}`} />
        <div className={`grid place-items-center overflow-hidden rounded-full bg-surface/65 backdrop-blur-md shadow-sm ${innerCls}`}>
          <img
            src={ASTRONAUTS[idx]}
            alt=""
            className="h-full w-full rounded-full object-contain transition-opacity duration-300"
          />
        </div>
      </div>
      {(label || sublabel) && (
        <div className="rounded-2xl bg-surface/75 px-3.5 py-1.5 text-center backdrop-blur-md">
          {label && <p className="font-display text-sm font-bold tracking-tight text-ink">{label}</p>}
          {sublabel && <p className="mt-0.5 text-xs text-muted">{sublabel}</p>}
        </div>
      )}
    </div>
  );
}
