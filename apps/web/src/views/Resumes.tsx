import { useEffect, useRef, useState, type FormEvent } from 'react'
import { CircleGauge, ClipboardCheck, FilePlus2, FileText, Info, Target } from 'lucide-react'
import { allPages, api } from '../api/client'
import type { DiagnosisResult, ResumeVersionRead } from '../api/types'
import { ResumeViewer } from '../components/ResumeViewer'
import { dateTime, Empty, ErrorNotice, Heading, LoadState, ModelOption, PanelTitle, Tags, textField } from '../components/ui'
import { useAction, useLoad } from '../hooks'

function Diagnosis({ result }: { result?: DiagnosisResult }) {
  const panel = useRef<HTMLElement>(null)
  useEffect(() => {
    if (result) panel.current?.scrollIntoView?.({ block: 'nearest' })
  }, [result])
  return (
    <section ref={panel} className="panel stack scroll-mt-20 gap-5 lg:scroll-mt-5" aria-live="polite">
      <PanelTitle title="Role-fit diagnosis" icon={CircleGauge} />
      {!result ?
        <Empty icon={Target} title="Measure your skill coverage">
          Run a diagnosis to compare your approved evidence with the selected job or role category.
        </Empty> :
        <>
          <div className="actions justify-between">
            <div>
              <h3>{result.target_label}</h3>
              <p className="help">{result.used_evidence_ids.length} approved evidence card{result.used_evidence_ids.length !== 1 && 's'}</p>
            </div>
            <span className="badge good px-4 py-2 text-base font-semibold">{result.match_score}% match</span>
          </div>
          {result.skipped_unapproved_count > 0 &&
            <div className="notice border-amber-200 bg-amber-wash text-amber-ink">
              <Info size={16} />
              <span>Skipped {result.skipped_unapproved_count} unapproved evidence card{result.skipped_unapproved_count !== 1 && 's'}.</span>
            </div>}
          <div className="space-y-2">
            <h3>Matched skills</h3>
            {result.matched_skills.length ? <Tags items={result.matched_skills} tone="good" /> : <p className="help">None yet</p>}
          </div>
          <div className="space-y-2">
            <h3>Missing skills</h3>
            {result.missing_skills.length ? <Tags items={result.missing_skills} tone="warn" /> : <p className="help">None reported</p>}
          </div>
          {result.recommendations.length > 0 &&
            <div className="space-y-2 border-t pt-4">
              <h3>Recommendations</h3>
              <ul className="list-disc space-y-1.5 pl-5 text-[.84rem]">
                {result.recommendations.map((item, i) => <li key={i}>{item}</li>)}
              </ul>
            </div>}
        </>}
    </section>
  )
}

function Tailor({ onCreate }: { onCreate: (resume: ResumeVersionRead) => void }) {
  const jobs = useLoad(() => allPages(api.listJDs))
  const [mode, setMode] = useState<'job' | 'category'>('job')
  const [jobId, setJobId] = useState('')
  const [category, setCategory] = useState('')
  const [result, setResult] = useState<DiagnosisResult>()
  const diagnosis = useAction()
  const generate = useAction()
  const job = jobs.data?.find(item => item.id === jobId) ?? jobs.data?.[0]
  const categories = [...new Set(jobs.data?.map(jd => jd.role_category))]
  const target = mode === 'job' ? job?.title : category.trim()
  const busy = diagnosis.busy || generate.busy

  function diagnose() {
    diagnosis.run(async () => {
      const selection = mode === 'job' ? { jd_id: job?.id } : { role_category: category.trim() }
      setResult(await api.diagnose(selection))
    })
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const fields = new FormData(event.currentTarget)
    generate.run(async () => {
      const resume = await api.generateResume({
        ...(mode === 'job' ? { target_jd_id: job?.id } : { role_category: category.trim() }),
        name: textField(fields, 'name') || target || 'Resume',
        candidate_name: textField(fields, 'candidate_name') || 'Candidate',
        contact_line: textField(fields, 'contact_line'),
        use_llm: fields.has('use_llm'),
      })
      onCreate(resume)
    })
  }

  return (
    <div className="grid items-start gap-5 min-[1120px]:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)]">
      <section className="panel stack gap-5">
        <PanelTitle title="Target role" icon={Target} />
        <div className="segment">
          <button aria-pressed={mode === 'job'} disabled={busy} onClick={() => { setMode('job'); setResult(undefined) }}>Job description</button>
          <button aria-pressed={mode === 'category'} disabled={busy} onClick={() => { setMode('category'); setResult(undefined) }}>Role category</button>
        </div>
        <LoadState resource={jobs} />
        {mode === 'job' ?
          <label className="field">Target JD
            <select value={job?.id ?? ''} disabled={busy || !job} onChange={e => {
              setJobId(e.target.value)
              setResult(undefined)
            }}>
              {!job && <option value="">No saved jobs</option>}
              {jobs.data?.map(item =>
                <option key={item.id} value={item.id}>{item.title} · {item.company}</option>)}
            </select>
          </label> :
          <label className="field">Role category
            <input disabled={busy} list="job-categories" value={category} maxLength={64} placeholder="backend"
              onChange={e => { setCategory(e.target.value); setResult(undefined) }} />
            <datalist id="job-categories">
              {categories.map(role => <option key={role} value={role} />)}
            </datalist>
          </label>}
        {mode === 'job' && jobs.data?.length === 0 &&
          <a className="link self-start" href="#jobs/add">Add your first JD</a>}
        <button className="btn self-start" onClick={diagnose} disabled={!target || busy}>
          <ClipboardCheck size={16} />{diagnosis.busy ? 'Analyzing…' : 'Run diagnosis'}
        </button>
        <ErrorNotice error={diagnosis.error} />
        <form className="stack border-t pt-5" onSubmit={submit}>
          <h3>Tailored resume</h3>
          <div className="field-row">
            <label className="field">Version name
              <input name="name" maxLength={200} placeholder={target || 'Resume'} />
            </label>
            <label className="field">Candidate name
              <input name="candidate_name" maxLength={120} placeholder="Candidate" />
            </label>
          </div>
          <label className="field">Contact line
            <input name="contact_line" maxLength={300} placeholder="Email · Location · Portfolio" />
          </label>
          <ModelOption>Share approved facts with the reasoning model</ModelOption>
          <ErrorNotice error={generate.error} />
          <button className="btn primary self-start" disabled={!target || busy}>
            <FilePlus2 size={16} />{generate.busy ? 'Generating…' : 'Generate resume'}
          </button>
        </form>
      </section>
      <Diagnosis result={result} />
    </div>
  )
}

export function Resumes() {
  const versions = useLoad(() => allPages(api.listResumes))
  const [selected, setSelected] = useState('')
  const saved = useRef<HTMLDivElement>(null)
  const current = versions.data?.find(item => item.id === selected) ?? versions.data?.[0]

  function created(resume: ResumeVersionRead) {
    if (versions.data) versions.update(list => [resume, ...list])
    else versions.reload()
    setSelected(resume.id)
    saved.current?.scrollIntoView?.({ block: 'start' })
  }

  return (
    <>
      <Heading title="Resume Studio" description="Check your fit and create a version backed by approved evidence.">
        <a href="#evidence" className="btn">Review evidence</a>
      </Heading>
      <Tailor onCreate={created} />
      <div ref={saved} className="grid scroll-mt-20 items-start gap-5 lg:scroll-mt-5 min-[1120px]:grid-cols-[265px_minmax(0,1fr)]">
        <section className="panel stack xl:p-4">
          <PanelTitle title="Saved resumes" icon={FileText}>
            {versions.data && <span className="badge">{versions.data.length}</span>}
          </PanelTitle>
          <LoadState resource={versions} />
          {versions.data?.length === 0 && <p className="help">Your saved versions will appear here.</p>}
          <div className="flex max-h-72 flex-col gap-1.5 overflow-auto p-1 xl:max-h-[600px]">
            {versions.data?.map(item => (
              <button key={item.id} onClick={() => setSelected(item.id)} aria-pressed={item.id === current?.id}
                className="rounded-lg p-3 text-left hover:bg-surface aria-pressed:bg-wash aria-pressed:text-accent">
                <span className="block text-[.84rem] font-semibold">{item.name}</span>
                <span className="mt-1 block text-xs text-muted">{dateTime(item.created_at)}</span>
              </button>
            ))}
          </div>
        </section>
        {current && <ResumeViewer key={current.id} resume={current} />}
      </div>
    </>
  )
}
