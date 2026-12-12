import type { FormEvent } from 'react'
import { api } from '../api/client'
import type { EvidenceRead, MetricPrompt } from '../api/types'
import { useAction, useLoad } from '../hooks'
import { ExtraFields, pairs } from './EvidenceForm'
import { ErrorNotice, LoadState, splitList, textField } from './ui'

export function EvidenceEditor({ card, initialPrompts, onSave, onCancel }: {
  card: EvidenceRead
  initialPrompts?: MetricPrompt[]
  onSave: (card: EvidenceRead) => void
  onCancel: () => void
}) {
  const prompts = useLoad(() => api.metricPrompts(card.id), card.id)
  const questions = prompts.data ?? initialPrompts
  const action = useAction()

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const fields = new FormData(event.currentTarget)
    action.run(async () => {
      const metrics = new Map(Object.entries(pairs(fields)))
      for (const [field, answer] of fields.entries()) {
        if (!field.startsWith('metric:')) continue
        const key = field.slice('metric:'.length)
        const value = String(answer).trim()
        if (!value && !Object.hasOwn(card.metrics, key)) continue
        if (metrics.has(key)) throw new Error(`Enter only one value for ${key}.`)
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
        <label className="field">Evidence title
          <input name="title" required maxLength={200} defaultValue={card.title} />
        </label>
        <label className="field">Tech stack
          <input name="tech_stack" defaultValue={card.tech_stack.join(', ')} />
        </label>
      </div>
      <label className="field">Sanitized summary
        <textarea name="sanitized_summary" rows={6} defaultValue={card.sanitized_summary} />
      </label>
      {Object.keys(card.metrics).length > 0 &&
        <div className="field-row">
          {Object.entries(card.metrics).map(([key, value]) => (
            <label className="field" key={key}>{key.replaceAll('_', ' ')}
              <input name={'metric:' + key} defaultValue={value} />
            </label>
          ))}
        </div>}
      <div className="stack rounded-xl bg-surface p-4">
        <h3>Missing metrics</h3>
        <LoadState resource={prompts} />
        {questions?.length === 0 && <p className="help">No outstanding metric questions.</p>}
        {questions?.map(prompt =>
          <label key={prompt.metric_key} className="field">
            {prompt.question}
            <span className="help">{prompt.rationale}</span>
            {!Object.hasOwn(card.metrics, prompt.metric_key) ?
              <input name={'metric:' + prompt.metric_key} placeholder="Add a measured result, or leave blank" /> :
              <span className="help">Update {prompt.metric_key.replaceAll('_', ' ')} above.</span>}
          </label>)}
        <ExtraFields />
      </div>
      <p className="help">Changes to approved facts return the card to review. Only the summary is automatically redacted on edit.</p>
      <ErrorNotice error={action.error} />
      <div className="actions justify-end">
        <button type="button" className="btn" onClick={onCancel} disabled={action.busy}>Cancel</button>
        <button type="submit" className="btn primary" disabled={action.busy}>{action.busy ? 'Saving…' : 'Save changes'}</button>
      </div>
    </form>
  )
}
