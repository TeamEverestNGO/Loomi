import { useCallback, useEffect, useMemo, useState } from 'react';
import { Bot, ClipboardList, LayoutDashboard, ListChecks, Settings2, Sparkles } from 'lucide-react';
import { Button } from '../ui/kit';
import CustomPipelinePanel from './CustomPipelinePanel';
import CollegeModelPanel from './CollegeModelPanel';
import FeeRequestAgentPanel from './FeeRequestAgentPanel';
import HomeVisitPanel from './HomeVisitPanel';
import PipelineBuilderModal from './PipelineBuilderPage';
import { ExtractionSidebar, PipelineSwitcher } from './ExtractionSidebar';
import { Chip, TabBar } from './ExtractionKit';

const TABS = [
  { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { id: 'extractions', label: 'Extractions', icon: ListChecks },
];

/**
 * Shell only: sidebar + header + tabs. All data screens live in the panels,
 * and every panel is built from ExtractionKit so they look and behave identically.
 */
export default function HomeVisitDashboard({ notify, initialPipeline = 'home-visit', onPipelineChange, onBack }) {
  const [pipeline, setPipeline] = useState(initialPipeline);
  const [pipelines, setPipelines] = useState([]);
  const [tab, setTab] = useState('dashboard');
  const [builder, setBuilder] = useState(null); // null | { kind, editing }

  const loadPipelines = useCallback(async () => {
    try {
      const res = await fetch('/api/pipelines');
      if (res.ok) { const list = await res.json(); if (Array.isArray(list)) setPipelines(list); }
    } catch { /* sidebar keeps its last list */ }
  }, []);
  useEffect(() => { loadPipelines(); }, [loadPipelines]);
  useEffect(() => { setPipeline(initialPipeline); }, [initialPipeline]);

  const select = (slug) => { setBuilder(null); setTab('dashboard'); setPipeline(slug); onPipelineChange?.(slug); };
  const active = useMemo(() => pipelines.find((p) => p.slug === pipeline) || null, [pipelines, pipeline]);
  const skills = useMemo(() => pipelines.filter((p) => p.kind === 'skill'), [pipelines]);
  const agents = useMemo(() => pipelines.filter((p) => p.kind === 'agent'), [pipelines]);

  const kind = active?.kind || (pipeline === 'fee-request' ? 'agent' : 'skill');
  const title = active?.name || (pipeline === 'fee-request' ? 'Fee Request' : 'Home Visit');
  const subtitle = active?.source_report
    ? `${active.zoho_app} / ${active.source_report}${active.push_to_zoho && active.target_form ? ` → ${active.target_form}` : ' → Loomi DB'}`
    : (active?.description || 'Dynamic Zoho extraction');

  let content;
  if (builder) {
    content = (
      <PipelineBuilderModal
        onClose={() => setBuilder(null)} initialKind={builder.kind} editing={builder.editing} notify={notify}
        onSaved={(saved) => { loadPipelines(); if (saved?.slug) select(saved.slug); }}
      />
    );
  } else if (pipeline === 'fee-request') {
    content = <FeeRequestAgentPanel key={pipeline} tab={tab} setTab={setTab} notify={notify} />;
  } else if (pipeline === 'college-model') {
    content = <CollegeModelPanel key={pipeline} pipeline={active} tab={tab} setTab={setTab} notify={notify} />;
  } else if (pipeline !== 'home-visit' && active) {
    content = <CustomPipelinePanel key={pipeline} pipeline={active} tab={tab} setTab={setTab} notify={notify} />;
  } else {
    content = <HomeVisitPanel key="home-visit" tab={tab} setTab={setTab} notify={notify} />;
  }

  return (
    <div className="flex min-h-0 flex-1 overflow-hidden bg-canvas/65 backdrop-blur-md">
      <ExtractionSidebar skills={skills} agents={agents} active={pipeline} onSelect={select} onBack={onBack}
        onCreate={(k) => setBuilder({ kind: k, editing: null })} />

      <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
        <header className="z-20 flex-none border-b border-line/70 bg-gradient-to-r from-accent/10 via-surface to-violet/10 px-5 pt-4 backdrop-blur-md sm:px-7">
          <PipelineSwitcher pipelines={pipelines} active={pipeline} onSelect={select} />
          <div className="flex flex-wrap items-center justify-between gap-3 pb-4">
            <div className="flex items-center gap-3">
              <div className={`grid h-12 w-12 place-items-center rounded-2xl shadow-md ring-1 ${kind === 'agent' ? 'bg-violet/15 text-violet ring-violet/25' : 'bg-accent/15 text-accent ring-accent/20'}`}>
                {kind === 'agent' ? <Bot size={19} /> : <ClipboardList size={19} />}
              </div>
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <h1 className="text-xl font-extrabold tracking-tight text-ink">{title}</h1>
                  <Chip tone={kind === 'agent' ? 'violet' : 'accent'}>
                    {kind === 'agent' ? <><Bot size={10} className="mr-1" />Agent · {active?.steps?.length || 3} subagents</> : <><Sparkles size={10} className="mr-1" />Skill</>}
                  </Chip>
                </div>
                <p className="text-xs text-muted">{subtitle}</p>
              </div>
            </div>
            {active && !builder && (
              <Button variant="outline" size="sm" icon={Settings2} onClick={() => setBuilder({ kind: active.kind, editing: active })}>Edit prompt &amp; Zoho</Button>
            )}
          </div>
          {!builder && <div className="pb-3"><TabBar tabs={TABS} value={tab} onChange={setTab} /></div>}
        </header>

        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain bg-gradient-to-b from-accent/5 via-transparent to-transparent">{content}</div>
      </div>
    </div>
  );
}