import type { EvidenceRead, PrivacyApprovalStatus } from '../api/types'
import { Tags } from './ui'

export const approvalLabels: Record<PrivacyApprovalStatus, string> = {
  pending_review: 'Pending review',
  approved_sanitized: 'Approved sanitized',
  local_only: 'Local only',
}

export function ApprovalBadge({ status }: { status: PrivacyApprovalStatus }) {
  const tone = status === 'pending_review' ? 'warn' : status === 'approved_sanitized' ? 'good' : ''
  return <span className={`badge ${tone}`}>{approvalLabels[status]}</span>
}

export function EvidenceFacts({ card }: { card: EvidenceRead }) {
  return (
    <div className="stack gap-3">
      <p className="summary max-h-72 overflow-auto">{card.sanitized_summary || 'No summary recorded.'}</p>
      <Tags items={card.tech_stack} />
      {Object.keys(card.metrics).length > 0 &&
        <dl className="flex flex-wrap gap-x-7 gap-y-2">
          {Object.entries(card.metrics).map(([key, value]) =>
            <div key={key}>
              <dt className="help">{key.replaceAll('_', ' ')}</dt>
              <dd className="font-medium text-ink">{value || '—'}</dd>
            </div>)}
        </dl>}
    </div>
  )
}
