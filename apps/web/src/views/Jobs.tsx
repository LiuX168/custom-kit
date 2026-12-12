import { useRef, useState, type FormEvent } from 'react'
import { Banknote, BarChart3, BriefcaseBusiness, Layers, MapPin, Plus, ScanText } from 'lucide-react'
import { allPages, api } from '../api/client'
import type { CloudModelSettings, JDParseRequest, JDParseResult, JDRead, RoleProfileResponse } from '../api/types'
import {
  Close, CloudModelControls, dateTime, DeleteButton, Empty, ErrorNotice, Heading, LoadState,
  modelOverrides, PanelTitle, splitList, Tags, textField,
} from '../components/ui'
import { useAction, useLoad } from '../hooks'
import { readLocale, useI18n } from '../i18n'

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
        location: textField(fields, 'location') || undefined,
        salary_range: textField(fields, 'salary_range') || undefined,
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
        <label className="field">{copy.location}
          <input name="location" maxLength={100} placeholder={copy.locationHint} />
        </label>
        <label className="field">{copy.salary}
          <input name="salary_range" maxLength={100} placeholder={copy.salaryHint} />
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

function WeightMeter({ label, count, total, weight, skills }: {
  label: string
  count: number
  total: number
  weight: number
  skills?: string[]
}) {
  const percent = Math.round(weight * 1000) / 10
  return (
    <div className="stack gap-2">
      <div className="flex items-center justify-between gap-2 text-[.825rem]">
        <strong>{label}</strong>
        <span className="flex shrink-0 items-center gap-3 tabular-nums">
          <span className="text-xs text-muted">{count} / {total}</span>
          <strong className="w-12 text-right">{percent}%</strong>
        </span>
      </div>
      <div role="meter" aria-label={label} aria-valuemin={0} aria-valuemax={100}
        aria-valuenow={percent} className="h-2 overflow-hidden rounded-full bg-[#e8eeef]">
        <div className={`h-full rounded-full ${skills ? 'bg-accent' : 'bg-[#14937f]'}`}
          style={{ width: percent + '%' }} />
      </div>
      {skills && <Tags items={skills} />}
    </div>
  )
}

function Matrix({ profile }: { profile: RoleProfileResponse }) {
  const { t: { jobs: copy } } = useI18n()
  const cities = Object.entries(profile.location_distribution).sort((a, b) => b[1] - a[1])
  const meters = profile.top_skills.map(({ skill, count, weight }) =>
    <WeightMeter key={skill} label={skill} count={count} weight={weight} total={profile.total_jds} />)
  const preview = 10
  return (
    <>
      <section className="stack" aria-label={copy.capabilities}>
        <PanelTitle title={copy.capabilities} icon={Layers} />
        {profile.total_jds > 0 && <p className="help">{copy.frequency(profile.total_jds)}</p>}
        {!profile.capabilities.length && <p className="help">{copy.noCapabilities}</p>}
        {profile.capabilities.map(({ key, label, count, weight, matched_skills }) =>
          <WeightMeter key={key} label={label} count={count} weight={weight}
            total={profile.total_jds} skills={matched_skills} />)}
      </section>
      <section className="stack border-t pt-5" aria-label={copy.matrix}>
        <PanelTitle title={copy.matrix} icon={BarChart3} />
        {!meters.length && <Empty icon={BarChart3} title={copy.noSkills}>{copy.matrixHint}</Empty>}
        {meters.slice(0, preview)}
        {meters.length > preview && <details>
          <summary className="text-[.825rem] text-accent">{copy.moreSkills(meters.length - preview)}</summary>
          <div className="stack">{meters.slice(preview)}</div>
        </details>}
      </section>
      {cities.length > 0 && <section className="stack gap-3 border-t pt-5" aria-label={copy.cities}>
        <PanelTitle title={copy.cities} icon={MapPin} />
        <Tags items={cities.map(([name, n]) => `${name} · ${n}`)} />
      </section>}
      {profile.salary_samples.length > 0 && <section className="stack gap-3 border-t pt-5" aria-label={copy.salaries}>
        <PanelTitle title={copy.salaries} icon={Banknote} />
        <Tags items={profile.salary_samples} tone="warn" />
      </section>}
    </>
  )
}

function JobCard({ job, parseOptions, disabled, onChange, onDelete }: {
  job: JDRead
  parseOptions?: JDParseRequest
  disabled: boolean
  onChange: (job: JDRead) => void
  onDelete: () => void
}) {
  const { locale, t: { common, jobs: copy } } = useI18n()
  const separator = locale === 'zh' ? '、' : ', '
  const [result, setResult] = useState<JDParseResult>()
  const action = useAction()
  function parse() {
    if (!parseOptions) return
    action.run(async () => {
      const response = await api.parseJD(job.id, parseOptions)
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
        <div className="flex flex-wrap gap-1.5">
          <span className="badge">{common.role(job.role_category)}</span>
          {job.location && <span className="badge" title={copy.location}><MapPin size={13} />{job.location}</span>}
          {job.salary_range && <span className="badge warn" title={copy.salary}><Banknote size={13} />{job.salary_range}</span>}
        </div>
      </div>
      <Tags items={job.parsed_skills} tone="good" />
      {!job.parsed_skills.length && <Tags items={job.tags.filter(tag =>
        ![job.role_category, job.location, job.salary_range].includes(tag.trim()))} />}
      {result?.jd === job && <div className="stack gap-2 rounded-lg bg-surface p-3.5 text-[.83rem]">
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
        <button className="btn small" disabled={disabled || action.busy || !parseOptions} onClick={parse}>
          <ScanText size={15} />{copy.parse}
        </button>
        <DeleteButton name={job.title} disabled={disabled || action.busy}
          onDelete={() => action.run(async () => { await api.deleteJD(job.id); onDelete() })} />
      </div>
    </article>
  )
}

export function Jobs({ showForm }: { showForm: boolean }) {
  const { locale, t: { nav, common, jobs: copy } } = useI18n()
  const matrix = useRef<HTMLElement>(null)
  const [category, setCategory] = useState('')
  const [location, setLocation] = useState('')
  const [useLLM, setUseLLM] = useState(false)
  const [model, setModel] = useState<CloudModelSettings>({})
  const [processed, setProcessed] = useState<number>()
  const batch = useAction()
  const jobs = useLoad(() => allPages(api.listJDs))
  const profile = useLoad(() => api.profile(category || undefined, location || undefined, locale),
    JSON.stringify([category, location, locale]))
  const categories = [...new Set(jobs.data?.map(job => job.role_category))].sort()
  const locations = [...new Set(jobs.data?.flatMap(job => job.location ? [job.location] : []))].sort()
  const visible = jobs.data?.filter(job =>
    (!category || job.role_category === category) && (!location || job.location === location))
  // The parse buttons are outside a form, so also enforce the custom input's required value here.
  const parseOptions = useLLM && model.llm_model != null && !model.llm_model.trim()
    ? undefined
    : { use_llm: useLLM, ...(useLLM && modelOverrides(model)) }

  function analyze() {
    if (!parseOptions) return
    batch.run(async () => {
      setProcessed(undefined)
      const result = await api.batchParseJDs({
        role_category: category || undefined, location: location || undefined,
        ...parseOptions, lang: locale,
      })
      setProcessed(result.processed_count)
      jobs.reload()
      if (profile.busy || profile.error || locale !== readLocale()) profile.reload()
      else profile.update(() => result.profile)
    })
  }

  function add(job: JDRead) {
    setProcessed(undefined)
    if (jobs.data) jobs.update(list => [job, ...list])
    else jobs.reload()
    if (category && category !== job.role_category) setCategory('')
    if (location && location !== job.location) setLocation('')
    profile.reload()
  }

  function remove(job: JDRead) {
    setProcessed(undefined)
    jobs.update(list => list.filter(item => item.id !== job.id))
    if (visible?.length === 1) {
      setCategory('')
      setLocation('')
    }
    profile.reload()
  }

  return (
    <>
      <Heading title={nav.jobs} description={copy.description}>
        {!showForm && <a className="btn primary" href="#jobs/add"><Plus size={17} />{common.addJD}</a>}
      </Heading>
      {showForm && <AddJob categories={categories} onSave={add} />}
      <fieldset className="flex flex-wrap items-center justify-between gap-3" disabled={batch.busy}>
        <div className="actions min-w-0">
          <label className="flex max-w-full items-center gap-2 font-medium">
            <span className="shrink-0">{common.roleCategory}</span>
            <select aria-label={copy.filter} value={category} onChange={e => {
              setCategory(e.target.value)
              setProcessed(undefined)
            }}>
              <option value="">{common.allCategories}</option>
              {categories.map(role => <option key={role} value={role}>{common.role(role, categories)}</option>)}
            </select>
          </label>
          <label className="flex max-w-full items-center gap-2 font-medium">
            <span className="shrink-0">{copy.filterCity}</span>
            <select aria-label={copy.filterCity} value={location} onChange={e => {
              setLocation(e.target.value)
              setProcessed(undefined)
            }}>
              <option value="">{copy.allCities}</option>
              {locations.map(city => <option key={city} value={city}>{city}</option>)}
            </select>
          </label>
        </div>
        <div className="actions">
          <label className="check">
            <input type="checkbox" checked={useLLM} onChange={e => setUseLLM(e.target.checked)} />
            {copy.llm}
          </label>
          <button className="btn primary" disabled={!visible?.length || jobs.busy || !parseOptions} onClick={analyze}>
            <ScanText size={16} />{batch.busy ? copy.analyzing : copy.batch}
          </button>
        </div>
        {useLLM && <div className="ml-auto w-full max-w-4xl empty:hidden">
          <CloudModelControls value={model} onChange={patch => setModel({ ...model, ...patch })} />
        </div>}
      </fieldset>
      <ErrorNotice error={batch.error} />
      {processed !== undefined && <p className="notice good" role="status">{copy.analyzed(processed)}</p>}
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
          {visible?.length === 0 &&
            <Empty icon={BriefcaseBusiness} title={category || location ? copy.noMatches : copy.empty}>
              {category || location ? copy.changeFilters : copy.emptyHint}
            </Empty>}
          {visible?.map(job => <JobCard key={job.id} job={job} parseOptions={parseOptions} disabled={batch.busy}
            onChange={next => {
              setProcessed(undefined)
              jobs.update(list => list.map(item => item.id === next.id ? next : item))
              profile.reload()
            }} onDelete={() => remove(job)} />)}
        </section>
        <section ref={matrix} tabIndex={-1} className="panel stack scroll-mt-20 lg:scroll-mt-5">
          <LoadState resource={profile} />
          {profile.data && <Matrix profile={profile.data} />}
        </section>
      </div>
    </>
  )
}
