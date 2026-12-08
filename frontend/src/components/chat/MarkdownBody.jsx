import { useLayoutEffect, useMemo, useRef } from 'react';
import { parseCached } from '../../lib/parse';

export function MarkdownBody({ text, className = '' }) {
  const html = useMemo(() => parseCached(text || '').html || '', [text]);
  if (!html) return null;
  return <div className={`doc select-text ${className}`} dangerouslySetInnerHTML={{ __html: html }} />;
}

export function ArtifactDoc({ text }) {
  const ref = useRef(null);
  const html = useMemo(() => parseCached(text || '').html || '', [text]);
  useLayoutEffect(() => {
    const root = ref.current;
    if (!root) return;
    root.querySelectorAll('table').forEach((t) => {
      if (!t.parentElement?.classList.contains('cx-tbl')) {
        const box = document.createElement('div');
        box.className = 'cx-tbl';
        t.parentNode.insertBefore(box, t);
        box.appendChild(t);
      }
      t.querySelectorAll('td').forEach((td) => {
        const s = td.textContent.trim();
        if (s.length <= 24) td.classList.add('cx-nw');
        if (/^[₹$€£]?\s*[-+]?[\d][\d,.\s]*%?$/.test(s)) td.classList.add('cx-num');
      });
    });
  }, [html]);
  if (!html) return null;
  return <div ref={ref} className="doc select-text" dangerouslySetInnerHTML={{ __html: html }} />;
}
