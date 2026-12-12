import { useRef, useState, type FormEvent } from 'react'
import { BarChart3, BriefcaseBusiness, Plus, ScanText } from 'lucide-react'
import { allPages, api } from '../api/client'
import type { JDParseResult, JDRead, RoleProfileResponse } from '../api/types'
import {
  Close, dateTime, DeleteButton, Empty, ErrorNotice, Heading, LoadState, PanelTitle, splitList, Tags, textField,
} from '../components/ui'
import { useAction, useLoad } from '../hooks'
import { useI18n } from '../i18n'

function AddJob({ categories, onSave }: { categories: string[]; onSave: (jd: JDRead) => void }) {
  const { t: { common, jobs: copy } } = useI18n()
  const action = useAction()
  const roles = [...new Set([...categories, 'sdet', 'backend', 'frontend', 'fullstack', 'ai_engineer'])]
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const fields = new FormData(event.currentTarget)
    action.run(async () => {
      const jd = await api.createJD({
        title: textField(fields, 'title'),
        company: textField(fields, 'company') || undefined,
        role_category: common.roleKey(textField(fields, 'role_category'), roles) || undefined,
        raw_content: textField(fields, 'raw_content'),
        source_type: 'manual_paste',
        tags: splitList(textField(fields, 'tags')),
      })
      onSave(jd)
      if (window.location.hash === '#jobs/add') window.location.hash = 'jobs'
    })
  }

  return (
    <form className="panel stack" onSubmit={submit} autoComplete="off">
      <PanelTitle title={copy.add}>
        <Close onClick={() => { window.location.hash = 'jobs' }} />
      </PanelTitle>
      <div className="field-row">
        <label className="field">{copy.title}
          <input name="title" required maxLength={200} placeholder={copy.titleHint} />
        </label>
        <label className="field">{copy.company}
          <input name="company" maxLength={200} placeholder={copy.companyHint} />
        </label>
        <label className="field">{common.roleCategory}
          <input name="role_category" list="roles" required maxLength={64} defaultValue={common.role('sdet', roles)} />
          <datalist id="roles">
            {roles.map(role => <option key={role} value={common.role(role, roles)} label={role} />)}
          </datalist>
        </label>
        <label className="field">{copy.tags}
          <input name="tags" placeholder={copy.tagHint} />
        </label>
      </div>
      <label className="field">{common.jobDescription}
        <textarea name="raw_content" required minLength={10} rows={6} spellCheck={false}
          placeholder={copy.paste} />
      </label>
      <ErrorNotice error={action.error} />
      <button className="btn primary self-end" disabled={action.busy}>{action.busy ? common.saving : copy.save}</button>
    </form>
  )
}

function Matrix({ profile }: { profile: RoleProfileResponse }) {
  const { t: { jobs: copy } } = useI18n()
  if (!profile.top_skills.length) return (
    <Empty icon={BarChart3} title={copy.noSkills}>
      {copy.matrixHint}
    </Empty>
  )
  return (
    <div className="stack">
      <p className="help">
        {copy.frequency(profile.total_jds, profile.role_category)}
      </p>
      {profile.top_skills.map(({ skill, count, weight }) => {
        const percent = Math.round(weight * 1000) / 10
        return (
          <div key={skill}>
            <div className="mb-2 flex items-center justify-between gap-2 text-[.825rem]">
              <strong>{skill}</strong>
              <span className="flex shrink-0 items-center gap-3 tabular-nums">
                <span className="text-xs text-muted">{count} / {profile.total_jds}</span>
                <strong className="w-12 text-right">{percent}%</strong>
              </span>
            </div>
            <div role="meter" aria-label={skill} aria-valuemin={0} aria-valuemax={100}
              aria-valuenow={percent} className="h-2 overflow-hidden rounded-full bg-[#e8eeef]">
              <div className="h-full rounded-full bg-[#14937f]" style={{ width: percent + '%' }} />
            </div>
          </div>
        )
      })}
      {Object.keys(profile.tags_distribution).length > 0 &&
        <div className="space-y-2.5 border-t pt-4">
          <h3>{copy.tags}</h3>
          <Tags items={Object.entries(profile.tags_distribution).map(([name, n]) => `${name} · ${n}`)} />
        </div>}
    </div>
  )
}

function JobCard({ job, useLLM, onChange, onDelete }: {
  job: JDRead
  useLLM: boolean
  onChange: (job: JDRead) => void
  onDelete: () => void
}) {
  const { locale, t: { common, jobs: copy } } = useI18n()
  const separator = locale === 'zh' ? '、' : ', '
  const [result, setResult] = useState<JDParseResult>()
  const action = useAction()
  function parse() {
    action.run(async () => {
      const response = await api.parseJD(job.id, { use_llm: useLLM })
      setResult(response)
      onChange(response.jd)
    })
  }
  return (
    <article className="stack gap-3 border-t pt-5">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h3>{job.title}</h3>
          <p className="help mt-1">{common.company(job.company)} · {dateTime(job.created_at, locale)}</p>
        </div>
        <span className="badge">{common.role(job.role_category)}</span>
      </div>
      <Tags items={job.parsed_skills} tone="good" />
      {!job.parsed_skills.length && <Tags items={job.tags} />}
      {result && <div className="stack gap-2 rounded-lg bg-surface p-3.5 text-[.83rem]">
        <span className="eyebrow">{result.used_llm ? copy.modelAnalysis : copy.localAnalysis}</span>
        {result.parsed.summary && <p>{result.parsed.summary}</p>}
        {!result.parsed.skills.length && <p>{copy.unrecognized}</p>}
        {result.parsed.must_have_skills.length > 0 && <p><strong>{copy.required}</strong> · {result.parsed.must_have_skills.join(separator)}</p>}
        {result.parsed.nice_to_have_skills.length > 0 && <p><strong>{copy.preferred}</strong> · {result.parsed.nice_to_have_skills.join(separator)}</p>}
        {result.parsed.responsibilities.length > 0 &&
          <details><summary>{copy.responsibilities}</summary>
            <ul className="list-disc space-y-1 pl-5">
              {result.parsed.responsibilities.map((item, i) => <li key={i}>{item}</li>)}
            </ul>
          </details>}
      </div>}
      <details className="text-[.83rem] text-muted">
        <summary>{copy.original}</summary>
        <p className="summary max-h-64 overflow-auto">{job.raw_content}</p>
      </details>
      <ErrorNotice error={action.error} />
      <div className="actions justify-between">
        <button className="btn small" disabled={action.busy} onClick={parse}><ScanText size={15} />{copy.parse}</button>
        <DeleteButton name={job.title} disabled={action.busy}
          onDelete={() => action.run(async () => { await api.deleteJD(job.id); onDelete() })} />
      </div>
    </article>
  )
}

export function Jobs({ showForm }: { showForm: boolean }) {
  const { t: { nav, common, jobs: copy } } = useI18n()
  const matrix = useRef<HTMLElement>(null)
  const [category, setCategory] = useState('')
  const [useLLM, setUseLLM] = useState(false)
  const jobs = useLoad(() => allPages(api.listJDs))
  const profile = useLoad(() => api.profile(category || undefined), category)
  const categories = [...new Set(jobs.data?.map(job => job.role_category))].sort()
  const visible = jobs.data?.filter(job => !category || job.role_category === category)

  function add(job: JDRead) {
    if (jobs.data) jobs.update(list => [job, ...list])
    else jobs.reload()
    if (category && category !== job.role_category) setCategory('')
    else profile.reload()
  }

  function remove(job: JDRead) {
    jobs.update(list => list.filter(item => item.id !== job.id))
    if (category && visible?.length === 1) setCategory('')
    else profile.reload()
  }

  return (
    <>
      <Heading title={nav.jobs} description={copy.description}>
        {!showForm && <a className="btn primary" href="#jobs/add"><Plus size={17} />{common.addJD}</a>}
      </Heading>
      {showForm && <AddJob categories={categories} onSave={add} />}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <label className="flex max-w-full items-center gap-3 font-medium">
          <span className="shrink-0">{common.roleCategory}</span>
          <select aria-label={copy.filter} value={category} onChange={e => setCategory(e.target.value)}>
            <option value="">{common.allCategories}</option>
            {categories.map(role => <option key={role} value={role}>{common.role(role, categories)}</option>)}
          </select>
        </label>
        <label className="check">
          <input type="checkbox" checked={useLLM} onChange={e => setUseLLM(e.target.checked)} />
          {copy.llm}
        </label>
      </div>
      <div className="grid items-start gap-5 min-[1120px]:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
        <section className="panel stack gap-5">
          <PanelTitle title={copy.saved} icon={BriefcaseBusiness}>
            <div className="actions">
              {visible && <span className="badge">{visible.length}</span>}
              <button className="link min-[1120px]:hidden" onClick={() => {
                matrix.current?.focus({ preventScroll: true })
                matrix.current?.scrollIntoView?.({ block: 'start' })
              }}>{copy.viewMatrix}</button>
            </div>
          </PanelTitle>
          <LoadState resource={jobs} />
          {visible?.length === 0 && <Empty icon={BriefcaseBusiness} title={copy.empty}>
            {copy.emptyHint}
          </Empty>}
          {visible?.map(job => <JobCard key={job.id} job={job} useLLM={useLLM}
            onChange={next => {
              jobs.update(list => list.map(item => item.id === next.id ? next : item))
              profile.reload()
            }} onDelete={() => remove(job)} />)}
        </section>
        <section ref={matrix} tabIndex={-1} className="panel stack scroll-mt-20 lg:scroll-mt-5">
          <PanelTitle title={copy.matrix} icon={BarChart3} />
          <LoadState resource={profile} />
          {profile.data && <Matrix profile={profile.data} />}
        </section>
      </div>
    </>
  )
}
