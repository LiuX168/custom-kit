import type { DraftEvidenceCard, EvidenceRead, PrivacyApprovalStatus } from '../api/types'
import { useI18n } from '../i18n'
import { Tags } from './ui'

export function ApprovalBadge({ status }: { status: PrivacyApprovalStatus }) {
  const { t } = useI18n()
  const tone = status === 'pending_review' ? 'warn' : status === 'approved_sanitized' ? 'good' : ''
  return <span className={`badge ${tone}`}>{t.approval[status]}</span>
}

export function EvidenceFacts({ card }: { card: EvidenceRead | DraftEvidenceCard }) {
  const { t: { evidence: e } } = useI18n()
  const summary = 'summary' in card ? card.summary : card.sanitized_summary
  return (
    <div className="stack gap-3">
      <p className="summary max-h-72 overflow-auto">{summary || e.noSummary}</p>
      <Tags items={card.tech_stack} />
      {Object.keys(card.metrics).length > 0 &&
        <dl className="flex flex-wrap gap-x-7 gap-y-2">
          {Object.entries(card.metrics).map(([key, value]) =>
            <div key={key}>
              <dt className="help">{e.metric(key)}</dt>
              <dd className="font-medium text-ink">{value || '—'}</dd>
            </div>)}
        </dl>}
    </div>
  )
}
