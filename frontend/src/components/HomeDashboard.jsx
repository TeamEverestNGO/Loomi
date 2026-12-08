import { useEffect, useMemo, useRef, useState } from 'react';
import { Sparkles, UploadCloud } from 'lucide-react';
import { isSupportedUploadFile, UNSUPPORTED_FILE_MSG } from '../lib/mediaFiles';
import Composer from './Composer';
import ChatView, { ChatSkeleton, recordToConversation } from './ChatView';

const greeting = () => {
  const h = new Date().getHours();
  return h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening';
};
const focus =
  'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent';
const titleCase = (s) => s.charAt(0).toUpperCase() + s.slice(1);

/*
 * Home screen. With no extraction open it shows the new-chat screen.
 * With an extractionId it opens that saved extraction as a chat.
 */
export default function HomeDashboard({
  user, extractionId = null, composer, onNewChat, notify,
}) {
  const [detail, setDetail] = useState({ status: 'idle', data: null });
  const [dragging, setDragging] = useState(false);
  const depth = useRef(0);
  const wrapRef = useRef(null);

  useEffect(() => {
    if (extractionId == null) { setDetail({ status: 'idle', data: null }); return; }
    let cancelled = false;
    setDetail({ status: 'loading', data: null });
    (async () => {
      try {
        const res = await fetch(`/api/extractions/${extractionId}`);
        if (!res.ok) throw new Error();
        const full = await res.json();
        if (!cancelled) setDetail({ status: 'ready', data: full });
      } catch {
        if (!cancelled) setDetail({ status: 'error', data: null });
      }
    })();
    return () => { cancelled = true; };
  }, [extractionId]);

  // Press "/" anywhere on the home screen to jump to the prompt box.
  useEffect(() => {
    if (extractionId != null) return;
    const onKey = (e) => {
      const t = e.target;
      const typing = t?.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(t?.tagName);
      if (e.key === '/' && !typing && !e.metaKey && !e.ctrlKey) {
        e.preventDefault();
        wrapRef.current?.querySelector('textarea[aria-label="Prompt"]')?.focus();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [extractionId]);

  const conversation = useMemo(
    () => (detail.data ? recordToConversation({ id: extractionId, ...detail.data }) : null),
    [detail.data, extractionId]
  );

  if (extractionId != null) {
    if (conversation) {
      return <ChatView key={extractionId} conversation={conversation} composer={composer} onNew={onNewChat} notify={notify} />;
    }
    if (detail.status === 'error') {
      return (
        <div className="min-h-0 flex-1 p-6">
          <div role="alert" className="mx-auto max-w-md rounded-2xl border border-danger/30 bg-danger/10 p-5 text-center">
            <p className="text-sm font-semibold text-danger">This extraction could not be opened</p>
            <p className="mt-1 text-xs text-danger/90">It may have been deleted, or the server is unreachable. Check your connection, or start a new chat.</p>
            <button onClick={onNewChat} className={`mt-4 btn-primary text-xs ${focus}`}>Start a new chat</button>
          </div>
        </div>
      );
    }
    return <ChatSkeleton />;
  }

  const name = user?.username ? user.username.split(/[@.\s]/)[0] : '';

  const pageDrag = {
    onDragEnter: (e) => { if (e.dataTransfer?.types?.includes('Files')) { depth.current++; setDragging(true); } },
    onDragOver: (e) => { if (e.dataTransfer?.types?.includes('Files')) e.preventDefault(); },
    onDragLeave: () => { depth.current = Math.max(0, depth.current - 1); if (!depth.current) setDragging(false); },
    onDrop: (e) => {
      e.preventDefault();
      depth.current = 0;
      setDragging(false);
      const ok = Array.from(e.dataTransfer?.files || []).filter(isSupportedUploadFile);
      if (ok.length) composer?.onAddFiles?.(ok);
      else notify?.(UNSUPPORTED_FILE_MSG, 'error');
    },
  };

  return (
    <div
      ref={wrapRef}
      {...pageDrag}
      className="relative min-h-0 flex-1 overflow-y-auto bg-transparent">
      {dragging && (
        <div className="pointer-events-none fixed inset-0 z-40 grid place-items-center bg-canvas/80 backdrop-blur-sm animate-fadeIn">
          <div className="flex flex-col items-center gap-3 rounded-3xl border-2 border-dashed border-accent bg-surface/90 px-12 py-10 shadow-xl">
            <UploadCloud size={32} className="text-accent" />
            <p className="text-base font-semibold text-ink">Drop to attach</p>
            <p className="text-xs text-muted">Images, PDFs, audio, or MP4</p>
          </div>
        </div>
      )}

      <div className="mx-auto flex min-h-full w-full max-w-3xl flex-col justify-center gap-6 px-4 py-6 sm:px-6 sm:py-8">
        {/* Hero */}
        <div className="text-center animate-rise">
          <span
            className="mx-auto mb-5 grid h-14 w-14 place-items-center rounded-full text-white"
            style={{
              background: 'linear-gradient(135deg, rgb(var(--accent)), rgb(var(--gradient-end)))',
              boxShadow: '0 8px 32px -6px rgb(var(--accent) / 0.55), inset 0 1px 0 rgb(255 255 255 / 0.25)',
            }}>
            <Sparkles size={24} />
          </span>
          <h2 className="font-display text-3xl font-bold tracking-tight text-ink sm:text-4xl">
            {greeting()}{name ? <>, <span className="accent-gradient-text">{titleCase(name)}</span></> : ''}
          </h2>
          <p className="mx-auto mt-2.5 max-w-md text-sm leading-relaxed text-muted">
            Drop a file, record your voice, or ask a question.
          </p>
        </div>

        {/* Composer */}
        <div className="animate-slide-up">
          <Composer allowTextOnly notify={notify} {...composer} />
          <p className="mt-2.5 text-center text-[11px] text-muted">
            Press <kbd className="rounded border border-line bg-surface px-1.5 py-0.5 font-mono text-[10px]">/</kbd> to start typing, or drop a file anywhere on this page
          </p>
        </div>
      </div>
    </div>
  );
}