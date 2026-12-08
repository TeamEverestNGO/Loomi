import { useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { compact, focus } from './adminHelpers';

export default function CloudLimitsManager({ data, onRefresh, notify }) {
  const [newModel, setNewModel] = useState({ id: '', label: '', provider: 'ollama-cloud', endpoint_url: '', api_key: '' });
  const [savingModel, setSavingModel] = useState(false);
  const [edits, setEdits] = useState({});

  const addCloudModel = async (e) => {
    e.preventDefault();
    if (!newModel.id.trim() || savingModel) return;
    setSavingModel(true);
    try {
      const res = await fetch('/api/admin/cloud-models', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...newModel, id: newModel.id.trim(), label: newModel.label.trim() || newModel.id.trim(), enabled: true }),
      });
      if (!res.ok) throw new Error('Could not save cloud model');
      setNewModel({ id: '', label: '', provider: 'ollama-cloud', endpoint_url: '', api_key: '' });
      notify?.('Cloud model saved');
      await onRefresh();
    } catch (err) {
      notify?.(err.message, 'error');
    } finally {
      setSavingModel(false);
    }
  };

  const toggleCloudModel = async (m) => {
    await fetch('/api/admin/cloud-models', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: m.id, label: m.label, provider: m.provider, endpoint_url: m.endpoint_url || '', api_key: '', enabled: !m.enabled }),
    });
    notify?.(`${m.label} ${m.enabled ? 'disabled' : 'enabled'}`);
    await onRefresh();
  };

  const deleteCloudModel = async (id) => {
    await fetch(`/api/admin/cloud-models/${encodeURIComponent(id)}`, { method: 'DELETE' });
    notify?.(`Removed ${id}`);
    await onRefresh();
  };

  const saveUserLimit = async (u, reset = false) => {
    const cur = edits[u.id] || {};
    const payload = {
      allow_cloud: cur.allow_cloud ?? !!u.allow_cloud,
      cloud_request_limit: Number(cur.cloud_request_limit ?? u.cloud_request_limit ?? 50),
      cloud_token_limit: Number(cur.cloud_token_limit ?? u.cloud_token_limit ?? 200000),
      allowed_cloud_models: (cur.allowed_cloud_models ?? u.allowed_cloud_models ?? '*').trim() || '*',
      reset_usage: reset,
    };
    const res = await fetch(`/api/admin/users/${u.id}/limits`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    if (res.ok) {
      notify?.(reset ? `Reset cloud usage for ${u.username}` : `Updated limits for ${u.username}`);
      await onRefresh();
    } else notify?.('Failed to update user limits', 'error');
  };

  const patchUser = (uid, patch) => setEdits((prev) => ({ ...prev, [uid]: { ...(prev[uid] || {}), ...patch } }));

  return (
    <div className="space-y-6 p-6">
      <section className="hv-glass-card !rounded-2xl p-5">
        <div className="mb-4">
          <h3 className="text-sm font-bold text-ink">Cloud Models (Ollama Cloud / External API)</h3>
          <p className="text-xs text-muted">Configure cloud models available in the chat &amp; skilled-model dropdown.</p>
        </div>

        <form onSubmit={addCloudModel} className="mb-4 grid gap-2 sm:grid-cols-5">
          <input
            required value={newModel.id} onChange={(e) => setNewModel((m) => ({ ...m, id: e.target.value }))}
            placeholder="Model ID (e.g. gpt-oss:120b-cloud)"
            className="h-8 rounded-lg border border-line bg-canvas px-2.5 font-mono text-xs text-ink focus:border-accent focus:outline-none"
          />
          <input
            value={newModel.label} onChange={(e) => setNewModel((m) => ({ ...m, label: e.target.value }))}
            placeholder="Display label"
            className="h-8 rounded-lg border border-line bg-canvas px-2.5 text-xs text-ink focus:border-accent focus:outline-none"
          />
          <select
            value={newModel.provider} onChange={(e) => setNewModel((m) => ({ ...m, provider: e.target.value }))}
            className="h-8 rounded-lg border border-line bg-canvas px-2 text-xs text-ink focus:border-accent focus:outline-none">
            <option value="ollama-cloud">Ollama Cloud</option>
            <option value="openai-compat">OpenAI-Compatible</option>
          </select>
          <input
            value={newModel.endpoint_url} onChange={(e) => setNewModel((m) => ({ ...m, endpoint_url: e.target.value }))}
            placeholder="Endpoint URL (optional)"
            className="h-8 rounded-lg border border-line bg-canvas px-2.5 font-mono text-xs text-ink focus:border-accent focus:outline-none"
          />
          <button type="submit" disabled={savingModel} className={`inline-flex h-8 items-center justify-center gap-1 rounded-lg bg-accent px-3 text-xs font-bold text-accent-ink hover:bg-accent-hover ${focus}`}>
            <Plus size={13} /> Add model
          </button>
        </form>

        <div className="divide-y divide-line/60 rounded-xl border border-line">
          {(data.cloud_models || []).map((m) => (
            <div key={m.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-2.5 text-xs">
              <div className="min-w-0">
                <p className="font-semibold text-ink">{m.label} <span className="ml-1.5 font-mono text-[11px] text-muted">({m.id})</span></p>
                <p className="text-[11px] text-muted">{m.provider}{m.endpoint_url ? ` · ${m.endpoint_url}` : ''}</p>
              </div>
              <div className="flex items-center gap-2">
                <button onClick={() => toggleCloudModel(m)} className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${m.enabled ? 'bg-ok/15 text-ok' : 'bg-sunk text-muted'}`}>
                  {m.enabled ? 'Enabled' : 'Disabled'}
                </button>
                <button onClick={() => deleteCloudModel(m.id)} aria-label={`Delete ${m.id}`} className="grid h-7 w-7 place-items-center rounded-lg text-muted hover:bg-danger/10 hover:text-danger">
                  <Trash2 size={13} />
                </button>
              </div>
            </div>
          ))}
        </div>
      </section>

      <section className="hv-glass-card !rounded-2xl p-5">
        <div className="mb-4">
          <h3 className="text-sm font-bold text-ink">Per-User Cloud Model Limits</h3>
          <p className="text-xs text-muted">Control which logged-in users can access cloud models and cap their requests/tokens (0 = unlimited).</p>
        </div>

        <div className="overflow-x-auto rounded-xl border border-line">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-line bg-sunk/60 text-[11px] text-muted">
              <tr>
                <th className="px-3 py-2">User</th>
                <th className="px-3 py-2">Cloud</th>
                <th className="px-3 py-2">Req limit</th>
                <th className="px-3 py-2">Token limit</th>
                <th className="px-3 py-2">Allowed models (* or CSV)</th>
                <th className="px-3 py-2">Used</th>
                <th className="px-3 py-2 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line/60 font-mono text-[11px]">
              {(data.users || []).map((u) => {
                const ed = edits[u.id] || {};
                const allowCloud = ed.allow_cloud ?? !!u.allow_cloud;
                const reqLimit = ed.cloud_request_limit ?? u.cloud_request_limit ?? 50;
                const tokLimit = ed.cloud_token_limit ?? u.cloud_token_limit ?? 200000;
                const allowedModels = ed.allowed_cloud_models ?? u.allowed_cloud_models ?? '*';
                return (
                  <tr key={u.id}>
                    <td className="px-3 py-2 font-sans font-semibold text-ink">{u.username} <span className="ml-1 text-[10px] text-muted">({u.role})</span></td>
                    <td className="px-3 py-2"><input type="checkbox" checked={allowCloud} onChange={(e) => patchUser(u.id, { allow_cloud: e.target.checked })} className="h-4 w-4 accent-accent" /></td>
                    <td className="px-3 py-2"><input type="number" min="0" value={reqLimit} onChange={(e) => patchUser(u.id, { cloud_request_limit: e.target.value })} className="h-7 w-20 rounded border border-line bg-canvas px-2 text-ink" /></td>
                    <td className="px-3 py-2"><input type="number" min="0" value={tokLimit} onChange={(e) => patchUser(u.id, { cloud_token_limit: e.target.value })} className="h-7 w-24 rounded border border-line bg-canvas px-2 text-ink" /></td>
                    <td className="px-3 py-2"><input type="text" value={allowedModels} onChange={(e) => patchUser(u.id, { allowed_cloud_models: e.target.value })} className="h-7 w-44 rounded border border-line bg-canvas px-2 text-ink" /></td>
                    <td className="px-3 py-2 text-muted">{u.cloud_requests_used || 0} req · {compact(u.cloud_tokens_used || 0)} tok</td>
                    <td className="px-3 py-2 text-right">
                      <div className="inline-flex gap-1.5">
                        <button onClick={() => saveUserLimit(u, false)} className="rounded bg-accent px-2.5 py-1 font-sans text-[11px] font-bold text-accent-ink hover:bg-accent-hover">Save</button>
                        <button onClick={() => saveUserLimit(u, true)} className="rounded border border-line px-2 py-1 font-sans text-[11px] font-semibold text-muted hover:text-ink">Reset</button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
