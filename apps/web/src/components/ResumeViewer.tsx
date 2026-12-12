import { useState, type MouseEvent } from 'react'
import { Download, ExternalLink, MessagesSquare, Pencil } from 'lucide-react'
import { api } from '../api/client'
import type { ResumeVersionRead, StructuredResumePayload } from '../api/types'
import { useAction } from '../hooks'
import { useI18n } from '../i18n'
import { ResumeBullets } from './ResumeBullets'
import { ResumeEditor } from './ResumeEditor'
import { readResumePayload } from './resumePayload'
import { ErrorNotice, Tags } from './ui'

function Details({ items }: { items: (string | undefined)[] }) {
  const values = items.filter(Boolean)
  if (!values.length) return null
  return (
    <p className="help mt-1 flex flex-wrap gap-x-2">
      {values.map((value, i) => <span key={i} className="not-first:before:mr-2 not-first:before:content-['·']">{value}</span>)}
    </p>
  )
}

function EntryHeading({ title, details, period }: {
  title: string
  details: (string | undefined)[]
  period?: string
}) {
  return (
    <div className="actions items-baseline justify-between gap-y-1">
      <div>
        {title && <h4 className="font-semibold text-ink">{title}</h4>}
        <Details items={details} />
      </div>
      {period && <span className="help tabular-nums">{period}</span>}
    </div>
  )
}

function ResumeBody({ payload }: { payload: StructuredResumePayload }) {
  const { t: { resume: copy } } = useI18n()
  const { candidate_name, target_title, contact_line, location, summary, skills,
    work_experience, projects, sections, education } = payload
  const groups = payload.skill_groups?.filter(group => group.skills.length)
  return (
    <div className="stack gap-6 border-t pt-5">
      <header>
        {candidate_name && <h3 className="text-xl">{candidate_name}</h3>}
        {target_title && <p className="font-medium">{target_title}</p>}
        <Details items={[contact_line, location]} />
      </header>
      {summary &&
        <section className="space-y-2">
          <h3>{copy.summary}</h3>
          <p className="summary">{summary}</p>
        </section>}
      {!!(groups?.length || skills.length) &&
        <section className="space-y-3">
          <h3>{copy.skills}</h3>
          {groups?.length ? groups.map((group, i) =>
            <div className="actions gap-2" key={i}>
              {group.category && <strong className="text-[.82rem]">
                {group.category}<span aria-hidden="true">{copy.skillSeparator}</span>
              </strong>}
              <Tags items={group.skills} />
            </div>) : <Tags items={skills} />}
        </section>}
      {!!work_experience?.length &&
        <section className="stack border-t pt-4">
          <h3>{copy.work}</h3>
          {work_experience.map((item, i) =>
            <div key={i} className="space-y-2">
              <EntryHeading title={item.company} details={[item.role, item.location]} period={item.period} />
              {item.summary && <p className="summary">{item.summary}</p>}
            </div>)}
        </section>}
      {projects?.length ?
        <section className="stack gap-5 border-t pt-4">
          <h3>{copy.projects}</h3>
          {projects.map((project, i) =>
            <div key={i} className="space-y-3">
              <EntryHeading title={project.title} details={[project.role_or_context]} period={project.period} />
              <ResumeBullets bullets={project.bullets} />
            </div>)}
        </section> : sections.map((section, i) =>
          <section key={i} className="stack border-t pt-4">
            <h3>{section.heading}</h3>
            <ResumeBullets bullets={section.bullets} />
          </section>)}
      {!!education?.length &&
        <section className="stack border-t pt-4">
          <h3>{copy.education}</h3>
          {education.map((item, i) =>
            <div key={i} className="space-y-2">
              <EntryHeading title={item.school} details={[item.degree, item.major]} period={item.period} />
              {!!item.highlights?.length &&
                <ul className="list-disc space-y-1 pl-5">
                  {item.highlights.map((line, j) => <li key={j}>{line}</li>)}
                </ul>}
            </div>)}
        </section>}
    </div>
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

export function ResumeViewer({ resume, onUpdate }: {
  resume: ResumeVersionRead
  onUpdate: (updated: ResumeVersionRead) => void
}) {
  const { t: { common, resume: copy } } = useI18n()
  const [editing, setEditing] = useState(false)
  const [markdown, setMarkdown] = useState(false)
  const [saved, setSaved] = useState(false)
  const payload = readResumePayload(resume.structured_payload)

  function updated(version: ResumeVersionRead) {
    onUpdate(version)
    setMarkdown(false)
    setEditing(false)
    setSaved(true)
  }

  return (
    <article className="panel stack gap-5">
      <div className="actions justify-between">
        <h2>{resume.name}</h2>
        <div className="actions">
          {saved && <span role="status" className="badge good">{copy.updated}</span>}
          {resume.match_score !== null && <span className="badge good">{common.match(resume.match_score)}</span>}
          {payload && !editing &&
            <button type="button" className="btn small" onClick={() => { setSaved(false); setEditing(true) }}>
              <Pencil size={14} />{copy.edit}
            </button>}
        </div>
      </div>
      {editing && payload ?
        <ResumeEditor resume={resume} payload={payload} onUpdate={updated} onCancel={() => setEditing(false)} /> :
        <>
          <Exports resume={resume} />
          {payload && <div className="segment" role="group" aria-label={copy.view}>
            <button aria-pressed={!markdown} onClick={() => setMarkdown(false)}>{copy.sources}</button>
            <button aria-pressed={markdown} onClick={() => setMarkdown(true)}>Markdown</button>
          </div>}
          {markdown || !payload ?
            <pre className="rounded-lg bg-surface p-4">{resume.content_markdown}</pre> :
            <ResumeBody payload={payload} />}
          <a className="link self-start" href={'#interviews/' + encodeURIComponent(resume.id)}>
            <MessagesSquare size={16} />{copy.practice}
          </a>
        </>}
    </article>
  )
}
