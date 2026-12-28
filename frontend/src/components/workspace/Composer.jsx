import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  ArrowUp, Check, ChevronDown, Cloud, Cpu, FileText, Image as ImageIcon, Loader2, Mic, Paperclip, Sparkles, Trash2, UploadCloud, X,
} from 'lucide-react';
import GlyphMoundVoiceInput from '../voice/GlyphMoundVoiceInput';
import McpPicker from '../mcp/McpPicker';
import {
  isAudioOrVideoFile as isAudioFile,
  isSupportedUploadFile as isSupported,
  MEDIA_ACCEPT,
  UNSUPPORTED_FILE_MSG,
} from '../../lib/mediaFiles';

const focus =
  'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent';

// id, label, title, preview width and height in px
const IMAGE_LAYOUTS = [
  ['square', 'Square', 'Square (1024×1024)', 11, 11],
  ['mobile', 'Mobile', 'Mobile (768×1344)', 8, 14],
  ['portrait', 'Portrait', 'Portrait (896×1152)', 10, 13],
  ['landscape', 'Wide', 'Wide (1344×896)', 15, 10],
];

const SUGGESTIONS = ['Only the line items', 'Totals and tax only', 'Keep tables as markdown', 'Read the handwriting'];
const AUDIO_SUGGESTIONS = ['Speaker-wise timeline', 'Short summary', 'Translate to English'];
const MAX_FILES = 10;

const size = (b = 0) =>
  b < 1024 * 1024 ? `${Math.max(1, Math.round(b / 1024))} KB` : `${(b / 1048576).toFixed(1)} MB`;

const toolClass = (on) =>
  `inline-flex h-9 flex-none items-center gap-1.5 rounded-full px-3 text-xs font-semibold transition-colors ${focus} ${
    on ? 'bg-accent/15 text-accent ring-1 ring-accent/40' : 'text-muted hover:bg-sunk hover:text-ink'
  }`;

function ModelPicker({ textModel, onTextModel, localList, cloudList }) {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState({ right: 16, top: 0, openUp: false });
  const rootRef = useRef(null);
  const menuRef = useRef(null);

  const activeLabel =
    [...localList, ...cloudList].find((m) => m.id === textModel)?.label || textModel || 'Select model';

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
    const onKey = (e) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', onDown);
    window.addEventListener('keydown', onKey);
    window.addEventListener('resize', updatePosition);
    window.addEventListener('scroll', updatePosition, true);
    return () => {
      document.removeEventListener('mousedown', onDown);
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('resize', updatePosition);
      window.removeEventListener('scroll', updatePosition, true);
    };
  }, [open]);

  const renderGroup = (title, items, kind) =>
    items.length > 0 && (
      <div className="py-1 first:pt-0 last:pb-0">
        <p className="px-2.5 pb-1 pt-1.5 text-[10.5px] font-semibold tracking-wide text-muted">{title}</p>
        {items.map((item) => {
          const disabled = kind === 'cloud' && item.allowed === false;
          const selected = textModel === item.id;
          return (
            <button
              key={item.id}
              type="button"
              disabled={disabled}
              role="option"
              aria-selected={selected}
              onClick={() => { onTextModel?.(item.id); setOpen(false); }}
              className={`flex w-full items-center gap-2 rounded-xl px-2.5 py-1.5 text-left text-[12.5px] font-medium ${focus} ${
                disabled ? 'cursor-not-allowed text-muted/40'
                  : selected ? 'bg-accent/15 font-semibold text-ink' : 'text-ink/85 hover:bg-sunk hover:text-ink'
              }`}>
              <span className="grid h-4 w-4 flex-none place-items-center text-accent">
                {selected ? <Check size={13} strokeWidth={2.5} /> : kind === 'cloud' ? <Cloud size={11} /> : null}
              </span>
              <span className="min-w-0 flex-1 truncate">{item.label}{disabled ? ' (limit/disabled)' : ''}</span>
            </button>
          );
        })}
      </div>
    );

  return (
    <div ref={rootRef} className="relative min-w-0">
      <button
        type="button"
        aria-label="Text model"
        aria-haspopup="listbox"
        aria-expanded={open}
        title={activeLabel}
        onClick={() => { if (!open) updatePosition(); setOpen((v) => !v); }}
        className={`inline-flex h-9 max-w-[175px] items-center gap-1.5 rounded-full border border-line px-3 text-[11px] font-semibold text-ink transition-colors hover:border-accent/50 ${focus}`}>
        <Cpu size={12} className="flex-none text-accent" />
        <span className="truncate font-mono">{activeLabel}</span>
        <ChevronDown size={12} className={`flex-none text-muted transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>
      {open && createPortal(
        <div
          ref={menuRef}
          role="listbox"
          aria-label="Choose model"
          className={`glass-panel fixed z-[9999] w-64 max-h-[min(24rem,70vh)] overflow-y-auto rounded-2xl border border-line/70 p-2 shadow-pop animate-scaleIn ${
            pos.openUp ? 'origin-bottom-right' : 'origin-top-right'
          }`}
          style={{ right: pos.right, ...(pos.openUp ? { bottom: pos.bottom } : { top: pos.top }) }}>
          {renderGroup('Local Ollama', localList, 'local')}
          {renderGroup('Cloud models', cloudList, 'cloud')}
        </div>,
        document.body
      )}
    </div>
  );
}

function ActiveBar({ icon, name, detail, mcpCount, onClear, clearLabel, action }) {
  return (
    <div className="flex items-center justify-between gap-2 rounded-t-[24px] border-b border-accent/15 bg-accent/[0.06] px-4 py-1.5 text-[11.5px]">
      <div className="flex min-w-0 items-center gap-2">
        <span className="flex-none text-accent">{icon}</span>
        <span className="truncate font-semibold text-ink">{name}</span>
        {detail && <span className="hidden truncate text-muted sm:inline">{detail}</span>}
        {mcpCount > 0 && (
          <span className="flex-none rounded-full bg-accent/10 px-2 py-0.5 text-[10px] font-semibold text-accent">MCP {mcpCount}</span>
        )}
      </div>
      <div className="flex flex-none items-center gap-1.5">
        {action}
        <button type="button" onClick={onClear} aria-label={clearLabel} className={`rounded-md p-1 text-muted hover:bg-sunk hover:text-ink ${focus}`}>
          <X size={12} />
        </button>
      </div>
    </div>
  );
}

function SuggestMenu({ title, items, active, onPick }) {
  return (
    <div className="absolute inset-x-3 bottom-full z-30 mb-1.5 max-h-60 overflow-y-auto rounded-2xl border border-line bg-surface p-1.5 shadow-pop">
      <p className="px-2.5 py-1 text-[10.5px] font-semibold text-muted">{title}</p>
      {items.map((item, i) => (
        <button
          key={item.id}
          type="button"
          onMouseDown={(e) => { e.preventDefault(); onPick(item); }}
          className={`flex w-full items-center gap-2 rounded-xl px-2.5 py-1.5 text-left text-xs ${
            i === active % items.length ? 'bg-accent/15 text-accent' : 'text-ink hover:bg-sunk'
          }`}>
          <span className="flex-none">{item.icon}</span>
          <span className="truncate font-semibold">{item.label}</span>
          <span className="ml-auto truncate pl-2 text-[10.5px] text-muted">{item.desc}</span>
        </button>
      ))}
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
  imageGen = false, onToggleImageGen,
  imageLayout = 'square', onImageLayout,
  sending = false, notify,
}) {
  const inputRef = useRef(null);
  const taRef = useRef(null);
  const prevCount = useRef(0);
  const depth = useRef(0);
  const [dragging, setDragging] = useState(false);
  const [voiceOpen, setVoiceOpen] = useState(false);
  const [menu, setMenu] = useState(null); // { type: '@' | '/', start, end, query, idx }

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
  }, [note, voiceOpen]);

  const focusText = () => setTimeout(() => taRef.current?.focus(), 0);
  const closeVoice = () => { setVoiceOpen(false); focusText(); };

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
  const [prefix, rawId] = String(textModel || '').split(':');
  const activeDot = prefix === 'dot' ? dots.find((d) => d.id === Number(rawId)) : null;
  const activeSkill = prefix === 'skill' ? skilledModels.find((s) => s.id === Number(rawId)) : null;
  const fallbackModel = localList[0]?.id || textModels[0]?.id || '';
  const pickerModelId =
    activeDot?.base_model || activeSkill?.base_model || (prefix !== 'dot' && prefix !== 'skill' ? textModel : fallbackModel);

  // Removes the typed @query or /query, then runs the chosen action.
  const pick = (item) => {
    onNote?.(`${note.slice(0, menu.start)}${note.slice(menu.end)}`.replace(/^\s+/, ''));
    setMenu(null);
    item.run();
    focusText();
  };

  let menuItems = [];
  if (menu?.type === '@') {
    menuItems = dots
      .filter((d) => `${d.name} ${d.role_title}`.toLowerCase().includes(menu.query))
      .map((d) => ({ id: d.id, icon: d.avatar_emoji || '✨', label: d.name, desc: d.role_title, run: () => onTextModel?.(`dot:${d.id}`) }));
  } else if (menu?.type === '/') {
    const icon = <Sparkles size={12} />;
    menuItems = [
      ...skilledModels.map((s) => ({
        id: `skill-${s.id}`, icon, label: `/${s.name}`, desc: s.base_model || 'Skilled model',
        run: () => onTextModel?.(`skill:${s.id}`),
      })),
      ...(onOpenDots ? [{ id: 'spaces', icon, label: '/spaces', desc: 'Open AI Dots & Spaces', run: onOpenDots }] : []),
    ].filter((x) => `${x.label} ${x.desc}`.toLowerCase().includes(menu.query));
  }

  const onChange = (e) => {
    const v = e.target.value;
    onNote?.(v);
    const caret = e.target.selectionStart ?? v.length;
    const match = v.slice(0, caret).match(/(?:^|\s)([@/])([^\s@/]{0,24})$/);
    if (!match || (match[1] === '@' && !dots.length)) { setMenu(null); return; }
    setMenu({ type: match[1], start: caret - match[2].length - 1, end: caret, query: match[2].toLowerCase(), idx: 0 });
  };

  const onKeyDown = (e) => {
    if (menu && menuItems.length) {
      const move = e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : 0;
      if (move) { e.preventDefault(); setMenu((m) => ({ ...m, idx: (m.idx + move + menuItems.length) % menuItems.length })); return; }
      if (e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); pick(menuItems[menu.idx % menuItems.length]); return; }
      if (e.key === 'Escape') { setMenu(null); return; }
    }
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); send(); }
  };

  const sendLabel = imageGen ? 'Generate image' : hasFiles ? 'Extract text' : 'Send question';
  const labelClass = compact ? 'sr-only' : 'hidden sm:inline';

  return (
    <div>
      <div
        {...drag}
        onKeyDown={(e) => {
          if (!voiceOpen) return;
          if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing && ready) { e.preventDefault(); send(); }
          if (e.key === 'Escape') { e.preventDefault(); setVoiceOpen(false); }
        }}
        className={`composer-box relative !bg-surface/95 focus-within:ring-2 focus-within:ring-accent/30 ${dragging ? 'dragging' : ''}`}>
        {activeDot && (
          <ActiveBar
            icon={activeDot.avatar_emoji || '✨'}
            name={activeDot.name}
            detail={activeDot.role_title}
            mcpCount={activeDot.mcp_connector_ids?.length}
            onClear={() => onTextModel?.(fallbackModel)}
            clearLabel="Clear active Dot"
            action={onOpenDots && (
              <button type="button" onClick={onOpenDots} className={`rounded-lg px-2 py-0.5 text-[11px] font-semibold text-accent hover:bg-accent/10 ${focus}`}>
                Open in Spaces
              </button>
            )}
          />
        )}
        {activeSkill && (
          <ActiveBar
            icon={<Sparkles size={13} />}
            name={activeSkill.name}
            mcpCount={activeSkill.mcp_connector_ids?.length}
            onClear={() => onTextModel?.(fallbackModel)}
            clearLabel="Clear active Skill"
          />
        )}
        {menu && menuItems.length > 0 && (
          <SuggestMenu title={menu.type === '@' ? 'AI Dots' : 'Skilled models'} items={menuItems} active={menu.idx} onPick={pick} />
        )}
        {dragging && (
          <div className="pointer-events-none absolute inset-0 z-10 grid place-items-center rounded-[24px] border-2 border-dashed border-accent bg-surface/95">
            <div className="flex items-center gap-2 px-4 text-center text-sm font-semibold text-accent">
              <UploadCloud size={18} /> Drop images, PDFs, audio, or MP4 to attach
            </div>
          </div>
        )}

        {hasFiles && (
          <div className="flex flex-wrap items-center justify-between gap-2 px-4 pt-4">
            <ul className="flex flex-wrap items-center gap-2">
              {previews.map((p, i) => {
                const audio = isAudioFile(p.file);
                const kind = p.file.type === 'application/pdf' ? 'PDF' : audio ? 'Audio' : 'Image';
                return (
                  <li key={`${p.file.name}-${i}`} title={`${p.file.name} (${kind}, ${size(p.file.size)})`} className="relative animate-pop-in">
                    {p.url ? (
                      <img src={p.url} alt={p.file.name} className="h-14 w-14 rounded-2xl border border-line object-cover" />
                    ) : (
                      <div className="flex h-14 max-w-[190px] items-center gap-2 rounded-2xl border border-line bg-sunk/60 px-2.5 pr-3.5">
                        <span className="grid h-9 w-9 flex-none place-items-center rounded-xl bg-accent/15 text-accent">
                          {audio ? <Mic size={16} /> : <FileText size={16} />}
                        </span>
                        <span className="min-w-0">
                          <span className="block truncate text-xs font-semibold text-ink">{p.file.name}</span>
                          <span className="block font-mono text-[10px] text-muted">{kind}, {size(p.file.size)}</span>
                        </span>
                      </div>
                    )}
                    <button
                      type="button"
                      onClick={() => onRemoveFile?.(i)}
                      aria-label={`Remove ${p.file.name}`}
                      className={`absolute -right-1.5 -top-1.5 grid h-5 w-5 place-items-center rounded-full bg-ink text-canvas shadow-sm hover:bg-danger ${focus}`}>
                      <X size={10} strokeWidth={2.5} />
                    </button>
                  </li>
                );
              })}
            </ul>
            {files.length > 1 && (
              <button
                type="button"
                onClick={() => { for (let i = files.length - 1; i >= 0; i--) onRemoveFile?.(i); }}
                className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-semibold text-muted hover:bg-danger/10 hover:text-danger ${focus}`}>
                <Trash2 size={11} /> Clear {files.length} ({size(totalSize)})
              </button>
            )}
          </div>
        )}

        {voiceOpen ? (
          <div className={hasFiles ? 'px-2.5 pt-2' : ''}>
            <GlyphMoundVoiceInput
              inline
              hasTopFiles={hasFiles}
              autoStart
              compact={compact}
              audioModel={audioModel}
              audioLang={audioLang}
              onAudioLang={onAudioLang}
              onTranscript={(text) => onNote?.(note ? `${note.trimEnd()} ${text}` : text)}
              onSwitchToText={closeVoice}
              onAttachAudio={(file) => { accept([file]); setVoiceOpen(false); }}
              onClose={closeVoice}
              notify={notify}
            />
          </div>
        ) : (
          <>
            <textarea
              ref={taRef}
              value={note}
              onChange={onChange}
              onPaste={onPaste}
              onKeyDown={onKeyDown}
              rows={compact ? 1 : 2}
              placeholder={
                imageGen ? 'Describe the image you want to create…'
                  : hasAudio ? 'Optional instructions, like “speaker-wise timeline”'
                    : hasFiles ? 'Ask about these files, or press Enter to extract everything'
                      : allowTextOnly ? 'Ask a follow-up, attach a file, @ for Dots, / for Skills'
                        : 'Ask anything, drop a file, @ for Dots, / for Skills'
              }
              aria-label="Prompt"
              className="block w-full resize-none bg-transparent px-4 pb-2 pt-4 text-[15px] leading-relaxed text-ink placeholder:text-muted focus:outline-none"
            />
            {hasFiles && !note && !compact && !imageGen && (
              <div className="flex flex-wrap gap-1.5 px-4 pb-3" aria-label="Quick instructions">
                {(hasAudio ? AUDIO_SUGGESTIONS : SUGGESTIONS).map((s) => (
                  <button
                    key={s}
                    type="button"
                    onClick={() => { onNote?.(s); taRef.current?.focus(); }}
                    className={`rounded-full border border-line px-3 py-1 text-[11px] font-medium text-muted hover:border-accent/50 hover:text-accent ${focus}`}>
                    {s}
                  </button>
                ))}
              </div>
            )}
          </>
        )}

        {/* Image size has its own row so the action bar never wraps */}
        {imageGen && onImageLayout && (
          <div role="group" aria-label="Image size" className="flex items-center gap-1.5 overflow-x-auto px-3 pb-2.5 pt-1">
            <span className="flex-none px-1 text-[11px] font-semibold text-muted">Size</span>
            {IMAGE_LAYOUTS.map(([id, label, title, w, h]) => (
              <button
                key={id}
                type="button"
                title={title}
                aria-pressed={imageLayout === id}
                onClick={() => onImageLayout(id)}
                className={`inline-flex h-8 flex-none items-center gap-1.5 rounded-lg border px-2.5 text-[11px] font-semibold ${focus} ${
                  imageLayout === id ? 'border-accent bg-accent/15 text-ink' : 'border-line text-muted hover:text-ink'
                }`}>
                <span aria-hidden className="rounded-[2px] border-[1.5px] border-current" style={{ width: w, height: h }} />
                {label}
              </button>
            ))}
          </div>
        )}

        <input
          ref={inputRef}
          type="file"
          multiple
          accept={MEDIA_ACCEPT}
          className="hidden"
          onChange={(e) => { accept(e.target.files); e.target.value = ''; }}
        />

        <div className="flex items-center justify-between gap-2 border-t border-line/70 px-3 py-2">
          <div className="flex flex-none items-center gap-1">
            <button type="button" onClick={() => inputRef.current?.click()} title="Attach images, PDFs, audio, or MP4" className={toolClass(false)}>
              <Paperclip size={15} /> <span className={labelClass}>Attach</span>
            </button>
            <button
              type="button"
              onClick={() => setVoiceOpen((o) => !o)}
              title={voiceOpen ? 'Close voice input' : 'Live voice dictation (English / Tamil)'}
              aria-pressed={voiceOpen}
              className={toolClass(voiceOpen)}>
              <Mic size={15} /> <span className={labelClass}>Record</span>
            </button>
            {onToggleImageGen && (
              <button
                type="button"
                onClick={onToggleImageGen}
                title={imageGen ? 'Turn off image generation' : 'Generate an image with Z-Image Turbo'}
                aria-pressed={imageGen}
                className={toolClass(imageGen)}>
                <ImageIcon size={15} /> <span className={labelClass}>Image</span>
              </button>
            )}
          </div>

          <div className="flex min-w-0 items-center justify-end gap-1.5">
            {onToggleMcp && (
              <div className="flex-none">
                <McpPicker connectors={mcpConnectors} selectedIds={selectedMcpIds} onToggle={onToggleMcp} onManage={onManageMcp} />
              </div>
            )}
            {textModels.length > 0 && (
              <ModelPicker textModel={pickerModelId} onTextModel={onTextModel} localList={localList} cloudList={cloudList} />
            )}
            {activeCloud?.remaining_requests != null && (
              <span
                title={activeCloud.reason || `${activeCloud.remaining_requests} cloud requests left`}
                className="hidden flex-none font-mono text-[10px] font-semibold text-accent md:inline">
                {activeCloud.remaining_requests} left
              </span>
            )}
            <button
              type="button"
              onClick={send}
              disabled={sending}
              aria-label={sendLabel}
              aria-disabled={!ready}
              title={sending ? 'Working…' : ready ? `${sendLabel} (Enter)` : 'Type a question or attach a file'}
              className={ready ? `send-btn flex-none ${focus}` : `grid h-9 w-9 flex-none place-items-center rounded-full bg-sunk text-muted ${focus}`}>
              {sending ? <Loader2 size={16} className="animate-spin" /> : <ArrowUp size={16} strokeWidth={2.25} />}
            </button>
          </div>
        </div>
      </div>

      {ready && (
        <p className="mt-2 px-1 text-center text-[11px] text-muted animate-fadeIn">
          <kbd className="rounded border border-line bg-surface px-1.5 py-0.5 font-mono text-[10px]">Enter</kbd> to {imageGen ? 'generate' : hasFiles ? 'extract' : 'send'},{' '}
          <kbd className="rounded border border-line bg-surface px-1.5 py-0.5 font-mono text-[10px]">Shift+Enter</kbd> for a new line
        </p>
      )}
    </div>
  );
}