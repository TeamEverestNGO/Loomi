import { useCallback, useEffect, useState } from 'react';

export function normalizePath(raw) {
  if (!raw) return '/';
  const path = raw.split('?')[0].split('#')[0];
  if (path.length > 1 && path.endsWith('/')) return path.slice(0, -1);
  return path.startsWith('/') ? path : `/${path}`;
}

export function useRouter() {
  const [path, setPath] = useState(() => normalizePath(window.location.pathname));

  useEffect(() => {
    const onPop = () => setPath(normalizePath(window.location.pathname));
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  const navigate = useCallback((to, { replace = false } = {}) => {
    const next = normalizePath(to);
    const current = normalizePath(window.location.pathname);
    if (next === current) {
      setPath(next);
      return;
    }
    if (replace) {
      window.history.replaceState(null, '', next);
    } else {
      window.history.pushState(null, '', next);
    }
    setPath(next);
  }, []);

  return { path, navigate };
}
