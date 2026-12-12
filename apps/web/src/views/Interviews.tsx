import { useState, type FormEvent } from 'react'
import { ArrowRight, Check, MessageCircleQuestion, MessagesSquare } from 'lucide-react'
import { allPages, api } from '../api/client'
import type { InterviewQuestionRead, ResumeVersionRead } from '../api/types'
import { ExtraFields, pairs } from '../components/EvidenceForm'
import { InterviewPractice } from '../components/InterviewPractice'
import { dateTime, Empty, ErrorNotice, Heading, LoadState, ModelOption, PanelTitle, providerField, textField } from '../components/ui'
import { useAction, useLoad } from '../hooks'
import { useI18n } from '../i18n'

function Question({ item, onSave }: {
  item: InterviewQuestionRead
  onSave: (updated: InterviewQuestionRead) => void
}) {
  const { t: { interview, errors } } = useI18n()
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
      if (!notes) throw new Error(errors.notes)
      const result = await api.saveRetrospective(item.id, {
        notes, captured_metrics: pairs(fields, errors), save_to_evidence: fields.has('save_to_evidence'),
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
        <summary className="text-[.845rem] text-accent">{interview.outline}</summary>
        <div className="stack gap-3">
          <label className="field">{interview.notes}
            <textarea rows={5} disabled={action.busy} value={outline}
              onChange={e => { setOutline(e.target.value); setSaved(undefined) }} />
          </label>
          <div className="actions justify-end">
            {saved === 'outline' && <span role="status" className="badge good"><Check size={13} />{interview.saved}</span>}
            <button className="btn small" onClick={save} disabled={action.busy || !editing}>
              {interview.save}
            </button>
          </div>
          <form className="stack gap-3 border-t pt-4" autoComplete="off" onSubmit={append} onChange={() => setSaved(undefined)}>
            <fieldset key={revision} className="stack gap-3" disabled={action.busy}>
              <label className="field">{interview.retrospective}
                <textarea name="notes" rows={2} required maxLength={5000} spellCheck={false}
                  placeholder={interview.notesHint} />
              </label>
              <ExtraFields />
              <label className="check">
                <input type="checkbox" name="save_to_evidence" />
                {interview.toVault}
              </label>
            </fieldset>
            <p className="help">{editing ? interview.saveFirst : interview.reviewHint}</p>
            <button className="btn small primary self-start" disabled={editing || action.busy}>{interview.saveReview}</button>
          </form>
          {(saved === 'retrospective' || saved === 'pending') && <div className="actions" role="status">
            <span className="badge good"><Check size={13} />{interview.reviewSaved}</span>
            {saved === 'pending' &&
              <a className="link" href="#evidence/pending_review">{interview.reviewCard} <ArrowRight size={14} /></a>}
          </div>}
          <ErrorNotice error={action.error} />
        </div>
      </details>
    </article>
  )
}

function Practice({ resume }: { resume: ResumeVersionRead }) {
  const { t: { interview, common } } = useI18n()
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
      const llmProvider = providerField(fields)
      const batch = await api.generateQuestions({
        resume_version_id: resume.id,
        use_llm: fields.has('use_llm'),
        ...(llmProvider ? { llm_provider: llmProvider } : {}),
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
        <PanelTitle title={interview.set} icon={MessagesSquare} />
        <div className="flex flex-wrap items-end gap-4">
          <label className="field max-w-full">{interview.count}
            <input type="number" name="count" required min={1} max={15} defaultValue={5} />
          </label>
          <button className="btn primary" disabled={action.busy || questions.busy}>
            {action.busy ? common.generating : interview.generate}
          </button>
        </div>
        <ModelOption>{interview.llm}</ModelOption>
        <ErrorNotice error={action.error} />
        {generated !== undefined && <p role="status" className="help">
          {generated ? interview.added(generated) : interview.noNew}
        </p>}
      </form>
      <div className="actions justify-between">
        <h2>{interview.bank} {questions.data && <span className="badge ml-1">{questions.data.length}</span>}</h2>
        <label className="flex max-w-full items-center gap-3 text-[.83rem] font-medium">
          <span className="shrink-0">{interview.category}</span>
          <select value={category} onChange={e => setCategory(e.target.value)}>
            <option value="">{common.allCategories}</option>
            {[...groups.keys()].map(key => <option key={key} value={key}>{interview.categoryName(key)}</option>)}
          </select>
        </label>
      </div>
      <LoadState resource={questions} />
      {questions.data?.length === 0 && <section className="panel">
        <Empty icon={MessageCircleQuestion} title={interview.empty}>
          {interview.emptyHint}
        </Empty>
      </section>}
      {[...groups].map(([key, items]) =>
        <section className="space-y-3" key={key} hidden={Boolean(category && category !== key)}>
          <h2 className="text-sm text-muted">{interview.categoryName(key)} · {items.length}</h2>
          {items.map(item =>
            <Question key={item.id} item={item} onSave={saved => questions.update(
              list => list.map(row => row.id === saved.id ? saved : row),
            )} />)}
        </section>)}
    </>
  )
}

export function Interviews({ initialResume }: { initialResume?: string }) {
  const { locale, t: { nav, interview } } = useI18n()
  const versions = useLoad(() => allPages(api.listResumes))
  const [selected, setSelected] = useState(initialResume)
  const current = versions.data?.find(item => encodeURIComponent(item.id) === selected) ?? versions.data?.[0]
  return (
    <>
      <Heading title={nav.interviews} description={interview.description} />
      <LoadState resource={versions} />
      {versions.data?.length === 0 && <section className="panel">
        <Empty icon={MessagesSquare} title={interview.start}>
          <a href="#resumes" className="link">{interview.create} <ArrowRight size={15} /></a>
        </Empty>
      </section>}
      {current && <>
        <label className="field max-w-2xl">{interview.version}
          <select value={encodeURIComponent(current.id)} onChange={e => setSelected(e.target.value)}>
            {versions.data?.map(item =>
              <option key={item.id} value={encodeURIComponent(item.id)}>{item.name} · {dateTime(item.created_at, locale)}</option>)}
          </select>
        </label>
        <Practice key={current.id} resume={current} />
      </>}
    </>
  )
}
