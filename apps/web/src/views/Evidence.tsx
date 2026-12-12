import { useState } from 'react'
import { Check, CheckCircle2, FilePlus2, FolderGit2, FolderLock, LockKeyhole, PencilLine, RotateCcw } from 'lucide-react'
import { allPages, api } from '../api/client'
import type { EvidenceRead, EvidenceScanResult, MetricPrompt, PrivacyApprovalStatus } from '../api/types'
import { approvalLabels, ApprovalBadge, EvidenceFacts } from '../components/EvidenceFacts'
import { EvidenceEditor } from '../components/EvidenceEditor'
import { EvidenceForm, sourceLabels } from '../components/EvidenceForm'
import { RedactionDiff } from '../components/RedactionDiff'
import { Close, dateTime, Empty, ErrorNotice, Heading, LoadState, PanelTitle } from '../components/ui'
import { useAction, useLoad } from '../hooks'

function Card({ card, initialPrompts, onChange }: {
  card: EvidenceRead
  initialPrompts?: MetricPrompt[]
  onChange: (card: EvidenceRead) => void
}) {
  const [editing, setEditing] = useState(false)
  const action = useAction()
  function decide(privacy_status: PrivacyApprovalStatus) {
    action.run(async () => onChange(await api.approveEvidence(card.id, { privacy_status })))
  }

  return (
    <article className="panel stack">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2>{card.title}</h2>
          <p className="help mt-1">{sourceLabels[card.source_type]} · {dateTime(card.created_at)}</p>
        </div>
        <ApprovalBadge status={card.privacy_status} />
      </div>
      <details className="text-[.8rem] text-muted">
        <summary>Local source</summary>
        <code>{card.source_ref}</code>
      </details>
      {editing ?
        <EvidenceEditor card={card} initialPrompts={initialPrompts} onCancel={() => setEditing(false)}
          onSave={next => { setEditing(false); onChange(next) }} /> :
        <>
          <EvidenceFacts card={card} />
          <div className="stack gap-3 border-t pt-4">
            <p className="help">Approval lets the reasoning model use the title, summary, tech stack and metrics. Check each field for sensitive information.</p>
            <ErrorNotice error={action.error} />
            <div className="actions justify-between">
              <button className="link" onClick={() => setEditing(true)} disabled={action.busy}>
                <PencilLine size={15} />Edit & add metrics
              </button>
              <div className="actions">
                {card.privacy_status !== 'pending_review' &&
                  <button className="btn small" disabled={action.busy} onClick={() => decide('pending_review')}>
                    <RotateCcw size={14} />Return to review
                  </button>}
                {card.privacy_status !== 'local_only' &&
                  <button className="btn small" disabled={action.busy} onClick={() => decide('local_only')}>
                    <LockKeyhole size={14} />Keep local only
                  </button>}
                {card.privacy_status !== 'approved_sanitized' &&
                  <button className="btn small primary" disabled={action.busy} onClick={() => decide('approved_sanitized')}>
                    <Check size={16} />Approve sanitized
                  </button>}
              </div>
            </div>
          </div>
        </>}
    </article>
  )
}

export function Evidence({ option }: { option?: string }) {
  const filter = option && Object.hasOwn(approvalLabels, option) ? option as PrivacyApprovalStatus : undefined
  const ingesting = option === 'git' || option === 'document'
  const cards = useLoad(() => allPages(page => api.listEvidence({ ...page, privacy_status: filter })), filter)
  const [scan, setScan] = useState<EvidenceScanResult>()
  const [notice, setNotice] = useState('')

  function saved(result: EvidenceScanResult) {
    setNotice('')
    setScan(result)
    if (cards.data) cards.update(list => [result.evidence, ...list])
    else cards.reload()
    window.location.hash = 'evidence'
  }

  function replace(next: EvidenceRead) {
    if (scan?.evidence.id === next.id) setScan(undefined)
    cards.update(list => list
      .map(card => card.id === next.id ? next : card)
      .filter(card => !filter || card.privacy_status === filter))
    setNotice(`${next.title} saved · ${approvalLabels[next.privacy_status]}`)
  }

  function clearReview() {
    setScan(undefined)
    setNotice('')
  }

  return (
    <>
      <Heading title="Evidence Vault" description="Collect project work, check redactions and decide what can be used.">
        <a href="#evidence/git" className="btn" onClick={clearReview}><FolderGit2 size={17} />Scan Git</a>
        <a href="#evidence/document" className="btn primary" onClick={clearReview}><FilePlus2 size={17} />Add document</a>
      </Heading>
      {ingesting && <EvidenceForm key={option} git={option === 'git'} onSave={saved} />}
      {scan && !ingesting && !filter &&
        <section className="panel stack">
          <PanelTitle title={scan.evidence.title} icon={CheckCircle2}>
            <Close label="Dismiss original text" onClick={() => setScan(undefined)} />
          </PanelTitle>
          <RedactionDiff preview={scan.redaction} />
          <p className="help">The original text is shown for this review only. Make your privacy decision on the card below.</p>
        </section>}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2>Evidence cards {cards.data && <span className="badge ml-1">{cards.data.length}</span>}</h2>
        <label className="flex max-w-full items-center gap-3 text-[.83rem] font-medium">
          <span className="shrink-0">Privacy status</span>
          <select aria-label="Privacy status" value={filter ?? ''} onChange={event => {
            clearReview()
            window.location.hash = event.target.value ? 'evidence/' + event.target.value : 'evidence'
          }}>
            <option value="">All statuses</option>
            {Object.entries(approvalLabels).map(([status, label]) => <option key={status} value={status}>{label}</option>)}
          </select>
        </label>
      </div>
      {notice && <div role="status" className="notice items-center border-emerald-200 bg-wash text-accent">
        <CheckCircle2 size={17} /><span className="flex-1">{notice}</span>
        <Close label="Dismiss notification" onClick={() => setNotice('')} />
      </div>}
      <LoadState resource={cards} />
      {cards.data?.length === 0 &&
        <section className="panel">
          <Empty icon={FolderLock} title={filter ? 'No cards with this status' : 'Your vault is empty'}>
            {filter ? 'Choose another privacy status to see more evidence.' : 'Scan a Git repository or add a document to start your first review.'}
          </Empty>
        </section>}
      {cards.data?.map(card => <Card key={card.id} card={card} onChange={replace}
        initialPrompts={scan?.evidence.id === card.id ? scan.metric_prompts : undefined} />)}
    </>
  )
}
