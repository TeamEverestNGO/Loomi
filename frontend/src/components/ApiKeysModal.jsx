import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, Code2, FileText, Key, RefreshCw } from 'lucide-react';
import Modal, { ModalBody, ModalFooter } from './ui/Modal';
import { Button, IconButton, Tabs } from './ui/kit';
import { dayGroup, ownedBy, pickText } from './apikeys/apiKeyHelpers';
import { copyToClipboard } from '../lib/clipboard';
import CodeSamplesTab from './apikeys/CodeSamplesTab';
import { ExtractionHistoryDetail, ExtractionHistoryList } from './apikeys/ExtractionHistoryTab';
import KeysTab from './apikeys/KeysTab';

export default function ApiKeysModal({ open, onClose, notify, user, apiBase }) {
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
      const [kRes, sRes, skRes] = await Promise.all([fetch('/api/keys'), fetch('/api/stats'), fetch('/api/skills')]);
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

  const fetchHistory = useCallback(async () => {
    try {
      const res = await fetch('/api/extractions?limit=25');
      if (res.ok) setHistory(await res.json());
      else { setHistory((h) => h ?? []); setLoadError(true); }
    } catch {
      setHistory((h) => h ?? []);
      setLoadError(true);
    }
  }, []);

  const refreshAll = useCallback(async () => {
    setLoadingList(true);
    setLoadError(false);
    await Promise.all([fetchKeysAndStats(), fetchHistory()]);
    setLoadingList(false);
  }, [fetchKeysAndStats, fetchHistory]);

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

  const requestClose = useCallback(() => {
    if (newlyCreatedKey && !keyCopied && !closeWarn) {
      setCloseWarn(true);
      setActiveTab('keys');
      return;
    }
    onClose();
  }, [newlyCreatedKey, keyCopied, closeWarn, onClose]);

  const handleEscape = useCallback(() => {
    if (editingKeyId != null) setEditingKeyId(null);
    else if (confirmRevokeId != null) setConfirmRevokeId(null);
    else if (selectedId != null) setSelectedId(null);
    else requestClose();
  }, [editingKeyId, confirmRevokeId, selectedId, requestClose]);

  const visibleHistory = useMemo(() => {
    const q = histSearch.trim().toLowerCase();
    if (!q) return mine;
    return mine.filter((h) => `${h.id} ${h.filename} ${h.model}`.toLowerCase().includes(q));
  }, [mine, histSearch]);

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
  const groups = useMemo(() => {
    const out = [];
    visibleHistory.forEach((r) => {
      const g = dayGroup(r.created_at);
      const last = out[out.length - 1];
      if (last && last.label === g) last.items.push(r);
      else out.push({ label: g, items: [r] });
    });
    return out;
  }, [visibleHistory]);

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
    { id: 'keys', label: 'API keys', icon: Key, count: keys ? keys.length : undefined },
    { id: 'code', label: 'Code integration', icon: Code2 },
    { id: 'history', label: 'My extractions', icon: FileText, count: history ? mine.length : undefined },
  ];
  const footerNote = activeTab === 'keys'
    ? (keys ? `${keys.length} active key${keys.length === 1 ? '' : 's'}` : 'Loading keys…')
    : activeTab === 'code' ? endpoint : (history ? `${mine.length} extraction${mine.length === 1 ? '' : 's'}` : 'Loading…');

  return (
    <Modal
      open={open}
      onClose={requestClose}
      onEscape={handleEscape}
      initialFocusRef={nameInputRef}
      size="lg"
      title="Chandra 2 Developer API"
      description="Create keys and connect other apps. Sign-in is handled by Authentik."
      icon={Key}
      actions={(
        <IconButton label="Refresh" onClick={refreshAll} className="h-8 w-8">
          <RefreshCw size={14} className={loadingList ? 'animate-spin' : ''} />
        </IconButton>
      )}>
      <Tabs
        tabs={tabs}
        value={activeTab}
        label="API keys sections"
        onChange={(id) => {
          setActiveTab(id);
          if (id !== 'history') setSelectedId(null);
        }}
      />

      <ModalBody scrollRef={bodyRef}>
        {loadError && (
          <div role="alert" className="flex items-center justify-between gap-3 rounded-xl border border-danger/30 bg-danger/10 px-4 py-2.5 text-xs">
            <span className="flex items-center gap-2 font-semibold text-danger"><AlertTriangle size={14} />Some data could not be loaded.</span>
            <button type="button" onClick={refreshAll} className="font-bold text-danger underline">Retry</button>
          </div>
        )}

        {activeTab === 'keys' && (
          <KeysTab
            keys={keys} keyList={keyList} visibleKeys={visibleKeys} maxTokens={maxTokens}
            nameInputRef={nameInputRef} keyName={keyName} setKeyName={setKeyName} creating={creating} handleCreateKey={handleCreateKey}
            newlyCreatedKey={newlyCreatedKey} setNewlyCreatedKey={setNewlyCreatedKey} copiedId={copiedId} copy={copy}
            keyCopied={keyCopied} closeWarn={closeWarn} onClose={onClose} setActiveTab={setActiveTab}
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
            groups={groups} maxHistTokens={maxHistTokens} histSearch={histSearch} setHistSearch={setHistSearch} setSelectedId={setSelectedId}
          />
        )}

        {inDetail && (
          <ExtractionHistoryDetail
            rec={detail.data} detail={detail} detailIndex={detailIndex} visibleHistory={visibleHistory}
            setSelectedId={setSelectedId} stepDetail={stepDetail} viewMode={viewMode} setViewMode={setViewMode}
            copiedId={copiedId} copy={copy} downloadText={downloadText}
          />
        )}
      </ModalBody>

      <ModalFooter note={<span className="font-mono text-[11px]">{footerNote}</span>}>
        <Button variant="primary" size="sm" onClick={requestClose}>Done</Button>
      </ModalFooter>
    </Modal>
  );
}
