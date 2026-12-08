import { Check, CheckCircle2, ExternalLink, Loader2, ShieldCheck, XCircle } from 'lucide-react';
import { focus } from '../chat/chatUtils';

export default function ApprovalCard({ approval, busy, onApprove, onReject }) {
  if (!approval) return null;
  const pending = approval.status === 'pending';
  const approved = approval.status === 'approved';
  const previewText =
    approval.args?.content ||
    approval.args?.section_markdown ||
    (approval.args && Object.keys(approval.args).length ? JSON.stringify(approval.args, null, 2) : '');

  return (
    <div className="mt-2.5 overflow-hidden rounded-2xl border border-line/80 bg-surface/95 p-3.5 shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <span className="inline-flex flex-none items-center gap-1 rounded-full bg-accent/12 px-2.5 py-0.5 text-[11px] font-semibold text-accent">
            <ShieldCheck size={12} />
            {approval.connector_name || 'Action'}
          </span>
          <span className="truncate text-[12.5px] font-semibold text-ink">{approval.title}</span>
        </div>
        {!pending && (
          <span
            className={`inline-flex flex-none items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold ${
              approved ? 'bg-ok/15 text-ok' : 'bg-danger/12 text-danger'
            }`}
          >
            {approved ? <CheckCircle2 size={12} /> : <XCircle size={12} />}
            {approved ? 'Approved & ran' : 'Declined'}
          </span>
        )}
      </div>

      {approval.summary && <p className="mt-1.5 text-[12px] text-muted">{approval.summary}</p>}

      {approval.preview_url && (
        <div className="mt-2.5 overflow-hidden rounded-xl border border-line/60 bg-canvas/50">
          <img
            src={approval.preview_url}
            alt="Canva design preview"
            className="max-h-56 w-full object-contain"
          />
          {approval.design_url && (
            <div className="flex items-center justify-end border-t border-line/40 bg-surface/80 px-2.5 py-1">
              <a
                href={approval.design_url}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 text-[11px] font-semibold text-accent hover:underline"
              >
                Open in Canva <ExternalLink size={11} />
              </a>
            </div>
          )}
        </div>
      )}

      {previewText && (
        <pre className="mt-2 max-h-36 overflow-auto rounded-xl border border-line/60 bg-sunk/55 p-2.5 font-mono text-[11px] leading-relaxed text-ink/85">
          {previewText.slice(0, 700)}
          {previewText.length > 700 ? '…' : ''}
        </pre>
      )}

      {pending && (
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={busy}
            onClick={onApprove}
            className={`inline-flex items-center gap-1.5 rounded-xl bg-accent px-3.5 py-1.5 text-[12px] font-semibold text-accent-ink shadow-sm transition hover:bg-accent-hover disabled:opacity-50 ${focus}`}
          >
            {busy ? <Loader2 size={13} className="animate-spin" /> : <Check size={13} strokeWidth={2.5} />}
            Approve & save
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={onReject}
            className={`inline-flex items-center gap-1.5 rounded-xl border border-line bg-surface px-3.5 py-1.5 text-[12px] font-semibold text-muted transition hover:bg-sunk hover:text-ink disabled:opacity-50 ${focus}`}
          >
            Decline
          </button>
        </div>
      )}
    </div>
  );
}
