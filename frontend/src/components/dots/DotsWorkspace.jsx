import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft, ArrowUp, AtSign, Bot, Brain, CircleDot, Copy, Download, Edit3,
  ExternalLink, Eye, FileText, LayoutGrid, List, Loader2, Mic, Pencil,
  Plug, Plus, Search, ShieldCheck, Sparkles, Trash2,
} from 'lucide-react';
import { MarkdownBody } from '../chat/MarkdownBody';
import ThinkingBlock from '../chat/ThinkingBlock';
import { SourceChips } from '../chat/TextResponse';
import { KEYFRAMES } from '../chat/chatStyles';
import { RESPONSE_CSS } from '../chat/responseUi';
import { focus, startProgressPoll } from '../chat/chatUtils';
import { copyToClipboard } from '../../lib/clipboard';
import GlyphMoundVoiceInput from '../voice/GlyphMoundVoiceInput';
import ApprovalCard from './ApprovalCard';
import DotEditorModal, { dotColorOf } from './DotEditorModal';

const SLASH_COMMANDS = [
  { id: 'h1', label: 'Heading 1', desc: 'Large section title', insert: '# ' },
  { id: 'h2', label: 'Heading 2', desc: 'Subsection heading', insert: '## ' },
  { id: 'list', label: 'Bullet List', desc: 'Unordered list item', insert: '- ' },
  { id: 'check', label: 'Checklist', desc: 'Interactive task list', insert: '- [ ] ' },
  {
    id: 'table',
    label: 'Markdown Table',
    desc: 'Structured 4-column table',
    insert: '| Item | Owner | Status | Notes |\n| --- | --- | --- | --- |\n|  |  | Pending |  |\n',
  },
  { id: 'quote', label: 'Callout Quote', desc: 'Highlighted callout block', insert: '> **Note:** ' },
  { id: 'dot-draft', label: 'Ask Dot to draft', desc: 'Have active Dot write this section', prompt: 'Draft clean structured content for' },
  { id: 'dot-polish', label: 'Ask Dot to review', desc: 'Have active Dot polish and organize the page', prompt: 'Review, organize, and improve the current Space Page.' },
];

function findTrailingToken(value, caret, prefixChar) {
  const before = (value || '').slice(0, caret ?? value.length);
  const lineStart = before.lastIndexOf('\n') + 1;
  const line = before.slice(lineStart);
  if (prefixChar === '/') {
    const m = line.match(/^\/([a-z0-9_-]*)$/i);
    if (!m) return null;
    return { start: lineStart, end: caret ?? value.length, query: m[1].toLowerCase() };
  }
  const m = before.match(/(?:^|\s)@([^\s@]{0,24})$/);
  if (!m) return null;
  const atIdx = before.lastIndexOf('@');
  return { start: atIdx, end: caret ?? value.length, query: m[1].toLowerCase() };
}

export default function DotsWorkspace({
  user,
  dots = [],
  onRefreshDots,
  textModels = [],
  skilledModels = [],
  mcpConnectors = [],
  audioModels = [],
  audioLang = 'auto',
  onAudioLang,
  notify,
  initialSpaceId = null,
  onSelectSpaceRoute,
}) {
  const [spaces, setSpaces] = useState([]);
  const [activeSpace, setActiveSpace] = useState(null);
  const [libraryOpen, setLibraryOpen] = useState(!initialSpaceId);
  const [libraryView, setLibraryView] = useState('grid'); // grid | list
  const [searchQuery, setSearchQuery] = useState('');
  const [pageTitle, setPageTitle] = useState('');
  const [pageContent, setPageContent] = useState('');
  const [saveState, setSaveState] = useState('saved'); // saved | saving | dirty
  const [viewMode, setViewMode] = useState('edit'); // edit | preview
  const [selectedDotFilter, setSelectedDotFilter] = useState(null);
  const [chatInput, setChatInput] = useState('');
  const [voiceOpen, setVoiceOpen] = useState(false);
  const [sending, setSending] = useState(false);
  const [liveSteps, setLiveSteps] = useState([]);
  const [approvingMsgId, setApprovingMsgId] = useState(null);
  const [memoryOpen, setMemoryOpen] = useState(false);
  const [newMemNote, setNewMemNote] = useState('');
  const [dotModal, setDotModal] = useState({ open: false, dot: null });

  // Slash command menu inside Page editor
  const [slashMenu, setSlashMenu] = useState(null); // { start, end, query, idx }
  // @Dot menu inside Chat composer
  const [mentionMenu, setMentionMenu] = useState(null); // { start, end, query, idx }

  const dirtyRef = useRef(false);
  const editorRef = useRef(null);
  const chatRef = useRef(null);
  const chatEndRef = useRef(null);

  const loadSpaces = useCallback(async (dotFilter = null) => {
    try {
      const qs = dotFilter ? `?dot_id=${dotFilter}` : '';
      const res = await fetch(`/api/dots/spaces${qs}`);
      if (res.ok) {
        const list = await res.json();
        setSpaces(Array.isArray(list) ? list : []);
        return Array.isArray(list) ? list : [];
      }
    } catch {}
    return [];
  }, []);

  const openSpace = useCallback(
    async (id) => {
      if (!id) return;
      try {
        const res = await fetch(`/api/dots/spaces/${id}`);
        if (!res.ok) return;
        const sp = await res.json();
        setActiveSpace(sp);
        setPageTitle(sp.title || '');
        setPageContent(sp.content || '');
        dirtyRef.current = false;
        setSaveState('saved');
        setLibraryOpen(false);
        onSelectSpaceRoute?.(sp.id);
      } catch {}
    },
    [onSelectSpaceRoute]
  );

  useEffect(() => {
    (async () => {
      const list = await loadSpaces(selectedDotFilter);
      if (initialSpaceId) {
        openSpace(initialSpaceId);
      } else if (!activeSpace && list[0]?.id) {
        // Preload first space quietly while showing library or workspace
        const res = await fetch(`/api/dots/spaces/${list[0].id}`);
        if (res.ok) {
          const sp = await res.json();
          setActiveSpace(sp);
          setPageTitle(sp.title || '');
          setPageContent(sp.content || '');
        }
      }
    })();
  }, [loadSpaces, selectedDotFilter]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ block: 'end', behavior: 'smooth' });
  }, [activeSpace?.messages?.length, sending]);

  const activeDot = useMemo(
    () => dots.find((d) => d.id === activeSpace?.dot_id) || dots[0] || null,
    [dots, activeSpace?.dot_id]
  );

  // Autosave Space Page edits after 700ms idle
  useEffect(() => {
    if (!activeSpace?.id || !dirtyRef.current) return undefined;
    setSaveState('saving');
    const t = setTimeout(async () => {
      try {
        const res = await fetch(`/api/dots/spaces/${activeSpace.id}`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ title: pageTitle, content: pageContent }),
        });
        if (res.ok) {
          const updated = await res.json();
          dirtyRef.current = false;
          setSaveState('saved');
          setActiveSpace((prev) => (prev ? { ...prev, ...updated } : prev));
          loadSpaces(selectedDotFilter);
        }
      } catch {
        setSaveState('dirty');
      }
    }, 700);
    return () => clearTimeout(t);
  }, [pageTitle, pageContent, activeSpace?.id, loadSpaces, selectedDotFilter]);

  const createNewSpace = async (dotId = activeDot?.id || null) => {
    try {
      const chosenDot = dots.find((d) => d.id === dotId);
      const res = await fetch('/api/dots/spaces', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: chosenDot ? `${chosenDot.name} Page` : 'Untitled Page',
          dot_id: dotId,
          icon: chosenDot?.avatar_emoji || '📄',
          content: chosenDot
            ? `# ${chosenDot.name} Page\n\nCollaborating with **${chosenDot.name}**.\n`
            : '# Untitled Page\n\n',
        }),
      });
      if (!res.ok) throw new Error('Could not create page');
      const created = await res.json();
      await loadSpaces(selectedDotFilter);
      await openSpace(created.id);
    } catch (e) {
      notify?.(e.message || 'Could not create page', 'error');
    }
  };

  const assignDotToSpace = async (dotIdVal) => {
    if (!activeSpace?.id) return;
    const clear = !dotIdVal;
    const nextDotId = dotIdVal ? Number(dotIdVal) : null;
    try {
      const res = await fetch(`/api/dots/spaces/${activeSpace.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ dot_id: nextDotId, clear_dot: clear }),
      });
      if (res.ok) {
        const updated = await res.json();
        setActiveSpace((prev) => (prev ? { ...prev, ...updated } : prev));
        loadSpaces(selectedDotFilter);
      }
    } catch {}
  };

  const removeSpace = async (id) => {
    try {
      const res = await fetch(`/api/dots/spaces/${id}`, { method: 'DELETE' });
      if (!res.ok) return;
      const nextList = await loadSpaces(selectedDotFilter);
      if (activeSpace?.id === id) {
        if (nextList[0]) openSpace(nextList[0].id);
        else {
          setActiveSpace(null);
          setLibraryOpen(true);
        }
      }
    } catch {}
  };

  const sendMessage = async (overrideMsg = null) => {
    const q = (overrideMsg ?? chatInput).trim();
    if (!q || !activeSpace?.id || sending) return;
    if (!overrideMsg) setChatInput('');
    setMentionMenu(null);
    setVoiceOpen(false);
    setSending(true);
    setLiveSteps([]);

    const optimisticUser = { id: `u-${Date.now()}`, role: 'user', text: q };
    setActiveSpace((prev) => (prev ? { ...prev, messages: [...(prev.messages || []), optimisticUser] } : prev));

    const poll = startProgressPoll('dot', (steps) => setLiveSteps(steps));
    try {
      const res = await fetch(`/api/dots/spaces/${activeSpace.id}/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          message: q,
          dot_id: activeDot?.id || null,
          web_search: false,
          progress_id: poll.id,
        }),
      });
      const data = await res.json().catch(() => ({}));
      await poll.stop();
      if (!res.ok) throw new Error(data.detail || 'Dot request failed');
      if (data.space) {
        setActiveSpace(data.space);
        setPageTitle(data.space.title || '');
        setPageContent(data.space.content || '');
        dirtyRef.current = false;
        setSaveState('saved');
        loadSpaces(selectedDotFilter);
      }
    } catch (e) {
      await poll.stop();
      notify?.(e.message || 'Dot failed to reply', 'error');
    } finally {
      setSending(false);
      setLiveSteps([]);
    }
  };

  const handleApproval = async (msgId, approved) => {
    if (!activeSpace?.id || approvingMsgId) return;
    setApprovingMsgId(msgId);
    try {
      const res = await fetch(`/api/dots/spaces/${activeSpace.id}/approve`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ message_id: msgId, approved }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.detail || 'Approval failed');
      if (data.space) {
        setActiveSpace(data.space);
        setPageTitle(data.space.title || '');
        setPageContent(data.space.content || '');
        dirtyRef.current = false;
        setSaveState('saved');
        loadSpaces(selectedDotFilter);
      }
      notify?.(approved ? 'Approved & saved' : 'Action declined');
    } catch (e) {
      notify?.(e.message || 'Approval failed', 'error');
    } finally {
      setApprovingMsgId(null);
    }
  };

  const addMemoryNote = async (e) => {
    e.preventDefault();
    if (!activeDot?.id || !newMemNote.trim()) return;
    try {
      const res = await fetch(`/api/dots/${activeDot.id}/memory`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ note: newMemNote.trim(), replace: false }),
      });
      if (!res.ok) throw new Error();
      setNewMemNote('');
      onRefreshDots?.();
      notify?.(`Saved to ${activeDot.name}'s memory`);
    } catch {
      notify?.('Could not save memory note', 'error');
    }
  };

  // Slash command filtering inside editor
  const filteredSlash = useMemo(() => {
    if (!slashMenu) return [];
    const q = slashMenu.query;
    return q
      ? SLASH_COMMANDS.filter((c) => `${c.label} ${c.desc}`.toLowerCase().includes(q))
      : SLASH_COMMANDS;
  }, [slashMenu]);

  const applySlashCommand = (cmd) => {
    if (!slashMenu) return;
    const before = pageContent.slice(0, slashMenu.start);
    const after = pageContent.slice(slashMenu.end);
    if (cmd.prompt) {
      dirtyRef.current = true;
      setPageContent(`${before}${after}`);
      setSlashMenu(null);
      const q = cmd.id === 'dot-draft' ? `${cmd.prompt} “${pageTitle || 'this page'}” and update the Space Page.` : cmd.prompt;
      sendMessage(q);
      return;
    }
    const next = `${before}${cmd.insert}${after}`;
    dirtyRef.current = true;
    setPageContent(next);
    setSlashMenu(null);
    setTimeout(() => {
      if (editorRef.current) {
        const pos = before.length + cmd.insert.length;
        editorRef.current.focus();
        editorRef.current.setSelectionRange(pos, pos);
      }
    }, 0);
  };

  // @Dot mention filtering inside chat composer
  const filteredMentions = useMemo(() => {
    if (!mentionMenu) return [];
    const q = mentionMenu.query;
    return q ? dots.filter((d) => `${d.name} ${d.role_title}`.toLowerCase().includes(q)) : dots;
  }, [mentionMenu, dots]);

  const applyMention = (d) => {
    if (!mentionMenu) return;
    const before = chatInput.slice(0, mentionMenu.start);
    const after = chatInput.slice(mentionMenu.end);
    setChatInput(`${before}${after}`.trimStart());
    setMentionMenu(null);
    if (activeSpace?.id && activeSpace.dot_id !== d.id) assignDotToSpace(d.id);
    setTimeout(() => chatRef.current?.focus(), 0);
  };

  const filteredSpaces = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return spaces;
    return spaces.filter((s) => `${s.title} ${s.dot_name || ''}`.toLowerCase().includes(q));
  }, [spaces, searchQuery]);

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
      <style>{KEYFRAMES + RESPONSE_CSS}</style>

      {/* Top OpenDots Header Bar */}
      <header className="flex flex-none flex-wrap items-center justify-between gap-2 border-b border-line/60 bg-surface/65 px-4 py-2.5 backdrop-blur-md">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setLibraryOpen((o) => !o)}
            className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-semibold transition ${focus} ${
              libraryOpen
                ? 'border-accent bg-accent/15 text-accent'
                : 'border-line/70 bg-surface text-ink hover:bg-sunk/60'
            }`}
          >
            {libraryOpen && activeSpace ? <ArrowLeft size={13} /> : <LayoutGrid size={13} />}
            <span>{libraryOpen && activeSpace ? 'Back to Page' : 'Spaces & Dots'}</span>
          </button>

          {!libraryOpen && spaces.length > 0 && (
            <select
              value={activeSpace?.id ?? ''}
              onChange={(e) => openSpace(Number(e.target.value))}
              aria-label="Switch Space Page"
              className="h-8 max-w-[200px] truncate rounded-xl border border-line/70 bg-surface px-2.5 text-xs font-semibold text-ink focus:border-accent focus:outline-none md:hidden"
            >
              {spaces.map((sp) => (
                <option key={sp.id} value={sp.id}>
                  {sp.icon || '📄'} {sp.title}
                </option>
              ))}
            </select>
          )}
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => createNewSpace()}
            className={`inline-flex items-center gap-1 rounded-xl border border-line/70 bg-surface px-3 py-1.5 text-xs font-semibold text-ink hover:bg-sunk/60 ${focus}`}
          >
            <Plus size={13} /> New Page
          </button>
          <button
            type="button"
            onClick={() => setDotModal({ open: true, dot: null })}
            className={`inline-flex items-center gap-1 rounded-xl bg-accent px-3 py-1.5 text-xs font-semibold text-accent-ink shadow-sm hover:bg-accent-hover ${focus}`}
          >
            <Plus size={13} /> New Dot
          </button>
        </div>
      </header>

      {libraryOpen ? (
        /* ── Spaces & Dots Library Home (OpenDots style) ── */
        <div className="min-h-0 flex-1 overflow-y-auto p-5 sm:p-7">
          <div className="mx-auto max-w-5xl space-y-8">
            {/* Specialist Dots Roster */}
            <section>
              <div className="mb-3 flex items-center justify-between">
                <div>
                  <h2 className="font-display text-lg font-bold text-ink">Specialist Dots</h2>
                  <p className="text-xs text-muted">Persistent AI coworkers with memory, MCP tools, and Space Page editing</p>
                </div>
              </div>
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {dots.map((d) => {
                  const c = dotColorOf(d.color);
                  const canEdit = d.user_id != null || user?.role === 'admin';
                  return (
                    <div
                      key={d.id}
                      className="group flex flex-col justify-between rounded-2xl border border-line/70 bg-surface/80 p-4 shadow-sm backdrop-blur-md transition hover:border-accent/45 hover:shadow-md"
                    >
                      <div>
                        <div className="flex items-start justify-between gap-2">
                          <div className="flex items-center gap-2.5">
                            <span className={`grid h-10 w-10 place-items-center rounded-xl border text-lg ${c.badge}`}>
                              {d.avatar_emoji || '✨'}
                            </span>
                            <div className="min-w-0">
                              <h3 className="truncate text-sm font-bold text-ink">{d.name}</h3>
                              <p className="truncate text-[11.5px] text-muted">{d.role_title || d.base_model}</p>
                            </div>
                          </div>
                          {canEdit && (
                            <button
                              type="button"
                              onClick={() => setDotModal({ open: true, dot: d })}
                              aria-label={`Edit ${d.name}`}
                              className="rounded-lg p-1.5 text-muted hover:bg-sunk hover:text-ink"
                            >
                              <Pencil size={13} />
                            </button>
                          )}
                        </div>
                        {d.description && (
                          <p className="mt-2.5 line-clamp-2 text-xs leading-relaxed text-ink/80">{d.description}</p>
                        )}
                      </div>

                      <div className="mt-3.5 flex flex-wrap items-center justify-between gap-2 border-t border-line/50 pt-3">
                        <div className="flex flex-wrap gap-1.5">
                          {d.mcp_connector_ids?.length > 0 && (
                            <span className="inline-flex items-center gap-1 rounded-full bg-accent/10 px-2 py-0.5 text-[10.5px] font-semibold text-accent">
                              <Plug size={10} /> MCP · {d.mcp_connector_ids.length}
                            </span>
                          )}
                          {d.require_approval !== false && (
                            <span className="inline-flex items-center gap-1 rounded-full bg-sunk/80 px-2 py-0.5 text-[10.5px] font-medium text-muted">
                              <ShieldCheck size={10} /> Approval
                            </span>
                          )}
                        </div>
                        <button
                          type="button"
                          onClick={() => createNewSpace(d.id)}
                          className="inline-flex items-center gap-1 rounded-lg bg-accent/12 px-2.5 py-1 text-[11.5px] font-semibold text-accent hover:bg-accent hover:text-accent-ink"
                        >
                          <Plus size={12} /> Open Page
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>

            {/* Spaces / Pages Grid or List */}
            <section>
              <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="font-display text-lg font-bold text-ink">Spaces & Pages</h2>
                  <p className="text-xs text-muted">Shared Markdown pages with autosave and dedicated Dot threads</p>
                </div>
                <div className="flex items-center gap-2">
                  <div className="relative">
                    <Search size={13} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-muted" />
                    <input
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      placeholder="Search pages…"
                      className="h-8 w-44 rounded-xl border border-line/70 bg-surface pl-8 pr-3 text-xs text-ink focus:border-accent focus:outline-none sm:w-56"
                    />
                  </div>
                  <div className="flex rounded-xl border border-line/70 bg-surface p-0.5">
                    <button
                      type="button"
                      onClick={() => setLibraryView('grid')}
                      aria-label="Grid view"
                      className={`rounded-lg p-1.5 ${libraryView === 'grid' ? 'bg-accent text-accent-ink' : 'text-muted hover:text-ink'}`}
                    >
                      <LayoutGrid size={13} />
                    </button>
                    <button
                      type="button"
                      onClick={() => setLibraryView('list')}
                      aria-label="List view"
                      className={`rounded-lg p-1.5 ${libraryView === 'list' ? 'bg-accent text-accent-ink' : 'text-muted hover:text-ink'}`}
                    >
                      <List size={13} />
                    </button>
                  </div>
                </div>
              </div>

              {filteredSpaces.length === 0 ? (
                <div className="rounded-2xl border border-dashed border-line/80 bg-surface/50 p-8 text-center text-xs text-muted">
                  No pages match. Click <strong>New Page</strong> to start one.
                </div>
              ) : libraryView === 'grid' ? (
                <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                  {filteredSpaces.map((sp) => (
                    <div
                      key={sp.id}
                      onClick={() => openSpace(sp.id)}
                      role="button"
                      tabIndex={0}
                      onKeyDown={(e) => e.key === 'Enter' && openSpace(sp.id)}
                      className={`group flex cursor-pointer flex-col justify-between rounded-2xl border border-line/70 bg-surface/80 p-4 text-left shadow-sm transition hover:border-accent/50 hover:shadow-md ${focus}`}
                    >
                      <div>
                        <div className="flex items-start justify-between gap-2">
                          <div className="flex min-w-0 items-center gap-2">
                            <span className="text-lg">{sp.icon || '📄'}</span>
                            <h3 className="truncate text-sm font-bold text-ink">{sp.title}</h3>
                          </div>
                          {sp.user_id != null && (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                removeSpace(sp.id);
                              }}
                              aria-label={`Delete ${sp.title}`}
                              className="rounded-lg p-1 text-muted opacity-0 transition hover:bg-danger/10 hover:text-danger group-hover:opacity-100"
                            >
                              <Trash2 size={12} />
                            </button>
                          )}
                        </div>
                        <p className="mt-2 line-clamp-3 font-mono text-[11px] leading-relaxed text-muted">
                          {(sp.content || 'Empty page').replace(/^#+\s*/gm, '')}
                        </p>
                      </div>
                      <div className="mt-3 flex items-center justify-between border-t border-line/50 pt-2.5 text-[11px] text-muted">
                        <span className="truncate">{sp.dot_name ? `${sp.dot_emoji || '✨'} ${sp.dot_name}` : 'Unassigned'}</span>
                        <span>rev {sp.revision || 1}</span>
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="divide-y divide-line/50 overflow-hidden rounded-2xl border border-line/70 bg-surface/80">
                  {filteredSpaces.map((sp) => (
                    <div
                      key={sp.id}
                      onClick={() => openSpace(sp.id)}
                      role="button"
                      tabIndex={0}
                      onKeyDown={(e) => e.key === 'Enter' && openSpace(sp.id)}
                      className="flex cursor-pointer items-center justify-between gap-3 px-4 py-3 hover:bg-sunk/40"
                    >
                      <div className="flex min-w-0 items-center gap-2.5">
                        <span className="text-base">{sp.icon || '📄'}</span>
                        <span className="truncate text-sm font-semibold text-ink">{sp.title}</span>
                        {sp.dot_name && (
                          <span className="rounded-full bg-accent/10 px-2 py-0.5 text-[11px] font-medium text-accent">
                            {sp.dot_emoji || '✨'} {sp.dot_name}
                          </span>
                        )}
                      </div>
                      <span className="flex-none font-mono text-[11px] text-muted">rev {sp.revision || 1}</span>
                    </div>
                  ))}
                </div>
              )}
            </section>
          </div>
        </div>
      ) : (
        /* ── Focused Three-Pane OpenDots Workspace ── */
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden md:flex-row">
          {/* Left Rail (Dots & Pages) */}
          <aside className="hidden w-60 flex-none flex-col border-r border-line/60 bg-sunk/25 md:flex">
            <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-2.5">
              <div>
                <div className="mb-1.5 flex items-center justify-between px-1.5">
                  <span className="text-[10.5px] font-semibold uppercase tracking-wider text-muted">Dots</span>
                  {selectedDotFilter && (
                    <button type="button" onClick={() => setSelectedDotFilter(null)} className="text-[10.5px] font-medium text-accent hover:underline">
                      All
                    </button>
                  )}
                </div>
                <ul className="space-y-1">
                  {dots.map((d) => {
                    const selected = selectedDotFilter === d.id || (!selectedDotFilter && activeDot?.id === d.id);
                    const c = dotColorOf(d.color);
                    return (
                      <li key={d.id} className="group flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => {
                            setSelectedDotFilter((cur) => (cur === d.id ? null : d.id));
                            if (activeSpace?.id && activeSpace.dot_id !== d.id) assignDotToSpace(d.id);
                          }}
                          className={`flex min-w-0 flex-1 items-center gap-2 rounded-xl px-2 py-1.5 text-left transition ${focus} ${
                            selected ? 'bg-surface shadow-sm ring-1 ring-line/70' : 'hover:bg-surface/60'
                          }`}
                        >
                          <span className={`grid h-7 w-7 flex-none place-items-center rounded-lg border text-sm ${c.badge}`}>
                            {d.avatar_emoji || '✨'}
                          </span>
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-[12.5px] font-semibold text-ink">{d.name}</span>
                            <span className="block truncate text-[10.5px] text-muted">
                              {d.mcp_connector_ids?.length ? `MCP · ${d.mcp_connector_ids.length}` : d.role_title || 'Coworker'}
                            </span>
                          </span>
                        </button>
                        {(d.user_id != null || user?.role === 'admin') && (
                          <button
                            type="button"
                            onClick={() => setDotModal({ open: true, dot: d })}
                            aria-label={`Edit ${d.name}`}
                            className="rounded-lg p-1.5 text-muted opacity-0 transition hover:bg-surface hover:text-ink group-hover:opacity-100"
                          >
                            <Pencil size={12} />
                          </button>
                        )}
                      </li>
                    );
                  })}
                </ul>
              </div>

              <div>
                <div className="mb-1.5 flex items-center justify-between px-1.5">
                  <span className="text-[10.5px] font-semibold uppercase tracking-wider text-muted">Pages</span>
                  <button
                    type="button"
                    onClick={() => createNewSpace()}
                    className={`inline-flex items-center gap-0.5 rounded-md px-1.5 py-0.5 text-[11px] font-semibold text-accent hover:bg-accent/10 ${focus}`}
                  >
                    <Plus size={11} /> New
                  </button>
                </div>
                <ul className="space-y-1">
                  {spaces.map((sp) => (
                    <li key={sp.id} className="group flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => openSpace(sp.id)}
                        className={`flex min-w-0 flex-1 items-center gap-2 rounded-xl px-2 py-1.5 text-left text-[12.5px] transition ${focus} ${
                          sp.id === activeSpace?.id ? 'bg-surface font-semibold text-ink shadow-sm ring-1 ring-line/70' : 'text-ink/80 hover:bg-surface/60'
                        }`}
                      >
                        <span className="flex-none text-sm">{sp.icon || '📄'}</span>
                        <span className="min-w-0 flex-1 truncate">{sp.title}</span>
                      </button>
                      {sp.user_id != null && (
                        <button
                          type="button"
                          onClick={() => removeSpace(sp.id)}
                          aria-label={`Delete ${sp.title}`}
                          className="rounded-lg p-1.5 text-muted opacity-0 transition hover:bg-danger/10 hover:text-danger group-hover:opacity-100"
                        >
                          <Trash2 size={12} />
                        </button>
                      )}
                    </li>
                  ))}
                </ul>
              </div>
            </div>
          </aside>

          {/* Center Pane: Space Page Visual Editor + Slash Menu */}
          <section className="relative flex min-h-[260px] min-w-0 flex-1 flex-col border-b border-line/60 bg-canvas/35 md:border-b-0 md:border-r">
            {activeSpace ? (
              <>
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line/50 bg-surface/55 px-4 py-2 backdrop-blur-md">
                  <div className="flex min-w-0 flex-1 items-center gap-2">
                    <span className="text-lg">{activeSpace.icon || '📄'}</span>
                    <input
                      value={pageTitle}
                      onChange={(e) => {
                        dirtyRef.current = true;
                        setPageTitle(e.target.value);
                      }}
                      aria-label="Space page title"
                      className="min-w-0 flex-1 bg-transparent font-display text-base font-bold text-ink focus:outline-none"
                    />
                  </div>
                  <div className="flex items-center gap-1.5">
                    <span className="font-mono text-[11px] text-muted">
                      rev {activeSpace.revision || 1} · {saveState === 'saving' ? 'Saving…' : 'Saved'}
                    </span>
                    <div className="flex rounded-lg border border-line/70 bg-surface p-0.5 text-[11.5px] font-medium">
                      <button
                        type="button"
                        onClick={() => setViewMode('edit')}
                        className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 ${viewMode === 'edit' ? 'bg-accent text-accent-ink' : 'text-muted hover:text-ink'}`}
                      >
                        <Edit3 size={11} /> Edit
                      </button>
                      <button
                        type="button"
                        onClick={() => setViewMode('preview')}
                        className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 ${viewMode === 'preview' ? 'bg-accent text-accent-ink' : 'text-muted hover:text-ink'}`}
                      >
                        <Eye size={11} /> Preview
                      </button>
                    </div>
                    <button
                      type="button"
                      onClick={async () => {
                        const ok = await copyToClipboard(pageContent);
                        notify?.(ok ? 'Copied page Markdown' : 'Copy failed', ok ? 'ok' : 'error');
                      }}
                      title="Copy Markdown"
                      className={`rounded-lg p-1.5 text-muted hover:bg-sunk hover:text-ink ${focus}`}
                    >
                      <Copy size={14} />
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        const blob = new Blob([pageContent], { type: 'text/markdown;charset=utf-8' });
                        const url = URL.createObjectURL(blob);
                        const a = document.createElement('a');
                        a.href = url;
                        a.download = `${(pageTitle || 'space-page').toLowerCase().replace(/[^a-z0-9]+/g, '-')}.md`;
                        a.click();
                        URL.revokeObjectURL(url);
                      }}
                      title="Download .md"
                      className={`rounded-lg p-1.5 text-muted hover:bg-sunk hover:text-ink ${focus}`}
                    >
                      <Download size={14} />
                    </button>
                  </div>
                </div>

                {viewMode === 'edit' && (
                  <div className="flex items-center justify-between border-b border-line/40 bg-surface/30 px-4 py-1 text-[11px] text-muted">
                    <span>Type <kbd className="rounded bg-sunk px-1 py-0.5 font-mono text-[10px]">/</kbd> on a new line for headings, tables, or Dot drafting</span>
                    <button
                      type="button"
                      onClick={() => sendMessage(`Review and organize "${pageTitle}" cleanly into this Space Page.`)}
                      className="inline-flex items-center gap-1 font-semibold text-accent hover:underline"
                    >
                      <Sparkles size={11} /> Ask Dot to organize
                    </button>
                  </div>
                )}

                <div className="relative min-h-0 flex-1 overflow-y-auto p-5">
                  {viewMode === 'edit' ? (
                    <textarea
                      ref={editorRef}
                      value={pageContent}
                      onChange={(e) => {
                        const v = e.target.value;
                        dirtyRef.current = true;
                        setPageContent(v);
                        const tok = findTrailingToken(v, e.target.selectionStart, '/');
                        setSlashMenu(tok ? { ...tok, idx: 0 } : null);
                      }}
                      onKeyDown={(e) => {
                        if (!slashMenu || !filteredSlash.length) return;
                        if (e.key === 'ArrowDown') {
                          e.preventDefault();
                          setSlashMenu((m) => ({ ...m, idx: (m.idx + 1) % filteredSlash.length }));
                        } else if (e.key === 'ArrowUp') {
                          e.preventDefault();
                          setSlashMenu((m) => ({ ...m, idx: (m.idx - 1 + filteredSlash.length) % filteredSlash.length }));
                        } else if (e.key === 'Enter' || e.key === 'Tab') {
                          e.preventDefault();
                          applySlashCommand(filteredSlash[slashMenu.idx % filteredSlash.length]);
                        } else if (e.key === 'Escape') {
                          setSlashMenu(null);
                        }
                      }}
                      placeholder="Write Markdown notes, recipient lists, or type / for blocks and Dot commands…"
                      className="h-full min-h-[240px] w-full resize-none bg-transparent font-mono text-[13px] leading-relaxed text-ink placeholder:text-muted/60 focus:outline-none md:min-h-[420px]"
                    />
                  ) : (
                    <div className="mx-auto max-w-2xl">
                      <MarkdownBody text={pageContent || '_Empty Space Page_'} />
                    </div>
                  )}

                  {slashMenu && filteredSlash.length > 0 && viewMode === 'edit' && (
                    <div className="absolute left-5 top-10 z-20 w-72 overflow-hidden rounded-2xl border border-line/80 bg-surface p-1.5 shadow-pop">
                      <p className="px-2.5 py-1 text-[10.5px] font-semibold uppercase tracking-wide text-muted">Slash commands</p>
                      {filteredSlash.map((cmd, i) => (
                        <button
                          key={cmd.id}
                          type="button"
                          onMouseDown={(e) => {
                            e.preventDefault();
                            applySlashCommand(cmd);
                          }}
                          className={`flex w-full items-center justify-between rounded-xl px-2.5 py-1.5 text-left text-xs ${
                            i === slashMenu.idx % filteredSlash.length ? 'bg-accent/15 text-accent font-semibold' : 'text-ink hover:bg-sunk/60'
                          }`}
                        >
                          <span>{cmd.label}</span>
                          <span className="truncate pl-2 text-[10.5px] text-muted">{cmd.desc}</span>
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              </>
            ) : (
              <div className="grid flex-1 place-items-center p-6 text-center">
                <div>
                  <Bot size={28} className="mx-auto text-accent" />
                  <p className="mt-2 font-display text-base font-bold text-ink">No Space Page open</p>
                  <button
                    type="button"
                    onClick={() => createNewSpace()}
                    className="mt-3 inline-flex items-center gap-1.5 rounded-xl bg-accent px-4 py-2 text-xs font-semibold text-accent-ink hover:bg-accent-hover"
                  >
                    <Plus size={14} /> New Space Page
                  </button>
                </div>
              </div>
            )}
          </section>

          {/* Right Pane: Docked Dot Coworker Chat */}
          <section className="flex min-h-[320px] w-full flex-col bg-surface/45 backdrop-blur-md md:w-[380px] md:flex-none lg:w-[440px]">
            <div className="flex items-center justify-between gap-2 border-b border-line/50 px-4 py-2.5">
              <div className="flex min-w-0 items-center gap-2">
                <span className="grid h-7 w-7 flex-none place-items-center rounded-lg bg-accent/15 text-sm">
                  {activeDot?.avatar_emoji || '✨'}
                </span>
                <select
                  value={activeDot?.id ?? ''}
                  onChange={(e) => assignDotToSpace(e.target.value)}
                  aria-label="Active Dot"
                  className="min-w-0 truncate rounded-lg bg-transparent text-[13px] font-bold text-ink focus:outline-none"
                >
                  {dots.map((d) => (
                    <option key={d.id} value={d.id}>{d.name}</option>
                  ))}
                </select>
              </div>
              <button
                type="button"
                onClick={() => setMemoryOpen((o) => !o)}
                className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-[11px] font-semibold transition ${
                  memoryOpen ? 'border-accent bg-accent/15 text-accent' : 'border-line/70 bg-surface text-muted hover:text-ink'
                }`}
              >
                <Brain size={12} /> Memory
              </button>
            </div>

            {memoryOpen && activeDot && (
              <div className="border-b border-line/60 bg-sunk/40 px-4 py-3 text-xs">
                <p className="font-semibold text-ink">Persistent Memory · {activeDot.name}</p>
                <pre className="mt-1.5 max-h-28 overflow-y-auto whitespace-pre-wrap rounded-lg border border-line/60 bg-surface/80 p-2 font-mono text-[11px] text-ink/85">
                  {activeDot.memory_notes || '(No saved memory notes yet)'}
                </pre>
                <form onSubmit={addMemoryNote} className="mt-2 flex gap-1.5">
                  <input
                    value={newMemNote}
                    onChange={(e) => setNewMemNote(e.target.value)}
                    placeholder="Add rule or fact to remember…"
                    className="h-8 flex-1 rounded-lg border border-line/70 bg-surface px-2.5 text-xs text-ink focus:border-accent focus:outline-none"
                  />
                  <button type="submit" className="rounded-lg bg-accent px-2.5 text-[11px] font-semibold text-accent-ink">
                    Save
                  </button>
                </form>
              </div>
            )}

            <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-4 py-4">
              {(activeSpace?.messages || []).length === 0 && !sending && (
                <div className="rounded-2xl border border-line/60 bg-surface/70 p-4 text-xs text-muted">
                  <p className="font-semibold text-ink">
                    {activeDot ? `${activeDot.avatar_emoji} ${activeDot.name}` : 'Dot Coworker'} is ready
                  </p>
                  <p className="mt-1 leading-relaxed">
                    Type <code className="rounded bg-sunk px-1">@</code> to switch coworkers anytime, use voice dictation, or ask me to update this Space Page & run MCP tools (with Approve & save cards).
                  </p>
                </div>
              )}

              {(activeSpace?.messages || []).map((m) => {
                const previewSrc = m.role === 'assistant' ? (m.sources || []).find((s) => s.preview_url) : null;
                return m.role === 'user' ? (
                  <div key={m.id} className="flex justify-end">
                    <div className="max-w-[85%] whitespace-pre-wrap rounded-2xl bg-accent px-3.5 py-2 text-[13px] text-accent-ink shadow-sm">
                      {m.text}
                    </div>
                  </div>
                ) : (
                  <div key={m.id} className="space-y-2">
                    {(m.steps?.length > 0 || m.took > 0) && (
                      <ThinkingBlock status="done" took={m.took} kind="chat" steps={m.steps} sources={m.sources} />
                    )}
                    {previewSrc && !m.pending_approval?.preview_url && (
                      <div className="overflow-hidden rounded-xl border border-line/60 bg-canvas/50">
                        <img src={previewSrc.preview_url} alt="Canva preview" className="max-h-52 w-full object-contain" />
                        {previewSrc.design_url && (
                          <div className="flex justify-end border-t border-line/40 bg-surface/80 px-2.5 py-1">
                            <a href={previewSrc.design_url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-[11px] font-semibold text-accent hover:underline">
                              Open in Canva <ExternalLink size={11} />
                            </a>
                          </div>
                        )}
                      </div>
                    )}
                    {m.text && (
                      <div className="text-[13.5px] leading-relaxed text-ink">
                        <MarkdownBody text={m.text} />
                      </div>
                    )}
                    <ApprovalCard
                      approval={m.pending_approval}
                      busy={approvingMsgId === m.id}
                      onApprove={() => handleApproval(m.id, true)}
                      onReject={() => handleApproval(m.id, false)}
                    />
                    {m.sources?.length > 0 && <SourceChips sources={m.sources} />}
                  </div>
                );
              })}

              {sending && <ThinkingBlock status="running" kind="chat" steps={liveSteps} />}
              <div ref={chatEndRef} />
            </div>

            <div className="relative border-t border-line/50 p-3">
              {mentionMenu && filteredMentions.length > 0 && (
                <div className="absolute inset-x-3 bottom-full mb-1.5 overflow-hidden rounded-2xl border border-line/80 bg-surface p-1.5 shadow-pop">
                  <p className="px-2.5 py-1 text-[10.5px] font-semibold uppercase tracking-wide text-muted">Switch Dot coworker</p>
                  {filteredMentions.map((d, i) => (
                    <button
                      key={d.id}
                      type="button"
                      onMouseDown={(e) => {
                        e.preventDefault();
                        applyMention(d);
                      }}
                      className={`flex w-full items-center gap-2 rounded-xl px-2.5 py-1.5 text-left text-xs ${
                        i === mentionMenu.idx % filteredMentions.length ? 'bg-accent/15 text-accent font-semibold' : 'text-ink hover:bg-sunk/60'
                      }`}
                    >
                      <span>{d.avatar_emoji || '✨'}</span>
                      <span className="truncate font-semibold">{d.name}</span>
                      <span className="ml-auto truncate text-[10.5px] text-muted">{d.role_title}</span>
                    </button>
                  ))}
                </div>
              )}

              <div className="rounded-2xl border border-line/80 bg-surface p-2.5 shadow-sm focus-within:border-accent/60">
                {voiceOpen ? (
                  <GlyphMoundVoiceInput
                    inline
                    compact
                    autoStart
                    audioModel={audioModels[0]?.id || 'large-v3-turbo'}
                    audioLang={audioLang}
                    onAudioLang={onAudioLang}
                    onTranscript={(t) => setChatInput((prev) => (prev ? `${prev.trimEnd()} ${t}` : t))}
                    onSwitchToText={() => {
                      setVoiceOpen(false);
                      setTimeout(() => chatRef.current?.focus(), 0);
                    }}
                    onClose={() => setVoiceOpen(false)}
                    notify={notify}
                  />
                ) : (
                  <textarea
                    ref={chatRef}
                    rows={2}
                    value={chatInput}
                    onChange={(e) => {
                      const v = e.target.value;
                      setChatInput(v);
                      const tok = findTrailingToken(v, e.target.selectionStart, '@');
                      setMentionMenu(tok ? { ...tok, idx: 0 } : null);
                    }}
                    onKeyDown={(e) => {
                      if (mentionMenu && filteredMentions.length) {
                        if (e.key === 'ArrowDown') {
                          e.preventDefault();
                          setMentionMenu((m) => ({ ...m, idx: (m.idx + 1) % filteredMentions.length }));
                          return;
                        }
                        if (e.key === 'ArrowUp') {
                          e.preventDefault();
                          setMentionMenu((m) => ({ ...m, idx: (m.idx - 1 + filteredMentions.length) % filteredMentions.length }));
                          return;
                        }
                        if (e.key === 'Enter' || e.key === 'Tab') {
                          e.preventDefault();
                          applyMention(filteredMentions[mentionMenu.idx % filteredMentions.length]);
                          return;
                        }
                        if (e.key === 'Escape') {
                          setMentionMenu(null);
                          return;
                        }
                      }
                      if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                        e.preventDefault();
                        sendMessage();
                      }
                    }}
                    placeholder={`Message ${activeDot?.name || 'Dot'} (@ to switch)…`}
                    className="w-full resize-none bg-transparent text-[13px] text-ink placeholder:text-muted/70 focus:outline-none"
                  />
                )}

                <div className="mt-1.5 flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => setVoiceOpen((v) => !v)}
                      title="Voice dictation"
                      className={`inline-flex h-7 items-center gap-1 rounded-full border px-2 text-[11px] font-semibold transition ${
                        voiceOpen ? 'border-accent bg-accent/15 text-accent' : 'border-line/70 text-muted hover:text-ink'
                      }`}
                    >
                      <Mic size={11} />
                    </button>
                    {activeDot?.mcp_connector_ids?.length > 0 && (
                      <span className="inline-flex h-7 items-center gap-1 rounded-full border border-line/70 px-2 text-[11px] font-medium text-muted">
                        <Plug size={11} /> {activeDot.mcp_connector_ids.length}
                      </span>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        setChatInput((v) => (v.endsWith('@') ? v : `${v}@`));
                        setMentionMenu({ start: chatInput.length, end: chatInput.length + 1, query: '', idx: 0 });
                        chatRef.current?.focus();
                      }}
                      title="Mention another Dot"
                      className="inline-flex h-7 items-center rounded-full border border-line/70 px-2 text-[11px] text-muted hover:text-ink"
                    >
                      <AtSign size={11} />
                    </button>
                  </div>
                  <button
                    type="button"
                    disabled={!chatInput.trim() || sending || !activeSpace}
                    onClick={() => sendMessage()}
                    aria-label="Send message to Dot"
                    className="send-btn !h-7 !w-7"
                  >
                    {sending ? <Loader2 size={13} className="animate-spin" /> : <ArrowUp size={14} />}
                  </button>
                </div>
              </div>
            </div>
          </section>
        </div>
      )}

      <DotEditorModal
        open={dotModal.open}
        initialDot={dotModal.dot}
        textModels={textModels}
        skilledModels={skilledModels}
        mcpList={mcpConnectors}
        canDelete={!!dotModal.dot && (dotModal.dot.user_id != null || user?.role === 'admin')}
        onClose={() => setDotModal({ open: false, dot: null })}
        onSaved={(savedDot) => {
          onRefreshDots?.();
          if (savedDot?.id && activeSpace?.id && !dotModal.dot) assignDotToSpace(savedDot.id);
        }}
        onDeleted={(delId) => {
          onRefreshDots?.();
          if (selectedDotFilter === delId) setSelectedDotFilter(null);
        }}
        notify={notify}
      />
    </div>
  );
}
