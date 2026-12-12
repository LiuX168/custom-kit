import { useState, type FormEvent } from 'react'
import { ArrowRight, CheckCircle2, FilePlus2, FolderGit2, PencilLine } from 'lucide-react'
import type { DraftEvidenceCard } from '../api/types'
import { useI18n } from '../i18n'
import { EvidenceFacts } from './EvidenceFacts'
import { ExtraFields } from './EvidenceForm'
import { ErrorNotice } from './ui'

export function DiscoveryDraft({ card, busy, saving, error, onSave }: {
  card: DraftEvidenceCard
  busy: boolean
  saving: boolean
  error?: string
  onSave: (fields?: FormData) => void
}) {
  const { t: { discovery: d, common, evidence, overview } } = useI18n()
  const [editing, setEditing] = useState(false)
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    onSave(editing ? new FormData(event.currentTarget) : undefined)
  }

  return (
    <article className="stack gap-3 border-t pt-4">
      <div className="actions justify-between gap-2">
        <span className="tag"><FolderGit2 size={13} />{card.repo}</span>
        {card.saved_evidence_id &&
          <span role="status" className="badge good"><CheckCircle2 size={14} />{d.saved}</span>}
      </div>
      <h3>{card.title}</h3>
      {(!editing || card.saved_evidence_id) && <EvidenceFacts card={card} />}
      {card.source_refs.length > 0 &&
        <div>
          <p className="help">{d.sources}</p>
          <ul className="mt-1 max-h-32 space-y-1 overflow-auto text-xs">
            {card.source_refs.map((ref, i) => <li key={i}><code>{ref}</code></li>)}
          </ul>
        </div>}
      {card.saved_evidence_id ?
        <a href="#evidence/pending_review" className="link self-start">{overview.pending}<ArrowRight size={14} /></a> :
        <form onSubmit={submit} className="stack gap-3" autoComplete="off">
          {editing &&
            <fieldset className="stack gap-3" disabled={saving}>
              <label className="field">{evidence.title}
                <input name="title" required maxLength={200} defaultValue={card.title} />
              </label>
              <label className="field">{d.summary}
                <textarea name="summary" rows={5} required maxLength={8000} defaultValue={card.summary} />
              </label>
              <label className="field">{evidence.stack}
                <input name="tech_stack" placeholder={d.stackHint} defaultValue={card.tech_stack.join(', ')} />
              </label>
              <ExtraFields initial={card.metrics} />
            </fieldset>}
          <ErrorNotice error={error} />
          <div className="actions justify-between">
            <button type="button" className="link" aria-expanded={editing} disabled={saving}
              onClick={() => setEditing(!editing)}>
              {editing ? common.cancel : <><PencilLine size={14} />{d.edit}</>}
            </button>
            <button className="btn small primary" disabled={busy}>
              <FilePlus2 size={14} />{saving ? common.saving : d.save}
            </button>
          </div>
        </form>}
    </article>
  )
}
