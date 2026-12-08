import DOMPurify from 'dompurify';
import { marked } from 'marked';

const looksHtml = (t) => /<\/?(div|p|table|h[1-6]|ul|ol|br|span|b|i|tr)\b/i.test(t);
const clean = (html) => DOMPurify.sanitize(html);

export const prettyLabel = (l) => {
  const s = (l || 'Text').replace(/[-_]/g, ' ').toLowerCase();
  return s.charAt(0).toUpperCase() + s.slice(1);
};

// Category metadata for block badges and bounding box styling
export function getCategoryMeta(label) {
  const norm = (label || '').toLowerCase();
  if (norm.includes('head') || norm.includes('title')) {
    return {
      name: 'Heading',
      border: 'border-violet-500',
      activeBorder: 'border-violet-400',
      bg: 'bg-violet-500/15',
      activeBg: 'bg-violet-500/40',
      badgeBg: 'bg-violet-500/15 text-violet-600 dark:text-violet-300 border-violet-500/30',
      color: '#8b5cf6',
    };
  }
  if (norm.includes('table')) {
    return {
      name: 'Table',
      border: 'border-cyan-500',
      activeBorder: 'border-cyan-400',
      bg: 'bg-cyan-500/15',
      activeBg: 'bg-cyan-500/40',
      badgeBg: 'bg-cyan-500/15 text-cyan-600 dark:text-cyan-300 border-cyan-500/30',
      color: '#06b6d4',
    };
  }
  if (norm.includes('fig') || norm.includes('image') || norm.includes('pic')) {
    return {
      name: 'Figure',
      border: 'border-amber-500',
      activeBorder: 'border-amber-400',
      bg: 'bg-amber-500/15',
      activeBg: 'bg-amber-500/40',
      badgeBg: 'bg-amber-500/15 text-amber-600 dark:text-amber-300 border-amber-500/30',
      color: '#f59e0b',
    };
  }
  if (norm.includes('list')) {
    return {
      name: 'List',
      border: 'border-indigo-500',
      activeBorder: 'border-indigo-400',
      bg: 'bg-indigo-500/15',
      activeBg: 'bg-indigo-500/40',
      badgeBg: 'bg-indigo-500/15 text-indigo-600 dark:text-indigo-300 border-indigo-500/30',
      color: '#6366f1',
    };
  }
  if (norm.includes('foot') || norm.includes('capt')) {
    return {
      name: 'Footnote',
      border: 'border-slate-400',
      activeBorder: 'border-slate-300',
      bg: 'bg-slate-500/15',
      activeBg: 'bg-slate-500/40',
      badgeBg: 'bg-slate-500/15 text-slate-600 dark:text-slate-300 border-slate-500/30',
      color: '#94a3b8',
    };
  }
  return {
    name: 'Text',
    border: 'border-emerald-500',
    activeBorder: 'border-emerald-400',
    bg: 'bg-emerald-500/15',
    activeBg: 'bg-emerald-500/40',
    badgeBg: 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-300 border-emerald-500/30',
    color: '#10b981',
  };
}

export const toCsv = (rows) =>
  rows.map((r) => r.map((c) => `"${(c || '').replace(/"/g, '""')}"`).join(',')).join('\n');

export const toTsv = (rows) =>
  rows.map((r) => r.map((c) => (c || '').replace(/\t/g, ' ')).join('\t')).join('\n');

export const toMarkdownTable = (rows) => {
  if (!rows || rows.length === 0) return '';
  const header = rows[0];
  const body = rows.slice(1);
  const sep = header.map(() => '---');
  const fmtRow = (r) => `| ${r.map((c) => (c || '').replace(/\|/g, '\\|')).join(' | ')} |`;
  return [fmtRow(header), `| ${sep.join(' | ')} |`, ...body.map(fmtRow)].join('\n');
};

function tablesIn(root) {
  return [...root.querySelectorAll('table')].map((t) =>
    [...t.querySelectorAll('tr')].map((tr) => [...tr.children].map((c) => c.textContent.trim().replace(/\s+/g, ' ')))
  );
}

function plainOf(html) {
  const el = document.createElement('div');
  el.innerHTML = html;
  el.querySelectorAll('table').forEach((t) => {
    const rows = [...t.querySelectorAll('tr')].map((tr) =>
      [...tr.children].map((c) => c.textContent.trim().replace(/\s+/g, ' ')).join('   |   ')
    );
    t.replaceWith(document.createTextNode('\n' + rows.join('\n') + '\n'));
  });
  el.querySelectorAll('br').forEach((b) => b.replaceWith('\n'));
  el.querySelectorAll('p,div,h1,h2,h3,h4,li').forEach((e) => e.append('\n'));
  return el.textContent.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}

// Convert HTML blocks to Markdown
function htmlBlockToMarkdown(html) {
  const el = document.createElement('div');
  el.innerHTML = html;
  let md = '';

  el.childNodes.forEach((node) => {
    if (node.nodeType === Node.TEXT_NODE) {
      md += node.textContent;
    } else if (node.nodeType === Node.ELEMENT_NODE) {
      const tag = node.tagName.toLowerCase();
      const text = node.textContent.trim();
      if (!text && tag !== 'br') return;

      if (tag === 'h1') md += `\n# ${text}\n`;
      else if (tag === 'h2') md += `\n## ${text}\n`;
      else if (tag === 'h3') md += `\n### ${text}\n`;
      else if (tag === 'h4') md += `\n#### ${text}\n`;
      else if (tag === 'p') md += `\n${node.innerHTML.replace(/<strong>(.*?)<\/strong>/gi, '**$1**').replace(/<em>(.*?)<\/em>/gi, '*$1*')}\n`;
      else if (tag === 'table') {
        const rows = [...node.querySelectorAll('tr')].map((tr) =>
          [...tr.children].map((c) => c.textContent.trim().replace(/\s+/g, ' '))
        );
        if (rows.length) md += `\n${toMarkdownTable(rows)}\n`;
      } else if (tag === 'ul') {
        [...node.querySelectorAll('li')].forEach((li) => {
          md += `* ${li.textContent.trim()}\n`;
        });
      } else if (tag === 'ol') {
        [...node.querySelectorAll('li')].forEach((li, i) => {
          md += `${i + 1}. ${li.textContent.trim()}\n`;
        });
      } else {
        md += `\n${text}\n`;
      }
    }
  });

  return md.trim();
}

/** Raw model output -> positioned blocks, plain text, markdown, and tables. */
export function parseOutput(text) {
  if (!text) return { blocks: [], plain: '', markdown: '', tables: [], html: '', stats: { words: 0, chars: 0, readingTimeMin: 0 } };
  let blocks = [];

  if (looksHtml(text)) {
    const doc = new DOMParser().parseFromString(text, 'text/html');
    const tops = [...doc.body.querySelectorAll('[data-bbox]')].filter((el) => !el.parentElement.closest('[data-bbox]'));
    if (tops.length) {
      blocks = tops.map((el, idx) => {
        const rawAttr = el.getAttribute('data-bbox') || '';
        const n = rawAttr.trim().split(/[\s,]+/).map(Number);
        const box = n.length === 4 && n.every(Number.isFinite) ? n : null;
        return { idx, label: el.getAttribute('data-label') || 'Text', box, html: clean(el.innerHTML) };
      });
    } else {
      blocks = [{ idx: 0, label: 'Text', box: null, html: clean(doc.body.innerHTML) }];
    }
  } else {
    blocks = [{ idx: 0, label: 'Text', box: null, html: clean(marked.parse(text)) }];
  }

  const tables = [];
  blocks = blocks.map((b) => {
    const el = document.createElement('div');
    el.innerHTML = b.html;
    const t = tablesIn(el);
    t.forEach((rows) => tables.push({ idx: b.idx, rows }));
    return {
      ...b,
      plain: plainOf(b.html),
      markdown: htmlBlockToMarkdown(b.html),
      hasTable: t.length > 0,
    };
  });

  const plain = blocks.map((b) => b.plain).filter(Boolean).join('\n\n');
  const markdown = blocks.map((b) => b.markdown).filter(Boolean).join('\n\n');
  const words = plain.trim() ? plain.trim().split(/\s+/).length : 0;
  const chars = plain.length;
  const readingTimeMin = Math.max(1, Math.ceil(words / 200));

  return {
    blocks,
    tables,
    plain,
    markdown,
    html: blocks.map((b) => b.html).join('\n'),
    stats: { words, chars, readingTimeMin },
  };
}

// Memoized parser for fast compare view calculations
const parseMemo = new Map();
export function parseCached(text) {
  if (!text) return { blocks: [], plain: '', markdown: '', tables: [], html: '', stats: { words: 0, chars: 0, readingTimeMin: 0 } };
  if (!parseMemo.has(text)) {
    if (parseMemo.size > 200) parseMemo.clear();
    parseMemo.set(text, parseOutput(text));
  }
  return parseMemo.get(text);
}

/** Export structured JSON representation */
export function toStructuredJson(job, parsed) {
  return JSON.stringify(
    {
      document: {
        filename: job.file?.name || 'document',
        status: job.status,
        durationSeconds: job.took || job.elapsed || 0,
        ocrEngine: 'Chandra OCR 2',
        method: job.method || 'vllm',
        stats: parsed.stats,
      },
      blocks: parsed.blocks.map((b) => ({
        index: b.idx,
        label: b.label,
        category: getCategoryMeta(b.label).name,
        boundingBox: b.box,
        text: b.plain,
      })),
      tables: parsed.tables.map((t, i) => ({
        tableIndex: i + 1,
        blockIndex: t.idx,
        rowCount: t.rows.length,
        columnCount: t.rows[0]?.length || 0,
        rows: t.rows,
      })),
    },
    null,
    2
  );
}
