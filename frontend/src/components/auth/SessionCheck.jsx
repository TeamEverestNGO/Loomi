import { useEffect, useRef, useState } from 'react';
import { BranchLoader } from '../brand/BranchLoader';
import LoomiMark from '../brand/LoomiMark';

const WAIT_MS = 1600; // shortest time the two sides are seen approaching
const JOIN_MS = 1100; // join, then a short hold before leaving

/**
 * Full-screen session check. The timelines stay apart while we wait for the
 * server and only touch once it has answered.
 */
export default function SessionCheck({ dark, checked, signedIn, onDone }) {
  const [waited, setWaited] = useState(false);
  const done = useRef(onDone);
  done.current = onDone;
  const readyToFinish = waited && checked;
  const connected = readyToFinish && signedIn;

  useEffect(() => {
    const id = window.setTimeout(() => setWaited(true), WAIT_MS);
    return () => window.clearTimeout(id);
  }, []);

  useEffect(() => {
    if (!readyToFinish) return undefined;
    const id = window.setTimeout(() => done.current(), JOIN_MS);
    return () => window.clearTimeout(id);
  }, [readyToFinish]);

  // Ease toward the target so the join is a movement, not a jump.
  // Only connect to 1.0 when signedIn; unauthenticated users stay apart (0.6).
  const [progress, setProgress] = useState(0);
  useEffect(() => {
    let raf;
    let last;
    const tick = (now) => {
      const dt = Math.min(now - (last ?? now), 50);
      last = now;
      setProgress((p) => p + ((connected ? 1 : 0.6) - p) * (1 - Math.exp(-dt / (connected ? 160 : 600))));
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [connected]);

  const label = !readyToFinish ? 'Checking your session…' : signedIn ? 'Session found' : 'Please sign in';

  return (
    <div className="relative flex h-full min-h-screen w-full">
      <BranchLoader sky={!dark} label={label} progress={progress} showPercent={false} className="w-full flex-1" />
      {/* Loomi's own mark arrives only when signed in and the two sides join. */}
      <div
        aria-hidden="true"
        className={`pointer-events-none absolute inset-x-0 top-[22%] flex justify-center transition duration-700 ease-out motion-reduce:transition-none ${
          connected ? 'translate-y-0 scale-100 opacity-100' : 'translate-y-3 scale-75 opacity-0'
        }`}
      >
        <LoomiMark size={72} color={dark ? '#f4efe6' : '#2b1a10'} />
      </div>
    </div>
  );
}