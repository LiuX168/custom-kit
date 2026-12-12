import { useEffect, useRef, useState, type FormEvent } from 'react'
import { CircleGauge, ClipboardCheck, FilePlus2, FileText, Info, Target } from 'lucide-react'
import { allPages, api } from '../api/client'
import type { CandidateProfileRead, DiagnosisRequest, DiagnosisResult, ResumeVersionRead } from '../api/types'
import { CandidateProfilePanel } from '../components/CandidateProfilePanel'
import { ResumeExemplarsPanel } from '../components/ResumeExemplarsPanel'
import { ResumeViewer } from '../components/ResumeViewer'
import { dateTime, Empty, ErrorNotice, Heading, LoadState, ModelOption, PanelTitle, providerField, Tags, textField } from '../components/ui'
import { useAction, useLoad } from '../hooks'
import { useI18n } from '../i18n'

function Diagnosis({ result }: { result?: DiagnosisResult }) {
  const { t: { common, resume: copy } } = useI18n()
  const panel = useRef<HTMLElement>(null)
  useEffect(() => {
    if (result) panel.current?.scrollIntoView?.({ block: 'nearest' })
  }, [result])
  return (
    <section ref={panel} className="panel stack scroll-mt-20 gap-5 lg:scroll-mt-5" aria-live="polite">
      <PanelTitle title={copy.diagnosis} icon={CircleGauge} />
      {!result ?
        <Empty icon={Target} title={copy.measure}>
          {copy.measureHint}
        </Empty> :
        <>
          <div className="actions justify-between">
            <div>
              <h3>{common.role(result.target_label)}</h3>
              <p className="help">{copy.approved(result.used_evidence_ids.length)}</p>
            </div>
            <span className="badge good px-4 py-2 text-base font-semibold">{common.match(result.match_score)}</span>
          </div>
          {result.skipped_unapproved_count > 0 &&
            <div className="notice border-amber-200 bg-amber-wash text-amber-ink">
              <Info size={16} />
              <span>{copy.skipped(result.skipped_unapproved_count)}</span>
            </div>}
          <div className="space-y-2">
            <h3>{copy.matched}</h3>
            {result.matched_skills.length ? <Tags items={result.matched_skills} tone="good" /> : <p className="help">{copy.noMatches}</p>}
          </div>
          <div className="space-y-2">
            <h3>{copy.missing}</h3>
            {result.missing_skills.length ? <Tags items={result.missing_skills} tone="warn" /> : <p className="help">{copy.noGaps}</p>}
          </div>
          {result.recommendations.length > 0 &&
            <div className="space-y-2 border-t pt-4">
              <h3>{copy.recommendations}</h3>
              <ul className="list-disc space-y-1.5 pl-5 text-[.84rem]">
                {result.recommendations.map((item, i) => <li key={i}>{item}</li>)}
              </ul>
            </div>}
        </>}
    </section>
  )
}

function Tailor({ profile, savingProfile, onCreate }: {
  profile?: CandidateProfileRead
  savingProfile: boolean
  onCreate: (resume: ResumeVersionRead) => void
}) {
  const { locale, t: { common, resume: copy } } = useI18n()
  const jobs = useLoad(() => allPages(api.listJDs))
  const [mode, setMode] = useState<'job' | 'category'>('job')
  const [jobId, setJobId] = useState('')
  const [category, setCategory] = useState('')
  const [selection, setSelection] = useState<DiagnosisRequest>()
  const diagnosis = useLoad(
    () => selection ? api.diagnose({ ...selection, lang: locale }) : Promise.resolve(undefined),
    JSON.stringify([selection, locale]),
  )
  const generate = useAction()
  const job = jobs.data?.find(item => item.id === jobId) ?? jobs.data?.[0]
  const categories = [...new Set(jobs.data?.map(jd => jd.role_category))]
  const role = common.roleKey(category.trim(), categories)
  const target = mode === 'job' ? job?.title : common.role(role)
  const busy = diagnosis.busy || generate.busy

  function diagnose() {
    if (selection) diagnosis.reload()
    else setSelection(mode === 'job' ? { jd_id: job?.id } : { role_category: role })
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const fields = new FormData(event.currentTarget)
    generate.run(async () => {
      const template = textField(fields, 'template')
      const density = textField(fields, 'density')
      const useLLM = fields.has('use_llm')
      const llmProvider = providerField(fields)
      const name = textField(fields, 'candidate_name')
      const contact = textField(fields, 'contact_line')
      const resume = await api.generateResume({
        ...(mode === 'job' ? { target_jd_id: job?.id } : { role_category: role }),
        name: textField(fields, 'name') || target || copy.name,
        // Only omitted overrides inherit saved values, including while the profile is loading.
        ...(name || profile?.full_name === '' ? { candidate_name: name || copy.candidate } : {}),
        ...(contact || profile?.contact_line === '' ? { contact_line: contact } : {}),
        ...(template === 'latex' || template === 'modern' ? { template } : {}),
        ...(density === 'compact' ? { density } : {}),
        use_llm: useLLM,
        ...(llmProvider ? { llm_provider: llmProvider } : {}),
        ...(useLLM && { review_pass: fields.has('review_pass'), include_exemplars: fields.has('include_exemplars') }),
      })
      onCreate(resume)
    })
  }

  return (
    <div className="grid items-start gap-5 min-[1120px]:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)]">
      <section className="panel stack gap-5">
        <PanelTitle title={copy.target} icon={Target} />
        <div className="segment">
          <button aria-pressed={mode === 'job'} disabled={busy} onClick={() => { setMode('job'); setSelection(undefined) }}>{common.jobDescription}</button>
          <button aria-pressed={mode === 'category'} disabled={busy} onClick={() => { setMode('category'); setSelection(undefined) }}>{common.roleCategory}</button>
        </div>
        <LoadState resource={jobs} />
        {mode === 'job' ?
          <label className="field">{copy.targetJD}
            <select value={job?.id ?? ''} disabled={busy || !job} onChange={e => {
              setJobId(e.target.value)
              setSelection(undefined)
            }}>
              {!job && <option value="">{copy.noJobs}</option>}
              {jobs.data?.map(item =>
                <option key={item.id} value={item.id}>{item.title} · {common.company(item.company)}</option>)}
            </select>
          </label> :
          <label className="field">{common.roleCategory}
            <input disabled={busy} list="job-categories" value={category} maxLength={64} placeholder={copy.example}
              onChange={e => { setCategory(e.target.value); setSelection(undefined) }} />
            <datalist id="job-categories">
              {categories.map(key => <option key={key} value={common.role(key, categories)} label={key} />)}
            </datalist>
          </label>}
        {mode === 'job' && jobs.data?.length === 0 &&
          <a className="link self-start" href="#jobs/add">{copy.firstJD}</a>}
        <button className="btn self-start" onClick={diagnose} disabled={!target || busy}>
          <ClipboardCheck size={16} />{diagnosis.busy && selection ? copy.analyzing : copy.diagnose}
        </button>
        <ErrorNotice error={diagnosis.error} />
        <form className="stack border-t pt-5" aria-label={copy.tailored} onSubmit={submit}>
          <h3>{copy.tailored}</h3>
          <div className="field-row">
            <label className="field">{copy.version}
              <input name="name" maxLength={200} placeholder={target || copy.name} />
            </label>
            <label className="field">{copy.candidateName}
              <input name="candidate_name" maxLength={120} placeholder={profile?.full_name || copy.candidate} />
            </label>
          </div>
          <label className="field">{copy.contact}
            <input name="contact_line" maxLength={300} placeholder={profile?.contact_line || copy.contactHint} />
          </label>
          {(profile?.full_name || profile?.contact_line) && <p className="help">{copy.profileHint}</p>}
          <div className="field-row">
            <label className="field">{copy.template}
              <select name="template" defaultValue="classic">
                {Object.entries(copy.templates).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
              </select>
            </label>
            <label className="field">{copy.density}
              <select name="density" defaultValue="standard">
                <option value="standard">{copy.standard}</option>
                <option value="compact">{copy.compactPage}</option>
              </select>
            </label>
          </div>
          <ModelOption options={<>
            <label className="check">
              <input type="checkbox" name="include_exemplars" defaultChecked />{copy.exemplars}
            </label>
            <label className="check">
              <input type="checkbox" name="review_pass" />{copy.reviewPass}
            </label>
          </>}>{copy.llm}</ModelOption>
          <ErrorNotice error={generate.error} />
          <button className="btn primary self-start" disabled={!target || busy || savingProfile}>
            <FilePlus2 size={16} />{generate.busy ? common.generating : copy.generate}
          </button>
        </form>
      </section>
      <Diagnosis result={diagnosis.data} />
    </div>
  )
}

export function Resumes() {
  const { locale, t: { nav, resume: copy } } = useI18n()
  const versions = useLoad(() => allPages(api.listResumes))
  const profile = useLoad(api.getCandidateProfile)
  const saveProfile = useAction()
  const [selected, setSelected] = useState('')
  const saved = useRef<HTMLDivElement>(null)
  const current = versions.data?.find(item => item.id === selected) ?? versions.data?.[0]

  function created(resume: ResumeVersionRead) {
    if (versions.data) versions.update(list => [resume, ...list])
    else versions.reload()
    setSelected(resume.id)
    saved.current?.scrollIntoView?.({ block: 'start' })
  }

  function updated(resume: ResumeVersionRead) {
    versions.update(list => list.map(item => item.id === resume.id ? resume : item))
  }

  return (
    <>
      <Heading title={nav.resumes} description={copy.description}>
        <a href="#evidence" className="btn">{copy.review}</a>
      </Heading>
      <CandidateProfilePanel resource={profile} save={saveProfile} />
      <ResumeExemplarsPanel />
      <Tailor profile={profile.data} savingProfile={saveProfile.busy} onCreate={created} />
      <div ref={saved} className="grid scroll-mt-20 items-start gap-5 lg:scroll-mt-5 min-[1120px]:grid-cols-[265px_minmax(0,1fr)]">
        <section className="panel stack xl:p-4">
          <PanelTitle title={copy.saved} icon={FileText}>
            {versions.data && <span className="badge">{versions.data.length}</span>}
          </PanelTitle>
          <LoadState resource={versions} />
          {versions.data?.length === 0 && <p className="help">{copy.empty}</p>}
          <div className="flex max-h-72 flex-col gap-1.5 overflow-auto p-1 xl:max-h-[600px]">
            {versions.data?.map(item => (
              <button key={item.id} onClick={() => setSelected(item.id)} aria-pressed={item.id === current?.id}
                className="rounded-lg p-3 text-left hover:bg-surface aria-pressed:bg-wash aria-pressed:text-accent">
                <span className="block text-[.84rem] font-semibold">{item.name}</span>
                <span className="mt-1 block text-xs text-muted">{dateTime(item.created_at, locale)}</span>
              </button>
            ))}
          </div>
        </section>
        {current && <ResumeViewer key={current.id} resume={current} onUpdate={updated} />}
      </div>
    </>
  )
}
