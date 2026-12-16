import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Bot, ClipboardList, LayoutDashboard, ListChecks, RefreshCw, Search, SearchX, Settings2, Sparkles } from 'lucide-react';
import { Button } from '../ui/kit';
import PageNavbar from '../ui/PageNavbar';
import CommandPalette, { MOD_KEY } from './CommandPalette';
import CustomPipelinePanel from './CustomPipelinePanel';
import CollegeModelPanel from './CollegeModelPanel';
import FeeRequestAgentPanel from './FeeRequestAgentPanel';
import HomeVisitPanel from './HomeVisitPanel';
import PipelineBuilderModal from './PipelineBuilderPage';
import { ExtractionSidebar, PipelineSwitcher } from './ExtractionSidebar';
import { Chip, ErrorBanner, Page, Skeleton, TabBar } from './ExtractionKit';

const TABS = [
  { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { id: 'extractions', label: 'Extractions', icon: ListChecks },
];

/** Pipelines that ship with their own panel and exist even before /api/pipelines answers. */
const BUILT_IN = new Set(['home-visit', 'fee-request', 'college-model']);
const TAB_KEY = 'loomi_zoho_tab';

const readTab = () => {
  try {
    const t = sessionStorage.getItem(TAB_KEY);
    return TABS.some((x) => x.id === t) ? t : 'dashboard';
  } catch {
    return 'dashboard';
  }
};

/**
 * Shell only: sidebar + header + tabs. All data screens live in the panels,
 * and every panel is built from ExtractionKit so they look and behave identically.
 */
export default function HomeVisitDashboard({ notify, initialPipeline = 'home-visit', onPipelineChange, onBack }) {
  const [pipeline, setPipeline] = useState(initialPipeline);
  const [pipelines, setPipelines] = useState([]);
  const [listState, setListState] = useState('loading'); // loading | ready | error
  const [tab, setTabState] = useState(readTab);
  const [builder, setBuilder] = useState(null); // null | { kind, editing }
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [scrolled, setScrolled] = useState(false);
  const scrollRef = useRef(null);

  // Remember the tab for this browser session so a refresh doesn't bounce you to the dashboard.
  const setTab = useCallback((t) => {
    setTabState(t);
    try { sessionStorage.setItem(TAB_KEY, t); } catch { /* ignore */ }
  }, []);

  const loadPipelines = useCallback(async () => {
    setListState((s) => (s === 'ready' ? s : 'loading'));
    try {
      const res = await fetch('/api/pipelines');
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const list = await res.json();
      if (Array.isArray(list)) setPipelines(list);
      setListState('ready');
    } catch {
      // keep the last good list; only show the error if we never had one
      setListState((s) => (s === 'ready' ? s : 'error'));
    }
  }, []);
  useEffect(() => { loadPipelines(); }, [loadPipelines]);
  useEffect(() => { setPipeline(initialPipeline); }, [initialPipeline]);

  // Esc leaves the pipeline builder.
  useEffect(() => {
    if (!builder) return undefined;
    const onKey = (e) => { if (e.key === 'Escape' && !paletteOpen && !['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName)) setBuilder(null); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [builder, paletteOpen]);

  // ⌘K / Ctrl+K opens the quick switcher from anywhere.
  useEffect(() => {
    const onKey = (e) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); setPaletteOpen((v) => !v); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const select = (slug) => { setBuilder(null); setTab('dashboard'); setPipeline(slug); onPipelineChange?.(slug); };
  const active = useMemo(() => pipelines.find((p) => p.slug === pipeline) || null, [pipelines, pipeline]);
  const skills = useMemo(() => pipelines.filter((p) => p.kind === 'skill'), [pipelines]);
  const agents = useMemo(() => pipelines.filter((p) => p.kind === 'agent'), [pipelines]);

  const kind = active?.kind || (pipeline === 'fee-request' ? 'agent' : 'skill');
  const title = active?.name || (pipeline === 'fee-request' ? 'Fee Request' : pipeline === 'college-model' ? 'College Model' : BUILT_IN.has(pipeline) || listState === 'loading' ? 'Home Visit' : 'Pipeline not found');
  const unknown = listState === 'ready' && !active && !BUILT_IN.has(pipeline);

  useEffect(() => { document.title = `${title} · Zoho Extractions`; }, [title]);

  // Every pipeline / tab / builder change starts at the top of the page.
  useEffect(() => {
    scrollRef.current?.scrollTo?.({ top: 0 });
    setScrolled(false);
  }, [pipeline, tab, !!builder]); // eslint-disable-line react-hooks/exhaustive-deps

  const sourceLabel = useMemo(() => {
    const src = active?.source_report || '';
    if (!src) return '';
    if (src.startsWith('http')) {
      const m = src.match(/\/folder\/([A-Za-z0-9_-]+)/);
      return m ? `WorkDrive folder (${m[1].slice(0, 10)}…)` : 'WorkDrive folder';
    }
    return `${active.zoho_app} / ${src}`;
  }, [active]);

  const subtitle = sourceLabel
    ? `${sourceLabel}${active?.push_to_zoho && active?.target_form ? ` → ${active.target_form}` : ' → Loomi DB'}`
    : (active?.description || 'Dynamic Zoho extraction');

  let content;
  if (builder) {
    content = (
      <PipelineBuilderModal
        onClose={() => setBuilder(null)} initialKind={builder.kind} editing={builder.editing} notify={notify}
        onSaved={(saved) => { loadPipelines(); if (saved?.slug) select(saved.slug); }}
      />
    );
  } else if (unknown) {
    content = (
      <Page>
        <div className="py-16 text-center">
          <span className="mx-auto grid h-12 w-12 place-items-center rounded-2xl bg-sunk text-muted"><SearchX size={22} /></span>
          <p className="mt-3 text-sm font-bold text-ink">“{pipeline}” doesn’t exist</p>
          <p className="mx-auto mt-1 max-w-sm text-xs text-muted">It may have been renamed or deleted. Pick another skill or agent, or go back to Home Visit.</p>
          <div className="mt-4 flex justify-center"><Button size="sm" onClick={() => select('home-visit')}>Open Home Visit</Button></div>
        </div>
      </Page>
    );
  } else if (pipeline === 'fee-request') {
    content = <FeeRequestAgentPanel key={pipeline} tab={tab} setTab={setTab} notify={notify} />;
  } else if (pipeline === 'college-model') {
    content = <CollegeModelPanel key={pipeline} pipeline={active} tab={tab} setTab={setTab} notify={notify} onPipelineUpdated={loadPipelines} />;
  } else if (pipeline !== 'home-visit' && active) {
    content = <CustomPipelinePanel key={pipeline} pipeline={active} tab={tab} setTab={setTab} notify={notify} />;
  } else if (pipeline !== 'home-visit') {
    // custom slug, list still loading: show a skeleton instead of flashing the Home Visit screen
    content = <Page><Skeleton className="h-32 rounded-3xl" /><Skeleton className="h-24 rounded-3xl" /><Skeleton className="h-56 rounded-3xl" /></Page>;
  } else {
    content = <HomeVisitPanel key="home-visit" tab={tab} setTab={setTab} notify={notify} />;
  }

  return (
    <div className="flex min-h-0 flex-1 overflow-hidden bg-canvas/20 backdrop-blur-[2px]">
      <ExtractionSidebar skills={skills} agents={agents} active={pipeline} onSelect={select} onBack={onBack}
        onCreate={(k) => setBuilder({ kind: k, editing: null })} />

      <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
        <PageNavbar
          top={
            <PipelineSwitcher
              pipelines={pipelines}
              agents={agents}
              active={pipeline}
              onSelect={select}
              onCreate={(k) => setBuilder({ kind: k, editing: null })}
            />
          }
          icon={kind === 'agent' ? Bot : ClipboardList}
          iconTone={kind === 'agent' ? 'violet' : 'accent'}
          breadcrumb={['Zoho Extractions', kind === 'agent' ? 'Agents' : 'Skills', ...(builder ? [builder.editing ? 'Edit' : 'New'] : [])]}
          title={builder ? (builder.editing ? `Edit ${title}` : `New ${builder.kind}`) : title}
          badge={
            <Chip tone={kind === 'agent' ? 'violet' : 'accent'}>
              {kind === 'agent' ? <><Bot size={10} className="mr-1" />Agent · {active?.steps?.length || 3} subagents</> : <><Sparkles size={10} className="mr-1" />Skill</>}
            </Chip>
          }
          subtitle={subtitle}
          elevated={scrolled}
          loading={listState === 'loading' && !BUILT_IN.has(pipeline)}
          actions={
            <>
              <button
                type="button" onClick={() => setPaletteOpen(true)} aria-label="Open quick switcher"
                className="inline-flex h-8 items-center gap-2 rounded-lg border border-line bg-surface px-2.5 text-xs text-muted transition hover:border-accent hover:text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent"
              >
                <Search size={13} />
                <span className="hidden sm:inline">Jump to…</span>
                <kbd className="hidden rounded border border-line px-1 font-mono text-[10px] sm:inline">{MOD_KEY} K</kbd>
              </button>
              {active && !builder && (
                <Button variant="outline" size="sm" icon={Settings2} onClick={() => setBuilder({ kind: active.kind, editing: active })}>
                  Edit prompt &amp; Zoho
                </Button>
              )}
            </>
          }
          tabs={!builder && !unknown ? <TabBar tabs={TABS} value={tab} onChange={setTab} /> : null}
          bottom={
            listState === 'error' ? (
              <div className="py-3">
                <ErrorBanner>Couldn’t load your skills and agents. The built-in screens still work.</ErrorBanner>
                <div className="mt-2"><Button variant="outline" size="sm" icon={RefreshCw} onClick={loadPipelines}>Try again</Button></div>
              </div>
            ) : null
          }
        />

        <div
          ref={scrollRef}
          onScroll={(e) => setScrolled(e.currentTarget.scrollTop > 4)}
          className="min-h-0 flex-1 overflow-y-auto overscroll-contain bg-transparent"
        >
          {content}
        </div>
      </div>

      <CommandPalette
        open={paletteOpen} onClose={() => setPaletteOpen(false)} skills={skills} agents={agents} activeSlug={pipeline}
        onSelect={select} onTab={(t) => { setBuilder(null); setTab(t); }}
        onCreate={(k) => setBuilder({ kind: k, editing: null })} onBack={onBack}
      />
    </div>
  );
}