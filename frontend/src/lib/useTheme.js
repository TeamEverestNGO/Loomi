import { useCallback, useSyncExternalStore } from 'react';

const KEY = 'theme';
// The Temporal Loom is dark-first. Set to false to start new visitors in light mode.
const DEFAULT_DARK = true;
// Matches --canvas in index.css; colours the mobile browser bar.
const BAR_COLOR = { dark: '#09090b', light: '#e0cab2' };

const listeners = new Set();

const read = () => {
  try {
    const saved = localStorage.getItem(KEY);
    if (saved === 'light') return false;
    if (saved === 'dark') return true;
  } catch {}
  return DEFAULT_DARK;
};

const apply = (dark) => {
  const root = document.documentElement;
  root.classList.toggle('dark', dark);
  root.style.colorScheme = dark ? 'dark' : 'light';
  document
    .querySelector('meta[name="theme-color"]')
    ?.setAttribute('content', dark ? BAR_COLOR.dark : BAR_COLOR.light);
};

const emit = () => listeners.forEach((l) => l());

// One shared value for the whole app, so every component that calls useTheme() stays in sync.
let current = read();
if (typeof document !== 'undefined') apply(current);

export function setTheme(dark) {
  if (dark === current) return;
  current = dark;
  apply(dark);
  // Only an explicit choice is saved, so a first-time visitor is not locked into the default.
  try { localStorage.setItem(KEY, dark ? 'dark' : 'light'); } catch {}
  emit();
}

// Keep other open tabs in step when the theme changes in one of them.
if (typeof window !== 'undefined') {
  window.addEventListener('storage', (e) => {
    if (e.key !== KEY && e.key !== null) return;
    current = read();
    apply(current);
    emit();
  });
}

const subscribe = (cb) => {
  listeners.add(cb);
  return () => listeners.delete(cb);
};

export function useTheme() {
  const dark = useSyncExternalStore(subscribe, () => current, () => DEFAULT_DARK);
  const toggle = useCallback(() => setTheme(!current), []);
  return { dark, setDark: setTheme, toggle };
}