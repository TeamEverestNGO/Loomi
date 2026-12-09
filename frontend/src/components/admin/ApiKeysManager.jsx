import { useMemo, useState } from 'react';
import { Check, Copy, KeyRound, Plus, Search, Trash2 } from 'lucide-react';
import Modal, { ModalBody, ModalFooter } from '../ui/Modal';
import { Button } from '../ui/kit';
import { copyToClipboard } from '../../lib/clipboard';
import { ago, longDate, n } from './adminHelpers';
import { Empty, ErrorLine, Panel, Shell, Spinner, Stat, Td, Th, fetchRows, sqlRows, useLoader } from './studioKit';

const owner = (r) => r._username || r.username || r.user_id || '—';

export default function ApiKeysManager({ live, notify }) {
  const { data, error, loading, reload } = useLoader(async () => {
    const [keys, users] = await Promise.all([fetchRows('api_keys', { limit: 500 }), fetchRows('users', { limit: 500, sortDir: 'asc' })]);
    return { keys: keys.rows, users: users.rows };
  }, live);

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
      actions={<button onClick={openCreate} className="inline-flex h-7 items-center gap-1.5 rounded-md bg-[#c26327] px-3 text-xs font-semibold text-white hover:bg-[#d97736]"><Plus size={14} />Create key</button>}
    >
      <ErrorLine>{error}</ErrorLine>
      {!data ? <Spinner /> : (
        <div className="space-y-4 p-5">
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            <Stat label="Keys" value={n(keys.length)} />
            <Stat label="Active" value={n(active)} />
            <Stat label="Revoked" value={n(keys.length - active)} />
            <Stat label="Total requests" value={n(requests)} />
          </div>

          <Panel
            title={`${n(shown.length)} key${shown.length === 1 ? '' : 's'}`}
            right={
              <div className="relative w-56">
                <Search size={13} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-[#71717a] dark:text-[#737373]" />
                <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search name, prefix, owner" className="h-7 w-full rounded-md border border-[#d4d4d8] dark:border-[#2e2e2e] bg-white dark:bg-[#121212] pl-8 pr-2 text-xs text-[#18181b] dark:text-[#ededed] placeholder:text-[#a1a1aa] dark:text-[#52525b] focus:border-[#d97736] focus:outline-none" />
              </div>
            }
          >
            {!shown.length ? (
              <Empty>{keys.length ? 'No keys match your search.' : 'No API keys yet. Create one to let an app call Loomi.'}</Empty>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead><tr><Th>Name</Th><Th>Key</Th><Th>Owner</Th><Th>Status</Th><Th right>Requests</Th><Th right>Tokens</Th><Th>Last used</Th><Th>Created</Th><Th /></tr></thead>
                  <tbody>
                    {shown.map((k) => (
                      <tr key={k.id} className="hover:bg-[#f8f9fa] dark:hover:bg-[#1a1a1a]">
                        <Td className="font-semibold text-[#18181b] dark:text-[#ededed]"><span className="inline-flex items-center gap-1.5"><KeyRound size={12} className="text-[#d97736]" />{k.name}</span></Td>
                        <Td className="font-mono text-[#a1a1aa] dark:text-[#52525b] dark:text-[#a1a1aa]">{k.key_prefix}…</Td>
                        <Td className="text-[#3f3f46] dark:text-[#d4d4d8]">{owner(k)}</Td>
                        <Td>
                          <span className={`inline-flex items-center gap-1.5 font-medium ${k.is_active ? 'text-[#d97736]' : 'text-[#dc2626] dark:text-[#fca5a5]'}`}>
                            <span className={`h-1.5 w-1.5 rounded-full ${k.is_active ? 'bg-[#d97736]' : 'bg-[#ef4444]'}`} />{k.is_active ? 'Active' : 'Revoked'}
                          </span>
                        </Td>
                        <Td right className="font-mono">{n(k.request_count)}</Td>
                        <Td right className="font-mono">{n(k.token_count)}</Td>
                        <Td className="whitespace-nowrap text-[#71717a] dark:text-[#8f8f8f]"><span title={longDate(k.last_used_at)}>{k.last_used_at ? ago(k.last_used_at, now) : 'Never'}</span></Td>
                        <Td className="whitespace-nowrap text-[#71717a] dark:text-[#8f8f8f]"><span title={longDate(k.created_at)}>{ago(k.created_at, now)}</span></Td>
                        <Td>
                          <span className="flex justify-end gap-1">
                            {!!k.is_active && <button onClick={() => setConfirm({ id: k.id, name: k.name, action: 'revoke' })} className="rounded border border-[#d4d4d8] dark:border-[#2e2e2e] px-2 py-1 text-[11px] text-[#3f3f46] dark:text-[#d4d4d8] hover:border-[#ef4444]/50 hover:text-[#dc2626] dark:text-[#fca5a5]">Revoke</button>}
                            <button onClick={() => setConfirm({ id: k.id, name: k.name, action: 'delete' })} aria-label={`Delete ${k.name}`} className="grid h-6 w-6 place-items-center rounded text-[#71717a] dark:text-[#737373] hover:bg-[#ef4444]/15 hover:text-[#dc2626] dark:text-[#fca5a5]"><Trash2 size={13} /></button>
                          </span>
                        </Td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Panel>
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