import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  ArrowUp, Check, ChevronDown, Cloud, Cpu, FileText, Loader2, Mic, Paperclip, Sparkles, Trash2, UploadCloud, X,
} from 'lucide-react';
import GlyphMoundVoiceInput from './GlyphMoundVoiceInput';
import McpPicker from './mcp/McpPicker';
import {
  isAudioOrVideoFile as isAudioFile,
  isSupportedUploadFile as isSupported,
  MEDIA_ACCEPT,
  UNSUPPORTED_FILE_MSG,
} from '../lib/mediaFiles';

const focus =
  'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent';

const SUGGESTIONS = [
  'Only the line items',
  'Totals and tax only',
  'Keep tables as markdown',
  'Read the handwriting',
];
const AUDIO_SUGGESTIONS = ['Speaker-wise timeline', 'Short summary', 'Translate to English'];

const MAX_FILES = 10;

const size = (b = 0) =>
  b < 1024 * 1024 ? `${Math.max(1, Math.round(b / 1024))} KB` : `${(b / 1048576).toFixed(1)} MB`;

function ModelPicker({ textModel, onTextModel, localList, cloudList }) {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState({ right: 16, top: 0, openUp: false });
  const rootRef = useRef(null);
  const menuRef = useRef(null);

  const activeLabel = useMemo(() => {
    const all = [...localList, ...cloudList];
    return all.find((m) => m.id === textModel)?.label || textModel || 'Select model';
  }, [textModel, localList, cloudList]);

  const updatePosition = () => {
    if (!rootRef.current) return;
    const r = rootRef.current.getBoundingClientRect();
    const openUp = window.innerHeight - r.bottom < 300;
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
    const onKey = (e) => {
      if (e.key === 'Escape') setOpen(false);
    };
    const onScrollOrResize = () => updatePosition();
    document.addEventListener('mousedown', onDown);
    window.addEventListener('keydown', onKey);
    window.addEventListener('resize', onScrollOrResize);
    window.addEventListener('scroll', onScrollOrResize, true);
    return () => {
      document.removeEventListener('mousedown', onDown);
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('resize', onScrollOrResize);
      window.removeEventListener('scroll', onScrollOrResize, true);
    };
  }, [open]);

  const toggle = () => {
    if (!open) updatePosition();
    setOpen((v) => !v);
  };

  const choose = (val) => {
    onTextModel?.(val);
    setOpen(false);
  };

  const renderGroup = (title, items, kind) => {
    if (!items.length) return null;
    return (
      <div className="py-1 first:pt-0 last:pb-0">
        <p className="px-2.5 pb-1 pt-1.5 text-[10.5px] font-semibold tracking-wide text-[#dec0a4]/80">
          {title}
        </p>
        {items.map((item) => {
          const val = item.id;
          const label = item.label;
          const disabled = kind === 'cloud' && item.allowed === false;
          const selected = textModel === val;
          return (
            <button
              key={val}
              type="button"
              disabled={disabled}
              role="option"
              aria-selected={selected}
              onClick={() => !disabled && choose(val)}
              className={`flex w-full items-center gap-2 rounded-xl px-2.5 py-1.5 text-left text-[12.5px] font-medium transition-colors ${focus} ${
                disabled
                  ? 'cursor-not-allowed text-[#f5ebe0]/35'
                  : selected
                    ? 'bg-white/15 text-white font-semibold'
                    : 'text-[#faf3eb]/90 hover:bg-white/10 hover:text-white'
              }`}>
              <span className="grid h-4 w-4 flex-none place-items-center text-[#ecc8a2]">
                {selected ? <Check size={13} strokeWidth={2.5} /> : kind === 'cloud' ? <Cloud size={11} /> : null}
              </span>
              <span className="min-w-0 flex-1 truncate">
                {label}{disabled ? ' (limit/disabled)' : ''}
              </span>
            </button>
          );
        })}
      </div>
    );
  };

  const menu = open && typeof document !== 'undefined'
    ? createPortal(
        <div
          ref={menuRef}
          role="listbox"
          aria-label="Choose model"
          className={`fixed z-[9999] w-64 max-h-[min(24rem,70vh)] overflow-y-auto rounded-2xl p-2 animate-scaleIn ${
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
          {renderGroup('Local Ollama', localList, 'local')}
          {renderGroup('Cloud models', cloudList, 'cloud')}
        </div>,
        document.body
      )
    : null;

  return (
    <div ref={rootRef} className="relative">
      <button
        type="button"
        aria-label="Text model"
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={toggle}
        className={`inline-flex h-8 max-w-[175px] items-center gap-1.5 rounded-full border border-accent/25 bg-accent/[0.08] pl-2.5 pr-2.5 text-[11px] font-semibold text-ink transition-colors hover:border-accent/45 ${focus}`}>
        <Cpu size={11} className="flex-none text-accent" />
        <span className="truncate font-mono">{activeLabel}</span>
        <ChevronDown size={11} className={`flex-none text-muted transition-transform duration-150 ${open ? 'rotate-180' : ''}`} />
      </button>
      {menu}
    </div>
  );
}

/*
 * Message box for starting an extraction, audio transcription, or follow-up chat.
 * Files are staged here (attach, record, paste or drop). Nothing runs until Enter or the send button.
 */
export default function Composer({
  files = [], note = '', onNote, onAddFiles, onRemoveFile, onSend,
  compact = false, allowTextOnly = false,
  textModels = [], skilledModels = [], dots = [], textModel = '', onTextModel, onOpenDots,
  audioModel = 'large-v3-turbo',
  audioLang = 'auto', onAudioLang,
  mcpConnectors = [], selectedMcpIds = [], onToggleMcp, onManageMcp,
  sending = false, notify,
}) {
  const inputRef = useRef(null);
  const taRef = useRef(null);
  const prevCount = useRef(0);
  const depth = useRef(0);
  const [dragging, setDragging] = useState(false);
  const [voiceOpen, setVoiceOpen] = useState(false);
  const [atMenu, setAtMenu] = useState(null); // { start, end, query, idx }
  const [slashMenu, setSlashMenu] = useState(null); // { query, idx }

  const hasFiles = files.length > 0;
  const hasAudio = files.some(isAudioFile);
  const ready = (hasFiles || (allowTextOnly && note.trim().length > 0)) && !sending;
  const totalSize = files.reduce((n, f) => n + (f.size || 0), 0);

  const previews = useMemo(
    () => files.map((f) => ({ file: f, url: f.type?.startsWith('image/') ? URL.createObjectURL(f) : null })),
    [files]
  );
  useEffect(() => () => previews.forEach((p) => p.url && URL.revokeObjectURL(p.url)), [previews]);

  useEffect(() => {
    if (files.length > prevCount.current) taRef.current?.focus();
    prevCount.current = files.length;
  }, [files.length]);

  useEffect(() => {
    const el = taRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 176)}px`;
  }, [note]);

  const send = () => {
    if (sending) return;
    if (!ready) {
      notify?.(allowTextOnly ? 'Type a question or attach a file first.' : 'Attach a file first, then press Enter.');
      if (!allowTextOnly) inputRef.current?.click();
      return;
    }
    setVoiceOpen(false);
    onSend?.();
  };

  const accept = (list) => {
    const incoming = Array.from(list || []);
    let ok = incoming.filter(isSupported);
    if (ok.length < incoming.length) notify?.(UNSUPPORTED_FILE_MSG, 'error');
    const room = MAX_FILES - files.length;
    if (ok.length > room) {
      notify?.(`You can stage up to ${MAX_FILES} files at once.`, 'error');
      ok = ok.slice(0, Math.max(0, room));
    }
    if (ok.length) onAddFiles?.(ok);
  };

  const toggleMic = () => setVoiceOpen((o) => !o);

  const onPaste = (e) => {
    const pasted = Array.from(e.clipboardData?.files || []).filter(isSupported);
    if (pasted.length) { e.preventDefault(); accept(pasted); }
  };

  const drag = {
    onDragEnter: (e) => { if (e.dataTransfer?.types?.includes('Files')) { depth.current++; setDragging(true); } },
    onDragOver: (e) => e.preventDefault(),
    onDragLeave: () => { depth.current = Math.max(0, depth.current - 1); if (!depth.current) setDragging(false); },
    onDrop: (e) => { e.preventDefault(); e.stopPropagation(); depth.current = 0; setDragging(false); accept(e.dataTransfer.files); },
  };

  const localList = textModels.filter((m) => !m.is_cloud);
  const cloudList = textModels.filter((m) => m.is_cloud);
  const activeCloud = cloudList.find((m) => m.id === textModel);
  const hasModelPicker = textModels.length > 0;
  const isSkilledActive = String(textModel || '').startsWith('skill:');
  const isDotActive = String(textModel || '').startsWith('dot:');
  const activeDotObj = useMemo(() => {
    if (!isDotActive) return null;
    const did = Number(String(textModel).split(':')[1]);
    return dots.find((d) => d.id === did) || null;
  }, [isDotActive, textModel, dots]);
  const activeSkillObj = useMemo(() => {
    if (!isSkilledActive) return null;
    const sid = Number(String(textModel).split(':')[1]);
    return skilledModels.find((s) => s.id === sid) || null;
  }, [isSkilledActive, textModel, skilledModels]);
  const fallbackBaseModel = localList[0]?.id || textModels[0]?.id || '';
  const pickerModelId = activeDotObj?.base_model || activeSkillObj?.base_model || (!isDotActive && !isSkilledActive ? textModel : fallbackBaseModel);

  const atMatches = useMemo(() => {
    if (!atMenu) return [];
    const q = atMenu.query;
    return q ? dots.filter((d) => `${d.name} ${d.role_title}`.toLowerCase().includes(q)) : dots;
  }, [atMenu, dots]);

  const applySlashItem = (action) => {
    if (!slashMenu) return;
    const before = note.slice(0, slashMenu.start);
    const after = note.slice(slashMenu.end);
    onNote?.(`${before}${after}`.replace(/^\s+/, ''));
    setSlashMenu(null);
    action?.();
    setTimeout(() => taRef.current?.focus(), 0);
  };

  const slashItems = useMemo(() => {
    if (!slashMenu) return [];
    const base = [
      ...skilledModels.map((s) => ({
        id: `skill-${s.id}`,
        kind: 'skill',
        label: `/${s.name}`,
        desc: s.base_model || 'Skilled model',
        run: () => applySlashItem(() => onTextModel?.(`skill:${s.id}`)),
      })),
      ...(onOpenDots
        ? [{
            id: 'spaces',
            kind: 'space',
            label: '/spaces',
            desc: 'Open AI Dots & Spaces',
            run: () => applySlashItem(() => onOpenDots?.()),
          }]
        : []),
    ];
    const q = slashMenu.query;
    return q ? base.filter((x) => `${x.label} ${x.desc}`.toLowerCase().includes(q)) : base;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [slashMenu, skilledModels, note, onNote, onOpenDots, onTextModel]);

  const applyAtDot = (d) => {
    if (!atMenu) return;
    const before = note.slice(0, atMenu.start);
    const after = note.slice(atMenu.end);
    onNote?.(`${before}${after}`.replace(/^\s+/, ''));
    onTextModel?.(`dot:${d.id}`);
    setAtMenu(null);
    setTimeout(() => taRef.current?.focus(), 0);
  };

  const chipList = hasAudio ? AUDIO_SUGGESTIONS : SUGGESTIONS;

  return (
    <div>
      <div
        {...drag}
        onKeyDown={(e) => {
          if (voiceOpen && e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing && ready) {
            e.preventDefault();
            send();
          }
          if (voiceOpen && e.key === 'Escape') {
            e.preventDefault();
            setVoiceOpen(false);
          }
        }}
        className={`composer-box focus-within:ring-2 focus-within:ring-accent/20 ${dragging ? 'dragging' : ''}`}>
        {activeDotObj && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-t-[24px] border-b border-accent/15 bg-accent/[0.06] px-3.5 py-1.5 text-[11.5px]">
            <div className="flex min-w-0 items-center gap-2">
              <span className="text-sm">{activeDotObj.avatar_emoji || '✨'}</span>
              <span className="truncate font-semibold text-ink">{activeDotObj.name}</span>
              {activeDotObj.role_title && <span className="hidden truncate text-muted sm:inline">· {activeDotObj.role_title}</span>}
              {activeDotObj.mcp_connector_ids?.length > 0 && (
                <span className="rounded-full bg-accent/12 px-2 py-0.5 text-[10px] font-semibold text-accent">
                  MCP · {activeDotObj.mcp_connector_ids.length}
                </span>
              )}
            </div>
            <div className="flex items-center gap-1.5">
              {onOpenDots && (
                <button
                  type="button"
                  onClick={onOpenDots}
                  className={`rounded-lg px-2 py-0.5 text-[11px] font-semibold text-accent hover:bg-accent/12 ${focus}`}
                >
                  Open in Spaces →
                </button>
              )}
              <button
                type="button"
                onClick={() => onTextModel?.(fallbackBaseModel)}
                aria-label="Clear active Dot"
                className="rounded-md p-0.5 text-muted hover:bg-sunk hover:text-ink"
              >
                <X size={12} />
              </button>
            </div>
          </div>
        )}
        {activeSkillObj && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-t-[24px] border-b border-accent/15 bg-accent/[0.06] px-3.5 py-1.5 text-[11.5px]">
            <div className="flex min-w-0 items-center gap-2">
              <Sparkles size={13} className="flex-none text-accent" />
              <span className="truncate font-semibold text-ink">{activeSkillObj.name}</span>
              {activeSkillObj.mcp_connector_ids?.length > 0 && (
                <span className="rounded-full bg-accent/12 px-2 py-0.5 text-[10px] font-semibold text-accent">
                  MCP · {activeSkillObj.mcp_connector_ids.length}
                </span>
              )}
            </div>
            <button
              type="button"
              onClick={() => onTextModel?.(fallbackBaseModel)}
              aria-label="Clear active Skill"
              className="rounded-md p-0.5 text-muted hover:bg-sunk hover:text-ink"
            >
              <X size={12} />
            </button>
          </div>
        )}
        {atMenu && atMatches.length > 0 && (
          <div className="absolute inset-x-3 bottom-full z-30 mb-1.5 max-h-60 overflow-y-auto rounded-2xl border border-line/80 bg-surface p-1.5 shadow-pop">
            <p className="px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wide text-muted">AI Dots (@)</p>
            {atMatches.map((d, i) => (
              <button
                key={d.id}
                type="button"
                onMouseDown={(e) => { e.preventDefault(); applyAtDot(d); }}
                className={`flex w-full items-center gap-2 rounded-xl px-2.5 py-1.5 text-left text-xs ${
                  i === atMenu.idx % atMatches.length ? 'bg-accent/15 font-semibold text-accent' : 'text-ink hover:bg-sunk/60'
                }`}
              >
                <span>{d.avatar_emoji || '✨'}</span>
                <span className="truncate font-semibold">{d.name}</span>
                <span className="ml-auto truncate text-[10.5px] text-muted">{d.role_title}</span>
              </button>
            ))}
          </div>
        )}
        {slashMenu && slashItems.length > 0 && (
          <div className="absolute inset-x-3 bottom-full z-30 mb-1.5 max-h-60 overflow-y-auto rounded-2xl border border-line/80 bg-surface p-1.5 shadow-pop">
            <p className="px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wide text-muted">Skilled models (/)</p>
            {slashItems.map((cmd, i) => (
              <button
                key={cmd.id}
                type="button"
                onMouseDown={(e) => { e.preventDefault(); cmd.run(); }}
                className={`flex w-full items-center justify-between gap-2 rounded-xl px-2.5 py-1.5 text-left text-xs ${
                  i === slashMenu.idx % slashItems.length ? 'bg-accent/15 font-semibold text-accent' : 'text-ink hover:bg-sunk/60'
                }`}
              >
                <span className="inline-flex min-w-0 items-center gap-1.5">
                  <Sparkles size={12} className="flex-none text-accent" />
                  <span className="truncate font-semibold">{cmd.label}</span>
                </span>
                <span className="truncate pl-2 font-mono text-[10.5px] text-muted">{cmd.desc}</span>
              </button>
            ))}
          </div>
        )}
        {dragging && (
          <div className="pointer-events-none absolute inset-0 z-10 grid place-items-center rounded-2xl border-2 border-dashed border-accent bg-surface/90 backdrop-blur-sm animate-fadeIn">
            <div className="flex items-center gap-2.5 rounded-full bg-accent/10 px-4 py-2 text-sm font-semibold text-accent shadow-sm">
              <UploadCloud size={18} />
              <span>Drop images, PDFs, audio, or MP4 to attach</span>
            </div>
          </div>
        )}

        {/* Staged files — compact ChatGPT/Claude-style thumbnail strip */}
        {previews.length > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-2 px-3.5 pt-3.5">
            <ul className="flex flex-wrap items-center gap-2">
              {previews.map((p, i) => {
                const audio = isAudioFile(p.file);
                const kind = p.file.type === 'application/pdf' ? 'PDF' : audio ? 'Audio' : 'Image';
                return (
                  <li key={`${p.file.name}-${i}`} className="group relative animate-pop-in">
                    {p.url ? (
                      <div
                        title={`${p.file.name} (${kind} · ${size(p.file.size)})`}
                        className="h-14 w-14 overflow-hidden rounded-2xl border border-white/60 dark:border-white/15 bg-white/40 dark:bg-white/10 shadow-sm backdrop-blur-md">
                        <img src={p.url} alt={p.file.name} className="h-full w-full object-cover" />
                      </div>
                    ) : (
                      <div
                        title={`${p.file.name} (${kind} · ${size(p.file.size)})`}
                        className="flex h-14 max-w-[190px] items-center gap-2 rounded-2xl border border-white/60 dark:border-white/15 bg-white/45 dark:bg-white/10 px-2.5 pr-3.5 shadow-sm backdrop-blur-md">
                        <span className={`grid h-9 w-9 flex-none place-items-center rounded-xl ${audio ? 'bg-violet/15 text-violet' : 'bg-accent/15 text-accent'}`}>
                          {audio ? <Mic size={16} /> : <FileText size={16} />}
                        </span>
                        <span className="min-w-0">
                          <span className="block truncate text-xs font-semibold text-ink">{p.file.name}</span>
                          <span className="block font-mono text-[10px] text-muted">{kind} · {size(p.file.size)}</span>
                        </span>
                      </div>
                    )}
                    <button
                      type="button"
                      onClick={() => onRemoveFile?.(i)}
                      aria-label={`Remove ${p.file.name}`}
                      className={`absolute -right-1.5 -top-1.5 grid h-5 w-5 place-items-center rounded-full border border-white/70 bg-ink/85 text-canvas shadow-sm transition hover:scale-110 hover:bg-danger ${focus}`}>
                      <X size={10} strokeWidth={2.5} />
                    </button>
                  </li>
                );
              })}
            </ul>
            {files.length > 1 && (
              <div className="flex items-center gap-2">
                <span className="font-mono text-[10.5px] text-muted">{files.length} · {size(totalSize)}</span>
                <button
                  type="button"
                  onClick={() => { for (let i = files.length - 1; i >= 0; i--) onRemoveFile?.(i); }}
                  className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-semibold text-muted hover:bg-danger/10 hover:text-danger ${focus}`}>
                  <Trash2 size={11} /> Clear
                </button>
              </div>
            )}
          </div>
        )}

        {/* Inline chat input: either live voice transcription OR text prompt */}
        {voiceOpen ? (
          <div className={previews.length > 0 ? 'px-2.5 pt-2' : ''}>
            <GlyphMoundVoiceInput
              inline
              hasTopFiles={previews.length > 0}
              autoStart
              compact={compact}
              audioModel={audioModel}
              audioLang={audioLang}
              onAudioLang={onAudioLang}
              onTranscript={(text) => {
                onNote?.(note ? `${note.trimEnd()} ${text}` : text);
              }}
              onSwitchToText={() => {
                setVoiceOpen(false);
                setTimeout(() => taRef.current?.focus(), 0);
              }}
              onAttachAudio={(file) => {
                accept([file]);
                setVoiceOpen(false);
              }}
              onClose={() => {
                setVoiceOpen(false);
                setTimeout(() => taRef.current?.focus(), 0);
              }}
              notify={notify}
            />
          </div>
        ) : (
          <>
            <textarea
              ref={taRef}
              value={note}
              onChange={(e) => {
                const v = e.target.value;
                onNote?.(v);
                const caret = e.target.selectionStart ?? v.length;
                const before = v.slice(0, caret);
                const atM = before.match(/(?:^|\s)@([^\s@]{0,24})$/);
                if (atM && dots.length > 0) {
                  setAtMenu({ start: before.lastIndexOf('@'), end: caret, query: atM[1].toLowerCase(), idx: 0 });
                  setSlashMenu(null);
                  return;
                }
                setAtMenu(null);
                const slM = before.match(/(?:^|\s)\/([^\s/]{0,24})$/);
                if (slM) setSlashMenu({ start: before.lastIndexOf('/'), end: caret, query: slM[1].toLowerCase(), idx: 0 });
                else setSlashMenu(null);
              }}
              onPaste={onPaste}
              onKeyDown={(e) => {
                if (atMenu && atMatches.length) {
                  if (e.key === 'ArrowDown') { e.preventDefault(); setAtMenu((m) => ({ ...m, idx: (m.idx + 1) % atMatches.length })); return; }
                  if (e.key === 'ArrowUp') { e.preventDefault(); setAtMenu((m) => ({ ...m, idx: (m.idx - 1 + atMatches.length) % atMatches.length })); return; }
                  if (e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); applyAtDot(atMatches[atMenu.idx % atMatches.length]); return; }
                  if (e.key === 'Escape') { setAtMenu(null); return; }
                }
                if (slashMenu && slashItems.length) {
                  if (e.key === 'ArrowDown') { e.preventDefault(); setSlashMenu((m) => ({ ...m, idx: (m.idx + 1) % slashItems.length })); return; }
                  if (e.key === 'ArrowUp') { e.preventDefault(); setSlashMenu((m) => ({ ...m, idx: (m.idx - 1 + slashItems.length) % slashItems.length })); return; }
                  if (e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); slashItems[slashMenu.idx % slashItems.length].run(); return; }
                  if (e.key === 'Escape') { setSlashMenu(null); return; }
                }
                if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); send(); }
              }}
              rows={compact ? 1 : 2}
              placeholder={
                hasAudio
                  ? 'Optional instructions, like “speaker-wise timeline” or “translate to English”'
                  : hasFiles
                    ? 'Ask anything about these files, or press Enter to extract everything'
                    : allowTextOnly
                      ? 'Ask a follow-up, attach a file, @ for Dots, / for Skills'
                      : 'Ask anything, drop a file, @ for Dots, / for Skills'
              }
              aria-label="Prompt"
              className="w-full resize-none bg-transparent px-4 pb-1.5 pt-3.5 text-[14.5px] leading-relaxed text-ink placeholder:text-muted/70 focus:outline-none"
            />

            {/* Quick instructions once a file is staged */}
            {hasFiles && !note && !compact && (
              <div className="flex flex-wrap gap-1.5 px-3.5 pb-2.5" aria-label="Quick instructions">
                {chipList.map((s) => (
                  <button
                    key={s}
                    type="button"
                    onClick={() => { onNote?.(s); taRef.current?.focus(); }}
                    className={`rounded-full border border-white/50 dark:border-white/15 bg-white/40 dark:bg-white/10 px-3 py-1 text-[11px] font-medium text-muted backdrop-blur-sm transition-colors hover:border-accent/50 hover:bg-accent/10 hover:text-accent ${focus}`}>
                    {s}
                  </button>
                ))}
              </div>
            )}
          </>
        )}

        {/* Action bar — always single clean row with send pinned right */}
        <div className="flex items-center justify-between gap-2 border-t border-accent/15 px-3 py-2">
          <div className="flex flex-none items-center gap-1">
            <button
              type="button"
              onClick={() => inputRef.current?.click()}
              title="Attach images, PDFs, audio, or MP4"
              aria-label="Attach files"
              className={`inline-flex h-8 items-center gap-1.5 rounded-full px-2.5 text-xs font-semibold text-muted transition-colors hover:bg-accent/10 hover:text-accent ${focus}`}>
              <Paperclip size={15} />
              {!compact && <span className="hidden sm:inline">Attach</span>}
            </button>
            <button
              type="button"
              onClick={toggleMic}
              title={voiceOpen ? 'Close voice input' : 'Live voice dictation (English / Tamil)'}
              aria-label={voiceOpen ? 'Close voice input' : 'Live voice dictation'}
              aria-pressed={voiceOpen}
              className={`inline-flex h-8 items-center gap-1.5 rounded-full px-2.5 text-xs font-semibold transition-colors ${focus} ${
                voiceOpen ? 'bg-accent/15 text-accent ring-1 ring-accent/35' : 'text-muted hover:bg-accent/10 hover:text-accent'
              }`}>
              <Mic size={15} />
              {!compact && <span className="hidden sm:inline">{voiceOpen ? 'Voice' : 'Record'}</span>}
            </button>
          </div>

          <input
            ref={inputRef}
            type="file"
            multiple
            accept={MEDIA_ACCEPT}
            className="hidden"
            onChange={(e) => { accept(e.target.files); e.target.value = ''; }}
          />

          <div className="flex min-w-0 flex-wrap items-center justify-end gap-1.5">
            {onToggleMcp && (
              <McpPicker
                connectors={mcpConnectors}
                selectedIds={selectedMcpIds}
                onToggle={onToggleMcp}
                onManage={onManageMcp}
              />
            )}

            {hasModelPicker && (
              <>
                <ModelPicker
                  textModel={pickerModelId}
                  onTextModel={onTextModel}
                  localList={localList}
                  cloudList={cloudList}
                />

                {activeCloud && activeCloud.remaining_requests != null && (
                  <span
                    title={activeCloud.reason || `${activeCloud.remaining_requests} cloud requests left`}
                    className="hidden flex-none rounded-full border border-accent/25 bg-accent/10 px-2 py-1 font-mono text-[10px] font-semibold text-accent md:inline">
                    {activeCloud.remaining_requests} left
                  </span>
                )}
              </>
            )}

            <button
              type="button"
              onClick={send}
              disabled={sending}
              aria-label={hasFiles ? 'Extract text' : 'Send question'}
              title={sending ? 'Working…' : ready ? (hasFiles ? 'Extract (Enter)' : 'Send (Enter)') : 'Type a question or attach a file'}
              aria-disabled={!ready}
              className={ready ? `send-btn flex-none ${focus}` : `grid h-9 w-9 flex-none place-items-center rounded-full bg-sunk/70 text-muted/60 transition ${focus}`}>
              {sending ? <Loader2 size={16} className="animate-spin" /> : <ArrowUp size={16} strokeWidth={2.25} />}
            </button>
          </div>
        </div>
      </div>

      {ready && (
        <p className="mt-2 px-1 text-center text-[11px] text-muted/80 animate-fadeIn">
          <kbd className="rounded border border-line bg-surface px-1.5 py-0.5 font-mono text-[10px]">Enter</kbd> to {hasFiles ? 'extract' : 'send'},{' '}
          <kbd className="rounded border border-line bg-surface px-1.5 py-0.5 font-mono text-[10px]">Shift+Enter</kbd> for a new line
        </p>
      )}
    </div>
  );
}