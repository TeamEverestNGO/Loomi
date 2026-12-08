import { parseCached } from '../../lib/parse';

const cleanCell = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();

const shapeTable = (headers, rows) => {
  const width = Math.max(headers?.length || 0, ...rows.map((r) => r.length));
  const pad = (r) => [...r, ...Array(Math.max(0, width - r.length)).fill('')];
  const head = headers
    ? pad(headers).map((h, i) => h || `Column ${i + 1}`)
    : width === 2 ? ['Item', 'Value'] : Array.from({ length: width }, (_, i) => `Column ${i + 1}`);
  return { headers: head, rows: rows.map(pad) };
};

function tableFromHtml(html) {
  if (!html || !/<table[\s>]/i.test(html)) return null;
  try {
    const doc = new DOMParser().parseFromString(html, 'text/html');
    let headers = null;
    const rows = [];
    doc.querySelectorAll('table').forEach((tbl) => {
      Array.from(tbl.querySelectorAll('tr')).forEach((tr, ri) => {
        const cells = Array.from(tr.querySelectorAll('th,td')).map((c) => cleanCell(c.textContent));
        if (!cells.some(Boolean)) return;
        const sig = cells.join('\u0001');
        const isHead = ri === 0 && tr.querySelector('th') && !tr.querySelector('td');
        if (isHead && !headers) { headers = cells; return; }
        if (headers && sig === headers.join('\u0001')) return;
        rows.push(cells);
      });
    });
    return rows.length ? shapeTable(headers, rows) : null;
  } catch {
    return null;
  }
}

function tableFromPipes(text) {
  const split = (l) => {
    let s = l.trim();
    if (s.startsWith('|')) s = s.slice(1);
    if (s.endsWith('|')) s = s.slice(0, -1);
    return s.split('|').map(cleanCell);
  };
  const isSep = (cells) => cells.length > 0 && cells.every((c) => /^:?-{2,}:?$/.test(c.replace(/\s/g, '')));
  const parsed = String(text || '')
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l.includes('|'))
    .map(split)
    .filter((cells) => cells.length >= 2);
  if (parsed.length < 2) return null;
  const hasSep = parsed.some(isSep);
  const body = parsed.filter((c) => !isSep(c));
  const counts = {};
  body.forEach((c) => { counts[c.length] = (counts[c.length] || 0) + 1; });
  const width = Number(Object.entries(counts).sort((a, b) => b[1] - a[1] || b[0] - a[0])[0][0]);
  const rows = body.filter((c) => c.length === width);
  if (rows.length < 2) return null;
  const first = rows[0];
  const headerLike = hasSep || !first.some((c) => /\d/.test(c));
  const headers = headerLike ? first : null;
  const data = (headerLike ? rows.slice(1) : rows).filter((r) => !headers || r.join('\u0001') !== headers.join('\u0001'));
  return data.length ? shapeTable(headers, data) : null;
}

function tableFromLines(plainText) {
  const lines = (plainText || '').split('\n').map((l) => l.trim()).filter(Boolean);
  let section = 'General';
  const out = [];
  for (const raw of lines) {
    const line = raw.replace(/^#{1,6}\s*/, '').replace(/\*\*/g, '').trim();
    if (!line) continue;
    const isBullet = /^([•*-]|\d+[.)])\s*/.test(line);
    const cleaned = line.replace(/^[•*-]\s*/, '').trim();
    const dashMatch = cleaned.match(/^(.+?)\s+[-–:]\s+([₹$€£]?\s*\d+(?:[.,]\d+)?(?:\s*\([^)]+\))?)$/);
    if (dashMatch) {
      out.push([section, dashMatch[1].trim(), dashMatch[2].trim()]);
    } else if (!isBullet && cleaned.length < 48 && !/\d{2,}/.test(cleaned)) {
      section = cleaned;
    } else {
      out.push([section, cleaned, '']);
    }
  }
  return { headers: ['Section', 'Item', 'Price / Value'], rows: out };
}

export function parseTableData(rawText, plainText) {
  const sources = [rawText, plainText].filter((s, i, all) => s && all.indexOf(s) === i);
  for (const src of sources) {
    const html = /<table[\s>]/i.test(src) ? src : parseCached(src).html;
    const t = tableFromHtml(html);
    if (t) return t;
  }
  for (const src of sources) {
    const t = tableFromPipes(src);
    if (t) return t;
  }
  return tableFromLines(plainText || rawText);
}
