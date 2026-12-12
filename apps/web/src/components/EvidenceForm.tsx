import { useState, type FormEvent } from 'react'
import { Plus } from 'lucide-react'
import { api } from '../api/client'
import type { EvidenceScanResult, EvidenceSourceType } from '../api/types'
import { useAction } from '../hooks'
import { useI18n, type Messages } from '../i18n'
import { Close, ErrorNotice, PanelTitle, splitList, textField } from './ui'

export function pairs(fields: FormData, errors: Messages['errors']): Record<string, string> {
  const names = fields.getAll('key')
  const values = fields.getAll('value')
  const rows = names.map((name, i) => [String(name).trim(), String(values[i]).trim()] as const)
  const result = Object.fromEntries(rows)
  if (rows.some(([name, value]) => !name || !value)) throw new Error(errors.pair)
  if (Object.keys(result).length !== rows.length) throw new Error(errors.unique)
  return result
}

export function ExtraFields({ aliases = false, initial = {} }: { aliases?: boolean; initial?: Record<string, string> }) {
  const [rows, setRows] = useState(() => Object.entries(initial).map(([name, value], id) => ({ id, name, value })))
  const { t: { common, evidence } } = useI18n()
  return (
    <div className="stack @container items-start gap-2">
      {rows.map(({ id, name, value }, i) => (
        <div className="flex w-full items-end gap-1.5" key={id}>
          <div className="grid min-w-0 flex-1 gap-2 @sm:grid-cols-2">
            <label className="field">{aliases ? evidence.originalTerm : evidence.metricName}
              <input name="key" required defaultValue={name} placeholder={aliases ? evidence.internal : evidence.throughput} />
            </label>
            <label className="field">{aliases ? common.replacement : evidence.value}
              <input name="value" required defaultValue={value} placeholder={aliases ? '[PROJECT]' : evidence.valueHint} />
            </label>
          </div>
          <Close label={evidence.remove(aliases, i + 1)} onClick={() => setRows(rows.filter(row => row.id !== id))} />
        </div>
      ))}
      <button type="button" className="link"
        onClick={() => setRows([...rows, { id: (rows.at(-1)?.id ?? -1) + 1, name: '', value: '' }])}>
        <Plus size={15} />{aliases ? evidence.addAlias : evidence.addMetric}
      </button>
    </div>
  )
}

export function EvidenceForm({ git, onSave }: { git: boolean; onSave: (result: EvidenceScanResult) => void }) {
  const { t: { evidence, errors } } = useI18n()
  const action = useAction()
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = event.currentTarget
    const fields = new FormData(form)
    action.run(async () => {
      const title = textField(fields, 'title')
      const extra_aliases = pairs(fields, errors)
      const result = git ? await api.scanGit({
        repo_path: textField(fields, 'repo_path'),
        author_filter: textField(fields, 'author_filter') || null,
        title: title || null,
        extra_aliases,
      }) : await api.createEvidence({
        title,
        source_type: textField(fields, 'source_type') as EvidenceSourceType,
        source_ref: textField(fields, 'source_ref'),
        raw_content: String(fields.get('raw_content')),
        tech_stack: splitList(textField(fields, 'tech_stack')),
        extra_aliases,
      })
      // A slow scan must not reopen private text after the user has left this form.
      if (form.isConnected) onSave(result)
    })
  }
  return (
    <form className="panel stack" onSubmit={submit} autoComplete="off">
      <PanelTitle title={git ? evidence.scanTitle : evidence.importTitle}>
        <Close onClick={() => { window.location.hash = 'evidence' }} />
      </PanelTitle>
      {git && <label className="field">{evidence.path}
        <input name="repo_path" placeholder="C:\projects\my-service" required maxLength={1000} />
        <span className="help">{evidence.pathHint}</span>
      </label>}
      <div className="field-row">
        <label className="field">{evidence.title}{git && evidence.optional}
          <input name="title" required={!git} maxLength={200} placeholder={git ? evidence.repoName : evidence.example} />
        </label>
        {git ?
          <label className="field">{evidence.author}
            <input name="author_filter" maxLength={200} placeholder={evidence.authorHint} />
          </label> :
          <>
            <label className="field">{evidence.sourceType}
              <select name="source_type">
                <option value="markdown_doc">{evidence.sources.markdown_doc}</option>
                <option value="existing_resume">{evidence.sources.existing_resume}</option>
                <option value="metric_interview">{evidence.sources.metric_interview}</option>
              </select>
            </label>
            <label className="field">{evidence.reference}
              <input name="source_ref" required maxLength={1000} placeholder={evidence.referenceHint} />
            </label>
            <label className="field">{evidence.stack}
              <input name="tech_stack" placeholder="Go, Redis, PostgreSQL" />
            </label>
          </>}
      </div>
      {!git && <label className="field">{evidence.text}
        <textarea name="raw_content" required rows={6} spellCheck={false} placeholder={evidence.paste} />
      </label>}
      <ExtraFields aliases />
      <ErrorNotice error={action.error} />
      <div className="actions justify-between border-t pt-4">
        <p className="help">{evidence.importHint}</p>
        <button className="btn primary" disabled={action.busy}>
          {action.busy ? evidence.processing : git ? evidence.scanRepo : evidence.import}
        </button>
      </div>
    </form>
  )
}
