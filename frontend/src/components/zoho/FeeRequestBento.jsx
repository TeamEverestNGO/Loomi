import ZohoBentoDashboard from './ZohoBentoDashboard';

const DOCS = [
  { id: 'bill', label: 'Bill Receipt', getValue: (r) => String(r.bill_doc_status || '').trim() || String(r.bill_status || 'pending') },
  { id: 'bank', label: 'Bank Passbook', getValue: (r) => String(r.bank_doc_status || '').trim() || String(r.bank_status || 'pending') },
  { id: 'bonafide', label: 'Bonafide', getValue: (r) => String(r.bonafide_doc_status || '').trim() || String(r.bonafide_status || 'pending') },
  { id: 'ai', label: 'AI Soft Copy', getValue: (r) => String(r.ai_softcopy_status || '').trim() || String(r.status || 'pending') },
];

const DIMS = [
  { label: 'Course', getValue: (r) => r.course_name || 'Unspecified' },
  { label: 'Semester', getValue: (r) => [r.fees_year, r.fees_sem].filter(Boolean).join(' · ') || 'Unspecified' },
];

export default function FeeRequestBento({ records, stats, issues, onShowList }) {
  return (
    <ZohoBentoDashboard
      records={records}
      totalCount={stats.total || 0}
      successRate={stats.success_rate || 0}
      issuesCount={issues}
      totalLabel="Total requests"
      subtitle="Triggered via Zoho Fee Request"
      okStatuses={['completed']}
      badStatuses={['error', 'partial']}
      chips={[
        { key: 'completed', label: 'Completed', n: stats.completed || 0, dot: 'bg-ok' },
        { key: 'in_progress', label: 'Running', n: stats.in_progress || 0, dot: 'bg-marker' },
        { key: 'error', label: 'Issues', n: issues, dot: 'bg-danger' },
      ]}
      treemapTitle="Document verdicts"
      treemapTabs={DOCS}
      groupTitle="Fee requests by"
      dims={DIMS}
      onShowList={onShowList}
    />
  );
}
