import { useEffect, useRef, useState, type MouseEvent } from 'react'
import { ChevronDown, ClipboardCheck, Download, ExternalLink, FileText, MessagesSquare, Pencil } from 'lucide-react'
import { api, type ResumeExportOptions } from '../api/client'
import type { ResumeVersionRead, StructuredResumePayload } from '../api/types'
import { useAction, useLoad } from '../hooks'
import { useI18n } from '../i18n'
import { ResumeBullets, ResumeText } from './ResumeBullets'
import { ResumeEditor } from './ResumeEditor'
import { readResumePayload } from './resumePayload'
import { ErrorNotice, LoadState, Tags } from './ui'

type Layout = Required<ResumeExportOptions>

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

const alignmentTones = {
  met: 'good', under_sold: 'warn', mislabeled: 'bg-indigo-50 text-indigo-800', gap: 'bg-red-50 text-red-800',
}

function ReviewerNotes({ payload }: { payload: StructuredResumePayload }) {
  const { t: { resume: copy } } = useI18n()
  const { review_notes: notes, alignment_map: alignment } = payload
  if (!notes?.length && !alignment?.length) return null
  return (
    <details className="group rounded-xl border border-[#cde5dc] bg-[#f3faf7] p-4">
      <summary className="actions text-accent">
        <ClipboardCheck size={17} />
        <span className="min-w-0 flex-1">{copy.reviewTitle}</span>
        <ChevronDown size={16} className="group-open:rotate-180" />
      </summary>
      <div className="stack text-[.83rem]">
        {!!notes?.length && <section className="space-y-2">
          <h3>{copy.reviewNotes}</h3>
          <ul className="list-disc space-y-1 pl-5">
            {notes.map((note, i) => <li key={i}><ResumeText text={note} /></li>)}
          </ul>
        </section>}
        {!!alignment?.length && <section className="space-y-2">
          <h3>{copy.alignment}</h3>
          <ul className="divide-y rounded-lg border bg-white px-3">
            {alignment.map(({ skill, status, note }, i) =>
              <li key={i} className="actions gap-y-1 py-2.5">
                <span className={`badge ${alignmentTones[status]}`}>{copy.alignmentStatus[status]}</span>
                <strong>{skill}</strong>
                {note && <span className="help basis-full sm:flex-1">{note}</span>}
              </li>)}
          </ul>
        </section>}
      </div>
    </details>
  )
}

function ResumeBody({ payload }: { payload: StructuredResumePayload }) {
  const { t: { resume: copy } } = useI18n()
  const { candidate_name, target_title, contact_line, location, summary, skills,
    work_experience, projects, sections, education } = payload
  const groups = payload.skill_groups?.filter(group => group.skills.length)
  return (
    <div className="stack gap-6 border-t pt-5">
      <ReviewerNotes payload={payload} />
      <header>
        {candidate_name && <h3 className="text-xl">{candidate_name}</h3>}
        {target_title && <p className="font-medium">{target_title}</p>}
        <Details items={[contact_line, location]} />
      </header>
      {summary &&
        <section className="space-y-2">
          <h3>{copy.summary}</h3>
          <p className="summary"><ResumeText text={summary} /></p>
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
              {item.summary && <p className="summary"><ResumeText text={item.summary} /></p>}
            </div>)}
        </section>}
      {projects?.length ?
        <section className="stack gap-5 border-t pt-4">
          <h3>{copy.projects}</h3>
          {projects.map((project, i) =>
            <div key={i} className="space-y-3">
              <EntryHeading title={project.title} details={[project.role_or_context]} period={project.period} />
              {project.summary && <p className="summary"><ResumeText text={project.summary} /></p>}
              {!!project.tech_stack?.length && <Tags items={project.tech_stack} />}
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

function LayoutSwitcher({ layout, onChange }: { layout: Layout; onChange: (layout: Layout) => void }) {
  const { t: { resume: copy } } = useI18n()
  return (
    <div className="actions justify-between">
      <div className="segment" role="group" aria-label={copy.template}>
        {(['classic', 'latex', 'modern'] as const).map(template =>
          <button key={template} type="button" aria-pressed={layout.template === template}
            onClick={() => onChange({ ...layout, template })}>{copy.templates[template]}</button>)}
      </div>
      <div className="segment" role="group" aria-label={copy.density}>
        {(['standard', 'compact'] as const).map(density =>
          <button key={density} type="button" aria-pressed={layout.density === density}
            onClick={() => onChange({ ...layout, density })}>{copy[density]}</button>)}
      </div>
    </div>
  )
}

function A4Preview({ id, layout }: { id: string; layout: Layout }) {
  const { t: { resume: copy } } = useI18n()
  const preview = useLoad(() => api.exportHtml(id, layout), api.exportUrl(id, 'html', layout))
  const html = preview.data?.trim() ? preview.data : undefined
  const viewport = useRef<HTMLDivElement>(null)
  const [fit, setFit] = useState(true)
  const [fitScale, setFitScale] = useState(1)
  const scale = fit ? fitScale : 1

  // Keep the exported document at A4 width. Scale the frame, never reflow the resume on a narrow screen.
  useEffect(() => {
    if (!viewport.current || typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(([entry]) => {
      const a4Width = 210 * 96 / 25.4 // Millimetres to CSS pixels.
      if (entry.contentRect.width) setFitScale(Math.min(1, entry.contentRect.width / a4Width))
    })
    observer.observe(viewport.current)
    return () => observer.disconnect()
  }, [])

  return (
    <div className="stack gap-2">
      <LoadState resource={preview} />
      {preview.data !== undefined && !html && <ErrorNotice error={copy.emptyPreview} retry={preview.reload} />}
      {html && fitScale < 1 &&
        <button type="button" className="link self-end" onClick={() => setFit(!fit)}>
          {fit ? copy.actualSize : copy.fitWidth}
        </button>}
      <div ref={viewport} className="overflow-auto rounded-lg bg-surface">
        {html &&
          <div className="mx-auto overflow-hidden rounded-lg" style={{ width: 210 * scale + 'mm', height: 297 * scale + 'mm' }}>
            <div className="h-[297mm] w-[210mm] origin-top-left" style={{ transform: `scale(${scale})` }}>
              <iframe sandbox="" title={copy.a4} srcDoc={html}
                className="block h-full w-full min-h-[780px] rounded-lg border bg-white" />
            </div>
          </div>}
      </div>
    </div>
  )
}

function Exports({ resume, options }: { resume: ResumeVersionRead; options?: ResumeExportOptions }) {
  const { t: { resume: copy } } = useI18n()
  const download = useAction()
  function save(event: MouseEvent<HTMLAnchorElement>, format: 'markdown' | 'pdf') {
    event.preventDefault()
    const name = event.currentTarget.download
    download.run(async () => {
      const data = await api.download(resume.id, format, options)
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
        <a className="btn small" href={api.exportUrl(resume.id, 'html', options)} target="_blank" rel="noopener noreferrer">
          <ExternalLink size={14} />{copy.html}
        </a>
        {(['markdown', 'pdf'] as const).map(format => (
          <a key={format} className="btn small" href={api.exportUrl(resume.id, format, options)}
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
  const [view, setView] = useState<'sources' | 'a4' | 'markdown'>('sources')
  const [override, setOverride] = useState<Layout>()
  const [saved, setSaved] = useState(false)
  const payload = readResumePayload(resume.structured_payload)
  const activeView = !payload && view === 'sources' ? 'markdown' : view
  const layout = override ?? { template: payload?.template ?? 'classic', density: payload?.density ?? 'standard' }
  // Untouched legacy versions keep their original, format-only download links.
  const options = override || payload?.template || payload?.density ? layout : undefined

  function updated(version: ResumeVersionRead) {
    onUpdate(version)
    setView('sources')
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
          <div className="stack gap-3">
            <LayoutSwitcher layout={layout} onChange={setOverride} />
            <Exports resume={resume} options={options} />
          </div>
          <div className="segment" role="group" aria-label={copy.view}>
            {payload && <button aria-pressed={activeView === 'sources'} onClick={() => setView('sources')}>{copy.sources}</button>}
            <button aria-pressed={activeView === 'a4'} onClick={() => setView('a4')}>
              <FileText size={15} />{copy.a4}
            </button>
            <button aria-pressed={activeView === 'markdown'} onClick={() => setView('markdown')}>Markdown</button>
          </div>
          {activeView === 'a4' ? <A4Preview id={resume.id} layout={layout} /> :
            activeView === 'sources' && payload ? <ResumeBody payload={payload} /> :
              <pre className="rounded-lg bg-surface p-4">{resume.content_markdown}</pre>}
          <a className="link self-start" href={'#interviews/' + encodeURIComponent(resume.id)}>
            <MessagesSquare size={16} />{copy.practice}
          </a>
        </>}
    </article>
  )
}
