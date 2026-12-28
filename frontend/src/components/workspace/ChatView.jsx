import { useEffect, useMemo, useRef, useState } from 'react';
import { ParticleAgent } from '../brand/ParticleAgent';
import Composer from './Composer';
import { parseCached } from '../../lib/parse';
import { isAudioOrVideoFile } from '../../lib/mediaFiles';
import { copyToClipboard } from '../../lib/clipboard';
import ArtifactPanel, { ArtifactCard, Lightbox } from '../chat/ArtifactPanel';
import { ActionRow, ErrorNote, ModelTabs, Thumb, TypedText, UserBubble } from '../chat/MessageParts';
import ThinkingBlock from '../chat/ThinkingBlock';
import { KEYFRAMES } from '../chat/chatStyles';
import { parseTableData } from '../chat/tableParser';
import {
  DEFAULT_RATIO, clampRatio, downloadBlob, extractionTitle, focus, fullDate, isWide, jobToConversation, kindOf,
  metaLine, readRatio, recordToConversation, reducedMotion, saveRatio, shouldBeArtifact, slugify, splitMultiArtifacts,
  startProgressPoll, submitMessageWithPolling, titleFrom, toCsv,
} from '../chat/chatUtils';
// Response views: one per kind of answer.
import { TranscriptCard, TranscriptPanel } from '../chat/TranscriptView';
import { ExtractionCard, ExtractionInline, ExtractionPanel } from '../chat/ExtractionView';
import { PreviewStrip, SourceChips, TextResponse } from '../chat/TextResponse';
import ImageCreation from '../chat/ImageCreation';
import { AttachmentChip } from '../chat/AttachmentChip';
import { RESPONSE_CSS } from '../chat/responseUi';

export { jobToConversation, recordToConversation };

const FOLLOW_UP_IDEAS = {
  extraction: ['Summarize this', 'Put the numbers in a table', 'Translate to English', 'Check for errors'],
  audio: ['Summarize this', 'List the action items', 'Translate to English', 'Pull out key decisions'],
};

// Transcripts are parsed from the raw model output (timestamps intact); other
// artifacts edit the cleaned text, as before.
const baseTextOf = (art) => (art?.audio ? art.text || art.plain : art?.plain) || '';

const IMAGE_INTENT_RE = /^\s*(?:please\s+)?(?:can you\s+)?(?:generate|create|make|draw|paint|design|render)\s+(?:an?\s+|some\s+|me\s+an?\s+)?(?:image|picture|photo|illustration|artwork|poster|banner|logo|wallpaper)\b/i;
const isImageReq = (prompt, flag) => !!flag || IMAGE_INTENT_RE.test(prompt || '');

function ArtifactList({ items, edits, openKey, onOpen }) {
  return (
    <div className="space-y-2.5">
      {items.map((part) =>
        part.audio ? (
          <TranscriptCard key={part.key} art={part} body={edits[part.editKey] ?? baseTextOf(part)} open={openKey === part.key} onOpen={() => onOpen(part.key)} />
        ) : part.extraction ? (
          <ExtractionCard key={part.key} art={part} body={edits[part.editKey] ?? part.plain} open={openKey === part.key} onOpen={() => onOpen(part.key)} />
        ) : (
          <ArtifactCard key={part.key} art={part} body={edits[part.editKey] ?? part.plain} open={openKey === part.key} onOpen={() => onOpen(part.key)} />
        )
      )}
    </div>
  );
}

function useWide() {
  const q = '(min-width: 1024px)';
  const [wide, setWide] = useState(() => typeof window !== 'undefined' && !!window.matchMedia?.(q).matches);
  useEffect(() => {
    const mq = window.matchMedia(q);
    const f = () => setWide(mq.matches);
    mq.addEventListener('change', f);
    return () => mq.removeEventListener('change', f);
  }, []);
  return wide;
}

export default function ChatView({ conversation, composer, onRetry, onNew, notify }) {
  const results = conversation.results;
  const [activeId, setActiveId] = useState(null);
  const [wrap, setWrap] = useState(true);
  const [copied, setCopied] = useState('');
  const [followUps, setFollowUps] = useState(() => conversation.messages || []);
  const [asking, setAsking] = useState(false);
  const [edits, setEdits] = useState({});
  const [lightboxSrc, setLightboxSrc] = useState('');
  const [openKey, setOpenKey] = useState(null);
  const [panelView, setPanelView] = useState('preview');
  const [panelRatio, setPanelRatio] = useState(readRatio);
  const [panelExpanded, setPanelExpanded] = useState(false);
  const [dragging, setDragging] = useState(false);
  const rootRef = useRef(null);
  const wide = useWide();
  const timer = useRef(null);
  const endRef = useRef(null);
  const scrollRef = useRef(null);
  const stick = useRef(true);
  const fresh = useRef(new Set());
  const autoOpened = useRef(new Set());
  const sawRunning = useRef({});
  const streamed = useRef({});
  const [revealed, setRevealed] = useState({});

  const active = results.find((r) => r.id === activeId) || results.find((r) => r.status === 'done') || results[0];
  const isExtractionConv = conversation.kind !== 'answer' && !conversation.isTextChat;
  const images = conversation.imageUrls?.length ? conversation.imageUrls : conversation.imageUrl ? [conversation.imageUrl] : [];
  const mainKey = `main:${conversation.id}`;
  const mainEditKey = active ? `${mainKey}:${active.id}` : mainKey;
  const original = active?.plain || active?.text || '';
  const edited = edits[mainEditKey];
  const body = edited ?? original;
  const isEdited = edited !== undefined && edited !== original;
  const mdSource = isEdited ? edited : (active?.text || body);

  const scanning = results.some((r) => r.status === 'queued' || r.status === 'running');
  if (active && (active.status === 'queued' || active.status === 'running')) {
    sawRunning.current[mainEditKey] = true;
    fresh.current.add(mainKey);
  }
  if (active?.status === 'running' && body) streamed.current[mainEditKey] = true;

  const mainKind = active ? kindOf(active.text || original, isExtractionConv, !!conversation.isAudio) : 'Document';
  const mainArt = active && (active.text || original)
    ? {
        key: mainKey,
        editKey: mainEditKey,
        big: shouldBeArtifact(active.text || original, isExtractionConv),
        title: isExtractionConv
          ? extractionTitle(original, mainKind, conversation.fileCount || images.length, conversation.filename, images.length > 1 ? 'images' : 'files')
          : titleFrom(original, 'Response'),
        kind: mainKind,
        text: active.text || '',
        plain: original,
        status: active.status,
        model: active.label,
        took: active.took,
        tokens: active.totalTokens,
        sources: active.sources || [],
        images,
        filename: `${slugify(
          isExtractionConv ? extractionTitle(original, mainKind, conversation.fileCount || images.length, conversation.filename, images.length > 1 ? 'images' : 'files') : titleFrom(original, 'response')
        )}${results.length > 1 ? `-${active.id}` : ''}`,
        audio: !!conversation.isAudio,
        extraction: isExtractionConv && !conversation.isAudio,
        mediaUrl: conversation.audioUrl || conversation.mediaUrl || null,
        mediaName: conversation.filename || '',
      }
    : null;

  const mainArts = useMemo(
    () => (mainArt ? splitMultiArtifacts(mainArt, conversation.audioFiles || []) : []),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [mainArt?.key, mainArt?.text, mainArt?.plain, mainArt?.status, conversation.audioFiles]
  );

  const msgArts = useMemo(() => {
    const out = {};
    followUps.forEach((m, i) => {
      if (m.role !== 'assistant' || !m.text) return;
      const prev = followUps[i - 1];
      const files = prev?.role === 'user' ? prev.files || [] : [];
      const plain = parseCached(m.text).plain || m.text;
      const extraction = !!m.isExtraction;
      const audio = extraction && (!!m.isAudio || /^whisper/i.test(m.model || ''));
      const mediaFile = files.find((f) => f.media);
      const key = `msg:${conversation.id}:${m.id}`;
      const kind = kindOf(m.text, extraction, audio);
      const title = extraction ? extractionTitle(plain, kind, files.length, files[0]?.name, files.length && files.every((f) => f.url) ? 'images' : 'files') : titleFrom(plain, 'Response');
      const base = {
        key,
        editKey: key,
        big: shouldBeArtifact(m.text, extraction),
        title,
        kind,
        text: m.text,
        plain,
        status: m.status,
        model: m.model,
        took: m.took,
        tokens: m.tokens,
        sources: m.sources || [],
        images: files.map((f) => f.url).filter(Boolean),
        filename: slugify(title),
        leadName: files.length > 1 ? `${files.length} files` : files[0]?.name || '',
        audio,
        extraction: extraction && !audio,
        mediaUrl: mediaFile?.media || null,
        mediaName: mediaFile?.name || files[0]?.name || '',
      };
      out[m.id] = splitMultiArtifacts(base, files);
    });
    return out;
  }, [followUps, conversation.id]);

  const allArts = [...mainArts, ...Object.values(msgArts).flat()].filter(Boolean);
  const openArt = openKey ? allArts.find((a) => a.key === openKey) || null : null;
  const panelBase = baseTextOf(openArt);
  const panelBody = openArt ? edits[openArt.editKey] ?? panelBase : '';
  const panelEdited = !!openArt && edits[openArt.editKey] !== undefined && edits[openArt.editKey] !== panelBase;

  // Typing reveal is for chat answers only; transcripts and extractions appear at once.
  const revealing =
    !!active && active.status === 'done' && !!body && !mainArt?.big && !isExtractionConv &&
    !!sawRunning.current[mainEditKey] && !streamed.current[mainEditKey] && !revealed[mainEditKey] && !reducedMotion();

  const convSyncRef = useRef({ id: conversation.id, len: conversation.messages?.length || 0 });
  useEffect(() => () => clearTimeout(timer.current), []);
  useEffect(() => {
    const incoming = conversation.messages || [];
    const prev = convSyncRef.current;
    if (prev.id !== conversation.id) {
      convSyncRef.current = { id: conversation.id, len: incoming.length };
      setFollowUps(incoming);
    } else if (incoming.length > 0 && incoming.length !== prev.len) {
      convSyncRef.current = { id: conversation.id, len: incoming.length };
      setFollowUps(incoming);
    }
  }, [conversation.id, conversation.messages]);
  useEffect(() => {
    setOpenKey(null);
    setPanelView('preview');
    setPanelExpanded(false);
  }, [conversation.id]);
  useEffect(() => { if (!openKey) setPanelExpanded(false); }, [openKey]);

  const startResize = (e) => {
    if (e.button !== 0 || !rootRef.current) return;
    e.preventDefault();
    const rect = rootRef.current.getBoundingClientRect();
    let latest = panelRatio;
    const move = (ev) => {
      latest = clampRatio((rect.right - 8 - ev.clientX) / rect.width, rect.width);
      setPanelRatio(latest);
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      document.body.style.cursor = '';
      document.body.style.userSelect = '';
      setDragging(false);
      saveRatio(latest);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    document.body.style.cursor = 'col-resize';
    document.body.style.userSelect = 'none';
    setDragging(true);
  };
  const nudgeResize = (e) => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    e.preventDefault();
    const w = rootRef.current?.getBoundingClientRect().width || 1200;
    const next = clampRatio(panelRatio + (e.key === 'ArrowLeft' ? 0.03 : -0.03), w);
    setPanelRatio(next);
    saveRatio(next);
  };
  useEffect(() => {
    if (stick.current) endRef.current?.scrollIntoView({ block: 'end', behavior: 'smooth' });
  }, [conversation.id, active?.status, body.length, followUps.length]);

  const bigArts = allArts.filter((a) => a.big);
  const bigSig = bigArts.map((a) => a.key).join('|');
  useEffect(() => {
    if (!isWide()) return;
    const next = bigArts.filter((a) => {
      const src = a.sourceKey || a.key;
      return fresh.current.has(src) && !autoOpened.current.has(a.key);
    });
    if (!next.length) return;
    next.forEach((a) => autoOpened.current.add(a.key));
    setOpenKey(next[0].key);
    setPanelView('preview');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bigSig]);

  const openPanel = (key) => {
    if (key !== openKey) setPanelView('preview');
    setOpenKey(key);
  };

  const onScroll = () => {
    const el = scrollRef.current;
    if (el) stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 100;
  };

  const copyText = async (txt, key = 'main') => {
    const ok = await copyToClipboard(txt);
    if (!ok) { notify?.('Could not copy. Check clipboard permission.', 'error'); return; }
    notify?.('Copied text');
    setCopied(key);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setCopied(''), 1800);
  };
  const copy = () => copyText(body, 'main');

  const askFollowUp = async (question) => {
    const q = (question || '').trim();
    if (!q || !body || asking) return;
    stick.current = true;
    const uid = `u-${Date.now()}`;
    const aid = `a-${Date.now()}`;
    fresh.current.add(`msg:${conversation.id}:${aid}`);
    const chosenModel = composer?.textModel || '';
    const extraExtractions = followUps
      .filter((m) => m.isExtraction && m.status === 'done' && m.text)
      .map((m, i) => `Additional Extraction ${i + 1}:\n${m.text}`);
    const combinedContext = conversation.isTextChat
      ? extraExtractions.join('\n\n---\n\n')
      : [body, ...extraExtractions].filter(Boolean).join('\n\n---\n\n');
    const historyPayload = followUps
      .filter((m) => m.status === 'done' && m.text)
      .map((m) => ({ role: m.role, text: m.text }));

    const wantsImage = isImageReq(q, composer?.imageGen);
    const chosenLayout = composer?.imageGen ? composer?.imageLayout : undefined;
    setFollowUps((prev) => [
      ...prev,
      { id: uid, role: 'user', text: q, status: 'done' },
      { id: aid, role: 'assistant', text: '', model: chosenModel, status: 'running', webSearch: !!composer?.webSearch, image: wantsImage, imageLayout: chosenLayout, steps: [] },
    ]);
    setAsking(true);
    const progress = startProgressPoll('c', (steps) => {
      setFollowUps((prev) => prev.map((m) => (m.id === aid ? { ...m, steps } : m)));
    });

    try {
      const res = await fetch('/api/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          context: combinedContext,
          question: q,
          model: chosenModel || undefined,
          history: historyPayload,
          web_search: !!composer?.webSearch,
          generate_image: !!composer?.imageGen,
          image_layout: composer?.imageGen ? composer?.imageLayout : undefined,
          mcp_ids: composer?.selectedMcpIds?.length ? composer.selectedMcpIds : undefined,
          extraction_id: conversation.extractionId || undefined,
          progress_id: progress.id,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.detail || data.error || res.statusText);
      const finalSteps = (Array.isArray(data.steps) && data.steps.length ? data.steps : null) || (await progress.stop());
      setFollowUps((prev) =>
        prev.map((m) =>
          m.id === aid
            ? {
                ...m,
                status: 'done',
                text: data.text || '',
                model: data.model || chosenModel,
                sources: data.sources || [],
                took: data.took,
                tokens: data.tokens,
                steps: finalSteps || m.steps,
              }
            : m
        )
      );
    } catch (err) {
      await progress.stop();
      setFollowUps((prev) =>
        prev.map((m) => (m.id === aid ? { ...m, status: 'error', error: err.message || 'Request failed' } : m))
      );
    } finally {
      setAsking(false);
    }
  };

  const extractInChat = async (stagedFiles, question) => {
    const fileList = [...(stagedFiles || [])];
    if (!fileList.length || asking) return;
    stick.current = true;
    const q = (question || '').trim();
    const uid = `u-${Date.now()}`;
    const aid = `a-${Date.now()}`;
    fresh.current.add(`msg:${conversation.id}:${aid}`);
    const isAudio = fileList.some(isAudioOrVideoFile);
    const kindGuess = q ? 'answer' : isAudio ? 'transcript' : 'extraction';
    const isImgEdit = !!composer?.imageGen && fileList.length === 1 && fileList[0].type?.startsWith('image/');
    if (isImgEdit && !q) {
      notify?.('Describe how you want to edit the attached image', 'error');
      return;
    }

    const filePreviews = fileList.map((f) => ({
      name: f.name,
      size: f.size,
      type: f.type,
      url: f.type?.startsWith('image/') ? URL.createObjectURL(f) : null,
      // Keep a playable URL for audio/video so the transcript panel can sync playback.
      media: isAudioOrVideoFile(f) ? URL.createObjectURL(f) : null,
    }));

    composer?.onClearFiles?.();
    composer?.onNote?.('');

    setFollowUps((prev) => [
      ...prev,
      { id: uid, role: 'user', text: q || fileList.map((f) => f.name).join(', '), files: filePreviews, status: 'done' },
      { id: aid, role: 'assistant', isExtraction: !isImgEdit && kindGuess !== 'answer', isAudio: !isImgEdit && kindGuess === 'transcript', image: isImgEdit, imageLayout: isImgEdit ? composer?.imageLayout : undefined, text: '', model: isImgEdit ? 'Z-Image Turbo' : 'Assistant', status: 'running', steps: [] },
    ]);
    setAsking(true);
    const progress = startProgressPoll(isImgEdit ? 'imgedit' : 'm', (steps) => {
      setFollowUps((prev) => prev.map((m) => (m.id === aid ? { ...m, steps } : m)));
    });

    try {
      let data;
      if (isImgEdit) {
        const fd = new FormData();
        fd.append('image', fileList[0]);
        fd.append('prompt', q);
        if (composer?.imageLayout) fd.append('layout', composer.imageLayout);
        if (conversation.extractionId) fd.append('extraction_id', String(conversation.extractionId));
        fd.append('progress_id', progress.id);
        const res = await fetch('/api/pictures/edit', { method: 'POST', body: fd });
        data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.detail || data.error || res.statusText);
      } else {
        const fd = new FormData();
        fileList.forEach((f) => fd.append('files', f));
        if (q) fd.append('message', q);
        if (composer?.textModel) fd.append('text_model', composer.textModel);
        if (conversation.extractionId) fd.append('extraction_id', String(conversation.extractionId));
        if (composer?.selectedMcpIds?.length) fd.append('mcp_ids', JSON.stringify(composer.selectedMcpIds));
        fd.append('web_search', composer?.webSearch ? 'true' : 'false');
        fd.append('audio_model', composer?.audioModel || 'large-v3-turbo');
        fd.append('audio_language', composer?.audioLang || 'auto');

        data = await submitMessageWithPolling(fd, progress.id, (steps) => {
          setFollowUps((prev) => prev.map((m) => (m.id === aid ? { ...m, steps } : m)));
        });
      }
      const finalSteps = (Array.isArray(data.steps) && data.steps.length ? data.steps : null) || (await progress.stop());

      setFollowUps((prev) =>
        prev.map((m) =>
          m.id === aid
            ? {
                ...m,
                status: 'done',
                isExtraction: isImgEdit ? false : (data.kind || kindGuess) !== 'answer',
                isAudio: isImgEdit ? false : (data.kind || kindGuess) === 'transcript',
                text: data.text || '',
                model: data.model || m.model,
                sources: data.sources || [],
                steps: finalSteps || m.steps,
                took: data.took,
                tokens: data.tokens,
              }
            : m
        )
      );
      if (conversation.extractionId) window.dispatchEvent(new Event('chandra:refresh-history'));
    } catch (err) {
      await progress.stop();
      setFollowUps((prev) => prev.map((m) => (m.id === aid ? { ...m, status: 'error', error: err.message || 'Could not process attached file.' } : m)));
    } finally {
      setAsking(false);
    }
  };

  const chatComposer = composer
    ? {
        ...composer,
        allowTextOnly: !!body,
        sending: asking,
        onSend: () => {
          if (composer.files?.length) extractInChat(composer.files, composer.note);
          else if (composer.note?.trim()) {
            const q = composer.note.trim();
            composer.onNote?.('');
            askFollowUp(q);
          }
        },
      }
    : composer;

  const leadFor = (audio, name, count) =>
    audio && count > 1 ? (
      <>Here are the transcripts from <strong className="font-semibold">{count} audio files</strong>.</>
    ) : audio ? (
      <>Here’s the transcript of <strong className="font-semibold">{name}</strong>.</>
    ) : count > 1 ? (
      <>Here’s the text extracted from <strong className="font-semibold">{count} files</strong>.</>
    ) : (
      <>Here’s the text extracted from <strong className="font-semibold">{name || 'your file'}</strong>.</>
    );

  const hasMainOutput = !!active && !!body && (active.status === 'done' || active.status === 'running');
  const lastAssistantId = [...followUps].reverse().find((m) => m.role === 'assistant')?.id;
  const runRetry = conversation.retryable && onRetry ? onRetry : null;
  const isAgentBusy =
    asking ||
    active?.status === 'running' ||
    active?.status === 'queued' ||
    followUps.some((m) => m.status === 'running');
  const isAgentError =
    !isAgentBusy &&
    (active?.status === 'error' || followUps[followUps.length - 1]?.status === 'error');
  const agentState = isAgentBusy
    ? (images.length > 0 || scanning || active?.isExtraction ? 'reading' : 'thinking')
    : isAgentError
      ? 'error'
      : 'idle';

  return (
    <div ref={rootRef} className="relative flex min-h-0 min-w-0 flex-1 overflow-hidden bg-canvas/25 backdrop-blur-md">
      <div
        aria-hidden
        className={`pointer-events-none absolute inset-0 z-0 transition-all duration-700 ${
          isAgentBusy ? 'opacity-55 blur-[2.5px] scale-100' : 'opacity-15 blur-[5px] scale-[0.98]'
        }`}>
        <ParticleAgent state={agentState} followCursor={!isAgentBusy} className="h-full w-full" />
      </div>
      <style>{KEYFRAMES + RESPONSE_CSS}</style>
      {lightboxSrc && <Lightbox src={lightboxSrc} alt={conversation.filename} onClose={() => setLightboxSrc('')} />}

      <div className={`relative z-10 flex min-h-0 min-w-0 flex-1 flex-col ${openArt && panelExpanded && wide ? 'hidden' : ''}`}>
        <div ref={scrollRef} onScroll={onScroll} className="min-h-0 flex-1 overflow-y-auto">
          <div className="mx-auto w-full max-w-3xl space-y-5 px-4 py-5 sm:px-6">
            {(conversation.createdAt || conversation.isApi) && (
              <div className="flex flex-wrap items-center justify-center gap-2 text-[11px] font-medium text-muted/80">
                {conversation.createdAt && <span>{fullDate(conversation.createdAt)}</span>}
                {conversation.isApi && (
                  <span
                    title={conversation.apiKeyName ? `API key: ${conversation.apiKeyName}` : 'Created via API request'}
                    className="inline-flex items-center gap-1 rounded-full border border-accent/35 bg-accent/10 px-2 py-0.5 font-mono text-[10px] font-semibold text-accent">
                    API{conversation.apiKeyName ? ` · ${conversation.apiKeyName}` : ''}
                  </span>
                )}
              </div>
            )}

            <div className="flex justify-end cx-fadein">
              <div className="flex max-w-[85%] flex-col items-end gap-2">
                {images.length > 0 && (
                  <div className="flex flex-wrap justify-end gap-1.5">
                    {images.map((u, idx) => (
                      <Thumb key={idx} src={u} name={`${conversation.filename} ${idx + 1}`} onOpen={setLightboxSrc} scanning={scanning} />
                    ))}
                  </div>
                )}
                {conversation.audioFiles?.length > 1 ? (
                  <div className="flex flex-wrap justify-end gap-1.5">
                    {conversation.audioFiles.map((f, idx) => (
                      <AttachmentChip key={idx} name={f.name} size={f.size} type={f.type} url={f.url} />
                    ))}
                  </div>
                ) : (
                  <>
                    {conversation.audioUrl && <AttachmentChip name={conversation.filename} url={conversation.audioUrl} />}
                    {!conversation.isTextChat && !conversation.audioUrl && !images.length && conversation.filename && <AttachmentChip name={conversation.filename} />}
                  </>
                )}
                {conversation.prompt && <UserBubble>{conversation.prompt}</UserBubble>}
              </div>
            </div>

            {active && (
              <div className="group cx-fadein space-y-2.5">
                {results.length > 1 && <ModelTabs results={results} activeId={active.id} onSelect={setActiveId} />}

                {(active.status === 'queued' || active.status === 'running' || (active.status === 'done' && active.took != null && active.took !== '')) && (
                  <ThinkingBlock
                    key={mainEditKey}
                    status={active.status}
                    writing={active.status === 'running' && !!body}
                    elapsed={active.elapsed}
                    took={active.took}
                    kind={conversation.kind === 'answer' || conversation.isTextChat ? 'chat' : conversation.isAudio ? 'audio' : 'extraction'}
                    fileCount={conversation.fileCount || images.length || 1}
                    noun={images.length > 1 || (images.length === 1 && (conversation.fileCount || 1) === 1) ? 'images' : 'files'}
                    steps={active.steps}
                    sources={active.sources}
                  />
                )}

                {active.status === 'running' && !body && isImageReq(conversation.prompt, conversation.generateImage) && (
                  <ImageCreation prompt={conversation.prompt} layout={conversation.imageLayout} />
                )}

                {active.status === 'error' && (
                  <ErrorNote
                    title={conversation.isTextChat ? `${active.label} could not answer` : `${active.label} could not read this file`}
                    detail={active.error || 'The server returned an error.'}
                    onRetry={runRetry}
                  />
                )}

                {hasMainOutput && mainArt && (
                  mainArts.length > 1 ? (
                    <>
                      <p className="text-[14.5px] leading-relaxed text-ink/90">
                        {leadFor(!!conversation.isAudio, conversation.filename, conversation.fileCount || mainArts.length)}
                      </p>
                      <ArtifactList items={mainArts} edits={edits} openKey={openKey} onOpen={openPanel} />
                    </>
                  ) : mainArt.audio ? (
                    // ── Audio / video: transcript card ──
                    <>
                      <p className="text-[14.5px] leading-relaxed text-ink/90">{leadFor(true, conversation.filename)}</p>
                      <TranscriptCard
                        art={mainArt}
                        body={edited ?? baseTextOf(mainArt)}
                        open={openKey === mainArt.key}
                        onOpen={() => openPanel(mainArt.key)}
                      />
                    </>
                  ) : isExtractionConv ? (
                    // ── Image / PDF: document card, or an inline block when short ──
                    <>
                      <p className="text-[14.5px] leading-relaxed text-ink/90">
                        {leadFor(false, conversation.filename, conversation.fileCount)}
                      </p>
                      {mainArt.big ? (
                        <ExtractionCard art={mainArt} body={body} open={openKey === mainArt.key} onOpen={() => openPanel(mainArt.key)} />
                      ) : (
                        <ExtractionInline text={mdSource} plain={body} running={active.status === 'running'} onOpen={() => openPanel(mainKey)} />
                      )}
                    </>
                  ) : mainArt.big ? (
                    // ── Text chat, long answer: artifact card ──
                    <div className="space-y-3">
                      <ArtifactCard art={mainArt} body={body} open={openKey === mainArt.key} onOpen={() => openPanel(mainArt.key)} />
                      {active.status !== 'running' && <PreviewStrip sources={active.sources} />}
                      {active.status !== 'running' && active.sources?.length > 0 && <SourceChips sources={active.sources} />}
                    </div>
                  ) : revealing ? (
                    <TypedText text={body} onDone={() => setRevealed((r) => ({ ...r, [mainEditKey]: true }))} />
                  ) : (
                    // ── Text chat: prose answer + sources ──
                    <TextResponse text={mdSource} status={active.status} sources={active.sources} />
                  )
                )}

                {active.status === 'done' && !body && (
                  <p className="text-sm text-muted">{conversation.isTextChat ? 'The model returned an empty answer.' : conversation.isAudio ? 'No speech was detected in this file.' : 'No text was found in this file.'}</p>
                )}

                {active.status === 'done' && body && (
                  <ActionRow
                    show={followUps.length === 0}
                    copied={copied === 'main'}
                    onCopy={copy}
                    onOpen={null}
                    onRetry={runRetry}
                    onTrain={async () => {
                      try {
                        const res = await fetch('/api/training/examples', {
                          method: 'POST',
                          headers: { 'Content-Type': 'application/json' },
                          body: JSON.stringify({
                            source: conversation.isTextChat ? 'chat' : 'ocr',
                            model: active.label || '',
                            filename: conversation.title || '',
                            prompt: conversation.prompt || conversation.title || '',
                            original_output: active.text || '',
                            corrected_output: body,
                            approved: true,
                          }),
                        });
                        if (res.ok) notify?.('Saved to Self-Training dataset');
                        else notify?.('Could not save training example', 'error');
                      } catch {
                        notify?.('Could not save training example', 'error');
                      }
                    }}
                    meta={`${isEdited ? 'Edited · ' : ''}${conversation.isApi ? 'API · ' : ''}${metaLine(active.label, active.totalTokens, active.took)}`}
                  />
                )}

                {active.status === 'done' && body && composer && isExtractionConv && !asking && followUps.length === 0 && (
                  <div className="flex flex-wrap items-center gap-1.5 pt-0.5" aria-label="Follow-up ideas">
                    {FOLLOW_UP_IDEAS[conversation.isAudio ? 'audio' : 'extraction'].map((q) => (
                      <button
                        key={q}
                        onClick={() => askFollowUp(q)}
                        className={`rounded-lg border border-line/70 bg-surface px-2.5 py-1 text-xs font-medium text-ink/80 transition hover:bg-sunk hover:text-ink ${focus}`}>
                        {q}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}

            {followUps.map((msg, idx) => {
              if (msg.role === 'user') {
                const imgs = (msg.files || []).filter((f) => f.url);
                const others = (msg.files || []).filter((f) => !f.url);
                const namesOnly = msg.files?.length && msg.text === msg.files.map((f) => f.name).join(', ');
                return (
                  <div key={msg.id} className="flex justify-end cx-fadein">
                    <div className="flex max-w-[85%] flex-col items-end gap-2">
                      {imgs.length > 0 && (
                        <div className="flex flex-wrap justify-end gap-1.5">
                          {imgs.map((f, fi) => <Thumb key={fi} src={f.url} name={f.name} onOpen={setLightboxSrc} />)}
                        </div>
                      )}
                      {others.length > 0 && (
                        <div className="flex flex-wrap justify-end gap-1.5">
                          {others.map((f, fi) => (
                            <AttachmentChip key={fi} name={f.name} size={f.size} type={f.type} url={f.media} />
                          ))}
                        </div>
                      )}
                      {msg.text && !namesOnly && <UserBubble>{msg.text}</UserBubble>}
                    </div>
                  </div>
                );
              }

              const arts = msgArts[msg.id] || [];
              const art = arts[0] || null;
              const isLast = msg.id === lastAssistantId;
              const asked = followUps[idx - 1]?.role === 'user' ? followUps[idx - 1] : null;
              const askedFiles = asked?.files || [];
              const thinking = {
                kind: !msg.isExtraction ? 'chat' : msg.isAudio || /^whisper/i.test(msg.model || '') ? 'audio' : 'extraction',
                fileCount: askedFiles.length || 1,
                noun: askedFiles.length && askedFiles.every((f) => f.url) ? 'images' : 'files',
                web: !!msg.webSearch,
                steps: msg.steps,
                sources: msg.sources,
              };
              return (
                <div key={msg.id} className="group cx-fadein space-y-2.5">
                  {(msg.status === 'running' || (msg.status === 'done' && msg.took != null && msg.took !== '')) && (
                    <ThinkingBlock status={msg.status} took={msg.took} {...thinking} />
                  )}
                  {msg.status === 'running' ? (msg.image ? <ImageCreation prompt={asked?.text} layout={msg.imageLayout} /> : null) : msg.status === 'error' ? (
                    <ErrorNote title={msg.isExtraction ? 'Extraction failed' : 'Could not get an answer'} detail={msg.error} />
                  ) : (
                    <>
                      {!msg.text || !art ? (
                        <p className="text-sm text-muted">
                          {!msg.isExtraction ? 'The model returned an empty answer.' : thinking.kind === 'audio' ? 'No speech was detected in this file.' : 'No text was found in this file.'}
                        </p>
                      ) : arts.length > 1 ? (
                        <>
                          <p className="text-[14.5px] leading-relaxed text-ink/90">{leadFor(thinking.kind === 'audio', art.leadName, askedFiles.length || arts.length)}</p>
                          <ArtifactList items={arts} edits={edits} openKey={openKey} onOpen={openPanel} />
                        </>
                      ) : art.audio ? (
                        // ── Audio / video transcript ──
                        <>
                          <p className="text-[14.5px] leading-relaxed text-ink/90">{leadFor(true, art.leadName, 1)}</p>
                          <TranscriptCard art={art} body={edits[art.editKey] ?? baseTextOf(art)} open={openKey === art.key} onOpen={() => openPanel(art.key)} />
                        </>
                      ) : art.extraction ? (
                        // ── Image / PDF extraction ──
                        <>
                          <p className="text-[14.5px] leading-relaxed text-ink/90">{leadFor(false, art.leadName, art.images.length)}</p>
                          {art.big ? (
                            <ExtractionCard art={art} body={edits[art.editKey] ?? art.plain} open={openKey === art.key} onOpen={() => openPanel(art.key)} />
                          ) : (
                            <ExtractionInline text={edits[art.editKey] ?? msg.text} plain={edits[art.editKey] ?? art.plain} onOpen={() => openPanel(art.key)} />
                          )}
                        </>
                      ) : art.big ? (
                        // ── Text chat, long answer ──
                        <div className="space-y-3">
                          <ArtifactCard art={art} body={edits[art.editKey] ?? art.plain} open={openKey === art.key} onOpen={() => openPanel(art.key)} />
                          <PreviewStrip sources={msg.sources} />
                          {msg.sources?.length > 0 && <SourceChips sources={msg.sources} />}
                        </div>
                      ) : (
                        // ── Text chat ──
                        <TextResponse text={msg.text} status="done" sources={msg.sources} />
                      )}
                      {msg.text && (
                        <ActionRow
                          show={isLast}
                          copied={copied === msg.id}
                          onCopy={() => copyText(edits[art?.editKey] ?? msg.text, msg.id)}
                          onOpen={null}
                          meta={metaLine(msg.model, msg.tokens, msg.took)}
                        />
                      )}
                    </>
                  )}
                </div>
              );
            })}

            <div ref={endRef} />
          </div>
        </div>

        <div className="flex-none px-4 pb-4 pt-2 sm:px-6">
          <div className="mx-auto w-full max-w-3xl">
            <Composer compact notify={notify} {...chatComposer} />
            {!composer?.files?.length && (
              <p className="mt-2 text-center text-[11px] text-muted/80">
                Attach images, PDFs or audio to extract into this chat ·{' '}
                <button onClick={onNew} className={`font-semibold text-accent underline-offset-2 hover:underline ${focus}`}>
                  New chat
                </button>
              </p>
            )}
          </div>
        </div>
      </div>

      {openArt && wide && !panelExpanded && (
        <div
          role="separator"
          aria-orientation="vertical"
          aria-label="Resize panel"
          aria-valuenow={Math.round(panelRatio * 100)}
          aria-valuemin={30}
          aria-valuemax={78}
          tabIndex={0}
          title="Drag to resize · double-click to reset"
          onPointerDown={startResize}
          onKeyDown={nudgeResize}
          onDoubleClick={() => { setPanelRatio(DEFAULT_RATIO); saveRatio(DEFAULT_RATIO); }}
          data-drag={dragging || undefined}
          className={`cx-resize relative -mr-1 w-3 flex-none cursor-col-resize ${focus}`}>
          <span className="absolute inset-y-6 left-1/2 w-[3px] -translate-x-1/2 rounded-full transition-colors" />
        </div>
      )}
      {openArt && (() => {
        const shared = {
          art: openArt,
          body: panelBody,
          isEdited: panelEdited,
          onEdit: (v) => setEdits((s) => ({ ...s, [openArt.editKey]: v })),
          onReset: () => setEdits((s) => { const n = { ...s }; delete n[openArt.editKey]; return n; }),
          copied: copied === 'panel',
          expanded: panelExpanded && wide,
          onToggleExpand: () => setPanelExpanded((x) => !x),
          style: wide && !panelExpanded ? { width: `${panelRatio * 100}%` } : undefined,
          onRetry: (openArt.sourceKey || openArt.key) === mainKey ? runRetry : null,
          onClose: () => setOpenKey(null),
          models: (openArt.sourceKey || openArt.key) === mainKey ? results : null,
          activeModelId: active?.id,
          onModel: setActiveId,
          notify,
          escEnabled: !lightboxSrc,
        };

        // Audio / video → transcript panel with synced playback.
        if (openArt.audio) {
          return <TranscriptPanel key={openArt.key} {...shared} onCopyText={(t) => copyText(t, 'panel')} />;
        }

        const docProps = {
          ...shared,
          view: panelView,
          onView: setPanelView,
          wrap,
          onWrap: () => setWrap((w) => !w),
          onCopy: () => copyText(panelBody, 'panel'),
          onCopyCsv: () => {
            const { headers, rows } = parseTableData(panelEdited ? '' : openArt.text, panelBody);
            if (rows.length) copyText(toCsv(headers, rows), 'panel');
            else notify?.('No table found to copy', 'error');
          },
          onDownload: () => downloadBlob(panelBody, `${openArt.filename || 'document'}.md`, 'text/markdown;charset=utf-8'),
          onDownloadCsv: () => {
            const { headers, rows } = parseTableData(panelEdited ? '' : openArt.text, panelBody);
            if (rows.length) downloadBlob(toCsv(headers, rows), `${openArt.filename || 'table'}.csv`, 'text/csv;charset=utf-8');
            else notify?.('No table found to download', 'error');
          },
          onImage: setLightboxSrc,
        };

        // Image / PDF → document panel with side-by-side source view.
        // Text chat answers keep the existing ArtifactPanel.
        return openArt.extraction
          ? <ExtractionPanel key={openArt.key} {...docProps} />
          : <ArtifactPanel key={openArt.key} {...docProps} />;
      })()}
    </div>
  );
}

export function ChatSkeleton() {
  return (
    <div className="min-h-0 flex-1 p-6" role="status" aria-label="Loading chat">
      <div className="mx-auto max-w-3xl space-y-5">
        <div className="flex justify-end"><div className="skeleton h-10 w-56 rounded-[18px]" /></div>
        <div className="space-y-2.5 pt-1">
          <div className="skeleton h-3 w-40" />
          <div className="skeleton h-3 w-5/6" />
          <div className="skeleton h-3 w-2/3" />
        </div>
        <div className="skeleton h-16 w-full max-w-md rounded-xl" />
      </div>
    </div>
  );
}