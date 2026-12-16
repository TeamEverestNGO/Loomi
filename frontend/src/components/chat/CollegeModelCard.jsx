import { useMemo, useState } from 'react';
import { Check, Code2, Copy, GraduationCap } from 'lucide-react';
import { copyToClipboard } from '../../lib/clipboard';
import { focus } from './chatUtils';

const SECTIONS = [
  ['student_interview', 'Student Interview'],
  ['family_background', 'Family Background'],
  ['income_details', 'Income & College Details'],
  ['family_background_check', 'Family Background Check'],
  ['volunteer_feedback', 'Volunteer Feedback'],
  ['final_interview', 'Final Interview'],
];

const niceLabel = (k) => k.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
const hasVal = (v) => v !== null && v !== undefined && String(v).trim() !== '';

function extractJsonObjects(text) {
  const objs = [];
  let i = 0;
  while (i < text.length) {
    if (text[i] === '{') {
      let depth = 0;
      let inStr = false;
      let esc = false;
      for (let j = i; j < text.length; j++) {
        const ch = text[j];
        if (esc) { esc = false; continue; }
        if (ch === '\\' && inStr) { esc = true; continue; }
        if (ch === '"') { inStr = !inStr; continue; }
        if (!inStr) {
          if (ch === '{') depth++;
          else if (ch === '}') {
            depth--;
            if (depth === 0) {
              const slice = text.slice(i, j + 1);
              try {
                const parsed = JSON.parse(slice);
                if (
                  parsed && typeof parsed === 'object'
                  && ('student_interview' in parsed || 'family_background' in parsed || 'final_interview' in parsed)
                ) {
                  objs.push(parsed);
                }
              } catch { /* ignore non-JSON braces */ }
              i = j;
              break;
            }
          }
        }
      }
    }
    i++;
  }
  return objs;
}

function mergeCollegePages(pages) {
  const out = {
    token_number: null,
    applicant_id: null,
    student_name: null,
    college_name: null,
    course_name: null,
    interviewer_name: null,
    student_interview: {},
    family_background: { death_or_separation_details: [], family_members_in_house: [], sibling_data: [] },
    income_details: {},
    family_background_check: { assets: [], loan_details: [] },
    volunteer_feedback: {},
    final_interview: {},
  };

  for (const p of pages) {
    for (const k of ['token_number', 'applicant_id', 'student_name', 'college_name', 'course_name', 'interviewer_name']) {
      if (hasVal(p[k]) && !hasVal(out[k])) out[k] = p[k];
    }
    for (const [sec] of SECTIONS) {
      const src = p[sec];
      if (!src || typeof src !== 'object') continue;
      for (const [k, v] of Object.entries(src)) {
        if (Array.isArray(v)) {
          const cur = Array.isArray(out[sec][k]) ? out[sec][k] : [];
          for (const item of v) {
            const sig = JSON.stringify(item);
            if (item != null && !cur.some((x) => JSON.stringify(x) === sig)) cur.push(item);
          }
          out[sec][k] = cur;
        } else if (hasVal(v) && (!hasVal(out[sec][k]) || out[sec][k] === '-')) {
          out[sec][k] = v;
        }
      }
    }
  }
  return out;
}

export function parseCollegeModelText(text) {
  if (!text || !text.includes('"student_interview"')) return null;
  const pages = extractJsonObjects(text);
  if (!pages.length) return null;
  return { merged: mergeCollegePages(pages), pageCount: pages.length };
}

function ArrayTable({ title, rows }) {
  if (!rows?.length) return null;
  if (typeof rows[0] !== 'object') {
    return (
      <div className="mt-2 flex flex-wrap items-center gap-1.5 text-xs">
        <span className="font-semibold text-muted">{title}:</span>
        {rows.map((v, i) => (
          <span key={i} className="rounded-md border border-line/70 bg-sunk/60 px-2 py-0.5 text-ink">{String(v)}</span>
        ))}
      </div>
    );
  }
  const cols = [...new Set(rows.flatMap((r) => Object.keys(r || {})))];
  return (
    <div className="mt-2.5 overflow-x-auto rounded-lg border border-line/60">
      <div className="border-b border-line/50 bg-sunk/60 px-3 py-1.5 text-[11px] font-semibold uppercase tracking-wide text-muted">{title}</div>
      <table className="w-full text-left text-xs">
        <thead className="border-b border-line/50 bg-sunk/30 text-[11px] text-muted">
          <tr>{cols.map((c) => <th key={c} className="whitespace-nowrap px-3 py-1.5 font-medium">{niceLabel(c)}</th>)}</tr>
        </thead>
        <tbody className="divide-y divide-line/40">
          {rows.map((r, i) => (
            <tr key={i}>
              {cols.map((c) => <td key={c} className="px-3 py-1.5 text-ink">{hasVal(r?.[c]) ? String(r[c]) : '—'}</td>)}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function CollegeModelCard({ parsed }) {
  const [showRaw, setShowRaw] = useState(false);
  const [copied, setCopied] = useState(false);
  const { merged, pageCount } = parsed;
  const rec = merged.final_interview?.will_recommend || merged.volunteer_feedback?.recommend_student;
  const jsonStr = useMemo(() => JSON.stringify(merged, null, 2), [merged]);

  const copyJson = async () => {
    await copyToClipboard(jsonStr);
    setCopied(true);
    setTimeout(() => setCopied(false), 1200);
  };

  return (
    <div className="space-y-3 rounded-2xl border border-line/70 bg-surface/90 p-4 shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line/60 pb-3">
        <div className="flex items-center gap-2.5">
          <span className="grid h-8 w-8 place-items-center rounded-xl bg-accent/15 text-accent">
            <GraduationCap size={16} />
          </span>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-sm font-semibold text-ink">{merged.student_name || 'College Model Extraction'}</h3>
              {rec && (
                <span className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${/^yes$/i.test(rec) ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300' : 'bg-sunk text-muted'}`}>
                  Recommend: {rec}
                </span>
              )}
            </div>
            <p className="text-xs text-muted">
              {merged.token_number ? `Token #${merged.token_number} · ` : ''}
              {merged.applicant_id ? `Applicant ${merged.applicant_id} · ` : ''}
              {(merged.college_name || merged.income_details?.college_name_and_city) ? `${merged.college_name || merged.income_details.college_name_and_city} · ` : ''}
              {(merged.course_name || merged.income_details?.course_name) ? `${merged.course_name || merged.income_details.course_name} · ` : ''}
              {merged.interviewer_name ? `Interviewer: ${merged.interviewer_name} · ` : ''}
              Merged from {pageCount} image{pageCount === 1 ? '' : 's'}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => setShowRaw((v) => !v)}
            className={`inline-flex h-7 items-center gap-1 rounded-lg border border-line/70 px-2.5 text-xs font-medium text-ink hover:bg-sunk ${focus}`}
          >
            <Code2 size={12} /> {showRaw ? 'Formatted' : 'Merged JSON'}
          </button>
          <button
            type="button"
            onClick={copyJson}
            className={`inline-flex h-7 items-center gap-1 rounded-lg border border-line/70 px-2.5 text-xs font-medium text-ink hover:bg-sunk ${focus}`}
          >
            {copied ? <Check size={12} /> : <Copy size={12} />} {copied ? 'Copied' : 'Copy JSON'}
          </button>
        </div>
      </div>

      {showRaw ? (
        <pre className="max-h-96 overflow-auto rounded-xl border border-line/60 bg-canvas/60 p-3 font-mono text-xs text-ink">{jsonStr}</pre>
      ) : (
        <div className="space-y-3">
          {SECTIONS.map(([key, title]) => {
            const sec = merged[key] || {};
            const scalarEntries = Object.entries(sec).filter(([, v]) => !Array.isArray(v) && hasVal(v));
            const arrayEntries = Object.entries(sec).filter(([, v]) => Array.isArray(v) && v.length > 0);
            if (!scalarEntries.length && !arrayEntries.length) return null;
            return (
              <section key={key} className="rounded-xl border border-line/60 bg-canvas/40 p-3">
                <h4 className="mb-2 text-xs font-semibold uppercase tracking-wide text-accent">{title}</h4>
                {scalarEntries.length > 0 && (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <tbody className="divide-y divide-line/40">
                        {scalarEntries.map(([fk, fv]) => (
                          <tr key={fk}>
                            <td className="w-48 py-1.5 pr-3 font-medium text-muted">{niceLabel(fk)}</td>
                            <td className="py-1.5 text-ink">{String(fv)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
                {arrayEntries.map(([ak, av]) => <ArrayTable key={ak} title={niceLabel(ak)} rows={av} />)}
              </section>
            );
          })}
        </div>
      )}
    </div>
  );
}
