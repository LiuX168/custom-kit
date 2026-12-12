import { useState, type FormEvent } from 'react'
import { ArrowLeft, ArrowRight, Check, Minus, RotateCcw } from 'lucide-react'
import { api } from '../api/client'
import type { InterviewPracticeFeedback, InterviewQuestionRead } from '../api/types'
import { useAction } from '../hooks'
import { ErrorNotice, ModelOption } from './ui'

function Feedback({ result }: { result: InterviewPracticeFeedback }) {
  return (
    <div role="status" className="stack gap-3 rounded-lg border bg-white p-3">
      <div className="actions">
        <span className="badge font-semibold">Score {result.score}/100</span>
        <span className="help">{result.used_llm ? 'With model coaching' : 'Local rubric'}</span>
      </div>
      <div className="actions" aria-label="STAR coverage">
        {Object.entries(result.star_coverage).map(([name, covered]) =>
          <span key={name} className={`tag capitalize ${covered ? 'good' : 'warn'}`}>
            {covered ? <Check size={13} /> : <Minus size={13} />}
            {name}<span className="sr-only">{covered ? ' covered' : ' missing'}</span>
          </span>)}
      </div>
      <div className="field-row text-[.82rem]">
        {(['strengths', 'gaps'] as const).map(key => result[key].length > 0 &&
          <div key={key}>
            <strong className="capitalize">{key}</strong>
            <ul className="mt-1 list-disc space-y-1 pl-4">
              {result[key].map((tip, index) => <li key={index}>{tip}</li>)}
            </ul>
          </div>)}
      </div>
    </div>
  )
}

export function InterviewPractice({ item }: { item: InterviewQuestionRead }) {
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
      const result = await api.practiceQuestion(item.id, {
        answer: answer.trim(), follow_up_index: step, use_llm: fields.has('use_llm'),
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
        <span className="eyebrow">{chain.length ? `Follow-up ${step} of ${chain.length}` : 'Opening question'}</span>
        <div className="flex gap-1" aria-hidden="true">
          {chain.map((_, index) =>
            <span key={index} className={`h-1.5 w-5 rounded-full ${index < step ? 'bg-accent' : 'bg-slate-200'}`} />)}
        </div>
      </div>
      {feedback && <Feedback result={feedback} />}
      <div aria-live="polite">
        {complete ? <p className="font-medium text-accent">Practice complete</p> :
          step ? <p className="font-medium text-ink">{feedback?.next_follow_up ?? chain[step - 1]}</p> :
            <p className="help">Describe the situation, your task, what you did and the result.</p>}
      </div>
      {practicing && !complete &&
        <form className="stack gap-3" autoComplete="off" onSubmit={evaluate}>
          <label className="field">Your answer
            <textarea rows={3} required maxLength={5000} spellCheck={false} disabled={action.busy} value={answer}
              onChange={event => setAnswer(event.target.value)} />
          </label>
          <ModelOption>Share your redacted answer and STAR checklist for extra coaching</ModelOption>
          <ErrorNotice error={action.error} />
          <button className="btn small primary self-start" disabled={action.busy || !answer.trim()}>
            {action.busy ? 'Evaluating…' : 'Evaluate answer'}
          </button>
        </form>}
      <div className="actions">
        {!practicing && step > 0 && <button className="btn small" onClick={() => setStep(step - 1)}>
          <ArrowLeft size={14} />Previous
        </button>}
        {!practicing && step < chain.length &&
          <button className="btn small" onClick={() => setStep(step + 1)}>
            {step ? 'Next follow-up' : 'Reveal follow-up'}<ArrowRight size={14} />
          </button>}
        {(complete || (!practicing && step > 0 && step === chain.length)) &&
          <button className="link" onClick={restart}><RotateCcw size={14} />Start over</button>}
        <button className="link" disabled={action.busy} aria-expanded={practicing} onClick={() => {
          if (practicing) restart()
          setPracticing(!practicing)
        }}>
          {practicing ? 'End practice' : 'Mock practice'}
        </button>
      </div>
    </div>
  )
}
