import { useEffect, useState } from 'react';
import { Plug, Sparkles, Trash2 } from 'lucide-react';
import Modal, { ModalBody, ModalFooter } from '../ui/Modal';
import { Button, Chip, Field, fieldCls, focusRing } from '../ui/kit';

export const DOT_EMOJIS = ['✨', '🎓', '🧭', '📊', '🧾', '🛠️', '📣', '🗂️'];
export const DOT_COLORS = [
  { id: 'espresso', dot: 'bg-accent', badge: 'bg-accent/12 text-accent border-accent/30' },
  { id: 'indigo', dot: 'bg-violet', badge: 'bg-violet/12 text-violet border-violet/30' },
  { id: 'cyan', dot: 'bg-cyan', badge: 'bg-cyan/12 text-cyan border-cyan/30' },
  { id: 'emerald', dot: 'bg-ok', badge: 'bg-ok/12 text-ok border-ok/30' },
];
export const dotColorOf = (id) => DOT_COLORS.find((c) => c.id === id) || DOT_COLORS[0];

const blankDot = (baseModel = 'qwen3.6:35b') => ({
  id: null,
  name: '',
  role_title: '',
  avatar_emoji: '✨',
  color: 'espresso',
  description: '',
  base_model: baseModel,
  system_prompt: '',
  memory_notes: '',
  web_search_default: false,
  mcp_connector_ids: [],
  require_approval: true,
  skill_id: null,
});

export default function DotEditorModal({
  open,
  initialDot,
  textModels = [],
  skilledModels = [],
  mcpList = [],
  canDelete = false,
  onClose,
  onSaved,
  onDeleted,
  notify,
}) {
  const [form, setForm] = useState(() => blankDot(textModels[0]?.id || 'qwen3.6:35b'));
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);

  useEffect(() => {
    if (!open) return;
    setForm(
      initialDot
        ? {
            id: initialDot.id,
            name: initialDot.name || '',
            role_title: initialDot.role_title || '',
            avatar_emoji: initialDot.avatar_emoji || '✨',
            color: initialDot.color || 'espresso',
            description: initialDot.description || '',
            base_model: initialDot.base_model || textModels[0]?.id || 'qwen3.6:35b',
            system_prompt: initialDot.system_prompt || '',
            memory_notes: initialDot.memory_notes || '',
            web_search_default: !!initialDot.web_search_default,
            mcp_connector_ids: Array.isArray(initialDot.mcp_connector_ids) ? initialDot.mcp_connector_ids : [],
            require_approval: initialDot.require_approval !== false,
            skill_id: initialDot.skill_id ?? null,
          }
        : blankDot(textModels[0]?.id || 'qwen3.6:35b')
    );
  }, [open, initialDot, textModels]);

  const toggleMcp = (id) =>
    setForm((f) => ({
      ...f,
      mcp_connector_ids: f.mcp_connector_ids.includes(id)
        ? f.mcp_connector_ids.filter((x) => x !== id)
        : [...f.mcp_connector_ids, id],
    }));

  const save = async (e) => {
    e.preventDefault();
    if (!form.name.trim()) {
      notify?.('Give this Dot a name.', 'error');
      return;
    }
    setSaving(true);
    try {
      const url = form.id ? `/api/dots/${form.id}` : '/api/dots';
      const method = form.id ? 'PUT' : 'POST';
      const res = await fetch(url, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: form.name.trim(),
          role_title: form.role_title.trim(),
          avatar_emoji: form.avatar_emoji,
          color: form.color,
          description: form.description.trim(),
          base_model: form.base_model,
          system_prompt: form.system_prompt,
          memory_notes: form.memory_notes,
          web_search_default: !!form.web_search_default,
          mcp_connector_ids: form.mcp_connector_ids,
          require_approval: !!form.require_approval,
          skill_id: form.skill_id ? Number(form.skill_id) : null,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.detail || 'Could not save Dot');
      notify?.(form.id ? `Updated “${data.name}”` : `Created Dot “${data.name}”`);
      onSaved?.(data);
      onClose?.();
    } catch (err) {
      notify?.(err.message || 'Could not save Dot', 'error');
    } finally {
      setSaving(false);
    }
  };

  const remove = async () => {
    if (!form.id || deleting) return;
    setDeleting(true);
    try {
      const res = await fetch(`/api/dots/${form.id}`, { method: 'DELETE' });
      if (!res.ok) throw new Error('Could not delete Dot');
      notify?.(`Deleted “${form.name}”`);
      onDeleted?.(form.id);
      onClose?.();
    } catch (err) {
      notify?.(err.message || 'Could not delete Dot', 'error');
    } finally {
      setDeleting(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      ariaLabel={form.id ? 'Edit Dot' : 'New Dot'}
      title={form.id ? 'Edit Dot' : 'Create AI Dot'}
      description="Specialist coworker with persistent memory, Spaces, and approvals"
      icon={Sparkles}
      className="!max-w-2xl">
      <form onSubmit={save} className="flex min-h-0 flex-1 flex-col">
        <ModalBody className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Dot name" htmlFor="dot-name">
              <input
                id="dot-name"
                value={form.name}
                onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
                placeholder="e.g. Ops Coworker"
                className={`${fieldCls} h-9`}
              />
            </Field>
            <Field label="Role title" htmlFor="dot-role">
              <input
                id="dot-role"
                value={form.role_title}
                onChange={(e) => setForm((f) => ({ ...f, role_title: e.target.value }))}
                placeholder="e.g. Operations & Reporting"
                className={`${fieldCls} h-9`}
              />
            </Field>
          </div>

          <Field label="Short description" htmlFor="dot-desc">
            <input
              id="dot-desc"
              value={form.description}
              onChange={(e) => setForm((f) => ({ ...f, description: e.target.value }))}
              placeholder="What this Dot handles in Spaces & chats…"
              className={`${fieldCls} h-9`}
            />
          </Field>

          <div className="flex flex-wrap items-center gap-4">
            <div>
              <span className="mb-1 block text-xs font-semibold text-ink">Avatar</span>
              <div className="flex flex-wrap gap-1">
                {DOT_EMOJIS.map((em) => (
                  <button
                    key={em}
                    type="button"
                    onClick={() => setForm((f) => ({ ...f, avatar_emoji: em }))}
                    className={`grid h-8 w-8 place-items-center rounded-lg text-base transition ${focusRing} ${
                      form.avatar_emoji === em ? 'bg-accent/20 ring-2 ring-accent' : 'bg-sunk/60 hover:bg-sunk'
                    }`}
                  >
                    {em}
                  </button>
                ))}
              </div>
            </div>
            <div>
              <span className="mb-1 block text-xs font-semibold text-ink">Accent</span>
              <div className="flex gap-1.5">
                {DOT_COLORS.map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    aria-label={c.id}
                    onClick={() => setForm((f) => ({ ...f, color: c.id }))}
                    className={`h-7 w-7 rounded-full border-2 ${focusRing} ${c.dot} ${
                      form.color === c.id ? 'scale-110 border-ink' : 'border-transparent opacity-70 hover:opacity-100'
                    }`}
                  />
                ))}
              </div>
            </div>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Model" htmlFor="dot-model">
              <select
                id="dot-model"
                value={form.base_model}
                onChange={(e) => setForm((f) => ({ ...f, base_model: e.target.value }))}
                className={`${fieldCls} h-9`}
              >
                {textModels.map((m) => (
                  <option key={m.id} value={m.id}>{m.label || m.id}</option>
                ))}
              </select>
            </Field>
            <Field label="Link Skilled Model knowledge" htmlFor="dot-skill" optional>
              <select
                id="dot-skill"
                value={form.skill_id ?? ''}
                onChange={(e) => setForm((f) => ({ ...f, skill_id: e.target.value ? Number(e.target.value) : null }))}
                className={`${fieldCls} h-9`}
              >
                <option value="">None (use Dot instructions only)</option>
                {skilledModels.map((s) => (
                  <option key={s.id} value={s.id}>{s.name}</option>
                ))}
              </select>
            </Field>
          </div>

          <Field label="System instructions" htmlFor="dot-prompt">
            <textarea
              id="dot-prompt"
              rows={3}
              value={form.system_prompt}
              onChange={(e) => setForm((f) => ({ ...f, system_prompt: e.target.value }))}
              placeholder="How this Dot works, tone, tools to prefer, and when to update Space Pages…"
              className={`${fieldCls} p-3`}
            />
          </Field>

          <Field label="Persistent Dot memory" htmlFor="dot-memory">
            <textarea
              id="dot-memory"
              rows={3}
              value={form.memory_notes}
              onChange={(e) => setForm((f) => ({ ...f, memory_notes: e.target.value }))}
              placeholder="- Durable rules, formatting conventions, or facts this Dot remembers across chats"
              className={`${fieldCls} p-3 font-mono text-xs`}
            />
          </Field>

          <div className="flex flex-wrap gap-3">
            <label className="inline-flex cursor-pointer items-center gap-2 rounded-xl border border-line/80 bg-surface px-3 py-2 text-xs font-medium text-ink">
              <input
                type="checkbox"
                checked={!!form.require_approval}
                onChange={(e) => setForm((f) => ({ ...f, require_approval: e.target.checked }))}
              />
              <span>Require Approve & save before page edits or external writes</span>
            </label>
            <label className="inline-flex cursor-pointer items-center gap-2 rounded-xl border border-line/80 bg-surface px-3 py-2 text-xs font-medium text-ink">
              <input
                type="checkbox"
                checked={!!form.web_search_default}
                onChange={(e) => setForm((f) => ({ ...f, web_search_default: e.target.checked }))}
              />
              <span>Web search on by default</span>
            </label>
          </div>

          {mcpList.length > 0 && (
            <div>
              <span className="mb-1.5 block text-xs font-semibold text-ink">Assigned MCP Connectors</span>
              <div className="flex flex-wrap gap-2">
                {mcpList.map((c) => (
                  <Chip
                    key={c.id}
                    icon={Plug}
                    on={form.mcp_connector_ids.includes(c.id)}
                    onClick={() => toggleMcp(c.id)}>
                    {c.name}
                  </Chip>
                ))}
              </div>
            </div>
          )}
        </ModalBody>

        <ModalFooter
          note={form.id && canDelete && (
            <button
              type="button"
              disabled={deleting}
              onClick={remove}
              className={`inline-flex items-center gap-1 rounded-xl px-3 py-1.5 text-xs font-semibold text-danger hover:bg-danger/10 disabled:opacity-50 ${focusRing}`}
            >
              <Trash2 size={13} />
              {deleting ? 'Deleting…' : 'Delete Dot'}
            </button>
          )}>
          <Button variant="ghost" size="sm" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" variant="primary" size="sm" loading={saving}>
            {form.id ? 'Save Dot' : 'Create Dot'}
          </Button>
        </ModalFooter>
      </form>
    </Modal>
  );
}
