import { useEffect, useState } from 'react';
import { AlertTriangle, Check, Clock, Copy, Eye, FileText, GraduationCap, Loader2, RotateCw } from 'lucide-react';
import { MarkdownBody } from './MarkdownBody';
import { focus, iconBtn, pillBtn } from './chatUtils';

export function TypedText({ text, onDone }) {
  const [n, setN] = useState(0);
  useEffect(() => {
    let raf;
    let i = 0;
    const step = Math.max(8, Math.ceil(text.length / 75));
    const tick = () => {
      i = Math.min(text.length, i + step);
      setN(i);
      if (i < text.length) raf = requestAnimationFrame(tick);
      else onDone?.();
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [text]);
  return (
    <div onClick={onDone} title="Click to show full response immediately" className="cursor-pointer">
      <MarkdownBody text={text.slice(0, n)} />
      <span className="cx-caret" />
    </div>
  );
}

export function UserBubble({ children }) {
  return (
    <div className="ml-auto w-fit max-w-full rounded-[18px] bg-sunk px-4 py-2.5 text-[14.5px] leading-relaxed text-ink">
      <p className="whitespace-pre-wrap break-words">{children}</p>
    </div>
  );
}

export function Thumb({ src, name, onOpen, scanning }) {
  return (
    <button
      type="button"
      onClick={() => onOpen(src)}
      title={`${name} — click to enlarge`}
      className={`relative h-16 w-16 cursor-zoom-in overflow-hidden rounded-xl border border-line/70 bg-surface transition hover:border-line hover:shadow-sm ${focus}`}>
      <img src={src} alt={name} className="h-full w-full object-cover" />
      {scanning && <span className="cx-scan absolute inset-0 rounded-xl" aria-hidden="true" />}
    </button>
  );
}

export function FileChip({ name, icon: Icon = FileText }) {
  const ext = (String(name || '').match(/\.([a-z0-9]+)$/i)?.[1] || 'file').toUpperCase();
  return (
    <div className="inline-flex max-w-[16rem] items-center gap-2.5 rounded-xl border border-line/70 bg-surface py-2 pl-2 pr-3.5">
      <span className="grid h-9 w-9 flex-none place-items-center rounded-lg bg-sunk text-muted"><Icon size={16} /></span>
      <span className="min-w-0">
        <span className="block truncate text-xs font-semibold text-ink">{name}</span>
        <span className="block text-[10.5px] font-medium text-muted">{ext}</span>
      </span>
    </div>
  );
}

export function Sources({ sources, className = '' }) {
  if (!sources?.length) return null;
  return (
    <div className={`flex flex-wrap gap-1.5 ${className}`}>
      {sources.map((s, idx) => (
        <a
          key={idx}
          href={s.url}
          target="_blank"
          rel="noreferrer"
          className={`inline-flex max-w-xs items-center gap-1.5 rounded-lg border border-line/70 bg-surface px-2.5 py-1 text-[11px] font-medium text-ink/80 transition hover:border-line hover:text-accent ${focus}`}>
          <span className="font-mono text-[9px] text-muted">{idx + 1}</span>
          <span className="truncate">{s.title || s.url}</span>
        </a>
      ))}
    </div>
  );
}

export function ErrorNote({ title, detail, onRetry }) {
  return (
    <div role="alert" className="flex items-start gap-2.5 rounded-xl border border-danger/30 bg-danger/5 px-3.5 py-3">
      <AlertTriangle size={15} className="mt-0.5 flex-none text-danger" />
      <div className="min-w-0 flex-1">
        <p className="text-sm font-semibold text-danger">{title}</p>
        {detail && <p className="mt-0.5 break-words text-xs text-danger/85">{detail}</p>}
      </div>
      {onRetry && (
        <button onClick={onRetry} className={`${pillBtn} flex-none`}>
          <RotateCw size={12} /> Retry
        </button>
      )}
    </div>
  );
}

export function ModelTabs({ results, activeId, onSelect }) {
  return (
    <div role="group" aria-label="Models" className="flex flex-wrap gap-1">
      {results.map((r) => {
        const on = r.id === activeId;
        return (
          <button
            key={r.id}
            type="button"
            aria-pressed={on}
            onClick={() => onSelect(r.id)}
            className={`inline-flex items-center gap-1.5 rounded-lg !border-0 px-2.5 py-1 text-xs font-medium transition ${focus} ${
              on ? '!bg-sunk !text-ink ring-1 ring-line/80' : '!bg-transparent text-muted hover:!bg-sunk/60 hover:text-ink'
            }`}>
            {r.status === 'running' && <Loader2 size={11} className="animate-spin" />}
            {r.status === 'done' && <Check size={11} className="text-ok" />}
            {r.status === 'error' && <AlertTriangle size={11} className="text-danger" />}
            {r.status === 'queued' && <Clock size={11} />}
            {r.label}
          </button>
        );
      })}
    </div>
  );
}

export function ActionRow({ show, copied, onCopy, onOpen, onRetry, onTrain, meta }) {
  return (
    <div className="cx-actions -ml-1.5 flex items-center gap-0.5" data-show={show || undefined}>
      <button onClick={onCopy} aria-label={copied ? 'Copied' : 'Copy'} title={copied ? 'Copied' : 'Copy'} className={iconBtn}>
        {copied ? <Check size={14} className="text-ok" /> : <Copy size={14} />}
      </button>
      {onOpen && (
        <button onClick={onOpen} aria-label="Open in side panel" title="Open in side panel (table, edit, original)" className={iconBtn}>
          <Eye size={14} />
        </button>
      )}
      {onRetry && (
        <button onClick={onRetry} aria-label="Run again" title="Run again" className={iconBtn}>
          <RotateCw size={14} />
        </button>
      )}
      {onTrain && (
        <button onClick={onTrain} aria-label="Save for self-training" title="Save for self-training" className={iconBtn}>
          <GraduationCap size={14} />
        </button>
      )}
      {meta && <span className="ml-1.5 truncate font-mono text-[11px] text-muted/70">{meta}</span>}
    </div>
  );
}
