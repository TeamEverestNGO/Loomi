// User-side attachment chip. Audio/video files get a tiny inline player.
import { useRef, useState } from 'react';
import { FileText, Mic, Pause, Play, Video } from 'lucide-react';
import { focus } from './chatUtils';
import { clock, isAudioName, isVideoName } from './transcript';
import { cx, fmtSize, middleTruncate } from './responseUi';

export function AttachmentChip({ name = 'file', url, size, type }) {
  const video = isVideoName(name) || !!type?.startsWith?.('video/');
  const audio = !video && (isAudioName(name) || !!type?.startsWith?.('audio/'));
  const ref = useRef(null);
  const [playing, setPlaying] = useState(false);
  const [t, setT] = useState(0);
  const [dur, setDur] = useState(0);
  const [err, setErr] = useState(false);
  const media = (video || audio) && !!url && !err;
  const Icon = video ? Video : audio ? Mic : FileText;
  const ext = (name.includes('.') ? name.split('.').pop() : type?.split?.('/')[1] || 'file').toUpperCase().slice(0, 5);
  const started = media && (playing || t > 0);
  const meta = [ext, dur ? clock(dur, dur >= 3600) : null, size ? fmtSize(size) : null].filter(Boolean);

  const toggle = () => {
    const m = ref.current;
    if (!m) return;
    if (m.paused) m.play().catch(() => setErr(true));
    else m.pause();
  };

  return (
    <div className="flex w-72 max-w-full items-center gap-3 rounded-2xl border border-line/70 bg-surface p-2 pr-3.5" title={name}>
      {media ? (
        <button
          type="button"
          onClick={toggle}
          aria-label={playing ? `Pause ${name}` : `Play ${name}`}
          className={cx('group/play relative grid h-10 w-10 flex-none place-items-center rounded-xl bg-sunk text-ink/80 transition-colors hover:bg-ink hover:text-canvas', playing && 'bg-ink text-canvas', focus)}>
          <Icon size={17} className={cx('transition-opacity', playing ? 'opacity-0' : 'group-hover/play:opacity-0')} />
          <span className={cx('absolute inset-0 grid place-items-center transition-opacity', playing ? 'opacity-100' : 'opacity-0 group-hover/play:opacity-100')}>
            {playing ? <Pause size={15} fill="currentColor" strokeWidth={0} /> : <Play size={15} fill="currentColor" strokeWidth={0} className="translate-x-[1px]" />}
          </span>
        </button>
      ) : (
        <div className="grid h-10 w-10 flex-none place-items-center rounded-xl bg-sunk text-ink/70"><Icon size={17} /></div>
      )}
      <div className="min-w-0 flex-1">
        <div className="truncate text-[13px] font-semibold text-ink">{middleTruncate(name, 30)}</div>
        {started ? (
          <>
            <div className="mt-0.5 font-mono text-[11px] tabular-nums text-muted">{clock(t, dur >= 3600)} / {clock(dur, dur >= 3600)}</div>
            <div className="mt-1 h-[3px] overflow-hidden rounded-full bg-ink/10">
              <div className="h-full rounded-full bg-accent transition-[width] duration-200 ease-linear" style={{ width: `${dur ? (t / dur) * 100 : 0}%` }} />
            </div>
          </>
        ) : (
          <div className="mt-0.5 flex items-center gap-1.5 text-[11.5px] text-muted">
            {meta.map((m, i) => (
              <span key={i} className={cx('inline-flex items-center gap-1.5', i === 0 && 'font-semibold tracking-wide')}>
                {i > 0 && <span className="text-muted/40">·</span>}
                {m}
              </span>
            ))}
          </div>
        )}
      </div>
      {media && (
        <audio
          ref={ref}
          src={url}
          preload="metadata"
          onPlay={() => setPlaying(true)}
          onPause={() => setPlaying(false)}
          onEnded={() => { setPlaying(false); setT(0); }}
          onTimeUpdate={(e) => setT(e.currentTarget.currentTime)}
          onLoadedMetadata={(e) => setDur(Number.isFinite(e.currentTarget.duration) ? e.currentTarget.duration : 0)}
          onError={() => setErr(true)}
          className="hidden"
        />
      )}
    </div>
  );
}