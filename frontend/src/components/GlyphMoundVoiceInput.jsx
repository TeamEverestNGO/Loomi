import { Fragment, useCallback, useEffect, useRef, useState } from 'react';
import { Paperclip, Pencil, X } from 'lucide-react';
import { formatClock, pickAudioMime, startGlyphCanvasLoop } from './voice/glyphEngine';

const VARIANT_KEY = 'chandra.voiceVariant.v2';
const ring = 'outline-none focus-visible:ring-2 focus-visible:ring-accent/45 focus-visible:ring-offset-1 focus-visible:ring-offset-surface';

/**
 * Tells whether the card sits on a light or a dark surface, read from the
 * computed `bg-surface` colour, so it follows the app theme (class toggles,
 * data-theme, or the OS setting) without knowing the token names.
 */
function useLightSurface(ref) {
  const [light, setLight] = useState(true);
  useEffect(() => {
    const el = ref.current;
    if (!el) return undefined;
    const check = () => {
      const m = getComputedStyle(el).backgroundColor.match(/[\d.]+/g);
      if (!m || m.length < 3) return;
      const [r, g, b] = m.map(Number);
      setLight((0.2126 * r + 0.7152 * g + 0.0722 * b) / 255 > 0.5);
    };
    check();
    const mo = new MutationObserver(check);
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ['class', 'data-theme', 'style'] });
    if (document.body) mo.observe(document.body, { attributes: true, attributeFilter: ['class', 'data-theme'] });
    const mq = window.matchMedia?.('(prefers-color-scheme: dark)');
    mq?.addEventListener?.('change', check);
    return () => { mo.disconnect(); mq?.removeEventListener?.('change', check); };
  }, [ref]);
  return light;
}

export default function GlyphMoundVoiceInput({
  mode = 'interactive', // 'interactive' | 'status'
  inline = false,
  hasTopFiles = false,
  externalPhase = 'thinking',
  externalSeconds = 0,
  autoStart = false,
  audioModel = 'large-v3-turbo',
  audioLang = 'auto',
  onAudioLang,
  placeholder = 'Tap the mic and speak (English / Tamil)',
  listeningLabel = 'Listening…',
  compact = false,
  onTranscript,
  onAttachAudio,
  onSwitchToText,
  onClose,
  notify,
}) {
  const [variant, setVariant] = useState(() => {
    try { return localStorage.getItem(VARIANT_KEY) === 'glyph' ? 'glyph' : 'dots'; }
    catch { return 'dots'; }
  });
  const [phase, setPhase] = useState(mode === 'status' ? externalPhase : 'idle');
  const [words, setWords] = useState([]);
  const [seconds, setSeconds] = useState(0);
  const [recordedFile, setRecordedFile] = useState(null);

  const cardRef = useRef(null);
  const canvasRef = useRef(null);
  const wordRefs = useRef([]);
  const mediaRef = useRef(null);
  const streamRef = useRef(null);
  const chunksRef = useRef([]);
  const discardRef = useRef(false);
  const speechRef = useRef(null);
  const audioCtxRef = useRef(null);
  const analyserRef = useRef(null);
  const freqBufRef = useRef(null);
  const srFinalRef = useRef('');
  const liveTranscriptRef = useRef('');
  const unmountedRef = useRef(false);
  const light = useLightSurface(cardRef);

  const eng = useRef({
    clock: 0,
    phaseSince: 0,
    phase: mode === 'status' ? externalPhase : 'idle',
    prevEnv: mode === 'status' ? 0.24 : 0,
    spawned: 0,
    wordBorn: [],
    particles: [],
    chars: [],
    voiceLevel: 0,
    reduced: false,
  });

  // `theme` is passed through for glyph engines that want to colour glyphs natively.
  const stateRef = useRef({ phase, words, variant, mode, theme: light ? 'light' : 'dark' });
  stateRef.current = { phase, words, variant, mode, theme: light ? 'light' : 'dark' };
  const callbacksRef = useRef({ onTranscript, onClose, notify });
  callbacksRef.current = { onTranscript, onClose, notify };

  useEffect(() => {
    try { localStorage.setItem(VARIANT_KEY, variant); } catch {}
  }, [variant]);

  useEffect(() => {
    if (mode !== 'status') return;
    setPhase(externalPhase);
    setSeconds(externalSeconds);
  }, [mode, externalPhase, externalSeconds]);

  useEffect(() => {
    const e = eng.current;
    if (e.phase !== phase) {
      e.phase = phase;
      e.phaseSince = e.clock;
      if (phase === 'idle') {
        e.spawned = 0;
        e.wordBorn = [];
      }
    }
  }, [phase]);

  useEffect(() => {
    if (mode !== 'interactive' || phase !== 'listening') {
      if (mode === 'interactive') setSeconds(0);
      return;
    }
    const id = setInterval(() => setSeconds((s) => s + 1), 1000);
    return () => clearInterval(id);
  }, [mode, phase]);

  const stopAudioPipeline = useCallback(() => {
    try {
      if (speechRef.current) {
        speechRef.current.onresult = null;
        speechRef.current.onerror = null;
        speechRef.current.onend = null;
        speechRef.current.stop();
      }
    } catch {}
    speechRef.current = null;
    try { audioCtxRef.current?.close?.(); } catch {}
    audioCtxRef.current = null;
    analyserRef.current = null;
    freqBufRef.current = null;
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
  }, []);

  const updateWords = useCallback((rawText) => {
    setWords(String(rawText || '').trim().split(/[ \t\r\n]+/).filter(Boolean));
  }, []);

  const stopListening = useCallback((discard = false) => {
    discardRef.current = discard;
    try { speechRef.current?.stop(); } catch {}
    if (mediaRef.current && mediaRef.current.state === 'recording') {
      try { mediaRef.current.stop(); } catch {}
    } else {
      stopAudioPipeline();
      if (discard) setPhase('idle');
    }
  }, [stopAudioPipeline]);

  const startListening = useCallback(async () => {
    if (mode !== 'interactive') return;
    setRecordedFile(null);
    setWords([]);
    eng.current.spawned = 0;
    eng.current.wordBorn = [];
    eng.current.particles = [];
    srFinalRef.current = '';
    liveTranscriptRef.current = '';

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (unmountedRef.current) {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }
      streamRef.current = stream;

      try {
        const AC = window.AudioContext || window.webkitAudioContext;
        if (AC) {
          const ac = new AC();
          const analyser = ac.createAnalyser();
          analyser.fftSize = 128;
          analyser.smoothingTimeConstant = 0.72;
          ac.createMediaStreamSource(stream).connect(analyser);
          audioCtxRef.current = ac;
          analyserRef.current = analyser;
          freqBufRef.current = new Uint8Array(analyser.frequencyBinCount);
        }
      } catch {}

      try {
        const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
        if (SR) {
          const sr = new SR();
          sr.continuous = true;
          sr.interimResults = true;
          sr.lang = audioLang === 'ta' ? 'ta-IN' : 'en-US';
          sr.onresult = (ev) => {
            let interim = '';
            for (let i = ev.resultIndex; i < ev.results.length; i++) {
              const t = ev.results[i]?.[0]?.transcript || '';
              if (ev.results[i].isFinal) srFinalRef.current += `${t} `;
              else interim += t;
            }
            const combined = `${srFinalRef.current}${interim}`.trim();
            if (combined) {
              liveTranscriptRef.current = combined;
              updateWords(combined);
            }
          };
          sr.onerror = () => {};
          sr.start();
          speechRef.current = sr;
        }
      } catch {}

      const mime = pickAudioMime();
      const rec = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined);
      chunksRef.current = [];
      discardRef.current = false;
      rec.ondataavailable = (ev) => { if (ev.data.size > 0) chunksRef.current.push(ev.data); };
      rec.onstop = async () => {
        stopAudioPipeline();
        if (unmountedRef.current || discardRef.current || !chunksRef.current.length) {
          if (!unmountedRef.current) setPhase('idle');
          return;
        }
        const type = rec.mimeType || 'audio/webm';
        const blob = new Blob(chunksRef.current, { type });
        const ext = type.includes('mp4') ? 'm4a' : 'webm';
        const stamp = new Date().toISOString().slice(11, 19).replace(/:/g, '');
        const audioFile = new File([blob], `voice-${stamp}.${ext}`, { type: blob.type });
        setRecordedFile(audioFile);
        setPhase('thinking');

        try {
          const fd = new FormData();
          fd.append('file', audioFile);
          fd.append('model', audioModel || 'large-v3-turbo');
          fd.append('language', audioLang || 'auto');
          const res = await fetch('/api/audio/dictate', { method: 'POST', body: fd });
          const data = await res.json().catch(() => ({}));
          if (!res.ok) throw new Error(data.error || res.statusText);
          const text = (data.text || liveTranscriptRef.current || '').trim();
          if (unmountedRef.current) return;
          if (text) {
            updateWords(text);
            setPhase('done');
            callbacksRef.current.onTranscript?.(text, audioFile);
          } else {
            setWords([]);
            setPhase('idle');
            callbacksRef.current.notify?.('No speech detected. Speak closer to the mic and try again.', 'error');
          }
        } catch (err) {
          if (unmountedRef.current) return;
          const fallback = liveTranscriptRef.current.trim();
          if (fallback) {
            updateWords(fallback);
            setPhase('done');
            callbacksRef.current.onTranscript?.(fallback, audioFile);
          } else {
            setPhase('idle');
            callbacksRef.current.notify?.(err.message || 'Voice transcription failed', 'error');
          }
        }
      };

      mediaRef.current = rec;
      rec.start(250);
      setSeconds(0);
      setPhase('listening');
    } catch {
      stopAudioPipeline();
      setPhase('idle');
      callbacksRef.current.notify?.('Microphone access is blocked. Allow it in your browser’s site settings, then try again.', 'error');
      callbacksRef.current.onClose?.();
    }
  }, [mode, audioLang, audioModel, stopAudioPipeline, updateWords]);

  useEffect(() => {
    unmountedRef.current = false;
    if (mode === 'interactive' && autoStart) startListening();
    return () => {
      unmountedRef.current = true;
      discardRef.current = true;
      try { if (mediaRef.current?.state === 'recording') mediaRef.current.stop(); } catch {}
      stopAudioPipeline();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const card = cardRef.current;
    const canvas = canvasRef.current;
    if (!card || !canvas) return undefined;
    return startGlyphCanvasLoop({ card, canvas, eng, stateRef, wordRefs, analyserRef, freqBufRef });
  }, []);

  const live = phase === 'listening' || phase === 'thinking';
  const editable = mode === 'interactive' && phase === 'done' && words.length > 0;
  const showIdlePlaceholder = phase === 'idle' && words.length === 0;
  const showListeningPlaceholder = phase === 'listening' && words.length === 0;
  const showThinkingPlaceholder = mode === 'status' && words.length === 0;
  const statusText = phase === 'thinking' ? 'thinking' : formatClock(seconds);
  const actionLabel = phase === 'listening' ? 'Stop dictation' : phase === 'thinking' ? 'Transcribing' : 'Start dictation';

  const onPress = () => {
    if (mode !== 'interactive' || phase === 'thinking') return;
    if (phase === 'listening') stopListening(false);
    else startListening();
  };

  const iconCls = (on) =>
    `absolute inset-0 grid place-items-center transition-[opacity,transform] motion-reduce:transition-none ${
      on ? 'opacity-100 scale-100 duration-200 delay-[120ms]' : 'opacity-0 scale-75 duration-[140ms] delay-0'
    }`;

  // Frame: a themed card in the chat, or a flat strip on top of the composer.
  const frame = inline
    ? `${hasTopFiles ? 'rounded-2xl' : 'rounded-t-[24px]'} border-b border-line/70`
    : `${mode === 'status' ? 'rounded-2xl' : 'rounded-[22px]'} border border-line/70 shadow-[0_1px_2px_rgba(0,0,0,0.04),0_12px_32px_-20px_rgba(0,0,0,0.28)]`;

  const chip = `inline-flex h-6 items-center gap-1 rounded-full border border-line/80 bg-surface px-2.5 text-[10.5px] font-medium text-ink/80 transition-colors hover:bg-sunk hover:text-ink ${ring}`;

  return (
    <div
      ref={cardRef}
      role="region"
      aria-label="Live voice transcription"
      className={`relative w-full overflow-hidden bg-surface text-ink ${frame}`}
      style={{ height: compact ? 114 : 132 }}>
      {/* Soft wash in the theme colours: a hint of accent top-left, sinking to the base tone. */}
      <div aria-hidden className="pointer-events-none absolute inset-0 bg-gradient-to-br from-accent/[0.06] via-transparent to-sunk/70" />
      <div
        aria-hidden
        className={`pointer-events-none absolute inset-x-0 bottom-0 h-16 bg-gradient-to-t from-accent/[0.07] to-transparent transition-opacity duration-500 ${live ? 'opacity-100' : 'opacity-0'}`}
      />

      <div
        onClick={() => { if (editable) onSwitchToText?.(); }}
        title={editable ? 'Click to edit in text box' : undefined}
        className={`absolute select-none overflow-hidden ${editable ? 'cursor-text' : ''}`}
        // minHeight keeps one line open; otherwise the box collapses to 0 with no words
        // and overflow:hidden clips the placeholder.
        style={{ left: 18, top: 15, right: 112, fontSize: 14, lineHeight: '20px', minHeight: 20, maxHeight: compact ? 58 : 78 }}
        aria-live="polite">
        <span className="pointer-events-none absolute left-0 top-0 whitespace-nowrap text-muted transition-opacity duration-200" style={{ opacity: showIdlePlaceholder ? 1 : 0 }}>
          {placeholder}
        </span>
        <span className="pointer-events-none absolute left-0 top-0 whitespace-nowrap text-muted transition-opacity duration-200" style={{ opacity: showListeningPlaceholder || showThinkingPlaceholder ? 1 : 0 }}>
          {showThinkingPlaceholder ? placeholder : listeningLabel}
        </span>
        <p className="relative m-0 text-ink/90">
          {words.map((wd, i) => (
            <Fragment key={`${i}-${wd}`}>
              <span ref={(el) => { wordRefs.current[i] = el; }} className="inline-block" style={{ opacity: 0 }}>
                {wd}
              </span>
              {i < words.length - 1 ? ' ' : null}
            </Fragment>
          ))}
        </p>
      </div>

      {/* The glyph engine paints light glyphs; on light themes they are flipped to warm ink. */}
      <canvas
        ref={canvasRef}
        aria-hidden="true"
        className="pointer-events-none absolute left-0 top-0 transition-[filter,opacity] duration-300"
        style={light ? { filter: 'invert(0.9) hue-rotate(180deg) sepia(0.22) saturate(1.15)', opacity: 0.85 } : undefined}
      />

      <div className="absolute flex items-center gap-2" style={{ right: 14, top: 13, height: 22 }}>
        <div
          className={`flex items-center gap-1.5 text-[11px] tabular-nums text-muted transition-opacity duration-300 motion-reduce:transition-none ${live ? 'opacity-100' : 'opacity-0'}`}
          aria-hidden={!live}>
          <span className="relative grid h-2 w-2 place-items-center">
            {phase === 'listening' && <span className="gmv-ping absolute inset-0 rounded-full bg-accent/50" />}
            <span className={`relative block h-[6px] w-[6px] rounded-full bg-accent ${phase === 'thinking' ? 'gmv-pulse' : ''}`} />
          </span>
          <span className="font-medium">{statusText}</span>
        </div>

        <button
          type="button"
          onClick={() => setVariant((v) => (v === 'glyph' ? 'dots' : 'glyph'))}
          title={variant === 'glyph' ? 'Switch to dot matrix' : 'Switch to ASCII glyphs'}
          className={`rounded-full border border-line/60 bg-sunk/70 px-1.5 py-0.5 font-mono text-[10px] text-muted transition-colors hover:bg-sunk hover:text-ink ${ring}`}>
          {variant}
        </button>

        {mode === 'interactive' && onClose && (
          <button
            type="button"
            onClick={() => { stopListening(true); onClose(); }}
            aria-label="Close voice input"
            title="Discard and close"
            className={`grid h-6 w-6 place-items-center rounded-full text-muted transition-colors hover:bg-sunk hover:text-ink ${ring}`}>
            <X size={13} />
          </button>
        )}
      </div>

      {mode === 'interactive' && (
        <div className="absolute bottom-3 left-4 z-10 flex items-center gap-1.5">
          {onAudioLang && (
            <select
              aria-label="Dictation language"
              value={audioLang}
              disabled={phase === 'listening' || phase === 'thinking'}
              onChange={(e) => onAudioLang(e.target.value)}
              className={`h-6 cursor-pointer rounded-full border border-line/80 bg-surface px-2 text-[10.5px] font-medium text-ink/80 transition-colors hover:bg-sunk disabled:cursor-default disabled:text-muted disabled:hover:bg-surface ${ring}`}>
              <option value="auto">Auto EN/TA</option>
              <option value="en">English</option>
              <option value="ta">Tamil</option>
            </select>
          )}
          {recordedFile && phase === 'done' && onSwitchToText && (
            <button type="button" onClick={onSwitchToText} title="Edit transcribed text in chat input" className={chip}>
              <Pencil size={10} /> Edit text
            </button>
          )}
          {recordedFile && phase === 'done' && onAttachAudio && (
            <button type="button" onClick={() => onAttachAudio(recordedFile)} title="Attach raw audio recording" className={chip}>
              <Paperclip size={10} /> Attach audio
            </button>
          )}
        </div>
      )}

      {mode === 'interactive' && (
        <button
          type="button"
          onClick={onPress}
          disabled={phase === 'thinking'}
          aria-label={actionLabel}
          title={actionLabel}
          className={`absolute z-10 grid place-items-center rounded-full transition-[transform,background-color,color,box-shadow] duration-200 active:scale-95 disabled:cursor-wait ${ring} ${
            phase === 'listening'
              ? 'bg-accent text-white shadow-[0_0_0_5px_rgba(217,119,87,0.16)]'
              : phase === 'thinking'
                ? 'bg-sunk text-muted'
                : 'bg-ink text-canvas shadow-sm hover:scale-105'
          }`}
          style={{
            right: 14,
            bottom: compact ? 14 : 18,
            width: compact ? 36 : 41,
            height: compact ? 36 : 41,
          }}>
          <span className={iconCls(!live)}>
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <rect x="9" y="2.5" width="6" height="12" rx="3" />
              <path d="M5 11a7 7 0 0 0 14 0" />
              <path d="M12 18v3.5" />
            </svg>
          </span>
          <span className={iconCls(phase === 'listening')}>
            <span className="block bg-current" style={{ width: 11, height: 11, borderRadius: 2.5 }} />
          </span>
          <span className={iconCls(phase === 'thinking')}>
            <span className="flex gap-[3px]">
              {[0, 1, 2].map((d) => (
                <span key={d} className="gmv-dot block rounded-full bg-current" style={{ width: 3.5, height: 3.5, animationDelay: `${d * 0.15}s` }} />
              ))}
            </span>
          </span>
        </button>
      )}

      <style>{`
        @keyframes gmv-pulse { 0%, 100% { opacity: 1 } 50% { opacity: 0.3 } }
        .gmv-pulse { animation: gmv-pulse 1.1s ease-in-out infinite; }
        @keyframes gmv-ping { 0% { transform: scale(1); opacity: .7 } 80%, 100% { transform: scale(2.6); opacity: 0 } }
        .gmv-ping { animation: gmv-ping 1.4s cubic-bezier(0, 0, .2, 1) infinite; }
        @keyframes gmv-dot { 0%, 80%, 100% { opacity: .3; transform: translateY(0) } 40% { opacity: 1; transform: translateY(-2px) } }
        .gmv-dot { animation: gmv-dot 1.1s ease-in-out infinite; }
        @media (prefers-reduced-motion: reduce) { .gmv-pulse, .gmv-ping, .gmv-dot { animation: none; } }
      `}</style>
    </div>
  );
}