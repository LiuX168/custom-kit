import { useState } from 'react'
import { Link2 } from 'lucide-react'
import { api } from '../api/client'
import type { ResumeBullet } from '../api/types'
import { useLoad } from '../hooks'
import { useI18n } from '../i18n'
import { ApprovalBadge, EvidenceFacts } from './EvidenceFacts'
import { LoadState } from './ui'

// Only paired, single-line **highlights** have special meaning. React escapes the rest.
export function ResumeText({ text }: { text: string }) {
  return text.split(/\*\*([^*\r\n]+)\*\*/g).map((part, i) => i % 2 ? <strong key={i}>{part}</strong> : part)
}

function EvidenceLink({ id }: { id: string }) {
  const { t: { resume: copy } } = useI18n()
  const [open, setOpen] = useState(false)
  return (
    <div className={open ? 'w-full' : 'max-w-full'}>
      <button type="button" aria-expanded={open} aria-label={copy.evidence + ' ' + id} title={id}
        className="tag good gap-1.5 hover:bg-[#cfecdf]" onClick={() => setOpen(!open)}>
        <Link2 size={14} />{copy.evidence} <code className="max-w-40 truncate">{id}</code>
      </button>
      {open && <Provenance id={id} />}
    </div>
  )
}

function Provenance({ id }: { id: string }) {
  const evidence = useLoad(() => api.getEvidence(id), id)
  const card = evidence.data
  return (
    <section className="stack mt-2 gap-3 rounded-lg border border-[#cde5dc] bg-[#f3faf7] p-4 text-[.82rem]">
      <LoadState resource={evidence} />
      {card && <>
        <div className="actions justify-between">
          <h3>{card.title}</h3>
          <ApprovalBadge status={card.privacy_status} />
        </div>
        <EvidenceFacts card={card} />
      </>}
    </section>
  )
}

export function ResumeBullets({ bullets, editGroup }: { bullets: ResumeBullet[]; editGroup?: number }) {
  const { t: { resume: copy } } = useI18n()
  return (
    <ul className="space-y-4">
      {bullets.map((bullet, index) => (
        <li className="@container border-l-2 border-[#c9ded8] pl-4" key={index}>
          <div className="grid items-start gap-2 @2xl:has-[[aria-expanded=true]]:grid-cols-2 @2xl:gap-x-5">
            {editGroup === undefined ? <p className="summary"><ResumeText text={bullet.text} /></p> :
              <label className="field">{copy.bullet(index + 1)}
                <textarea required rows={3} name={'bullet.' + editGroup} defaultValue={bullet.text} />
              </label>}
            <div className="actions items-start">
              {bullet.evidence_ids.map(id => <EvidenceLink key={id} id={id} />)}
            </div>
          </div>
        </li>
      ))}
    </ul>
  )
}
