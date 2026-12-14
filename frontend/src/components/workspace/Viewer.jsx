import { useMemo, useState } from 'react';
import { FileText, Layers, Trophy } from 'lucide-react';
import { parseCached } from '../../lib/parse';
import ScanPane from './ScanPane';
import ResultPane from './ResultPane';
import CompareView from './CompareView';

const TABS = [
  { id: 'compare', label: 'Compare & score', icon: Trophy, tone: 'text-marker' },
  { id: 'inspect', label: 'Layout inspector', icon: Layers, tone: 'text-accent' },
];

const segColor = (s) =>
  s === 'done' ? 'bg-ok' : s === 'error' ? 'bg-danger' : s === 'queued' ? 'bg-line' : 'bg-accent animate-pulse';

export default function Viewer({ job, jobs, models, onReference, onSelectJob, onRetry, notify }) {
  const [viewMode, setViewMode] = useState('compare');
  const [hover, setHover] = useState({ idx: null, source: null });
  const setActive = (idx, source = null) => setHover({ idx, source });

  const runs = job?.runs || {};
  const runIds = Object.keys(runs);
  const doneCount = runIds.filter((k) => runs[k].status === 'done').length;
  const failedCount = runIds.filter((k) => runs[k].status === 'error').length;
  const allDone = runIds.length > 0 && doneCount === runIds.length;

  const primaryModelId = useMemo(() => {
    if (runs.chandra?.text) return 'chandra';
    return runIds.find((k) => runs[k].status === 'done') || 'chandra';
  }, [job]); // eslint-disable-line react-hooks/exhaustive-deps

  const primaryRun = runs[primaryModelId] || { status: 'queued', text: '' };
  const parsed = useMemo(() => parseCached(primaryRun.text), [primaryRun.text]);

  const adapter = useMemo(
    () => ({
      id: job.id,
      file: job.file,
      url: job.url,
      status: primaryRun.status,
      text: primaryRun.text,
      took: primaryRun.took,
      elapsed: primaryRun.elapsed,
      method: primaryRun.method || 'chandra-vllm',
      error: primaryRun.error,
      isSample: job.isSample,
    }),
    [job, primaryRun]
  );

  const onTabKey = (e) => {
    if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
    e.preventDefault();
    setViewMode((m) => (m === 'compare' ? 'inspect' : 'compare'));
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col bg-transparent">
      <div className="hv-chrome-bar !rounded-none !shadow-none flex flex-wrap items-center justify-between gap-3 border-b border-accent/15 px-4 py-2.5">
        <div className="flex min-w-0 items-center gap-3">
          <div className="ai-avatar h-9 w-9 flex-none">
            <FileText size={17} />
          </div>
          <div className="min-w-0">
            <h2 className="truncate text-sm font-bold text-ink">{job.file?.name || 'Untitled document'}</h2>
            <div className="mt-1 flex items-center gap-2.5 text-[11px] text-muted">
              {job.isSample && (
                <span className="rounded bg-marker/15 px-1.5 font-semibold text-marker">Demo</span>
              )}
              {/* One segment per model */}
              <span className="flex items-center gap-1" aria-hidden="true">
                {runIds.map((k) => (
                  <span key={k} className={`h-1.5 w-6 rounded-full ${segColor(runs[k].status)}`} />
                ))}
              </span>
              <span className={allDone ? 'font-semibold text-ok' : failedCount ? 'text-danger' : ''}>
                {allDone
                  ? 'All models finished'
                  : failedCount
                  ? `${failedCount} failed, ${doneCount}/${runIds.length} done`
                  : `${doneCount}/${runIds.length} models finished`}
              </span>
            </div>
          </div>
        </div>

        <div
          role="tablist"
          aria-label="View"
          onKeyDown={onTabKey}
          className="flex items-center gap-1 rounded-full border border-accent/20 bg-accent/[0.08] p-1 backdrop-blur-md">
          {TABS.map(({ id, label, icon: Icon, tone }) => {
            const on = viewMode === id;
            return (
              <button
                key={id}
                role="tab"
                aria-selected={on}
                tabIndex={on ? 0 : -1}
                onClick={() => setViewMode(id)}
                className={`flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-semibold transition focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent ${
                  on ? 'bg-accent text-accent-ink shadow-sm' : 'text-muted hover:text-ink'
                }`}>
                <Icon size={14} className={on ? tone : ''} />
                <span>{label}</span>
              </button>
            );
          })}
        </div>
      </div>

      {viewMode === 'compare' ? (
        <CompareView
          job={job}
          jobs={jobs}
          models={models}
          onReference={onReference}
          onSelectJob={onSelectJob}
          notify={notify}
        />
      ) : (
        <div className="grid min-h-0 flex-1 grid-cols-1 overflow-y-auto lg:grid-cols-[minmax(340px,46%)_1fr] lg:overflow-hidden">
          <ScanPane job={adapter} blocks={parsed.blocks} active={hover.idx} setActive={setActive} />
          <ResultPane
            job={adapter}
            parsed={parsed}
            active={hover.idx}
            source={hover.source}
            setActive={setActive}
            onRetry={onRetry}
            notify={notify}
          />
        </div>
      )}
    </div>
  );
}