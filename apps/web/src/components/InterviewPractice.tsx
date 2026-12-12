import { useState, type FormEvent } from 'react'
import { ArrowLeft, ArrowRight, Check, Minus, RotateCcw } from 'lucide-react'
import { api } from '../api/client'
import type { InterviewPracticeFeedback, InterviewQuestionRead } from '../api/types'
import { useAction } from '../hooks'
import { useI18n } from '../i18n'
import { ErrorNotice, ModelOption, providerField } from './ui'

function Feedback({ result }: { result: InterviewPracticeFeedback }) {
  const { t: { interview } } = useI18n()
  return (
    <div role="status" className="stack gap-3 rounded-lg border bg-white p-3">
      <div className="actions">
        <span className="badge font-semibold">{interview.score} {result.score}/100</span>
        <span className="help">{result.used_llm ? interview.coached : interview.local}</span>
      </div>
      <div className="actions" aria-label={interview.coverage}>
        {(['situation', 'task', 'action', 'result'] as const).map(name => {
          const covered = result.star_coverage[name]
          return (
            <span key={name} className={`tag capitalize ${covered ? 'good' : 'warn'}`}>
              {covered ? <Check size={13} /> : <Minus size={13} />}
              {interview.star[name]}<span className="sr-only">{covered ? interview.covered : interview.missing}</span>
            </span>
          )
        })}
      </div>
      <div className="field-row text-[.82rem]">
        {(['strengths', 'gaps'] as const).map(key => result[key].length > 0 &&
          <div key={key}>
            <strong className="capitalize">{interview[key]}</strong>
            <ul className="mt-1 list-disc space-y-1 pl-4">
              {result[key].map((tip, index) => <li key={index}>{tip}</li>)}
            </ul>
          </div>)}
      </div>
    </div>
  )
}

export function InterviewPractice({ item }: { item: InterviewQuestionRead }) {
  const { t: { interview } } = useI18n()
  const chain = item.follow_up_chain
  const [step, setStep] = useState(0)
  const [practicing, setPracticing] = useState(false)
  const [answer, setAnswer] = useState('')
  const [feedback, setFeedback] = useState<InterviewPracticeFeedback>()
  const action = useAction()
  const complete = feedback?.is_complete

  function evaluate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const fields = new FormData(event.currentTarget)
    action.run(async () => {
      const llmProvider = providerField(fields)
      const result = await api.practiceQuestion(item.id, {
        answer: answer.trim(),
        follow_up_index: step,
        use_llm: fields.has('use_llm'),
        ...(llmProvider ? { llm_provider: llmProvider } : {}),
      })
      setFeedback(result)
      setAnswer('')
      if (!result.is_complete) setStep(step + 1)
    })
  }

  function restart() {
    setStep(0)
    setAnswer('')
    setFeedback(undefined)
  }

  return (
    <div className="stack gap-3 rounded-lg bg-surface p-4">
      <div className="actions justify-between">
        <span className="eyebrow">{chain.length ? interview.followUp(step, chain.length) : interview.opening}</span>
        <div className="flex gap-1" aria-hidden="true">
          {chain.map((_, index) =>
            <span key={index} className={`h-1.5 w-5 rounded-full ${index < step ? 'bg-accent' : 'bg-slate-200'}`} />)}
        </div>
      </div>
      {feedback && <Feedback result={feedback} />}
      <div aria-live="polite">
        {complete ? <p className="font-medium text-accent">{interview.complete}</p> :
          step ? <p className="font-medium text-ink">{feedback?.next_follow_up ?? chain[step - 1]}</p> :
            <p className="help">{interview.guide}</p>}
      </div>
      {practicing && !complete &&
        <form className="stack gap-3" autoComplete="off" onSubmit={evaluate}>
          <label className="field">{interview.answer}
            <textarea rows={3} required maxLength={5000} spellCheck={false} disabled={action.busy} value={answer}
              onChange={event => setAnswer(event.target.value)} />
          </label>
          <ModelOption>{interview.coaching}</ModelOption>
          <ErrorNotice error={action.error} />
          <button className="btn small primary self-start" disabled={action.busy || !answer.trim()}>
            {action.busy ? interview.evaluating : interview.evaluate}
          </button>
        </form>}
      <div className="actions">
        {!practicing && step > 0 && <button className="btn small" onClick={() => setStep(step - 1)}>
          <ArrowLeft size={14} />{interview.previous}
        </button>}
        {!practicing && step < chain.length &&
          <button className="btn small" onClick={() => setStep(step + 1)}>
            {step ? interview.next : interview.reveal}<ArrowRight size={14} />
          </button>}
        {(complete || (!practicing && step > 0 && step === chain.length)) &&
          <button className="link" onClick={restart}><RotateCcw size={14} />{interview.restart}</button>}
        <button className="link" disabled={action.busy} aria-expanded={practicing} onClick={() => {
          if (practicing) restart()
          setPracticing(!practicing)
        }}>
          {practicing ? interview.end : interview.practice}
        </button>
      </div>
    </div>
  )
}
