import { useId, useState, type FormEvent } from 'react'
import { BookOpen, ChevronDown, Plus } from 'lucide-react'
import { api } from '../api/client'
import type { ResumeExemplarRead } from '../api/types'
import { useAction, useLoad } from '../hooks'
import { useI18n } from '../i18n'
import { DeleteButton, ErrorNotice, LoadState, ModelOption, providerField, textField } from './ui'

function RoleOptions() {
  const { t: { exemplars } } = useI18n()
  return Object.entries(exemplars.roles).map(([key, label]) => <option key={key} value={key}>{label}</option>)
}

function ImportForm({ role, onImported, onCancel }: {
  role: string
  onImported: (item: ResumeExemplarRead) => void
  onCancel: () => void
}) {
  const { t: { common, exemplars: copy } } = useI18n()
  const [source, setSource] = useState<'text' | 'github'>('text')
  const [text, setText] = useState('')
  const [url, setUrl] = useState('')
  const action = useAction()

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const fields = new FormData(event.currentTarget)
    const category = textField(fields, 'role_category')
    const provider = providerField(fields)
    action.run(async () => {
      const item = await api.importResumeExemplar({
        title: textField(fields, 'title'),
        ...(category && { role_category: category }),
        ...(source === 'text' ? { raw_text: text.trim() } : { source_url: url.trim() }),
        use_llm: fields.has('use_llm'),
        ...(provider && { llm_provider: provider }),
      })
      onImported(item)
    })
  }

  return (
    <form className="stack rounded-xl border bg-surface p-4" aria-label={copy.import} autoComplete="off" onSubmit={submit}>
      <fieldset className="stack" disabled={action.busy}>
        <div className="field-row">
          <label className="field">{copy.name}
            <input name="title" required pattern=".*\S.*" autoFocus />
          </label>
          <label className="field">{copy.role}
            <select name="role_category" defaultValue={role}>
              <option value="">{copy.anyRole}</option>
              <RoleOptions />
            </select>
          </label>
        </div>
        <div className="segment" role="group" aria-label={copy.source}>
          <button type="button" aria-pressed={source === 'text'} onClick={() => setSource('text')}>{copy.paste}</button>
          <button type="button" aria-pressed={source === 'github'} onClick={() => setSource('github')}>{copy.github}</button>
        </div>
        {source === 'text' ?
          <label className="field">{copy.text}
            <textarea name="raw_text" rows={5} required value={text} onChange={e => setText(e.target.value)}
              placeholder={copy.textHint} />
          </label> :
          <div className="space-y-1.5">
            <label className="field">{copy.url}
              <input name="source_url" type="url" required value={url} onChange={e => setUrl(e.target.value)}
                pattern="https://(github\.com|raw\.githubusercontent\.com)/\S+" title={copy.urlHint}
                placeholder="https://github.com/…" />
            </label>
            <p className="help">{copy.urlHint}</p>
          </div>}
        <ModelOption>{copy.llm}</ModelOption>
        <ErrorNotice error={action.error} />
        <div className="actions justify-end">
          <button type="button" className="btn small" onClick={onCancel}>{common.cancel}</button>
          <button className="btn small primary" disabled={source === 'text' && !text.trim()}>
            {action.busy ? copy.importing : copy.import}
          </button>
        </div>
      </fieldset>
    </form>
  )
}

function ExemplarRow({ item, busy, onToggle, onDelete }: {
  item: ResumeExemplarRead
  busy: boolean
  onToggle: () => void
  onDelete: () => void
}) {
  const { t: { exemplars: copy } } = useI18n()
  const [open, setOpen] = useState(false)
  const details = useId()
  return (
    <li className="px-3 py-3 sm:px-4">
      <div className="actions justify-between">
        <button type="button" className="actions min-w-0 basis-full flex-nowrap text-left font-medium text-ink hover:text-accent sm:flex-1"
          aria-expanded={open} aria-controls={details} onClick={() => setOpen(!open)}>
          <ChevronDown size={16} className={open ? 'rotate-180' : ''} />
          <span>{item.title}</span>
        </button>
        <span className="tag">{copy.roleName(item.role_category) || copy.anyRole}</span>
        {item.is_builtin ? <span className="badge good">{copy.builtin}</span> :
          <div className="actions">
            <label className="check">
              <input type="checkbox" aria-label={copy.enabledFor(item.title)}
                checked={item.enabled} disabled={busy} onChange={onToggle} />{copy.enabled}
            </label>
            <DeleteButton name={item.title} disabled={busy} onDelete={onDelete} />
          </div>}
      </div>
      <div id={details} hidden={!open}>
        {open && <dl className="stack mt-3 gap-3 rounded-lg bg-surface p-4 text-[.83rem]">
          {item.style_notes && <div>
            <dt className="font-semibold text-ink">{copy.notes}</dt>
            <dd className="summary mt-1">{item.style_notes}</dd>
          </div>}
          {([[copy.patterns, item.bullet_patterns], [copy.tips, item.section_tips]] as const).map(([label, lines]) =>
            lines.length > 0 && <div key={label}>
              <dt className="font-semibold text-ink">{label}</dt>
              <dd><ul className="mt-1 list-disc space-y-1 pl-5">
                {lines.map((line, i) => <li key={i}>{line}</li>)}
              </ul></dd>
            </div>)}
        </dl>}
      </div>
    </li>
  )
}

export function ResumeExemplarsPanel() {
  const { locale, t: { exemplars: copy } } = useI18n()
  const [open, setOpen] = useState(false)
  const [role, setRole] = useState('')
  const [importing, setImporting] = useState(false)
  const bank = useLoad(() => open
    ? api.listResumeExemplars({ role_category: role || undefined, lang: locale })
    : Promise.resolve([]), JSON.stringify([open, role, locale]))
  const action = useAction()

  function imported(item: ResumeExemplarRead) {
    setImporting(false)
    if (role && role !== item.role_category) setRole('')
    else if (!bank.data || bank.busy) bank.reload()
    else bank.update(list => [item, ...list.filter(row => row.id !== item.id)])
  }

  function toggle(item: ResumeExemplarRead) {
    action.run(async () => {
      const updated = await api.updateResumeExemplar(item.id, { enabled: !item.enabled })
      bank.update(list => list.map(row => row.id === item.id ? updated : row))
    })
  }

  function remove(item: ResumeExemplarRead) {
    action.run(async () => {
      await api.deleteResumeExemplar(item.id)
      bank.update(list => list.filter(row => row.id !== item.id))
    })
  }

  return (
    <section className="panel">
      <h2>
        <button type="button" className="actions w-full text-left hover:text-accent"
          aria-expanded={open} aria-controls="resume-exemplars" onClick={() => setOpen(!open)}>
          <BookOpen size={18} className="text-muted" />
          <span className="min-w-0 flex-1">{copy.title}</span>
          <ChevronDown size={18} className={open ? 'rotate-180' : ''} />
        </button>
      </h2>
      <div id="resume-exemplars" hidden={!open}>
        <div className="stack mt-4 border-t pt-4">
          <p className="help">{copy.hint}</p>
          <div className="actions justify-between">
            <select className="w-auto! max-w-full" aria-label={copy.filter}
              value={role} disabled={action.busy} onChange={e => setRole(e.target.value)}>
              <option value="">{copy.all}</option>
              <RoleOptions />
            </select>
            {!importing &&
              <button type="button" className="btn small" onClick={() => setImporting(true)}>
                <Plus size={15} />{copy.import}
              </button>}
          </div>
          {importing && <ImportForm role={role} onImported={imported} onCancel={() => setImporting(false)} />}
          <LoadState resource={bank} />
          <ErrorNotice error={action.error} />
          {bank.data && (bank.data.length ?
            <ul className="divide-y rounded-xl border">
              {bank.data.map(item => <ExemplarRow key={item.id} item={item} busy={action.busy}
                onToggle={() => toggle(item)} onDelete={() => remove(item)} />)}
            </ul> :
            <p className="help">{copy.empty}</p>)}
        </div>
      </div>
    </section>
  )
}
