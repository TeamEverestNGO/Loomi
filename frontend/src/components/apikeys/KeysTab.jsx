import { Check, Copy, Key, Pencil, Plus, RefreshCw, Trash2 } from 'lucide-react';
import { EmptyState, NAME_IDEAS, SearchBox, Skeleton, focusRing, keyHealth, num, timeAgo } from './apiKeyHelpers';

export default function KeysTab({
  keys, keyList, visibleKeys, maxTokens, nameInputRef, keyName, setKeyName, creating, handleCreateKey,
  newlyCreatedKey, setNewlyCreatedKey, copiedId, copy, keyCopied, closeWarn, onClose, setActiveTab,
  keySearch, setKeySearch, confirmRevokeId, setConfirmRevokeId, handleDeleteKey,
  editingKeyId, setEditingKeyId, editingKeyName, setEditingKeyName, savingEdit, handleRenameKey,
}) {
  return (
    <>
      {newlyCreatedKey && (
        <div className="space-y-3 rounded-xl border border-ok/40 bg-ok/5 p-4 animate-scaleIn">
          <div className="flex items-start justify-between gap-2">
            <div>
              <p className="flex items-center gap-1.5 text-xs font-bold text-ink">
                <span className="h-2 w-2 rounded-full bg-ok" />Save your new API key
              </p>
              <p className="mt-0.5 text-[11px] text-muted">This is the only time the full key is shown. Store it somewhere safe.</p>
            </div>
            {closeWarn && <span className="rounded-md bg-danger/15 px-2 py-0.5 text-[11px] font-bold text-danger">Copy it before closing</span>}
          </div>
          <div className="flex items-center gap-2">
            <input
              type="text" readOnly value={newlyCreatedKey} onClick={(e) => e.target.select()} aria-label="New API key"
              className="min-w-0 flex-1 select-all rounded-lg border border-ok/30 bg-surface px-3 py-2 font-mono text-xs text-ink focus:outline-none"
            />
            <button
              onClick={() => copy(newlyCreatedKey, 'new-key', 'API key')}
              className={`inline-flex flex-none items-center gap-1.5 rounded-lg bg-ok px-3 py-2 text-xs font-bold text-white shadow-sm hover:opacity-90 ${focusRing}`}>
              {copiedId === 'new-key' ? <Check size={13} /> : <Copy size={13} />}
              <span>{copiedId === 'new-key' ? 'Copied' : 'Copy key'}</span>
            </button>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-3">
              <button onClick={() => setActiveTab('code')} className="text-xs font-semibold text-accent hover:underline">Use it in code</button>
              <button onClick={() => copy(`CHANDRA_API_KEY=${newlyCreatedKey}`, 'new-key-env', '.env line')} className="text-xs font-semibold text-accent hover:underline">
                {copiedId === 'new-key-env' ? 'Copied .env line' : 'Copy as .env line'}
              </button>
            </div>
            {keyCopied ? (
              <button onClick={() => setNewlyCreatedKey(null)} className="text-xs font-semibold text-muted hover:text-ink">Done, hide key</button>
            ) : closeWarn ? (
              <button onClick={onClose} className="text-xs font-semibold text-danger hover:underline">Close without copying</button>
            ) : null}
          </div>
        </div>
      )}

      <form onSubmit={handleCreateKey} className="space-y-2">
        <label htmlFor="key-name" className="text-xs font-bold text-ink">Create a key</label>
        <div className="flex gap-2">
          <input
            ref={nameInputRef} id="key-name" type="text" value={keyName} onChange={(e) => setKeyName(e.target.value)} maxLength={60}
            placeholder="Name it after where it will be used"
            className="glass-input min-w-0 flex-1 !py-2.5 !text-xs"
          />
          <button type="submit" disabled={creating || !keyName.trim()} className={`btn-primary flex-none !py-2.5 text-xs ${focusRing}`}>
            {creating ? <RefreshCw size={14} className="animate-spin" /> : <Plus size={14} />}
            <span>{creating ? 'Creating…' : 'Create key'}</span>
          </button>
        </div>
        {!keyName && (
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-[11px] text-muted">Ideas:</span>
            {NAME_IDEAS.map((idea) => (
              <button
                key={idea} type="button" onClick={() => { setKeyName(idea); nameInputRef.current?.focus(); }}
                className={`rounded-full border border-line px-2.5 py-0.5 text-[11px] font-medium text-muted transition-colors hover:border-accent hover:text-accent ${focusRing}`}>
                {idea}
              </button>
            ))}
          </div>
        )}
      </form>

      <div className="space-y-2.5">
        <div className="flex items-center justify-between gap-3">
          <h4 className="text-xs font-bold text-ink">Active keys</h4>
          {keyList.length > 4 && <div className="w-48"><SearchBox value={keySearch} onChange={setKeySearch} placeholder="Search keys…" /></div>}
        </div>

        {keys === null ? (
          <div className="space-y-2"><Skeleton className="h-16" /><Skeleton className="h-16" /></div>
        ) : keyList.length === 0 ? (
          <EmptyState
            icon={Key} title="No keys yet"
            action={<button onClick={() => setActiveTab('code')} className="mt-1 text-xs font-semibold text-accent hover:underline">See how to call the API</button>}>
            Create a key above, then use it to call Chandra 2 from scripts, n8n or other apps.
          </EmptyState>
        ) : visibleKeys.length === 0 ? (
          <p className="rounded-xl border border-dashed border-line px-6 py-8 text-center text-xs text-muted">No keys match &ldquo;{keySearch}&rdquo;.</p>
        ) : (
          <ul className="space-y-2">
            {visibleKeys.map((k) => {
              const confirming = confirmRevokeId === k.id;
              const tokens = Number(k.token_count) || 0;
              const health = keyHealth(k);
              return (
                <li key={k.id} className={`hv-glass-card !rounded-2xl p-3.5 transition-colors ${confirming ? '!border-danger/50 !bg-danger/10' : ''}`}>
                  <div className="flex items-center justify-between gap-3">
                    <div className="flex min-w-0 items-center gap-3">
                      <div className="relative grid h-9 w-9 flex-none place-items-center rounded-lg bg-accent/10 text-accent">
                        <Key size={15} />
                        <span title={health.label} className={`absolute -right-0.5 -top-0.5 h-2.5 w-2.5 rounded-full border-2 border-surface ${health.tone}`} />
                      </div>
                      <div className="min-w-0 space-y-1">
                        {editingKeyId === k.id ? (
                          <form onSubmit={(e) => { e.preventDefault(); handleRenameKey(k.id); }} className="flex items-center gap-1.5">
                            <input
                              autoFocus type="text" maxLength={60} value={editingKeyName} onChange={(e) => setEditingKeyName(e.target.value)}
                              aria-label="New key name" className="glass-input h-7 min-w-[10rem] flex-1 !px-2.5 !py-1 !text-xs"
                            />
                            <button
                              type="submit" disabled={savingEdit || !editingKeyName.trim()}
                              className={`rounded-lg bg-accent px-2.5 py-1 text-[11px] font-semibold text-accent-ink hover:opacity-90 disabled:opacity-50 ${focusRing}`}>
                              {savingEdit ? 'Saving…' : 'Save'}
                            </button>
                            <button
                              type="button" onClick={() => { setEditingKeyId(null); setEditingKeyName(''); }}
                              className={`rounded-lg px-2 py-1 text-[11px] font-semibold text-muted hover:bg-sunk hover:text-ink ${focusRing}`}>
                              Cancel
                            </button>
                          </form>
                        ) : (
                          <div className="flex flex-wrap items-center gap-2">
                            <h5 className="truncate text-xs font-bold text-ink">{k.name}</h5>
                            <button
                              onClick={() => copy(k.key_prefix, `prefix-${k.id}`, 'key prefix')} title="Copy prefix"
                              className={`rounded bg-sunk px-1.5 py-0.5 font-mono text-[10px] text-muted transition-colors hover:text-accent ${focusRing}`}>
                              {copiedId === `prefix-${k.id}` ? 'copied' : `${k.key_prefix}…`}
                            </button>
                            {health.label === 'Never used' && (
                              <span className="rounded bg-marker/25 px-1.5 py-0.5 text-[10px] font-semibold text-ink">Never used</span>
                            )}
                          </div>
                        )}
                        <p className="text-[11px] text-muted">{num(k.request_count)} requests, {num(tokens)} tokens</p>
                        <p className="text-[11px] text-muted">Created {timeAgo(k.created_at)}{k.last_used_at ? `, last used ${timeAgo(k.last_used_at)}` : ''}</p>
                      </div>
                    </div>

                    {confirming ? (
                      <div className="flex flex-none items-center gap-1.5">
                        <button onClick={() => handleDeleteKey(k.id)} className={`rounded-lg bg-danger px-2.5 py-1.5 text-[11px] font-bold text-white hover:opacity-90 ${focusRing}`}>Revoke key</button>
                        <button onClick={() => setConfirmRevokeId(null)} className={`rounded-lg px-2.5 py-1.5 text-[11px] font-semibold text-muted hover:bg-sunk hover:text-ink ${focusRing}`}>Cancel</button>
                      </div>
                    ) : editingKeyId === k.id ? null : (
                      <div className="flex flex-none items-center gap-1">
                        <button
                          onClick={() => { setConfirmRevokeId(null); setEditingKeyId(k.id); setEditingKeyName(k.name || ''); }}
                          title="Rename key" aria-label={`Rename ${k.name}`}
                          className={`rounded-lg p-2 text-muted transition-colors hover:bg-accent/10 hover:text-accent ${focusRing}`}>
                          <Pencil size={14} />
                        </button>
                        <button
                          onClick={() => setConfirmRevokeId(k.id)} title="Revoke key" aria-label={`Revoke ${k.name}`}
                          className={`rounded-lg p-2 text-muted transition-colors hover:bg-danger/10 hover:text-danger ${focusRing}`}>
                          <Trash2 size={15} />
                        </button>
                      </div>
                    )}
                  </div>

                  {confirming ? (
                    <p className="mt-2.5 text-[11px] text-danger">Apps using this key will stop working right away. This can&apos;t be undone.</p>
                  ) : (
                    tokens > 0 && (
                      <div className="mt-3 h-1 overflow-hidden rounded-full bg-sunk" title={`${Math.round((tokens / maxTokens) * 100)}% of your busiest key`}>
                        <div className="h-full rounded-full bg-accent/70" style={{ width: `${Math.max(4, (tokens / maxTokens) * 100)}%` }} />
                      </div>
                    )
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </>
  );
}
