import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle, Check, CheckSquare, ExternalLink, Loader2, Plug, Plus, RefreshCw, Search, ShieldCheck, Square, Trash2, Wrench,
} from 'lucide-react';
import Modal, { ConfirmDialog, ModalFooter, ModalSplit } from './ui/Modal';
import {
  Button, Field, Segmented, Switch, fieldCls, focusRing, useArmed, useUnsavedGuard,
} from './ui/kit';
import { MCP_PRESETS, TRANSPORTS, blankConnectorForm, connectorToForm, formToHeaders } from './mcp/mcpHelpers';

const AUTH_MODES = [
  { id: 'oauth', label: 'OAuth 2.1' },
  { id: 'bearer', label: 'Bearer token' },
  { id: 'header', label: 'Custom header' },
  { id: 'none', label: 'None' },
];

const sig = (f) => JSON.stringify([
  f.name,
  f.provider,
  f.transport,
  f.url,
  f.authMode,
  f.bearerToken,
  f.headerKey,
  f.headerVal,
  f.enabled,
  [...(f.allowed_tools || [])].sort(),
]);

export default function McpConnectorsModal({ open, onClose, onChanged, notify }) {
  const [connectors, setConnectors] = useState([]);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [oauthBusy, setOauthBusy] = useState(false);
  const [oauthManual, setOauthManual] = useState(false);
  const [oauthRedirectInput, setOauthRedirectInput] = useState('');
  const [oauthFlowId, setOauthFlowId] = useState('');
  const [oauthFinishing, setOauthFinishing] = useState(false);
  const [form, setForm] = useState(() => blankConnectorForm('canva'));
  const [saved, setSaved] = useState(() => blankConnectorForm('canva'));
  const [query, setQuery] = useState('');

  const nameRef = useRef(null);
  const oauthPollRef = useRef(null);
  const oauthMsgRef = useRef(null);
  const openRef = useRef(open);
  openRef.current = open;

  const dirty = useMemo(() => sig(form) !== sig(saved), [form, saved]);
  const { guard, dialog, reset: resetGuard } = useUnsavedGuard(dirty);
  const { armed: confirmId, arm: armDelete, clear: clearDelete } = useArmed();

  const stopOauthWatch = useCallback(() => {
    clearInterval(oauthPollRef.current);
    oauthPollRef.current = null;
    if (oauthMsgRef.current) {
      window.removeEventListener('message', oauthMsgRef.current);
      oauthMsgRef.current = null;
    }
  }, []);

  const loadForm = useCallback((f) => {
    setForm(f);
    setSaved(f);
  }, []);

  const startNew = useCallback(() => {
    loadForm(blankConnectorForm('canva'));
    setTimeout(() => nameRef.current?.focus(), 0);
  }, [loadForm]);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/mcp');
      if (!res.ok) return null;
      const list = await res.json();
      setConnectors(list);
      return list;
    } catch {
      return null;
    } finally {
      setLoading(false);
    }
  }, []);

  const syncForm = useCallback(async (id) => {
    const list = await load();
    onChanged?.();
    if (id && Array.isArray(list)) {
      const updated = list.find((x) => x.id === id);
      if (updated) loadForm(connectorToForm(updated));
    }
  }, [load, loadForm, onChanged]);

  const requestClose = useCallback(() => {
    guard('Your changes have not been saved. Close anyway?', 'Close without saving', () => {
      stopOauthWatch();
      onClose?.();
    });
  }, [guard, stopOauthWatch, onClose]);

  useEffect(() => {
    if (!open) {
      stopOauthWatch();
      setOauthBusy(false);
      setOauthManual(false);
      setOauthRedirectInput('');
      setOauthFlowId('');
      return;
    }
    load();
    clearDelete();
    resetGuard();
    setQuery('');
  }, [open, load, clearDelete, resetGuard, stopOauthWatch]);

  useEffect(() => () => stopOauthWatch(), [stopOauthWatch]);

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return connectors;
    return connectors.filter((c) => `${c.name} ${c.provider} ${c.url}`.toLowerCase().includes(q));
  }, [connectors, query]);

  const activePreset = useMemo(
    () => MCP_PRESETS.find((p) => p.id === form.provider) || MCP_PRESETS[MCP_PRESETS.length - 1],
    [form.provider]
  );

  const applyPreset = (presetId) => {
    const preset = blankConnectorForm(presetId);
    setForm((f) => ({
      ...preset,
      id: f.id,
      name: f.id ? f.name : preset.name,
      url: f.id ? f.url : preset.url,
    }));
  };

  const choose = (c) => {
    if (form.id === c.id) return;
    guard('Switching will discard your unsaved changes.', 'Discard changes', () => loadForm(connectorToForm(c)));
  };

  const toggleAllowedTool = (toolName) => {
    setForm((f) => {
      const allNames = (f.cached_tools || []).map((t) => t.name);
      // Empty allowed_tools means "all tools allowed"; switching off one tool materializes the rest.
      const current = f.allowed_tools.length ? f.allowed_tools : allNames;
      const next = current.includes(toolName)
        ? current.filter((t) => t !== toolName)
        : [...current, toolName];
      return { ...f, allowed_tools: next.length === allNames.length ? [] : next };
    });
  };

  const handleTest = async () => {
    const url = form.url.trim();
    if (!url && !form.id) {
      notify?.('Enter the MCP server URL first.', 'error');
      return;
    }
    setTesting(true);
    try {
      const res = await fetch('/api/mcp/test', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          connector_id: form.id || null,
          transport: form.transport,
          url,
          auth_mode: form.authMode,
          headers: formToHeaders(form),
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.detail || 'Could not connect to MCP server.');
      const tools = Array.isArray(data.tools) ? data.tools : [];
      setForm((f) => ({ ...f, cached_tools: tools, last_error: '' }));
      if (form.id) {
        await load();
        onChanged?.();
      }
      notify?.(`Connected: found ${tools.length} tool${tools.length === 1 ? '' : 's'}`);
    } catch (err) {
      setForm((f) => ({ ...f, last_error: err.message }));
      notify?.(err.message, 'error');
    } finally {
      setTesting(false);
    }
  };

  const persistForm = async ({ autoDiscover = true } = {}) => {
    const res = await fetch(form.id ? `/api/mcp/${form.id}` : '/api/mcp', {
      method: form.id ? 'PUT' : 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: form.name.trim(),
        provider: form.provider,
        transport: form.transport,
        url: form.url.trim(),
        auth_mode: form.authMode,
        headers: formToHeaders(form),
        allowed_tools: form.allowed_tools,
        enabled: form.enabled,
      }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.detail || 'Could not save connector.');

    let latest = data;
    if (
      autoDiscover &&
      form.authMode !== 'oauth' &&
      !form.id &&
      data?.id &&
      (!data.cached_tools || data.cached_tools.length === 0)
    ) {
      try {
        const disc = await fetch(`/api/mcp/${data.id}/discover`, { method: 'POST' });
        if (disc.ok) {
          const dJson = await disc.json();
          if (dJson.connector) latest = dJson.connector;
        }
      } catch {}
    }

    loadForm(connectorToForm(latest));
    await load();
    onChanged?.();
    return latest;
  };

  const handleSave = async (e) => {
    e.preventDefault();
    if (!form.name.trim() || !form.url.trim() || saving) {
      if (!form.name.trim()) nameRef.current?.focus();
      return;
    }
    setSaving(true);
    try {
      const wasEdit = !!form.id;
      const latest = await persistForm({ autoDiscover: true });
      notify?.(wasEdit ? `Updated “${latest.name}”` : `Saved “${latest.name}”`);
    } catch (err) {
      notify?.(err.message, 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleConnectOAuth = async (force = false) => {
    if (!form.name.trim() || !form.url.trim()) {
      notify?.('Enter connector name and MCP URL first.', 'error');
      return;
    }
    stopOauthWatch();
    setOauthBusy(true);
    setOauthManual(false);
    setOauthRedirectInput('');
    setOauthFlowId('');
    try {
      const savedConn = await persistForm({ autoDiscover: false });
      const res = await fetch(`/api/mcp/${savedConn.id}/oauth/start${force ? '?force=true' : ''}`, { method: 'POST' });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.detail || 'Could not start OAuth login.');

      if (data.already_connected) {
        await syncForm(savedConn.id);
        setOauthBusy(false);
        notify?.(`Connected: found ${(data.tools || []).length} tools`);
        return;
      }

      if (!openRef.current) return;

      setOauthFlowId(data.flow_id || '');
      setOauthManual(!!data.needs_manual_callback);
      const popup = window.open(data.auth_url, 'chandra_mcp_oauth', 'width=560,height=720');
      if (!popup) notify?.('Allow popups to complete OAuth login in the new window.', 'error');

      const finishOAuth = async (ok, msg) => {
        stopOauthWatch();
        if (!openRef.current) return;
        setOauthBusy(false);
        setOauthManual(false);
        setOauthRedirectInput('');
        setOauthFlowId('');
        await syncForm(savedConn.id);
        notify?.(msg, ok ? 'ok' : 'error');
      };

      const onMsg = (ev) => {
        if (ev?.data?.type !== 'chandra:mcp-oauth' || ev.data.connectorId !== savedConn.id) return;
        finishOAuth(
          !!ev.data.ok,
          ev.data.ok ? `Connected! Discovered ${ev.data.toolsCount || 0} tools.` : (ev.data.error || 'OAuth login failed.')
        );
      };
      oauthMsgRef.current = onMsg;
      window.addEventListener('message', onMsg);

      const flowId = data.flow_id;
      const startedAt = Date.now();
      oauthPollRef.current = setInterval(async () => {
        if (!openRef.current) { stopOauthWatch(); return; }
        if (Date.now() - startedAt > 180000) {
          finishOAuth(false, 'Timed out waiting for OAuth login.');
          return;
        }
        try {
          const stRes = await fetch(`/api/mcp/oauth/status?flow_id=${encodeURIComponent(flowId)}`);
          if (!stRes.ok) return;
          const st = await stRes.json();
          if (st.status === 'done') {
            finishOAuth(true, `Connected! Discovered ${(st.tools || []).length} tools.`);
          } else if (st.status === 'error') {
            finishOAuth(false, st.error || 'OAuth authorization failed.');
          }
        } catch {}
      }, 1200);
    } catch (err) {
      stopOauthWatch();
      setOauthBusy(false);
      setOauthManual(false);
      notify?.(err.message, 'error');
    }
  };

  const handleCompleteManualOAuth = async () => {
    const pasted = oauthRedirectInput.trim();
    if (!pasted || oauthFinishing) return;
    setOauthFinishing(true);
    try {
      const res = await fetch('/api/mcp/oauth/complete', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ callback_url: pasted, flow_id: oauthFlowId || null }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.detail || 'Could not complete OAuth login.');
      stopOauthWatch();
      setOauthBusy(false);
      setOauthManual(false);
      setOauthRedirectInput('');
      setOauthFlowId('');
      await syncForm(data.connector_id || form.id);
      notify?.(`Connected! Discovered ${data.tools_count || 0} tools.`);
    } catch (err) {
      notify?.(err.message, 'error');
    } finally {
      setOauthFinishing(false);
    }
  };

  const handleDelete = async (c) => {
    if (confirmId !== c.id) {
      armDelete(c.id);
      return;
    }
    clearDelete();
    try {
      const res = await fetch(`/api/mcp/${c.id}`, { method: 'DELETE' });
      if (!res.ok) throw new Error('Delete failed');
      notify?.(`Removed “${c.name}”`);
      if (form.id === c.id) loadForm(blankConnectorForm('canva'));
      await load();
      onChanged?.();
    } catch {
      notify?.('Could not remove connector.', 'error');
    }
  };

  const list = (
    <>
      <div className="flex flex-none items-center justify-between gap-2 px-4 py-3">
        <h3 className="text-sm font-semibold text-ink">
          Saved servers <span className="font-normal text-muted">({connectors.length})</span>
        </h3>
        <Button
          variant="soft"
          size="sm"
          icon={Plus}
          className="rounded-full"
          onClick={() => guard('Starting a new connector will discard your unsaved changes.', 'Discard changes', startNew)}>
          New
        </Button>
      </div>

      {connectors.length > 4 && (
        <div className="px-3 pb-2">
          <div className="relative">
            <Search size={13} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-muted" />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Filter connectors"
              aria-label="Filter connectors"
              className={`${fieldCls} h-8 pl-8 text-xs`}
            />
          </div>
        </div>
      )}

      <div className="min-h-0 flex-1 overflow-y-auto px-3 pb-3">
        {loading && connectors.length === 0 ? (
          <div className="flex items-center justify-center py-10 text-xs text-muted">
            <Loader2 size={14} className="mr-2 animate-spin" /> Loading connectors…
          </div>
        ) : visible.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-line/70 px-4 py-8 text-center">
            <p className="text-xs font-semibold text-ink">No MCP connectors yet</p>
            <p className="mt-1 text-[11px] text-muted">Pick Zoho MCP, Notion MCP, or Custom on the right to add one.</p>
          </div>
        ) : (
          <ul className="space-y-1.5">
            {visible.map((c) => {
              const active = form.id === c.id;
              const armed = confirmId === c.id;
              const count = Array.isArray(c.cached_tools) ? c.cached_tools.length : 0;
              return (
                <li key={c.id} className="group relative">
                  <button
                    type="button"
                    onClick={() => choose(c)}
                    className={`flex w-full items-center gap-2.5 rounded-xl border px-3 py-2.5 pr-10 text-left transition ${focusRing} ${
                      active
                        ? 'border-accent/60 bg-accent/12'
                        : 'border-white/50 dark:border-white/10 bg-white/35 dark:bg-white/[0.04] hover:border-accent/40'
                    }`}>
                    <span className={`h-2 w-2 flex-none rounded-full ${c.last_error ? 'bg-danger' : c.enabled ? 'bg-ok' : 'bg-muted/40'}`} />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[13px] font-semibold text-ink">{c.name}</span>
                      <span className="block truncate font-mono text-[10.5px] text-muted">
                        {c.provider} · {count > 0 ? `${count} tools` : c.last_error ? 'error' : 'not tested'}
                      </span>
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDelete(c)}
                    title={armed ? 'Click again to delete' : 'Delete connector'}
                    aria-label={armed ? `Confirm delete ${c.name}` : `Delete ${c.name}`}
                    className={`absolute right-2 top-1/2 grid h-7 -translate-y-1/2 place-items-center rounded-lg text-[11px] font-semibold transition ${focusRing} ${
                      armed
                        ? 'bg-danger px-2 text-white opacity-100'
                        : 'w-7 text-muted opacity-100 hover:bg-danger/10 hover:text-danger md:opacity-0 md:group-hover:opacity-100 md:focus-visible:opacity-100'
                    }`}>
                    {armed ? 'Delete?' : <Trash2 size={13} />}
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </>
  );

  return (
    <>
      <Modal
        open={open}
        onClose={requestClose}
        title="MCP Connectors"
        description="Connect Zoho MCP, Notion MCP, or custom servers so models & skills can run live tools"
        icon={Plug}
        size="2xl"
        initialFocusRef={nameRef}>
        <ModalSplit ratio="4-8" side={list}>
          <form onSubmit={handleSave} className="flex min-h-0 flex-1 flex-col">
            <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-5">
              {/* Quick presets */}
              <div>
                <span className="mb-1.5 block text-xs font-semibold text-ink">Connector preset</span>
                <div className="flex flex-wrap gap-2">
                  {MCP_PRESETS.map((p) => {
                    const selected = form.provider === p.id;
                    return (
                      <button
                        key={p.id}
                        type="button"
                        onClick={() => applyPreset(p.id)}
                        className={`rounded-full border px-3 py-1.5 text-xs font-semibold transition ${focusRing} ${
                          selected
                            ? 'border-accent bg-accent text-accent-ink shadow-sm'
                            : 'border-white/60 dark:border-white/15 bg-white/40 dark:bg-white/10 text-ink hover:border-accent/50'
                        }`}>
                        {p.label}
                      </button>
                    );
                  })}
                </div>
                <p className="mt-1.5 text-[11.5px] text-muted">{activePreset.authHint}</p>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <Field label="Name" htmlFor="mcp-name">
                  <input
                    id="mcp-name"
                    ref={nameRef}
                    required
                    value={form.name}
                    onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
                    placeholder="e.g. Zoho Books MCP"
                    className={`${fieldCls} h-10`}
                  />
                </Field>
                <Field label="Transport" htmlFor="mcp-transport">
                  <select
                    id="mcp-transport"
                    value={form.transport}
                    onChange={(e) => setForm((f) => ({ ...f, transport: e.target.value }))}
                    className={`${fieldCls} h-10 text-xs`}>
                    {TRANSPORTS.map((t) => <option key={t.id} value={t.id}>{t.label}</option>)}
                  </select>
                </Field>
              </div>

              <Field label="MCP Server URL" htmlFor="mcp-url">
                <div className="flex gap-2">
                  <input
                    id="mcp-url"
                    required
                    type="url"
                    value={form.url}
                    onChange={(e) => setForm((f) => ({ ...f, url: e.target.value }))}
                    placeholder={activePreset.urlPlaceholder}
                    className={`${fieldCls} h-10 flex-1 font-mono text-xs`}
                  />
                  <button
                    type="button"
                    onClick={handleTest}
                    disabled={testing}
                    className={`inline-flex h-10 flex-none items-center gap-1.5 rounded-xl border border-accent/45 bg-accent/10 px-3.5 text-xs font-semibold text-accent transition hover:bg-accent/20 disabled:opacity-60 ${focusRing}`}>
                    {testing ? <Loader2 size={13} className="animate-spin" /> : <RefreshCw size={13} />}
                    {testing ? 'Testing…' : 'Test & discover'}
                  </button>
                </div>
              </Field>

              {/* Auth */}
              <div className="space-y-3 rounded-2xl border border-white/50 bg-white/35 p-3.5 dark:border-white/15 dark:bg-white/[0.05]">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-ink">Authentication</span>
                  <Segmented
                    label="Authentication"
                    value={form.authMode}
                    onChange={(authMode) => setForm((f) => ({ ...f, authMode }))}
                    options={AUTH_MODES}
                  />
                </div>

                {form.authMode === 'oauth' && (
                  <div className="space-y-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2.5 rounded-xl border border-accent/25 bg-accent/[0.06] px-3 py-2.5">
                      <div className="flex min-w-0 items-center gap-2 text-xs">
                        <ShieldCheck size={15} className={form.oauth_connected ? 'flex-none text-ok' : 'flex-none text-accent'} />
                        <span className="text-ink/85">
                          {form.oauth_connected
                            ? 'OAuth connected (tokens saved & auto-refreshable).'
                            : 'Sign in via browser OAuth to authorize Canva / Notion MCP.'}
                        </span>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          disabled={oauthBusy}
                          onClick={() => handleConnectOAuth(form.oauth_connected)}
                          className={`inline-flex h-8 items-center gap-1.5 rounded-full bg-accent px-3.5 text-xs font-semibold text-accent-ink transition hover:opacity-90 disabled:opacity-60 ${focusRing}`}>
                          {oauthBusy ? <Loader2 size={12} className="animate-spin" /> : <ExternalLink size={12} />}
                          {oauthBusy ? 'Waiting for login…' : form.oauth_connected ? 'Reconnect OAuth' : 'Connect with OAuth'}
                        </button>
                      </div>
                    </div>

                    {oauthBusy && oauthManual && (
                      <div className="space-y-2 rounded-xl border border-amber-500/35 bg-amber-500/10 p-3">
                        <p className="text-[11.5px] leading-relaxed text-ink/90">
                          Canva blocks plain HTTP LAN IPs, so login redirects to <code className="font-mono">localhost</code>.
                          After clicking <strong>Allow</strong> in the Canva tab, copy the full URL from that tab&apos;s address bar (<code className="font-mono">http://localhost:...?code=...</code>) and paste it here:
                        </p>
                        <div className="flex gap-2">
                          <input
                            value={oauthRedirectInput}
                            onChange={(e) => setOauthRedirectInput(e.target.value)}
                            placeholder="Paste http://localhost:.../api/mcp/oauth/callback?code=...&state=..."
                            className={`${fieldCls} h-9 flex-1 font-mono text-xs`}
                          />
                          <Button
                            variant="primary"
                            size="sm"
                            loading={oauthFinishing}
                            disabled={!oauthRedirectInput.trim() || oauthFinishing}
                            onClick={handleCompleteManualOAuth}
                            className="h-9 px-3 text-xs">
                            Finish login
                          </Button>
                        </div>
                      </div>
                    )}
                  </div>
                )}

                {form.authMode === 'bearer' && (
                  <input
                    type="password"
                    value={form.bearerToken}
                    onChange={(e) => setForm((f) => ({ ...f, bearerToken: e.target.value }))}
                    placeholder={form.id ? 'Leave masked to keep existing token, or paste new token' : 'Paste Bearer token (without "Bearer ")'}
                    className={`${fieldCls} h-9 font-mono text-xs`}
                  />
                )}
                {form.authMode === 'header' && (
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                    <input
                      value={form.headerKey}
                      onChange={(e) => setForm((f) => ({ ...f, headerKey: e.target.value }))}
                      placeholder="Header name (e.g. X-API-Key)"
                      className={`${fieldCls} h-9 font-mono text-xs`}
                    />
                    <input
                      type="password"
                      value={form.headerVal}
                      onChange={(e) => setForm((f) => ({ ...f, headerVal: e.target.value }))}
                      placeholder="Header value"
                      className={`${fieldCls} h-9 font-mono text-xs sm:col-span-2`}
                    />
                  </div>
                )}
              </div>

              {form.last_error && (
                <div role="alert" className="flex items-start gap-2 rounded-xl border border-danger/30 bg-danger/10 px-3 py-2 text-xs text-danger">
                  <AlertTriangle size={14} className="mt-0.5 flex-none" />
                  <span className="break-words">{form.last_error}</span>
                </div>
              )}

              {/* Discovered tools */}
              <div>
                <div className="mb-1.5 flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-ink">
                    <Wrench size={13} className="text-accent" />
                    Discovered tools ({form.cached_tools?.length || 0})
                  </span>
                  {form.cached_tools?.length > 0 && (
                    <span className="text-[11px] text-muted">
                      {form.allowed_tools.length === 0 ? 'All tools enabled' : `${form.allowed_tools.length} of ${form.cached_tools.length} enabled`}
                    </span>
                  )}
                </div>

                {!form.cached_tools?.length ? (
                  <p className="rounded-xl border border-dashed border-line/70 px-3.5 py-4 text-xs text-muted">
                    Click <strong>Test &amp; discover</strong> to fetch available Zoho / Notion tools from this MCP endpoint.
                  </p>
                ) : (
                  <ul className="max-h-48 space-y-1 overflow-y-auto rounded-xl border border-white/50 bg-white/30 p-2 dark:border-white/10 dark:bg-white/[0.04]">
                    {form.cached_tools.map((t) => {
                      const checked = form.allowed_tools.length === 0 || form.allowed_tools.includes(t.name);
                      return (
                        <li key={t.name}>
                          <button
                            type="button"
                            onClick={() => toggleAllowedTool(t.name)}
                            className={`flex w-full items-start gap-2 rounded-lg px-2.5 py-1.5 text-left transition hover:bg-white/50 dark:hover:bg-white/10 ${focusRing}`}>
                            {checked ? <CheckSquare size={14} className="mt-0.5 flex-none text-accent" /> : <Square size={14} className="mt-0.5 flex-none text-muted" />}
                            <span className="min-w-0 flex-1">
                              <span className="block font-mono text-xs font-semibold text-ink">{t.name}</span>
                              {t.description && <span className="block truncate text-[11px] text-muted">{t.description}</span>}
                            </span>
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>

              <div className="flex items-center justify-between rounded-2xl border border-white/50 bg-white/35 px-3.5 py-2.5 dark:border-white/15 dark:bg-white/[0.05]">
                <span>
                  <span className="block text-xs font-semibold text-ink">Connector enabled</span>
                  <span className="block text-[11px] text-muted">Disabled connectors will not expose tools to chats or skills.</span>
                </span>
                <Switch
                  checked={form.enabled}
                  onChange={(enabled) => setForm((f) => ({ ...f, enabled }))}
                  label="Connector enabled"
                />
              </div>
            </div>

            <ModalFooter note={dirty ? 'You have unsaved changes' : ''}>
              <Button variant="ghost" onClick={requestClose}>Close</Button>
              <Button
                type="submit"
                variant="primary"
                loading={saving}
                disabled={saving || !form.name.trim() || !form.url.trim()}
                icon={!saving && form.id ? Check : undefined}
                className="min-w-[9rem]">
                {saving ? 'Saving…' : form.id ? 'Save changes' : 'Save connector'}
              </Button>
            </ModalFooter>
          </form>
        </ModalSplit>
      </Modal>

      <ConfirmDialog {...dialog} />
    </>
  );
}
