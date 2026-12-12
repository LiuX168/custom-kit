import { useState, type FormEvent } from 'react'
import { ChevronDown, ContactRound, Plus } from 'lucide-react'
import { api } from '../api/client'
import type { CandidateProfileRead } from '../api/types'
import type { useAction, useLoad } from '../hooks'
import { useI18n } from '../i18n'
import { Close, ErrorNotice, LoadState } from './ui'

function replaceRow<T>(rows: T[], index: number, change: Partial<T>) {
  return rows.map((item, i) => i === index ? { ...item, ...change } : item)
}

function ProfileFields({ value, onChange }: {
  value: CandidateProfileRead
  onChange: (next: CandidateProfileRead) => void
}) {
  const { t: { candidateProfile: p, jobs, resume } } = useI18n()
  const { work_experience: work, education } = value
  const change = (fields: Partial<CandidateProfileRead>) => onChange({ ...value, ...fields })
  return (
    <>
      <section className="stack gap-3">
        <h3>{p.basic}</h3>
        <div className="field-row">
          {([
            ['full_name', p.fullName, 120], ['headline', p.headline, 200],
            ['contact_line', p.contact, 300], ['location', p.location, 100],
          ] as const).map(([key, label, limit]) =>
            <label className="field" key={key}>{label}
              <input name={key} maxLength={limit} value={value[key]} onChange={e => change({ [key]: e.target.value })} />
            </label>)}
        </div>
      </section>
      <section className="stack gap-3 border-t pt-4">
        <div className="actions justify-between">
          <h3>{resume.work}</h3>
          <button type="button" className="btn small" onClick={() => change({
            work_experience: [...work, { company: '', role: '', period: '', location: '', summary: '' }],
          })}><Plus size={15} />{p.addWork}</button>
        </div>
        {work.map((row, i) =>
          <fieldset key={i} aria-label={resume.work + ' ' + (i + 1)}
            className="flex items-start gap-2 rounded-xl bg-surface p-3 sm:p-4">
            <div className="field-row flex-1">
              {([
                ['company', jobs.company], ['role', p.role], ['period', p.workPeriod], ['location', p.workLocation],
              ] as const).map(([key, label]) => {
                const required = key === 'company' || key === 'role'
                return <label className="field" key={key}>
                  <span className={required ? "after:content-['_*']" : ''}>{label}</span>
                  <input required={required} pattern={required ? '.*\\S.*' : undefined} value={row[key]}
                    onChange={e => change({ work_experience: replaceRow(work, i, { [key]: e.target.value }) })} />
                </label>
              })}
              <label className="field sm:col-span-2">{p.workSummary}
                <textarea rows={3} value={row.summary}
                  onChange={e => change({ work_experience: replaceRow(work, i, { summary: e.target.value }) })} />
              </label>
            </div>
            <Close label={p.removeWork(i + 1)} onClick={() => change({ work_experience: work.filter((_, j) => j !== i) })} />
          </fieldset>)}
      </section>
      <section className="stack gap-3 border-t pt-4">
        <div className="actions justify-between">
          <h3>{resume.education}</h3>
          <button type="button" className="btn small" onClick={() => change({
            education: [...education, { school: '', degree: '', major: '', period: '', highlights: [] }],
          })}><Plus size={15} />{p.addEducation}</button>
        </div>
        {education.map((row, i) =>
          <fieldset key={i} aria-label={resume.education + ' ' + (i + 1)}
            className="flex items-start gap-2 rounded-xl bg-surface p-3 sm:p-4">
            <div className="field-row flex-1">
              {([
                ['school', p.school], ['degree', p.degree], ['major', p.major], ['period', p.educationPeriod],
              ] as const).map(([key, label]) =>
                <label className="field" key={key}>
                  <span className={key === 'school' ? "after:content-['_*']" : ''}>{label}</span>
                  <input required={key === 'school'} pattern={key === 'school' ? '.*\\S.*' : undefined} value={row[key]}
                    onChange={e => change({ education: replaceRow(education, i, { [key]: e.target.value }) })} />
                </label>)}
              <label className="field sm:col-span-2">{p.highlights}
                <textarea rows={3} value={row.highlights.join('\n')}
                  onChange={e => change({ education: replaceRow(education, i, { highlights: e.target.value.split('\n') }) })} />
              </label>
            </div>
            <Close label={p.removeEducation(i + 1)} onClick={() => change({ education: education.filter((_, j) => j !== i) })} />
          </fieldset>)}
      </section>
    </>
  )
}

export function CandidateProfilePanel({ resource, save }: {
  resource: ReturnType<typeof useLoad<CandidateProfileRead>>
  save: ReturnType<typeof useAction>
}) {
  const { t: { candidateProfile: p, common } } = useI18n()
  const [open, setOpen] = useState(false)
  const [draft, setDraft] = useState<CandidateProfileRead>()
  const [saved, setSaved] = useState(false)
  const profile = draft ?? resource.data

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!profile) return
    save.run(async () => {
      const updated = await api.updateCandidateProfile({
        ...profile,
        education: profile.education.map(row => ({
          ...row, highlights: row.highlights.map(line => line.trim()).filter(Boolean),
        })),
      })
      resource.update(() => updated)
      setDraft(undefined)
      setSaved(true)
    })
  }

  const badge = draft ? <span className="badge warn">{p.unsaved}</span>
    : saved && !save.error && !save.busy && <span role="status" className="badge good">{p.saved}</span>
  return (
    <section className="panel">
      <h2>
        <button type="button" className="actions w-full text-left hover:text-accent"
          aria-expanded={open} aria-controls="candidate-profile" aria-label={p.title} onClick={() => setOpen(!open)}>
          <ContactRound size={18} className="text-muted" />
          <span className="min-w-0 flex-1">{p.title}</span>
          {!open && badge}
          <ChevronDown size={18} className={open ? 'rotate-180' : ''} />
        </button>
      </h2>
      <div id="candidate-profile" hidden={!open}>
        {open && <LoadState resource={resource} />}
        {open && profile &&
          <form className="stack mt-4 border-t pt-4" aria-label={p.title} onSubmit={submit} autoComplete="off">
            <p className="help">{p.hint}</p>
            <fieldset className="stack gap-5" disabled={save.busy}>
              <ProfileFields value={profile} onChange={setDraft} />
            </fieldset>
            <ErrorNotice error={save.error} />
            <div className="actions justify-end border-t pt-4">
              {badge}
              <button className="btn primary" disabled={save.busy}>{save.busy ? common.saving : p.save}</button>
            </div>
          </form>}
      </div>
      {!open && <ErrorNotice error={resource.error ?? save.error} retry={resource.error ? resource.reload : undefined} />}
    </section>
  )
}
