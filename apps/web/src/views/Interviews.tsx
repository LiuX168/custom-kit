import { useState, type FormEvent } from 'react'
import { ArrowRight, Check, MessageCircleQuestion, MessagesSquare } from 'lucide-react'
import { allPages, api } from '../api/client'
import type { InterviewQuestionRead, ResumeVersionRead } from '../api/types'
import { ExtraFields, pairs } from '../components/EvidenceForm'
import { InterviewPractice } from '../components/InterviewPractice'
import { dateTime, Empty, ErrorNotice, Heading, LoadState, ModelOption, PanelTitle, textField } from '../components/ui'
import { useAction, useLoad } from '../hooks'

function categoryName(key: string) {
  const names: Record<string, string> = {
    project_deep_dive: 'Project deep dive',
    architecture_tradeoff: 'Architecture trade-offs',
    jd_gap: 'JD gaps',
    reliability_testing: 'Reliability & testing',
  }
  return names[key] ?? key.replaceAll('_', ' ')
}

function Question({ item, onSave }: {
  item: InterviewQuestionRead
  onSave: (updated: InterviewQuestionRead) => void
}) {
  const [outline, setOutline] = useState(item.answer_outline)
  const [saved, setSaved] = useState<'outline' | 'retrospective' | 'pending'>()
  const [revision, setRevision] = useState(0)
  const action = useAction()
  const editing = outline !== item.answer_outline

  function save() {
    action.run(async () => {
      const updated = await api.updateQuestion(item.id, { answer_outline: outline })
      onSave(updated)
      setOutline(updated.answer_outline)
      setSaved('outline')
    })
  }

  function append(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const fields = new FormData(event.currentTarget)
    action.run(async () => {
      const notes = textField(fields, 'notes')
      if (!notes) throw new Error('Enter retrospective notes.')
      const result = await api.saveRetrospective(item.id, {
        notes, captured_metrics: pairs(fields), save_to_evidence: fields.has('save_to_evidence'),
      })
      onSave(result.question)
      setOutline(result.question.answer_outline)
      setSaved(result.created_evidence ? 'pending' : 'retrospective')
      setRevision(revision + 1)
    })
  }

  return (
    <article className="panel stack gap-5">
      <h3 className="text-base">{item.question}</h3>
      <InterviewPractice item={item} />
      <details>
        <summary className="text-[.845rem] text-accent">Answer outline & retrospective notes</summary>
        <div className="stack gap-3">
          <label className="field">Outline and notes
            <textarea rows={5} disabled={action.busy} value={outline}
              onChange={e => { setOutline(e.target.value); setSaved(undefined) }} />
          </label>
          <div className="actions justify-end">
            {saved === 'outline' && <span role="status" className="badge good"><Check size={13} />Saved</span>}
            <button className="btn small" onClick={save} disabled={action.busy || !editing}>
              Save notes
            </button>
          </div>
          <form className="stack gap-3 border-t pt-4" autoComplete="off" onSubmit={append} onChange={() => setSaved(undefined)}>
            <fieldset key={revision} className="stack gap-3" disabled={action.busy}>
              <label className="field">Retrospective notes
                <textarea name="notes" rows={2} required maxLength={5000} spellCheck={false}
                  placeholder="What did you learn or measure?" />
              </label>
              <ExtraFields />
              <label className="check">
                <input type="checkbox" name="save_to_evidence" />
                Save to Evidence Vault for review
              </label>
            </fieldset>
            <p className="help">{editing ? 'Save your outline edits before adding a retrospective.' :
              'Redacted notes and metrics will be appended to the outline. New cards require approval.'}</p>
            <button className="btn small primary self-start" disabled={editing || action.busy}>Save retrospective</button>
          </form>
          {(saved === 'retrospective' || saved === 'pending') && <div className="actions" role="status">
            <span className="badge good"><Check size={13} />Retrospective saved</span>
            {saved === 'pending' &&
              <a className="link" href="#evidence/pending_review">Review pending card <ArrowRight size={14} /></a>}
          </div>}
          <ErrorNotice error={action.error} />
        </div>
      </details>
    </article>
  )
}

function Practice({ resume }: { resume: ResumeVersionRead }) {
  const questions = useLoad(() => allPages(page => api.listQuestions({ ...page, resume_version_id: resume.id })), resume.id)
  const [category, setCategory] = useState('')
  const [generated, setGenerated] = useState<number>()
  const action = useAction()
  const groups = new Map<string, InterviewQuestionRead[]>()
  for (const item of questions.data ?? []) {
    if (!groups.has(item.category)) groups.set(item.category, [])
    groups.get(item.category)!.push(item)
  }

  function generate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const fields = new FormData(event.currentTarget)
    action.run(async () => {
      setGenerated(undefined)
      const batch = await api.generateQuestions({
        resume_version_id: resume.id,
        use_llm: fields.has('use_llm'),
        count: Number(fields.get('count')),
      })
      if (questions.data) questions.update(list => [...batch, ...list])
      else questions.reload()
      setCategory('')
      setGenerated(batch.length)
    })
  }

  return (
    <>
      <form onSubmit={generate} className="panel stack">
        <PanelTitle title="Practice set" icon={MessagesSquare} />
        <div className="flex flex-wrap items-end gap-4">
          <label className="field max-w-full">Question count
            <input type="number" name="count" required min={1} max={15} defaultValue={5} />
          </label>
          <button className="btn primary" disabled={action.busy || questions.busy}>
            {action.busy ? 'Generating…' : 'Generate questions'}
          </button>
        </div>
        <ModelOption>Share reviewed projects and linked evidence with the reasoning model</ModelOption>
        <ErrorNotice error={action.error} />
        {generated !== undefined && <p role="status" className="help">
          {generated ? `Added ${generated} question${generated === 1 ? '' : 's'} to this version.` :
            'No new questions. Check the linked evidence for this resume.'}
        </p>}
      </form>
      <div className="actions justify-between">
        <h2>Question bank {questions.data && <span className="badge ml-1">{questions.data.length}</span>}</h2>
        <label className="flex max-w-full items-center gap-3 text-[.83rem] font-medium">
          <span className="shrink-0">Category</span>
          <select value={category} onChange={e => setCategory(e.target.value)}>
            <option value="">All categories</option>
            {[...groups.keys()].map(key => <option key={key} value={key}>{categoryName(key)}</option>)}
          </select>
        </label>
      </div>
      <LoadState resource={questions} />
      {questions.data?.length === 0 && <section className="panel">
        <Empty icon={MessageCircleQuestion} title="No questions for this version">
          Generate a practice set to work through your projects and skill gaps.
        </Empty>
      </section>}
      {[...groups].map(([key, items]) =>
        <section className="space-y-3" key={key} hidden={Boolean(category && category !== key)}>
          <h2 className="text-sm text-muted">{categoryName(key)} · {items.length}</h2>
          {items.map(item =>
            <Question key={item.id} item={item} onSave={saved => questions.update(
              list => list.map(row => row.id === saved.id ? saved : row),
            )} />)}
        </section>)}
    </>
  )
}

export function Interviews({ initialResume }: { initialResume?: string }) {
  const versions = useLoad(() => allPages(api.listResumes))
  const [selected, setSelected] = useState(initialResume)
  const current = versions.data?.find(item => encodeURIComponent(item.id) === selected) ?? versions.data?.[0]
  return (
    <>
      <Heading title="Interview Studio" description="Practice project questions and explore progressively deeper follow-ups." />
      <LoadState resource={versions} />
      {versions.data?.length === 0 && <section className="panel">
        <Empty icon={MessagesSquare} title="Start with a saved resume">
          <a href="#resumes" className="link">Create a resume in Resume Studio <ArrowRight size={15} /></a>
        </Empty>
      </section>}
      {current && <>
        <label className="field max-w-2xl">Resume version
          <select value={encodeURIComponent(current.id)} onChange={e => setSelected(e.target.value)}>
            {versions.data?.map(item =>
              <option key={item.id} value={encodeURIComponent(item.id)}>{item.name} · {dateTime(item.created_at)}</option>)}
          </select>
        </label>
        <Practice key={current.id} resume={current} />
      </>}
    </>
  )
}
