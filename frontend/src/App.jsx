import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, Check, Loader2, UploadCloud, WifiOff, X } from 'lucide-react';
import { useOcrQueue } from './lib/useOcrQueue';
import { useTheme } from './lib/useTheme';
import { useRouter, normalizePath } from './lib/useRouter';
import { SAMPLE_DOCUMENTS } from './lib/sampleDocs';
import { isAudioOrVideoFile, isSupportedUploadFile, MEDIA_ACCEPT, UNSUPPORTED_FILE_MSG } from './lib/mediaFiles';
import Sidebar from './components/sidebar/Sidebar';
import ChatView, { jobToConversation } from './components/workspace/ChatView';
import HomeDashboard from './components/workspace/HomeDashboard';
import ShortcutsModal from './components/workspace/ShortcutsModal';
import FairTestModal from './components/workspace/FairTestModal';
import LoginPage from './components/auth/LoginPage';
import ApiKeysModal from './components/apikeys/ApiKeysModal';
import SkillsModal from './components/workspace/SkillsModal';
import McpConnectorsModal from './components/mcp/McpConnectorsModal';
import DotsWorkspace from './components/dots/DotsWorkspace';
import AdminDatabasePage from './components/admin/AdminDatabaseModal';
import ZohoExtractionsPage from './components/zoho/ZohoExtractionsPage';
import PicturesGalleryPage from './components/pictures/PicturesGalleryPage';
import NotFoundPage from './components/workspace/NotFoundPage';
import TemporalLoom from './components/brand/TemporalLoom';
import AsteroidBeltBackground from './components/brand/AsteroidBeltBackground';
import SessionCheck from './components/auth/SessionCheck';

const BASE_TITLE = 'Loomi';
const TOAST_MS = 2800;
const SIDEBAR_KEY = 'chandra.sidebarOpen.v1';
const isTyping = (t) =>
  t?.tagName === 'INPUT' || t?.tagName === 'TEXTAREA' || t?.tagName === 'SELECT' || t?.isContentEditable;
const isDesktop = () => typeof window !== 'undefined' && window.matchMedia('(min-width: 1024px)').matches;
const readSidebarOpen = () => {
  if (!isDesktop()) return false;
  try {
    const saved = localStorage.getItem(SIDEBAR_KEY);
    return saved === null ? true : saved === '1';
  } catch {
    return true;
  }
};

export default function App() {
  const q = useOcrQueue();
  const { dark, toggle } = useTheme();
  const { path, navigate } = useRouter();
  const [currentUser, setCurrentUser] = useState(null);
  const [authChecking, setAuthChecking] = useState(true);
  const [introDone, setIntroDone] = useState(false);
  const [selected, setSelected] = useState(null); // receipt from this session
  const [draft, setDraft] = useState({ files: [], note: '' }); // files and prompt waiting to be sent
  const [imageGen, setImageGen] = useState(false);
  const [imageLayout, setImageLayout] = useState('square');
  const [prompts, setPrompts] = useState({}); // prompt sent with each receipt, by job id
  const [toast, setToast] = useState(null); // { id, msg, type }
  const [drag, setDrag] = useState({ on: false, count: 0 });
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [sidebarOpen, setSidebarOpen] = useState(readSidebarOpen); // persisted on desktop, closed on phones
  const [online, setOnline] = useState(() => (typeof navigator === 'undefined' ? true : navigator.onLine));
  const fileInput = useRef(null);
  const toastTimer = useRef(null);
  const intendedPathRef = useRef('/');
  const returnPathRef = useRef('/');

  const chatMatch = path.match(/^\/chat\/(\d+)$/);
  const routeExtractionId = chatMatch ? Number(chatMatch[1]) : null;
  const dotsMatch = path.match(/^\/dots(?:\/(\d+))?$/);
  const dotsOpen = !!dotsMatch;
  const routeDotSpaceId = dotsMatch && dotsMatch[1] ? Number(dotsMatch[1]) : null;
  const isDatabaseRoute = path === '/database' || path.startsWith('/database/') || path === '/admin/database';
  const dbTab = path.startsWith('/database/') ? path.split('/')[2] || 'extractions' : 'extractions';
  const isZohoRoute = path === '/zoho-extractions' || path.startsWith('/zoho-extractions/');
  const homeVisitsOpen = isZohoRoute || path === '/home-visits' || path.startsWith('/home-visits/') || path === '/fee-requests' || path === '/automations';
  const zohoPipeline = path.startsWith('/zoho-extractions/')
    ? (path.split('/')[2] || 'home-visit')
    : (path === '/fee-requests' ? 'fee-request' : 'home-visit');
  const apiKeysOpen = path === '/api-keys';
  const skillsOpen = path === '/skills';
  const picturesOpen = path === '/pictures';
  const mcpOpen = path === '/mcp';
  const fairTestOpen = path === '/fair-test';
  const isKnownRoute = path === '/' || path === '/login' || !!chatMatch || dotsOpen || isDatabaseRoute || homeVisitsOpen || apiKeysOpen || skillsOpen || picturesOpen || mcpOpen || fairTestOpen;
  const isNotFound = !isKnownRoute;
  const isModalRoute = mcpOpen || fairTestOpen;
  const isOverlayRoute = isModalRoute || isDatabaseRoute || homeVisitsOpen || apiKeysOpen || picturesOpen;
  const isAdmin = currentUser?.role === 'admin';
  const adminDbOpen = isDatabaseRoute && isAdmin;

  if (!isOverlayRoute && path !== '/login') {
    returnPathRef.current = path;
  }
  const bgChatMatch = returnPathRef.current.match(/^\/chat\/(\d+)$/);
  const extractionId = routeExtractionId ?? (isModalRoute && bgChatMatch ? Number(bgChatMatch[1]) : null);

  // Modals block the global shortcuts. The database page has its own keys, so it blocks them too.
  const shortcutsBlocked = shortcutsOpen || fairTestOpen || apiKeysOpen || skillsOpen || mcpOpen || adminDbOpen;

  /* ------------------------------ toast ------------------------------ */

  const startToastTimer = useCallback((ms = TOAST_MS) => {
    clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(null), ms);
  }, []);

  // notify('Saved') for success, notify('Could not save', 'error') for problems
  const notify = useCallback(
    (msg, type = 'ok') => {
      setToast({ id: Date.now(), msg, type });
      startToastTimer(type === 'error' ? TOAST_MS + 1800 : TOAST_MS);
    },
    [startToastTimer]
  );
  const dismissToast = () => {
    clearTimeout(toastTimer.current);
    setToast(null);
  };
  useEffect(() => () => clearTimeout(toastTimer.current), []);

  /* ------------------------------ network ------------------------------ */

  useEffect(() => {
    const up = () => setOnline(true);
    const down = () => setOnline(false);
    window.addEventListener('online', up);
    window.addEventListener('offline', down);
    return () => {
      window.removeEventListener('online', up);
      window.removeEventListener('offline', down);
    };
  }, []);

  /* ------------------------------ auth ------------------------------ */

  useEffect(() => {
    fetch('/api/auth/me')
      .then((res) => (res.ok ? res.json() : Promise.reject(res)))
      .then((data) => setCurrentUser(data.authenticated ? data.user : null))
      .catch(() => setCurrentUser(null))
      .finally(() => setAuthChecking(false));
  }, []);

  // Re-fetch user-scoped skills, dots, MCP connectors and allowed text models right after login
  useEffect(() => {
    if (!currentUser?.id) return;
    q.refreshSkills?.();
    q.refreshDots?.();
    q.refreshMcp?.();
    q.refreshTextModels?.();
  }, [currentUser?.id, q.refreshSkills, q.refreshDots, q.refreshMcp, q.refreshTextModels]);

  // Keep URL synced with auth state & guard admin routes
  useEffect(() => {
    if (authChecking) return;
    if (!currentUser) {
      if (path !== '/login') {
        intendedPathRef.current = path;
        navigate('/login', { replace: true });
      }
      return;
    }
    if (path === '/login') {
      const target = intendedPathRef.current && intendedPathRef.current !== '/login' ? intendedPathRef.current : '/';
      intendedPathRef.current = '/';
      navigate(target, { replace: true });
      return;
    }
    if (isDatabaseRoute && !isAdmin) {
      navigate('/', { replace: true });
      notify('Admin access is required to view the database', 'error');
    }
  }, [authChecking, currentUser, path, isDatabaseRoute, isAdmin, navigate, notify]);

  const handleLogout = async () => {
    try {
      await fetch('/api/auth/logout', { method: 'POST' });
    } catch {}
    intendedPathRef.current = '/';
    setCurrentUser(null);
    setSelected(null);
    navigate('/login', { replace: true });
    notify('Signed out');
  };

  /* ------------------------------ queue ------------------------------ */

  // Overall queue progress: drives the top bar and the tab title
  const progress = useMemo(() => {
    const runs = q.jobs.flatMap((j) => Object.values(j.runs || {}));
    const total = runs.length;
    const finished = runs.filter((r) => r.status === 'done' || r.status === 'error').length;
    return { total, finished, busy: total > 0 && finished < total };
  }, [q.jobs]);

  useEffect(() => {
    document.title = progress.busy ? `(${progress.finished}/${progress.total}) ${BASE_TITLE}` : BASE_TITLE;
  }, [progress]);

  // Leaving mid-run throws the work away, so ask first
  useEffect(() => {
    if (!progress.busy) return;
    const warn = (e) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [progress.busy]);

  // Leave the database page, API keys or any other route so the main view shows
  const goHome = useCallback(() => {
    if (path !== '/') navigate('/');
  }, [path, navigate]);

  const closeOverlay = useCallback(() => {
    navigate(returnPathRef.current || '/');
  }, [navigate]);

  const toggleSidebar = useCallback(() => {
    setSidebarOpen((o) => {
      const next = !o;
      if (isDesktop()) {
        try { localStorage.setItem(SIDEBAR_KEY, next ? '1' : '0'); } catch {}
      }
      return next;
    });
  }, []);

  // Phones keep the drawer closed after an action; desktop reopens only unless user collapsed it
  const revealSidebar = useCallback(() => {
    if (!isDesktop()) return;
    try {
      if (localStorage.getItem(SIDEBAR_KEY) === '0') return;
    } catch {}
    setSidebarOpen(true);
  }, []);

  const selectJob = useCallback(
    (id) => {
      const job = q.jobs.find((j) => j.id === id);
      setSelected(id);
      navigate(job?.extractionId ? `/chat/${job.extractionId}` : '/');
    },
    [q.jobs, navigate]
  );

  const selectExtraction = useCallback(
    (id) => {
      if (id == null) {
        setSelected(null);
        if (path !== '/') navigate('/');
        return;
      }
      const match = q.jobs.find((j) => j.extractionId === id);
      setSelected(match ? match.id : null);
      navigate(`/chat/${id}`);
    },
    [q.jobs, path, navigate]
  );

  // Files are staged in the message box. Nothing runs until the person sends.
  const stageFiles = useCallback(
    (list) => {
      const ok = Array.from(list || []).filter(isSupportedUploadFile);
      if (!ok.length) {
        notify(UNSUPPORTED_FILE_MSG, 'error');
        return;
      }
      setDraft((d) => ({ ...d, files: [...d.files, ...ok] }));
      if (isOverlayRoute) closeOverlay(); // leave database/modals, stay in current chat or home
    },
    [notify, isOverlayRoute, closeOverlay]
  );

  const sendDraft = useCallback(() => {
    const note = draft.note.trim();
    if (imageGen && draft.files.length === 1 && draft.files[0].type?.startsWith('image/')) {
      if (!note) {
        notify('Describe how you want to edit the attached image', 'error');
        return;
      }
      const imgFile = draft.files[0];
      setDraft({ files: [], note: '' });
      goHome();
      const id = q.addTextChat(note, { textModel: q.textModel, generateImage: true, imageLayout, imageFile: imgFile });
      if (id) setSelected(id);
      revealSidebar();
      return;
    }
    if (!draft.files.length) {
      if (!note) return;
      setDraft({ files: [], note: '' });
      goHome();
      const id = q.addTextChat(note, { textModel: q.textModel, generateImage: imageGen, imageLayout: imageGen ? imageLayout : undefined });
      if (id) setSelected(id);
      revealSidebar();
      return;
    }
    const ids = q.add(draft.files, {
      prompt: note,
      textModel: q.textModel,
      audioModel: q.audioModel,
      audioLang: q.audioLang,
    });
    if (!ids.length) return;
    setPrompts((p) => {
      const next = { ...p };
      ids.forEach((id) => { next[id] = note; });
      return next;
    });
    const hasAudio = draft.files.some(isAudioOrVideoFile);
    setDraft({ files: [], note: '' });
    goHome();
    setSelected(ids[0]);
    revealSidebar();
    notify(
      hasAudio
        ? 'Processing attached audio…'
        : draft.files.length > 1
          ? `Reading ${draft.files.length} files…`
          : 'Reading attached file…'
    );
  }, [draft, q, goHome, revealSidebar, notify]);

  const composer = {
    files: draft.files,
    note: draft.note,
    onNote: (note) => setDraft((d) => ({ ...d, note })),
    onAddFiles: stageFiles,
    onRemoveFile: (i) => setDraft((d) => ({ ...d, files: d.files.filter((_, j) => j !== i) })),
    onClearFiles: () => setDraft((d) => ({ ...d, files: [] })),
    onSend: sendDraft,
    imageGen,
    onToggleImageGen: () => setImageGen((v) => !v),
    imageLayout,
    onImageLayout: setImageLayout,
    compareMode: q.compareMode,
    textModels: q.textModels,
    skilledModels: q.skilledModels,
    dots: q.dots,
    textModel: q.textModel,
    onTextModel: (val) => {
      q.setTextModel(val);
    },
    audioModels: q.audioModels,
    audioModel: q.audioModel,
    onAudioModel: q.setAudioModel,
    audioLang: q.audioLang,
    onAudioLang: q.setAudioLang,
    mcpConnectors: q.mcpConnectors,
    selectedMcpIds: q.selectedMcpIds,
    onToggleMcp: (id) =>
      q.setSelectedMcpIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id])),
    onManageMcp: () => (mcpOpen ? closeOverlay() : navigate('/mcp')),
    onOpenDots: () => navigate('/dots'),
  };

  const handleAddSample = useCallback(
    (sample) => {
      const id = q.addSample(sample);
      goHome();
      setSelected(id);
      revealSidebar();
      notify(`Loaded “${sample.title}”`);
    },
    [q, notify, goHome, revealSidebar]
  );

  const handleLoadDemoBenchmark = useCallback(() => {
    const ids = SAMPLE_DOCUMENTS.map((s) => q.addSample(s));
    if (ids[0] != null) setSelected(ids[0]);
    if (path !== '/') navigate('/');
    revealSidebar();
    notify(`Loaded ${ids.length} demo receipts with ground truth`);
  }, [q, notify, path, navigate, revealSidebar]);

  const pick = useCallback(() => fileInput.current?.click(), []);

  const goNewChat = useCallback(() => {
    setSelected(null);
    navigate('/');
  }, [navigate]);

  const current = q.jobs.find((j) => j.id === selected) ?? null;

  // Give newly saved chats their own /chat/:id URL so refresh stays on the same chat
  useEffect(() => {
    if (current?.extractionId && path === '/') {
      navigate(`/chat/${current.extractionId}`, { replace: true });
    }
  }, [current?.extractionId, path, navigate]);

  // Keep session job selection synced with browser Back / Forward
  const jobsRef = useRef(q.jobs);
  jobsRef.current = q.jobs;
  useEffect(() => {
    const onPop = () => {
      const next = normalizePath(window.location.pathname);
      const m = next.match(/^\/chat\/(\d+)$/);
      if (m) {
        const extId = Number(m[1]);
        const match = jobsRef.current.find((j) => j.extractionId === extId);
        setSelected(match ? match.id : null);
      } else if (next === '/') {
        setSelected(null);
      }
    };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  // Move between receipts with J / K or the bracket keys
  const step = useCallback(
    (dir) => {
      if (!q.jobs.length || (!current && extractionId != null)) return; // the sidebar steps through saved chats itself
      const i = q.jobs.findIndex((j) => j.id === selected);
      const next = q.jobs[Math.min(q.jobs.length - 1, Math.max(0, i < 0 ? 0 : i + dir))];
      if (next) selectJob(next.id);
    },
    [q.jobs, selected, current, extractionId, selectJob]
  );

  /* ------------------------------ window events ------------------------------ */

  // Whole-window drag and drop
  useEffect(() => {
    if (!currentUser) return;
    let depth = 0;
    const hasFiles = (e) => e.dataTransfer?.types?.includes('Files');
    const enter = (e) => {
      if (!hasFiles(e)) return;
      depth++;
      setDrag({ on: true, count: e.dataTransfer?.items?.length || 0 });
    };
    const leave = () => {
      depth = Math.max(0, depth - 1);
      if (!depth) setDrag({ on: false, count: 0 });
    };
    const over = (e) => {
      if (hasFiles(e)) e.preventDefault();
    };
    const drop = (e) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      depth = 0;
      setDrag({ on: false, count: 0 });
      stageFiles(e.dataTransfer.files);
    };
    window.addEventListener('dragenter', enter);
    window.addEventListener('dragleave', leave);
    window.addEventListener('dragover', over);
    window.addEventListener('drop', drop);
    return () => {
      window.removeEventListener('dragenter', enter);
      window.removeEventListener('dragleave', leave);
      window.removeEventListener('dragover', over);
      window.removeEventListener('drop', drop);
    };
  }, [stageFiles, currentUser]);

  // Paste screenshots into the message box (the box handles its own paste while it has focus)
  useEffect(() => {
    if (!currentUser) return;
    const handlePaste = (e) => {
      if (isTyping(e.target)) return;
      const items = e.clipboardData?.items;
      if (!items) return;
      const stamp = new Date().toISOString().slice(11, 19).replace(/:/g, '');
      const files = [];
      for (let i = 0; i < items.length; i++) {
        if (items[i].type.startsWith('image/')) {
          const blob = items[i].getAsFile();
          if (blob) files.push(new File([blob], `receipt-${stamp}-${i + 1}.png`, { type: blob.type }));
        }
      }
      if (files.length) {
        e.preventDefault();
        stageFiles(files);
      }
    };
    window.addEventListener('paste', handlePaste);
    return () => window.removeEventListener('paste', handlePaste);
  }, [stageFiles, currentUser]);

  // Shortcuts (ignored while a modal or the database page is open, so typing there never triggers them)
  useEffect(() => {
    if (!currentUser) return;
    const onKey = (e) => {
      if (e.key === 'Escape') {
        setShortcutsOpen(false);
        if (fairTestOpen) closeOverlay();
        return;
      }
      if (isTyping(e.target) || shortcutsBlocked) return;
      const mod = e.metaKey || e.ctrlKey;
      if (mod && e.key.toLowerCase() === 'o') {
        e.preventDefault();
        pick();
      } else if (!mod && !e.altKey) {
        if (e.key === '?') {
          e.preventDefault();
          setShortcutsOpen((o) => !o);
        } else if (e.key === 'j' || e.key === ']') step(1);
        else if (e.key === 'k' || e.key === '[') step(-1);
        else if (e.key === 'b') toggleSidebar();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [pick, step, shortcutsBlocked, currentUser, fairTestOpen, closeOverlay, toggleSidebar]);

  const remove = (id) => {
    const rest = q.jobs.filter((j) => j.id !== id);
    q.remove(id);
    if (id === selected) {
      const next = rest[0] ?? null;
      setSelected(next?.id ?? null);
      navigate(next?.extractionId ? `/chat/${next.extractionId}` : '/', { replace: true });
    }
  };

  const pct = progress.total ? Math.round((progress.finished / progress.total) * 100) : 0;

  /* ------------------------------ render ------------------------------ */

  if (!introDone) {
    return (
      <SessionCheck
        dark={dark}
        checked={!authChecking}
        signedIn={!!currentUser}
        onDone={() => setIntroDone(true)}
      />
    );
  }

  if (!currentUser) {
    return (
      <LoginPage
        onLoginSuccess={(user) => {
          setCurrentUser(user);
          const target = intendedPathRef.current && intendedPathRef.current !== '/login' ? intendedPathRef.current : '/';
          intendedPathRef.current = '/';
          navigate(target, { replace: true });
          notify(`Welcome back, ${user.username}`);
        }}
      />
    );
  }

  return (
    <div className="relative flex h-full overflow-hidden bg-canvas text-ink antialiased">
      <AsteroidBeltBackground
        dark={dark}
        busy={progress.busy}
        className="!fixed inset-0 z-0 pointer-events-none"
      />
      <a
        href="#main"
        className="sr-only z-[60] rounded-lg bg-accent px-3 py-2 text-xs font-semibold text-accent-ink focus:not-sr-only focus:fixed focus:left-3 focus:top-3">
        Skip to content
      </a>

      {!adminDbOpen && !isNotFound && !homeVisitsOpen && (
        <Sidebar
          models={q.models}
          user={currentUser}
          open={sidebarOpen}
          onToggle={toggleSidebar}
          refreshKey={progress.finished}
          /* this session */
          jobs={q.jobs}
          activeJobId={current?.id ?? null}
          onSelectJob={selectJob}
          onRemove={remove}
          onRetry={q.retry}
          onClearAll={q.clearAll}
          onClearDone={q.clearDone}
          /* saved extractions */
          selectedExtractionId={current ? (current.extractionId ?? null) : extractionId}
          onSelectExtraction={selectExtraction}
          /* actions */
          onHome={goNewChat}
          compareMode={q.compareMode}
          onToggleCompareMode={() => q.setCompareMode((m) => !m)}
          onOpenApiKeys={() => (apiKeysOpen ? closeOverlay() : navigate('/api-keys'))}
          onOpenDots={() => (dotsOpen ? goNewChat() : navigate('/dots'))}
          onOpenSkills={() => (skillsOpen ? closeOverlay() : navigate('/skills'))}
          onOpenMcp={() => (mcpOpen ? closeOverlay() : navigate('/mcp'))}
          onOpenDatabase={() => (adminDbOpen ? closeOverlay() : navigate('/database/extractions'))}
          onOpenHomeVisits={() => (homeVisitsOpen ? closeOverlay() : navigate('/zoho-extractions/home-visit'))}
          onOpenPictures={() => (picturesOpen ? closeOverlay() : navigate('/pictures'))}
          isDatabaseActive={adminDbOpen}
          isHomeVisitsActive={homeVisitsOpen}
          isApiKeysActive={apiKeysOpen}
          isDotsActive={dotsOpen}
          isSkillsActive={skillsOpen}
          isPicturesActive={picturesOpen}
          isMcpActive={mcpOpen}
          onOpenFairTest={() => navigate('/fair-test')}
          onOpenShortcuts={() => setShortcutsOpen(true)}
          onLogout={handleLogout}
          dark={dark}
          onToggleTheme={toggle}
        />
      )}

      <div className={`relative z-10 flex min-h-0 min-w-0 flex-1 flex-col ${adminDbOpen || isNotFound || homeVisitsOpen || picturesOpen ? '' : 'pt-12 lg:pt-0'}`}>
        {!online && (
          <div role="alert" className="flex flex-none items-center justify-center gap-2 bg-marker px-4 py-1.5 text-xs font-semibold text-canvas">
            <WifiOff size={13} />
            You are offline. Uploads will fail until you reconnect.
          </div>
        )}

        {/* Queue progress: a thin line at the top, only while work is running */}
        <div className="pointer-events-none absolute inset-x-0 top-0 z-30 h-[3px] overflow-hidden bg-transparent" aria-hidden={!progress.busy}>
          {progress.busy && (
            <div
              role="progressbar"
              aria-label={`Queue progress, ${progress.finished} of ${progress.total} finished`}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={pct}
              className="h-full animate-pulseSoft rounded-r-full bg-accent shadow-[0_0_8px_rgb(var(--accent)/0.6)] transition-[width] duration-500 ease-out"
              style={{ width: `${Math.max(pct, 6)}%` }}
            />
          )}
        </div>

        <input
          ref={fileInput}
          type="file"
          accept={MEDIA_ACCEPT}
          multiple
          hidden
          onChange={(e) => {
            if (e.target.files) stageFiles(e.target.files);
            e.target.value = '';
          }}
        />

        <main id="main" tabIndex={-1} className="flex min-h-0 min-w-0 flex-1 flex-col bg-transparent outline-none">
          {adminDbOpen ? (
            <AdminDatabasePage
              initialTab={dbTab}
              onTabChange={(t) => navigate(`/database/${t}`, { replace: true })}
              onBack={closeOverlay}
              notify={notify}
            />
          ) : homeVisitsOpen ? (
            <ZohoExtractionsPage
              initialPipeline={zohoPipeline}
              onPipelineChange={(p) => navigate(`/zoho-extractions/${p}`, { replace: true })}
              onBack={closeOverlay}
              notify={notify}
            />
          ) : apiKeysOpen ? (
            <ApiKeysModal
              open
              onBack={closeOverlay}
              notify={notify}
              user={currentUser}
            />
          ) : picturesOpen ? (
            <PicturesGalleryPage
              user={currentUser}
              onBack={closeOverlay}
              notify={notify}
            />
          ) : skillsOpen ? (
            <SkillsModal
              open
              asPage
              onClose={closeOverlay}
              textModels={q.textModels}
              onChanged={q.refreshSkills}
              notify={notify}
            />
          ) : dotsOpen ? (
            <DotsWorkspace
              user={currentUser}
              dots={q.dots}
              onRefreshDots={q.refreshDots}
              textModels={q.textModels}
              skilledModels={q.skilledModels}
              mcpConnectors={q.mcpConnectors}
              audioModels={q.audioModels}
              audioLang={q.audioLang}
              onAudioLang={q.setAudioLang}
              notify={notify}
              initialSpaceId={routeDotSpaceId}
              onSelectSpaceRoute={(sid) => navigate(sid ? `/dots/${sid}` : '/dots', { replace: true })}
            />
          ) : isNotFound ? (
            <NotFoundPage onHome={goNewChat} />
          ) : current ? (
            <ChatView
              key={current.id}
              conversation={jobToConversation(
                current,
                (id) => {
                  if (!id) return 'Assistant';
                  if (id.startsWith('dot:')) {
                    const did = Number(id.split(':')[1]);
                    return q.dots.find((d) => d.id === did)?.name || 'Assistant';
                  }
                  if (id.startsWith('skill:')) {
                    const sid = Number(id.split(':')[1]);
                    return q.skilledModels.find((s) => s.id === sid)?.name || 'Assistant';
                  }
                  return q.textModels.find((m) => m.id === id)?.label || q.models.find((m) => m.id === id)?.label || id;
                },
                prompts[current.id],
              )}
              composer={composer}
              onRetry={() => q.retry(current.id)}
              onNew={goNewChat}
              notify={notify}
            />
          ) : (
            <HomeDashboard
              user={currentUser}
              extractionId={extractionId}
              refreshKey={progress.finished}
              composer={composer}
              onNewChat={goNewChat}
              onAddSample={handleAddSample}
              onOpenFairTest={() => navigate('/fair-test')}
              notify={notify}
            />
          )}
        </main>
      </div>

      {drag.on && (
        <div className="pointer-events-none fixed inset-0 z-50 grid animate-fadeIn place-items-center bg-canvas/75 p-6 backdrop-blur-md">
          <div className="relative flex w-full max-w-lg animate-scaleIn flex-col items-center gap-4 rounded-3xl border-2 border-dashed border-accent bg-surface px-10 py-14 text-center shadow-pop">
            <div className="grid h-16 w-16 place-items-center rounded-2xl bg-accent text-accent-ink shadow-glow-accent">
              <UploadCloud size={32} />
            </div>
            <div>
              <p className="text-2xl font-bold tracking-tight text-ink">
                {drag.count > 1 ? `Drop ${drag.count} files to attach them` : 'Drop to attach'}
              </p>
              <p className="mt-1.5 text-sm text-muted">
                Add a prompt if you like, then press Enter to extract
              </p>
            </div>
            <p className="rounded-full bg-sunk px-3 py-1 text-[11px] font-semibold text-muted">Images, PDFs, and Audio</p>
          </div>
        </div>
      )}

      <div aria-live="polite" className="pointer-events-none fixed inset-x-0 bottom-6 z-[80] flex justify-center px-4">
        {toast && (
          <div
            key={toast.id}
            role="status"
            onMouseEnter={() => clearTimeout(toastTimer.current)}
            onMouseLeave={() => startToastTimer(1600)}
            className="pointer-events-auto flex max-w-md animate-rise items-center gap-2.5 rounded-xl border border-line bg-ink py-2.5 pl-4 pr-2.5 text-xs font-semibold text-canvas shadow-pop">
            {toast.type === 'error' ? (
              <AlertTriangle size={14} className="flex-none text-warning" />
            ) : (
              <Check size={14} className="flex-none text-ok" />
            )}
            <span>{toast.msg}</span>
            <button
              onClick={dismissToast}
              aria-label="Dismiss"
              className="grid h-5 w-5 flex-none place-items-center rounded text-canvas/60 hover:text-canvas">
              <X size={12} />
            </button>
          </div>
        )}
      </div>

      <FairTestModal
        open={fairTestOpen}
        onClose={closeOverlay}
        onLoadDemoBenchmark={handleLoadDemoBenchmark}
      />
      <ShortcutsModal open={shortcutsOpen} onClose={() => setShortcutsOpen(false)} />
      <McpConnectorsModal
        open={mcpOpen}
        onClose={closeOverlay}
        onChanged={q.refreshMcp}
        notify={notify}
      />
    </div>
  );
}