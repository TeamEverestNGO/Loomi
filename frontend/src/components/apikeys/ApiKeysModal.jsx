import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, ArrowLeft, Code2, FileText, Key, LayoutDashboard, RefreshCw } from 'lucide-react';
import PageNavbar from '../ui/PageNavbar';
import { IconButton, Tabs } from '../ui/kit';
import { dayGroup, ownedBy, pickText } from './apiKeyHelpers';
import { copyToClipboard } from '../../lib/clipboard';
import ApiDashboardTab from './ApiDashboardTab';
import CodeSamplesTab from './CodeSamplesTab';
import { ExtractionHistoryDetail, ExtractionHistoryList } from './ExtractionHistoryTab';
import KeysTab from './KeysTab';

export default function ApiKeysModal({ open = true, onClose, onBack, notify, user, apiBase }) {
  const base = (apiBase || (typeof window !== 'undefined' ? window.location.origin : 'http://127.0.0.1:8090')).replace(/\/$/, '');

  const [keys, setKeys] = useState(null);
  const [stats, setStats] = useState(null);
  const [skills, setSkills] = useState([]);
  const [history, setHistory] = useState(null);
  const [loadingList, setLoadingList] = useState(false);
  const [loadError, setLoadError] = useState(false);

  const [keyName, setKeyName] = useState('');
  const [creating, setCreating] = useState(false);
  const [newlyCreatedKey, setNewlyCreatedKey] = useState(null);
  const [keyCopied, setKeyCopied] = useState(false);
  const [closeWarn, setCloseWarn] = useState(false);
  const [confirmRevokeId, setConfirmRevokeId] = useState(null);
  const [editingKeyId, setEditingKeyId] = useState(null);
  const [editingKeyName, setEditingKeyName] = useState('');
  const [savingEdit, setSavingEdit] = useState(false);
  const [keySearch, setKeySearch] = useState('');

  const [activeTab, setActiveTab] = useState('keys');
  const [codeLang, setCodeLang] = useState('curl');
  const [codeModel, setCodeModel] = useState('chandra');

  const [histSearch, setHistSearch] = useState('');
  const [selectedId, setSelectedId] = useState(null);
  const [detail, setDetail] = useState({ status: 'idle', data: null });
  const [viewMode, setViewMode] = useState('formatted');

  const [copiedId, setCopiedId] = useState(null);
  const copyTimer = useRef(null);
  const bodyRef = useRef(null);
  const nameInputRef = useRef(null);

  const fetchKeysAndStats = useCallback(async () => {
    try {
      const [kRes, sRes, skRes] = await Promise.all([
        fetch('/api/keys', { cache: 'no-store' }),
        fetch('/api/stats', { cache: 'no-store' }),
        fetch('/api/skills', { cache: 'no-store' }),
      ]);
      if (kRes.ok) setKeys(await kRes.json());
      else { setKeys((k) => k ?? []); setLoadError(true); }
      if (sRes.ok) setStats(await sRes.json());
      if (skRes.ok) {
        const list = await skRes.json();
        if (Array.isArray(list)) setSkills(list);
      }
    } catch {
      setKeys((k) => k ?? []);
      setLoadError(true);
    }
  }, []);

  const [histLimit, setHistLimit] = useState(500);
  const [histPage, setHistPage] = useState(0);
  const fetchHistory = useCallback(async (lim = histLimit) => {
    try {
      const res = await fetch(`/api/extractions?limit=${lim}&source=api`, { cache: 'no-store' });
      if (res.ok) setHistory(await res.json());
      else { setHistory((h) => h ?? []); setLoadError(true); }
    } catch {
      setHistory((h) => h ?? []);
      setLoadError(true);
    }
  }, [histLimit]);

  const refreshAll = useCallback(async (manual = false) => {
    setLoadingList(true);
    setLoadError(false);
    const t0 = Date.now();
    await Promise.all([fetchKeysAndStats(), fetchHistory()]);
    if (manual) {
      await new Promise((r) => setTimeout(r, Math.max(0, 320 - (Date.now() - t0))));
      notify?.('Refreshed');
    }
    setLoadingList(false);
  }, [fetchKeysAndStats, fetchHistory, notify]);

  useEffect(() => {
    if (open) {
      refreshAll();
      return;
    }
    setSelectedId(null);
    setNewlyCreatedKey(null);
    setKeyCopied(false);
    setCloseWarn(false);
    setConfirmRevokeId(null);
    setEditingKeyId(null);
    setEditingKeyName('');
    setKeySearch('');
    setHistSearch('');
    setActiveTab('keys');
  }, [open, refreshAll]);

  useEffect(() => () => clearTimeout(copyTimer.current), []);

  const mine = useMemo(() => (history || []).filter((r) => ownedBy(r, user)), [history, user]);

  useEffect(() => {
    setViewMode('formatted');
    if (selectedId == null) { setDetail({ status: 'idle', data: null }); return; }
    let cancelled = false;
    const row = mine.find((h) => h.id === selectedId) || null;
    setDetail({ status: 'loading', data: row });
    (async () => {
      try {
        const res = await fetch(`/api/extractions/${selectedId}`);
        if (!res.ok) throw new Error('not ok');
        const full = await res.json();
        if (!cancelled) setDetail({ status: 'ready', data: { ...row, ...full } });
      } catch {
        if (!cancelled) setDetail({ status: 'partial', data: row });
      }
    })();
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedId]);

  const closeFn = onBack || onClose || (() => {});
  const requestClose = useCallback(() => {
    if (newlyCreatedKey && !keyCopied && !closeWarn) {
      setCloseWarn(true);
      setActiveTab('keys');
      return;
    }
    closeFn();
  }, [newlyCreatedKey, keyCopied, closeWarn, closeFn]);

  const handleEscape = useCallback(() => {
    if (editingKeyId != null) setEditingKeyId(null);
    else if (confirmRevokeId != null) setConfirmRevokeId(null);
    else if (selectedId != null) setSelectedId(null);
    else requestClose();
  }, [editingKeyId, confirmRevokeId, selectedId, requestClose]);

  const [histKeyFilter, setHistKeyFilter] = useState('all');

  const visibleHistory = useMemo(() => {
    const q = histSearch.trim().toLowerCase();
    return mine.filter((h) => {
      if (histKeyFilter !== 'all' && String(h.api_key_id || '') !== histKeyFilter) return false;
      if (!q) return true;
      return `${h.id} ${h.filename} ${h.model} ${h.api_key_name || ''}`.toLowerCase().includes(q);
    });
  }, [mine, histSearch, histKeyFilter]);

  const detailIndex = visibleHistory.findIndex((h) => h.id === selectedId);
  const stepDetail = useCallback((d) => {
    const next = visibleHistory[detailIndex + d];
    if (next) setSelectedId(next.id);
  }, [visibleHistory, detailIndex]);

  useEffect(() => {
    if (!open || activeTab !== 'history' || selectedId == null) return undefined;
    const onKey = (e) => {
      const el = document.activeElement;
      const typing = ['INPUT', 'TEXTAREA', 'SELECT'].includes(el?.tagName);
      if (typing || e.metaKey || e.ctrlKey || e.altKey) return;
      if (['ArrowDown', 'ArrowUp', 'j', 'k'].includes(e.key)) {
        e.preventDefault();
        stepDetail(e.key === 'ArrowDown' || e.key === 'j' ? 1 : -1);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, activeTab, selectedId, stepDetail]);

  useEffect(() => { bodyRef.current?.scrollTo({ top: 0 }); }, [activeTab, selectedId]);

  const copy = async (text, id, label) => {
    const ok = await copyToClipboard(text);
    if (!ok) { notify?.('Could not copy. Check clipboard permission.', 'error'); return; }
    notify?.(`Copied ${label}`);
    setCopiedId(id);
    if (id === 'new-key' || id === 'new-key-env') { setKeyCopied(true); setCloseWarn(false); }
    clearTimeout(copyTimer.current);
    copyTimer.current = setTimeout(() => setCopiedId(null), 1800);
  };

  const handleCreateKey = async (e) => {
    e.preventDefault();
    if (!keyName.trim() || creating) return;
    setCreating(true);
    try {
      const res = await fetch('/api/keys', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: keyName.trim() }) });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.api_key) {
        setNewlyCreatedKey(data.api_key);
        setKeyCopied(false);
        setCloseWarn(false);
        setKeyName('');
        fetchKeysAndStats();
        bodyRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
        notify?.('API key created');
      } else notify?.(data.detail || data.error || 'Could not create the key', 'error');
    } catch {
      notify?.('Could not create the key. Check your connection.', 'error');
    } finally {
      setCreating(false);
    }
  };

  const handleDeleteKey = async (id) => {
    try {
      const res = await fetch(`/api/keys/${id}`, { method: 'DELETE' });
      if (res.ok) { setConfirmRevokeId(null); fetchKeysAndStats(); notify?.('API key revoked'); }
      else notify?.('Could not revoke the key', 'error');
    } catch {
      notify?.('Could not revoke the key', 'error');
    }
  };

  const handleRenameKey = async (id) => {
    const clean = editingKeyName.trim();
    if (!clean || savingEdit) return;
    setSavingEdit(true);
    try {
      const res = await fetch(`/api/keys/${id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: clean }) });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.info) {
        setKeys((prev) => (prev || []).map((k) => (k.id === id ? { ...k, name: data.info.name } : k)));
        setEditingKeyId(null);
        setEditingKeyName('');
        notify?.('API key renamed');
      } else notify?.(data.detail || 'Could not rename the key', 'error');
    } catch {
      notify?.('Could not rename the key', 'error');
    } finally {
      setSavingEdit(false);
    }
  };

  const downloadText = (rec) => {
    const url = URL.createObjectURL(new Blob([pickText(rec)], { type: 'text/markdown;charset=utf-8' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `${(rec.filename || `extraction-${rec.id}`).replace(/\.[^.]+$/, '')}.md`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const keyList = keys || [];
  const sortedKeys = useMemo(() => [...keyList].sort((a, b) => (b.id ?? 0) - (a.id ?? 0)), [keyList]);
  const maxTokens = useMemo(() => Math.max(1, ...keyList.map((k) => Number(k.token_count) || 0)), [keyList]);
  const visibleKeys = useMemo(() => {
    const q = keySearch.trim().toLowerCase();
    return q ? sortedKeys.filter((k) => `${k.name} ${k.key_prefix}`.toLowerCase().includes(q)) : sortedKeys;
  }, [sortedKeys, keySearch]);
  const maxHistTokens = useMemo(() => Math.max(1, ...visibleHistory.map((h) => Number(h.total_tokens) || 0)), [visibleHistory]);
  useEffect(() => {
    setHistPage(0);
  }, [histSearch, histKeyFilter]);

  const pageSize = 25;
  const totalPages = Math.max(1, Math.ceil(visibleHistory.length / pageSize));
  const safePage = Math.min(histPage, totalPages - 1);
  const pagedHistory = useMemo(
    () => visibleHistory.slice(safePage * pageSize, (safePage + 1) * pageSize),
    [visibleHistory, safePage]
  );

  const groups = useMemo(() => {
    const out = [];
    pagedHistory.forEach((r) => {
      const g = dayGroup(r.created_at);
      const last = out[out.length - 1];
      if (last && last.label === g) last.items.push(r);
      else out.push({ label: g, items: [r] });
    });
    return out;
  }, [pagedHistory]);

  const selectedSkill = useMemo(
    () => (codeModel.startsWith('skill:') ? skills.find((s) => `skill:${s.id}` === codeModel) || null : null),
    [codeModel, skills]
  );

  const keyForSamples = newlyCreatedKey || 'YOUR_API_KEY';
  const endpoint = `${base}/v1/ocr`;
  const samples = useMemo(() => {
    const fieldName = selectedSkill ? 'skill' : 'model';
    const fieldVal = selectedSkill ? selectedSkill.name : codeModel;
    return {
      curl: `curl -X POST ${endpoint} \\\n  -H "Authorization: Bearer ${keyForSamples}" \\\n  -F "${fieldName}=${fieldVal}" \\\n  -F "file=@receipt.jpg"`,
      python: `import requests\n\nres = requests.post(\n    "${endpoint}",\n    headers={"Authorization": "Bearer ${keyForSamples}"},\n    data={"${fieldName}": "${fieldVal}"},\n    files={"file": open("receipt.jpg", "rb")},\n)\nprint(res.json()["text"])`,
      js: `const form = new FormData();\nform.append("${fieldName}", "${fieldVal}");\nform.append("file", fileInput.files[0]);\n\nconst res = await fetch("${endpoint}", {\n  method: "POST",\n  headers: { Authorization: "Bearer ${keyForSamples}" },\n  body: form,\n});\nconst { text } = await res.json();\nconsole.log(text);`,
      n8n: `HTTP Request node\n  Method:          POST\n  URL:             ${endpoint}\n  Authentication:  Generic > Header Auth\n    Name:          Authorization\n    Value:         Bearer ${keyForSamples}\n  Send Body:       on\n  Body Content:    Form-Data\n    Parameter:     file  (type: n8n Binary File)\n    Parameter:     ${fieldName} (type: Form Data, value: ${fieldVal})`,
    };
  }, [endpoint, keyForSamples, codeModel, selectedSkill]);

  const inDetail = activeTab === 'history' && selectedId != null;
  const tabs = [
    { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
    { id: 'history', label: 'Extractions', icon: FileText, count: history ? mine.length : undefined },
    { id: 'keys', label: 'API keys', icon: Key, count: keys ? keys.length : undefined },
    { id: 'code', label: 'Code integration', icon: Code2 },
  ];
  const footerNote = activeTab === 'keys'
    ? (keys ? `${keys.length} active key${keys.length === 1 ? '' : 's'}` : 'Loading keys…')
    : activeTab === 'code' ? endpoint : (history ? `${mine.length} extraction${mine.length === 1 ? '' : 's'}` : 'Loading…');

  if (!open) return null;

  return (
    <div className="hv-sidebar !border-r-0 flex min-h-0 flex-1 flex-col overflow-y-auto" ref={bodyRef}>
      <PageNavbar
        top={
          <button
            type="button"
            onClick={requestClose}
            className="inline-flex items-center gap-1.5 rounded-lg px-2 py-1 text-xs font-semibold text-muted transition hover:bg-sunk hover:text-ink"
          >
            <ArrowLeft size={13} /> Back to Loomi
          </button>
        }
        icon={Key}
        iconTone="accent"
        title="Developer API"
        subtitle="API Keys → /v1/ocr → Extraction Activity"
        actions={
          <IconButton label="Refresh" onClick={() => refreshAll(true)} className="h-8 w-8">
            <RefreshCw size={14} className={loadingList ? 'animate-spin' : ''} />
          </IconButton>
        }
        tabs={
          <Tabs
            tabs={tabs}
            value={activeTab}
            label="API keys sections"
            onChange={(id) => {
              setActiveTab(id);
              if (id !== 'history') setSelectedId(null);
            }}
          />
        }
      />

      <div className="mx-auto w-full max-w-5xl flex-1 space-y-5 px-4 py-6 sm:px-6">
        {loadError && (
          <div role="alert" className="flex items-center justify-between gap-3 rounded-xl border border-danger/30 bg-danger/10 px-4 py-2.5 text-xs">
            <span className="flex items-center gap-2 font-semibold text-danger"><AlertTriangle size={14} />Some data could not be loaded.</span>
            <button type="button" onClick={refreshAll} className="font-bold text-danger underline">Retry</button>
          </div>
        )}

        {activeTab === 'dashboard' && !inDetail && (
          <ApiDashboardTab
            stats={stats}
            keyList={keyList}
            mine={mine}
            onOpenTable={() => setActiveTab('history')}
            onSelectExtraction={(id) => {
              setActiveTab('history');
              setSelectedId(id);
            }}
          />
        )}

        {activeTab === 'keys' && (
          <KeysTab
            keys={keys} keyList={keyList} visibleKeys={visibleKeys} maxTokens={maxTokens}
            nameInputRef={nameInputRef} keyName={keyName} setKeyName={setKeyName} creating={creating} handleCreateKey={handleCreateKey}
            newlyCreatedKey={newlyCreatedKey} setNewlyCreatedKey={setNewlyCreatedKey} copiedId={copiedId} copy={copy}
            keyCopied={keyCopied} closeWarn={closeWarn} onClose={closeFn} setActiveTab={setActiveTab}
            keySearch={keySearch} setKeySearch={setKeySearch} confirmRevokeId={confirmRevokeId} setConfirmRevokeId={setConfirmRevokeId}
            handleDeleteKey={handleDeleteKey} editingKeyId={editingKeyId} setEditingKeyId={setEditingKeyId}
            editingKeyName={editingKeyName} setEditingKeyName={setEditingKeyName} savingEdit={savingEdit} handleRenameKey={handleRenameKey}
          />
        )}

        {activeTab === 'code' && (
          <CodeSamplesTab
            endpoint={endpoint} codeModel={codeModel} setCodeModel={setCodeModel} skills={skills}
            codeLang={codeLang} setCodeLang={setCodeLang} samples={samples} keyForSamples={keyForSamples}
            newlyCreatedKey={newlyCreatedKey} copiedId={copiedId} copy={copy}
          />
        )}

        {activeTab === 'history' && !inDetail && (
          <ExtractionHistoryList
            stats={stats} keyList={keyList} history={history} mine={mine} visibleHistory={visibleHistory}
            groups={groups} maxHistTokens={maxHistTokens} histSearch={histSearch} setHistSearch={setHistSearch}
            histKeyFilter={histKeyFilter} setHistKeyFilter={setHistKeyFilter} setSelectedId={setSelectedId}
            page={safePage} totalPages={totalPages} pageSize={pageSize} setPage={setHistPage}
            canLoadMore={(history?.length || 0) >= histLimit}
            onLoadMore={() => {
              const next = histLimit + 500;
              setHistLimit(next);
              fetchHistory(next);
            }}
          />
        )}

        {inDetail && (
          <ExtractionHistoryDetail
            rec={detail.data} detail={detail} detailIndex={detailIndex} visibleHistory={visibleHistory}
            setSelectedId={setSelectedId} stepDetail={stepDetail} viewMode={viewMode} setViewMode={setViewMode}
            copiedId={copiedId} copy={copy} downloadText={downloadText}
          />
        )}
      </div>
    </div>
  );
}
