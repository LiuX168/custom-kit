import { useState, type FormEvent } from 'react'
import { Plus } from 'lucide-react'
import { api } from '../api/client'
import type { EvidenceScanResult, EvidenceSourceType } from '../api/types'
import { useAction } from '../hooks'
import { Close, ErrorNotice, PanelTitle, splitList, textField } from './ui'

export const sourceLabels: Record<EvidenceSourceType, string> = {
  git_repo: 'Git repository',
  markdown_doc: 'Markdown document',
  existing_resume: 'Existing resume',
  metric_interview: 'Metric interview',
}

export function pairs(fields: FormData): Record<string, string> {
  const names = fields.getAll('key')
  const values = fields.getAll('value')
  const rows = names.map((name, i) => [String(name).trim(), String(values[i]).trim()] as const)
  const result = Object.fromEntries(rows)
  if (rows.some(([name, value]) => !name || !value)) throw new Error('Enter both a name and a value for each row.')
  if (Object.keys(result).length !== rows.length) throw new Error('Enter a unique name for each row.')
  return result
}

export function ExtraFields({ aliases = false }: { aliases?: boolean }) {
  const [rows, setRows] = useState<number[]>([])
  const name = aliases ? 'alias' : 'metric'
  return (
    <div className="stack items-start gap-2">
      {rows.map((id, i) => (
        <div className="flex w-full items-end gap-1.5" key={id}>
          <div className="field-row flex-1 gap-2">
            <label className="field">{aliases ? 'Original term' : 'Metric name'}
              <input name="key" required placeholder={aliases ? 'Internal project' : 'Throughput'} />
            </label>
            <label className="field">{aliases ? 'Replacement' : 'Measured value'}
              <input name="value" required placeholder={aliases ? '[PROJECT]' : '800 jobs per hour'} />
            </label>
          </div>
          <Close label={`Remove ${name} ${i + 1}`} onClick={() => setRows(rows.filter(row => row !== id))} />
        </div>
      ))}
      <button type="button" className="link" onClick={() => setRows([...rows, (rows.at(-1) ?? 0) + 1])}>
        <Plus size={15} />{aliases ? 'Add one-time alias' : 'Add custom metric'}
      </button>
    </div>
  )
}

export function EvidenceForm({ git, onSave }: { git: boolean; onSave: (result: EvidenceScanResult) => void }) {
  const action = useAction()
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = event.currentTarget
    const fields = new FormData(form)
    action.run(async () => {
      const title = textField(fields, 'title')
      const extra_aliases = pairs(fields)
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
      <PanelTitle title={git ? 'Scan a local Git repository' : 'Import text for review'}>
        <Close onClick={() => { window.location.hash = 'evidence' }} />
      </PanelTitle>
      {git && <label className="field">Repository path
        <input name="repo_path" placeholder="C:\projects\my-service" required maxLength={1000} />
        <span className="help">Use a path on the API host. The scan reads Git history and project structure.</span>
      </label>}
      <div className="field-row">
        <label className="field">Evidence title{git && ' (optional)'}
          <input name="title" required={!git} maxLength={200} placeholder={git ? 'Defaults to the repository name' : 'Payments migration'} />
        </label>
        {git ?
          <label className="field">Author filter (optional)
            <input name="author_filter" maxLength={200} placeholder="Git author name or email" />
          </label> :
          <>
            <label className="field">Source type
              <select name="source_type">
                <option value="markdown_doc">Markdown document</option>
                <option value="existing_resume">Existing resume</option>
                <option value="metric_interview">Metric interview</option>
              </select>
            </label>
            <label className="field">Source reference
              <input name="source_ref" required maxLength={1000} placeholder="File name, path or reference" />
            </label>
            <label className="field">Tech stack
              <input name="tech_stack" placeholder="Go, Redis, PostgreSQL" />
            </label>
          </>}
      </div>
      {!git && <label className="field">Document or resume text
        <textarea name="raw_content" required rows={6} spellCheck={false} placeholder="Paste the original text here…" />
      </label>}
      <ExtraFields aliases />
      <ErrorNotice error={action.error} />
      <div className="actions justify-between border-t pt-4">
        <p className="help">Saves a pending card and shows substitutions for review.</p>
        <button className="btn primary" disabled={action.busy}>
          {action.busy ? 'Processing…' : git ? 'Scan repository' : 'Import evidence'}
        </button>
      </div>
    </form>
  )
}
