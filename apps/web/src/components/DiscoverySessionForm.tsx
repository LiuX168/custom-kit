import { useState, type FormEvent } from 'react'
import { FolderGit2, Plus, ShieldCheck } from 'lucide-react'
import type { DiscoveryPrivacyMode, DiscoverySessionCreate, JDRead } from '../api/types'
import { useI18n } from '../i18n'
import { Close, CloudProviderSelect, ErrorNotice, PanelTitle, providerField, textField, useCloudProviders } from './ui'

export function DiscoverySessionForm({ jobs, busy, error, onCreate, onClose }: {
  jobs: JDRead[]
  busy: boolean
  error?: string
  onCreate: (body: DiscoverySessionCreate) => void
  onClose: () => void
}) {
  const { t: { common, discovery: d, evidence, resume } } = useI18n()
  const providers = useCloudProviders()
  const [rows, setRows] = useState([1])
  const [mode, setMode] = useState<DiscoveryPrivacyMode>('cloud_direct')

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const fields = new FormData(event.currentTarget)
    onCreate({
      title: textField(fields, 'title') || null,
      repo_paths: fields.getAll('repo_paths').map(path => String(path).trim()),
      author_filter: textField(fields, 'author_filter') || null,
      target_jd_id: textField(fields, 'target_jd_id') || null,
      privacy_mode: mode,
      llm_provider: providerField(fields) ?? null,
      auto_approve_commands: fields.has('auto_approve_commands'),
    })
  }

  return (
    <form className="panel stack @container" onSubmit={submit} autoComplete="off">
      <PanelTitle title={d.new} icon={FolderGit2}>
        {!busy && <Close onClick={onClose} />}
      </PanelTitle>
      <fieldset disabled={busy} className="grid min-w-0 gap-5 @2xl:grid-cols-2 @2xl:gap-7">
        <div className="stack">
          {rows.map((id, i) => (
            <div key={id} className="flex items-end gap-2">
              <label className="field flex-1">{d.path(i + 1)}
                <input required name="repo_paths" spellCheck={false} pattern=".*\S.*"
                  placeholder="D:\code\anything\custom-kit" />
              </label>
              {rows.length > 1 && <Close label={d.removeRepo(i + 1)}
                onClick={() => setRows(rows.filter(row => row !== id))} />}
            </div>
          ))}
          <div className="actions -mt-2 justify-between">
            <p className="help">{d.pathsHint}</p>
            {rows.length < 10 &&
              <button type="button" className="link" onClick={() => setRows([...rows, rows.at(-1)! + 1])}>
                <Plus size={15} />{d.addRepo}
              </button>}
          </div>
          <label className="field">{d.title}
            <input name="title" maxLength={200} placeholder={d.titleHint} />
          </label>
          <label className="field">{evidence.author}
            <input name="author_filter" maxLength={200} placeholder={evidence.authorHint} />
          </label>
          <label className="field">{resume.targetJD}{evidence.optional}
            <select name="target_jd_id">
              <option value="">{d.noJD}</option>
              {jobs.map(job => <option key={job.id} value={job.id}>{job.title} · {common.company(job.company)}</option>)}
            </select>
          </label>
        </div>
        <div className="stack border-t pt-4 @2xl:border-t-0 @2xl:border-l @2xl:pt-0 @2xl:pl-7">
          <fieldset className="stack gap-2">
            <legend className="float-left flex items-center gap-2 font-medium text-ink">
              <ShieldCheck size={16} className="text-muted" />{d.privacy}
            </legend>
            {(['cloud_direct', 'cloud_redacted', 'local_only'] as const).map(value =>
              <label key={value} className={`check w-full rounded-lg border px-3 py-2.5 ${mode === value
                ? 'border-accent/50 bg-wash text-accent' : 'hover:bg-surface'}`}>
                <input type="radio" name="privacy_mode" value={value} checked={mode === value}
                  onChange={() => setMode(value)} />
                {d.modes[value]}
              </label>)}
            {mode !== 'local_only' && <p className="help">{d.cloudHint}</p>}
          </fieldset>
          {mode !== 'local_only' && providers.length > 0 &&
            <label className="field">{common.modelProvider}<CloudProviderSelect name="llm_provider" /></label>}
          <div>
            <label className="check"><input type="checkbox" name="auto_approve_commands" />{d.autoApprove}</label>
            <p className="help mt-1 pl-6">{d.commandHint}</p>
          </div>
        </div>
      </fieldset>
      <ErrorNotice error={error} />
      <div className="actions justify-end border-t pt-4">
        <button type="button" className="btn" onClick={onClose} disabled={busy}>{common.cancel}</button>
        <button className="btn primary" disabled={busy}><Plus size={16} />{busy ? d.creating : d.create}</button>
      </div>
    </form>
  )
}
