import { useState, type MouseEvent } from 'react'
import { Download, ExternalLink, Link2, MessagesSquare } from 'lucide-react'
import { api } from '../api/client'
import type { ResumeBullet, ResumeVersionRead } from '../api/types'
import { useAction, useLoad } from '../hooks'
import { useI18n } from '../i18n'
import { ApprovalBadge, EvidenceFacts } from './EvidenceFacts'
import { ErrorNotice, LoadState, Tags } from './ui'

function EvidenceLink({ id }: { id: string }) {
  const { t: { resume: copy } } = useI18n()
  const [open, setOpen] = useState(false)
  return (
    <div className={open ? 'w-full' : 'max-w-full'}>
      <button aria-expanded={open} aria-label={copy.evidence + ' ' + id} title={id}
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

// The read schema permits arbitrary JSON, including older Markdown-only versions.
type Section = { heading: string; bullets: Pick<ResumeBullet, 'text' | 'evidence_ids'>[] }
function hasSections(value: unknown): value is Section[] {
  return Array.isArray(value) && value.length > 0 && value.every(section =>
    typeof section?.heading === 'string' && Array.isArray(section.bullets) &&
    section.bullets.every((bullet: ResumeBullet) =>
      typeof bullet?.text === 'string' && Array.isArray(bullet.evidence_ids) &&
      bullet.evidence_ids.every(id => typeof id === 'string')))
}

function ResumeBody({ resume }: { resume: ResumeVersionRead }) {
  const { t: { resume: copy } } = useI18n()
  const [markdown, setMarkdown] = useState(false)
  const { candidate_name, target_title, contact_line, summary, skills, sections } = resume.structured_payload
  const structured = hasSections(sections)
  return (
    <>
      {structured && <div className="segment" aria-label={copy.view}>
        <button aria-pressed={!markdown} onClick={() => setMarkdown(false)}>{copy.sources}</button>
        <button aria-pressed={markdown} onClick={() => setMarkdown(true)}>Markdown</button>
      </div>}
      {markdown || !structured ?
        <pre className="rounded-lg bg-surface p-4">{resume.content_markdown}</pre> :
        <div className="stack gap-5 border-t pt-5">
          <div>
            {typeof candidate_name === 'string' && <h3 className="text-xl">{candidate_name}</h3>}
            {typeof target_title === 'string' && <p className="font-medium">{target_title}</p>}
            {typeof contact_line === 'string' && <p className="help mt-1">{contact_line}</p>}
          </div>
          {typeof summary === 'string' && summary && <p>{summary}</p>}
          {Array.isArray(skills) && <Tags items={skills.filter(skill => typeof skill === 'string')} />}
          {sections.map((section, i) => (
            <section className="space-y-3" key={i}>
              <h3>{section.heading}</h3>
              <ul className="space-y-4">
                {section.bullets.map((bullet, index) => (
                  <li className="border-l-2 border-[#c9ded8] pl-4" key={index}>
                    <p>{bullet.text}</p>
                    <div className="actions mt-2 items-start">
                      {bullet.evidence_ids.map(id => <EvidenceLink key={id} id={id} />)}
                    </div>
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>}
    </>
  )
}

function Exports({ resume }: { resume: ResumeVersionRead }) {
  const { t: { resume: copy } } = useI18n()
  const download = useAction()
  function save(event: MouseEvent<HTMLAnchorElement>, format: 'markdown' | 'pdf') {
    event.preventDefault()
    const name = event.currentTarget.download
    download.run(async () => {
      const data = await api.download(resume.id, format)
      const link = document.createElement('a')
      link.href = URL.createObjectURL(data)
      link.download = name
      link.click()
      setTimeout(() => URL.revokeObjectURL(link.href), 1000)
    })
  }

  return (
    <div className="stack gap-3">
      <div className="actions">
        <a className="btn small" href={api.exportUrl(resume.id, 'html')} target="_blank" rel="noopener noreferrer">
          <ExternalLink size={14} />{copy.html}
        </a>
        {(['markdown', 'pdf'] as const).map(format => (
          <a key={format} className="btn small" href={api.exportUrl(resume.id, format)}
            download={resume.name + (format === 'pdf' ? '.pdf' : '.md')}
            aria-disabled={download.busy} onClick={event => save(event, format)}>
            <Download size={14} />{format === 'pdf' ? 'ATS PDF' : 'Markdown'}
          </a>
        ))}
        {download.busy && <span role="status" className="help">{copy.preparing}</span>}
      </div>
      <ErrorNotice error={download.error} />
    </div>
  )
}

export function ResumeViewer({ resume }: { resume: ResumeVersionRead }) {
  const { t } = useI18n()
  return (
    <article className="panel stack gap-5">
      <div className="actions justify-between">
        <h2>{resume.name}</h2>
        {resume.match_score !== null && <span className="badge good">{t.common.match(resume.match_score)}</span>}
      </div>
      <Exports resume={resume} />
      <ResumeBody resume={resume} />
      <a className="link self-start" href={'#interviews/' + encodeURIComponent(resume.id)}>
        <MessagesSquare size={16} />{t.resume.practice}
      </a>
    </article>
  )
}
