import { useMemo, useState } from 'react';
import { Check, Copy, KeyRound, Plus, Search, Trash2 } from 'lucide-react';
import Modal, { ModalBody, ModalFooter } from '../ui/Modal';
import { Button } from '../ui/kit';
import { copyToClipboard } from '../../lib/clipboard';
import { ago, compact, duration, longDate, n } from './adminHelpers';
import { DataTable, Empty, ErrorLine, Panel, Shell, Spinner, fetchRows, sqlRows, useLoader } from './studioKit';
import ZohoBentoDashboard from '../zoho/ZohoBentoDashboard';

const owner = (r) => r._username || r.username || r.user_id || '—';

export default function ApiKeysManager({ live, notify }) {
  const { data, error, loading, reload } = useLoader(async () => {
    const [keys, users, apiExtractions] = await Promise.all([
      fetchRows('api_keys', { limit: 500 }),
      fetchRows('users', { limit: 500, sortDir: 'asc' }),
      sqlRows(
        `SELECT e.id, e.api_key_id, COALESCE(k.name, 'API Key') AS api_key_name, ` +
        `COALESCE(u.username, '') AS username, e.filename, e.model, e.method, ` +
        `e.total_tokens, e.took_seconds, e.created_at, 'done' AS status ` +
        `FROM extractions e LEFT JOIN api_keys k ON e.api_key_id = k.id ` +
        `LEFT JOIN users u ON e.user_id = u.id WHERE e.api_key_id IS NOT NULL ORDER BY e.id DESC LIMIT 500`,
      ),
    ]);
    return { keys: keys.rows, users: users.rows, apiExtractions };
  }, live);

  const [tab, setTab] = useState('dashboard');
  const [q, setQ] = useState('');
  const [createOpen, setCreateOpen] = useState(false);
  const [name, setName] = useState('');
  const [userId, setUserId] = useState('');
  const [creating, setCreating] = useState(false);
  const [secret, setSecret] = useState(null); // { key, name } — shown once
  const [copied, setCopied] = useState(false);
  const [confirm, setConfirm] = useState(null); // { id, name, action: 'revoke' | 'delete' }
  const [busy, setBusy] = useState(false);
  const now = Date.now();

  const keys = data?.keys || [];
  const shown = useMemo(() => {
    const s = q.trim().toLowerCase();
    return s ? keys.filter((k) => [k.name, k.key_prefix, owner(k)].some((v) => String(v ?? '').toLowerCase().includes(s))) : keys;
  }, [keys, q]);
  const active = keys.filter((k) => k.is_active).length;
  const requests = keys.reduce((a, k) => a + (Number(k.request_count) || 0), 0);
  const apiRecs = data?.apiExtractions || [];
  const apiTokens = apiRecs.reduce((a, r) => a + (Number(r.total_tokens) || 0), 0);
  const timedApi = apiRecs.filter((r) => Number(r.took_seconds) > 0);
  const avgApiSec = timedApi.length ? timedApi.reduce((a, r) => a + Number(r.took_seconds), 0) / timedApi.length : null;

  const openCreate = () => { setName(''); setUserId(data?.users?.[0]?.id ? String(data.users[0].id) : ''); setCreateOpen(true); };

  const create = async (e) => {
    e.preventDefault();
    setCreating(true);
    try {
      // Backend contract: POST /api/admin/api-keys { name, user_id } -> { key, ...row }. The full key is returned once.
      const res = await fetch('/api/admin/api-keys', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: name.trim(), user_id: Number(userId) }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.detail || `Could not create key (${res.status})`);
      setCreateOpen(false);
      setSecret({ key: body.key, name: name.trim() });
      notify?.(`Created API key "${name.trim()}"`);
      reload();
    } catch (err) { notify?.(err.message || 'Could not create key'); }
    finally { setCreating(false); }
  };

  const runConfirm = async () => {
    setBusy(true);
    try {
      if (confirm.action === 'revoke') {
        await sqlRows(`UPDATE api_keys SET is_active = 0 WHERE id = ${Number(confirm.id)};`);
        notify?.(`Revoked "${confirm.name}"`);
      } else {
        const res = await fetch(`/api/admin/tables/api_keys/rows/${Number(confirm.id)}`, { method: 'DELETE' });
        if (!res.ok) throw new Error((await res.json().catch(() => ({}))).detail || `Delete failed (${res.status})`);
        notify?.(`Deleted "${confirm.name}"`);
      }
      setConfirm(null);
      reload();
    } catch (err) { notify?.(err.message || 'Action failed'); }
    finally { setBusy(false); }
  };

  return (
    <Shell
      title="API keys"
      subtitle="Create, revoke and monitor keys used to call Loomi"
      loading={loading}
      onReload={reload}
      actions={
        <div className="flex items-center gap-2">
          <div className="inline-flex rounded-lg border border-[#e4e4e7] bg-[#f4f4f5] p-0.5 text-[11px] font-medium dark:border-[#2a2a2a] dark:bg-[#171717]" role="tablist">
            {[
              ['dashboard', 'Dashboard'],
              ['keys', `Keys (${keys.length})`],
            ].map(([id, label]) => (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={tab === id}
                onClick={() => setTab(id)}
                className={`rounded-md px-2.5 py-1 transition ${
                  tab === id
                    ? 'bg-white text-[#18181b] shadow-sm dark:bg-[#262626] dark:text-white'
                    : 'text-[#71717a] hover:text-[#18181b] dark:text-[#a1a1aa] dark:hover:text-white'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
          <button onClick={openCreate} className="inline-flex h-7 items-center gap-1.5 rounded-md bg-[#c26327] px-3 text-xs font-semibold text-white hover:bg-[#d97736]"><Plus size={14} />Create key</button>
        </div>
      }
    >
      <ErrorLine>{error}</ErrorLine>
      {!data ? <Spinner /> : (
        <div className="space-y-5 p-5">
          {tab === 'dashboard' ? (
            <ZohoBentoDashboard
              records={apiRecs}
              totalCount={requests || apiRecs.length}
              successRate={100}
              issuesCount={keys.length - active}
              totalLabel="Total API requests"
              subtitle="All API keys · production"
              okStatuses={['done', 'completed', 'ok']}
              badStatuses={['error', 'failed']}
              chips={[
                { label: 'Keys', value: n(keys.length) },
                { label: 'Active', value: n(active) },
                { label: 'API tokens', value: compact(apiTokens) },
                { label: 'Avg time', value: avgApiSec == null ? '—' : duration(avgApiSec) },
              ]}
              treemapTitle="API usage breakdown"
              treemapTabs={[
                { label: 'API Key', getValue: (r) => r.api_key_name || 'API Key', toneOf: () => 'ok' },
                { label: 'User', getValue: (r) => r.username || 'unknown', toneOf: () => 'info' },
                { label: 'Model', getValue: (r) => r.model || 'chandra', toneOf: () => 'warn' },
              ]}
              groupTitle="Usage by"
              dims={[
                { label: 'API Key', getValue: (r) => r.api_key_name || 'API Key' },
                { label: 'User', getValue: (r) => r.username || 'unknown' },
                { label: 'Model', getValue: (r) => r.model || 'chandra' },
              ]}
              onShowList={() => setTab('keys')}
            />
          ) : (
            <Panel
            title={`${n(shown.length)} key${shown.length === 1 ? '' : 's'}`}
            right={
              <div className="relative w-56">
                <Search size={13} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-[#71717a] dark:text-[#737373]" />
                <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search name, prefix, owner" className="h-7 w-full rounded-md border border-[#d4d4d8] dark:border-[#2e2e2e] bg-white dark:bg-[#121212] pl-8 pr-2 text-xs text-[#18181b] dark:text-[#ededed] placeholder:text-[#a1a1aa] dark:text-[#52525b] focus:border-[#d97736] focus:outline-none" />
              </div>
            }
          >
            <DataTable
              rows={shown}
              empty={<Empty>{keys.length ? 'No keys match your search.' : 'No API keys yet. Create one to let an app call Loomi.'}</Empty>}
              columns={[
                { key: 'name', label: 'Name', className: 'font-semibold text-[#18181b] dark:text-[#ededed]', render: (k) => <span className="inline-flex items-center gap-1.5"><KeyRound size={12} className="text-[#d97736]" />{k.name}</span> },
                { key: 'key_prefix', label: 'Key', className: 'font-mono text-[#71717a] dark:text-[#a1a1aa]', render: (k) => `${k.key_prefix}…` },
                { key: 'owner', label: 'Owner', className: 'text-[#3f3f46] dark:text-[#d4d4d8]', render: (k) => owner(k) },
                {
                  key: 'status',
                  label: 'Status',
                  render: (k) => (
                    <span className={`inline-flex items-center gap-1.5 font-medium ${k.is_active ? 'text-[#d97736]' : 'text-[#dc2626] dark:text-[#fca5a5]'}`}>
                      <span className={`h-1.5 w-1.5 rounded-full ${k.is_active ? 'bg-[#d97736]' : 'bg-[#ef4444]'}`} />{k.is_active ? 'Active' : 'Revoked'}
                    </span>
                  ),
                },
                { key: 'request_count', label: 'Requests', right: true, className: 'font-mono', render: (k) => n(k.request_count) },
                { key: 'token_count', label: 'Tokens', right: true, className: 'font-mono', render: (k) => n(k.token_count) },
                { key: 'last_used_at', label: 'Last used', className: 'whitespace-nowrap text-[#71717a] dark:text-[#8f8f8f]', render: (k) => <span title={longDate(k.last_used_at)}>{k.last_used_at ? ago(k.last_used_at, now) : 'Never'}</span> },
                { key: 'created_at', label: 'Created', className: 'whitespace-nowrap text-[#71717a] dark:text-[#8f8f8f]', render: (k) => <span title={longDate(k.created_at)}>{ago(k.created_at, now)}</span> },
                {
                  key: 'actions',
                  label: '',
                  render: (k) => (
                    <span className="flex justify-end gap-1">
                      {!!k.is_active && <button onClick={() => setConfirm({ id: k.id, name: k.name, action: 'revoke' })} className="rounded border border-[#d4d4d8] dark:border-[#2e2e2e] px-2 py-1 text-[11px] text-[#3f3f46] dark:text-[#d4d4d8] hover:border-[#ef4444]/50 hover:text-[#dc2626] dark:text-[#fca5a5]">Revoke</button>}
                      <button onClick={() => setConfirm({ id: k.id, name: k.name, action: 'delete' })} aria-label={`Delete ${k.name}`} className="grid h-6 w-6 place-items-center rounded text-[#71717a] dark:text-[#737373] hover:bg-[#ef4444]/15 hover:text-[#dc2626] dark:text-[#fca5a5]"><Trash2 size={13} /></button>
                    </span>
                  ),
                },
              ]}
            />
          </Panel>
          )}
        </div>
      )}

      <Modal open={createOpen} onClose={() => !creating && setCreateOpen(false)} title="Create API key" size="sm">
        <form onSubmit={create}>
          <ModalBody className="space-y-3">
            <label className="block space-y-1">
              <span className="text-xs font-semibold text-muted">Key name</span>
              <input autoFocus required value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Field app, production" className="h-9 w-full rounded-lg border border-line bg-surface px-3 text-xs text-ink focus:border-accent focus:outline-none" />
            </label>
            <label className="block space-y-1">
              <span className="text-xs font-semibold text-muted">Owner</span>
              <select required value={userId} onChange={(e) => setUserId(e.target.value)} className="h-9 w-full rounded-lg border border-line bg-surface px-2 text-xs text-ink focus:border-accent focus:outline-none">
                {(data?.users || []).map((u) => <option key={u.id} value={u.id}>{u.username || u.email || `user #${u.id}`}</option>)}
              </select>
            </label>
          </ModalBody>
          <ModalFooter>
            <Button variant="ghost" size="sm" onClick={() => setCreateOpen(false)}>Cancel</Button>
            <Button type="submit" size="sm" loading={creating} disabled={!name.trim() || !userId}>Create key</Button>
          </ModalFooter>
        </form>
      </Modal>

      <Modal open={!!secret} onClose={() => { setSecret(null); setCopied(false); }} title="Copy your new key" size="md">
        <ModalBody className="space-y-3">
          <p className="text-xs text-muted">This is the only time <strong className="text-ink">{secret?.name}</strong> is shown in full. Store it somewhere safe before you close this window.</p>
          <div className="flex items-center gap-2 rounded-lg border border-line bg-sunk p-2.5">
            <code className="min-w-0 flex-1 break-all font-mono text-xs text-ink">{secret?.key}</code>
            <Button variant="outline" size="sm" icon={copied ? Check : Copy} onClick={async () => { await copyToClipboard(secret.key); setCopied(true); }}>{copied ? 'Copied' : 'Copy'}</Button>
          </div>
        </ModalBody>
        <ModalFooter><Button size="sm" onClick={() => { setSecret(null); setCopied(false); }}>Done</Button></ModalFooter>
      </Modal>

      <Modal open={!!confirm} onClose={() => !busy && setConfirm(null)} title={confirm?.action === 'revoke' ? 'Revoke this key?' : 'Delete this key?'} size="sm">
        <ModalBody>
          <p className="text-xs text-muted">
            {confirm?.action === 'revoke'
              ? <>Apps using <strong className="text-ink">{confirm?.name}</strong> will stop working immediately. The key stays listed as revoked.</>
              : <><strong className="text-ink">{confirm?.name}</strong> and its usage history will be removed permanently.</>}
          </p>
        </ModalBody>
        <ModalFooter>
          <Button variant="ghost" size="sm" disabled={busy} onClick={() => setConfirm(null)}>Cancel</Button>
          <Button variant="danger" size="sm" loading={busy} onClick={runConfirm}>{confirm?.action === 'revoke' ? 'Revoke key' : 'Delete key'}</Button>
        </ModalFooter>
      </Modal>
    </Shell>
  );
}