import { useState, type FormEvent } from 'react'
import { api } from '../api/client'
import type { EvidenceRead, MetricPrompt } from '../api/types'
import { useAction, useLoad } from '../hooks'
import { useI18n } from '../i18n'
import { ExtraFields, pairs } from './EvidenceForm'
import { ErrorNotice, LoadState, splitList, textField } from './ui'

export function EvidenceEditor({ card, initialPrompts, onSave, onCancel }: {
  card: EvidenceRead
  initialPrompts?: MetricPrompt[]
  onSave: (card: EvidenceRead) => void
  onCancel: () => void
}) {
  const { locale, t: { common, evidence, errors } } = useI18n()
  const prompts = useLoad(() => api.metricPrompts(card.id, locale), `${card.id}:${locale}`)
  // Keep entered values while the same questions reload in the new language.
  const [answers, setAnswers] = useState<Record<string, string>>({})
  const questions = prompts.data ?? initialPrompts
  const action = useAction()

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const fields = new FormData(event.currentTarget)
    action.run(async () => {
      const metrics = new Map(Object.entries(pairs(fields, errors)))
      for (const [field, answer] of [...fields.entries(), ...Object.entries(answers)]) {
        if (!field.startsWith('metric:')) continue
        const key = field.slice('metric:'.length)
        const value = String(answer).trim()
        if (!value && !Object.hasOwn(card.metrics, key)) continue
        if (metrics.has(key)) throw new Error(errors.duplicate(evidence.metric(key)))
        metrics.set(key, value)
      }
      const saved = await api.updateEvidence(card.id, {
        title: textField(fields, 'title'),
        sanitized_summary: String(fields.get('sanitized_summary')),
        tech_stack: splitList(textField(fields, 'tech_stack')),
        metrics: Object.fromEntries(metrics),
      })
      onSave(saved)
    })
  }

  return (
    <form onSubmit={submit} className="stack" autoComplete="off">
      <div className="field-row">
        <label className="field">{evidence.title}
          <input name="title" required maxLength={200} defaultValue={card.title} />
        </label>
        <label className="field">{evidence.stack}
          <input name="tech_stack" defaultValue={card.tech_stack.join(', ')} />
        </label>
      </div>
      <label className="field">{evidence.summary}
        <textarea name="sanitized_summary" rows={6} defaultValue={card.sanitized_summary} />
      </label>
      {Object.keys(card.metrics).length > 0 &&
        <div className="field-row">
          {Object.entries(card.metrics).map(([key, value]) => (
            <label className="field" key={key}>{evidence.metric(key)}
              <input name={'metric:' + key} defaultValue={value} />
            </label>
          ))}
        </div>}
      <div className="stack rounded-xl bg-surface p-4">
        <h3>{evidence.missing}</h3>
        <LoadState resource={prompts} />
        {questions?.length === 0 && <p className="help">{evidence.noMetrics}</p>}
        {questions?.map(prompt =>
          <label key={prompt.metric_key} className="field">
            {prompt.question}
            <span className="help">{prompt.rationale}</span>
            {!Object.hasOwn(card.metrics, prompt.metric_key) ?
              <input value={answers['metric:' + prompt.metric_key] ?? ''} placeholder={evidence.metricHint}
                onChange={event => setAnswers({ ...answers, ['metric:' + prompt.metric_key]: event.target.value })} /> :
              <span className="help">{evidence.updateMetric(evidence.metric(prompt.metric_key))}</span>}
          </label>)}
        <ExtraFields />
      </div>
      <p className="help">{evidence.editHint}</p>
      <ErrorNotice error={action.error} />
      <div className="actions justify-end">
        <button type="button" className="btn" onClick={onCancel} disabled={action.busy}>{common.cancel}</button>
        <button type="submit" className="btn primary" disabled={action.busy}>{action.busy ? common.saving : common.save}</button>
      </div>
    </form>
  )
}
