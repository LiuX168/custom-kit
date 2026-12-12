import { useState, type FormEvent } from 'react'
import { BookOpen, PencilLine, ScanText, ShieldCheck } from 'lucide-react'
import { api } from '../api/client'
import type { PrivacyRuleCreate, PrivacyRuleRead } from '../api/types'
import { RedactionDiff } from '../components/RedactionDiff'
import { DeleteButton, Empty, ErrorNotice, Heading, LoadState, PanelTitle } from '../components/ui'
import { useAction, useLoad } from '../hooks'
import { useI18n } from '../i18n'

function RuleForm({ rule, onSave, onCancel }: {
  rule?: PrivacyRuleRead
  onSave: (rule: PrivacyRuleRead) => void
  onCancel: () => void
}) {
  const { t: { privacy, common } } = useI18n()
  const action = useAction()
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = event.currentTarget
    const data = new FormData(form)
    const payload: PrivacyRuleCreate = {
      pattern: String(data.get('pattern')),
      replacement: String(data.get('replacement')),
      is_regex: data.has('is_regex'),
      enabled: data.has('enabled'),
    }
    action.run(async () => {
      const saved = rule ? await api.updateRule(rule.id, payload) : await api.createRule(payload)
      form.reset()
      onSave(saved)
    })
  }

  return (
    <form className="stack" onSubmit={submit} autoComplete="off">
      <div className="field-row">
        <label className="field">{privacy.pattern}
          <input name="pattern" maxLength={255} required defaultValue={rule?.pattern} placeholder={privacy.example} />
        </label>
        <label className="field">{common.replacement}
          <input name="replacement" maxLength={255} required defaultValue={rule?.replacement} placeholder="[PROJECT]" />
        </label>
      </div>
      <div className="actions justify-between">
        <div className="actions gap-x-5">
          <label className="check">
            <input type="checkbox" name="is_regex" defaultChecked={rule?.is_regex} />{privacy.regex}
          </label>
          <label className="check">
            <input type="checkbox" name="enabled" defaultChecked={rule?.enabled ?? true} />{privacy.enabled}
          </label>
        </div>
        <div className="actions">
          {rule && <button type="button" className="btn" disabled={action.busy} onClick={onCancel}>{common.cancel}</button>}
          <button className="btn primary" disabled={action.busy}>{rule ? privacy.save : privacy.add}</button>
        </div>
      </div>
      <ErrorNotice error={action.error} />
    </form>
  )
}

function Tester({ version }: { version: number }) {
  const { t: { privacy } } = useI18n()
  const [text, setText] = useState('')
  const [includeRules, setIncludeRules] = useState(true)
  const result = useLoad(
    () => text ? api.preview({ text, include_db_rules: includeRules }) : Promise.resolve(null),
    `${version}:${includeRules}:${text}`, text ? 350 : 0,
  )

  return (
    <section className="panel stack">
      <PanelTitle title={privacy.tester} icon={ScanText}>
        <label className="check">
          <input type="checkbox" checked={includeRules} onChange={e => setIncludeRules(e.target.checked)} />
          {privacy.include}
        </label>
      </PanelTitle>
      <label className="field">{privacy.testText}
        <textarea rows={4} value={text} onChange={e => setText(e.target.value)} spellCheck={false} autoComplete="off"
          placeholder={privacy.hint} />
      </label>
      <div className="actions justify-between">
        <p className="help">{privacy.info}</p>
        {text && <button className="link" onClick={() => setText('')}>{privacy.clear}</button>}
      </div>
      {text && <LoadState resource={result} />}
      {result.data && <RedactionDiff preview={result.data} />}
    </section>
  )
}

export function Privacy() {
  const { t: { nav, common, privacy } } = useI18n()
  const rules = useLoad(api.listRules)
  const [editing, setEditing] = useState<PrivacyRuleRead>()
  const [version, setVersion] = useState(0)
  const action = useAction()

  function save(next: PrivacyRuleRead) {
    if (rules.data) {
      rules.update(list => list.some(rule => rule.id === next.id)
        ? list.map(rule => rule.id === next.id ? next : rule)
        : [...list, next])
    } else rules.reload()
    setEditing(undefined)
    setVersion(n => n + 1)
  }

  function toggle(rule: PrivacyRuleRead, key: 'is_regex' | 'enabled') {
    action.run(async () => save(await api.updateRule(rule.id, { [key]: !rule[key] })))
  }

  function remove(id: string) {
    action.run(async () => {
      await api.deleteRule(id)
      rules.update(list => list.filter(item => item.id !== id))
      setVersion(n => n + 1)
    })
  }

  const locked = action.busy || Boolean(editing)
  return (
    <>
      <Heading title={nav.privacy} description={privacy.description} />
      <section className="panel stack gap-5">
        <PanelTitle title={privacy.dictionary} icon={BookOpen}>
          {rules.data && <span className="badge">{privacy.active(rules.data.filter(rule => rule.enabled).length)}</span>}
        </PanelTitle>
        <RuleForm key={editing?.id ?? 'new'} rule={editing} onSave={save} onCancel={() => setEditing(undefined)} />
        <LoadState resource={rules} />
        <ErrorNotice error={action.error} />
        {rules.data && (rules.data.length ?
          <div className="table-wrap">
            <table className="records md:min-w-[540px]">
              <thead>
                <tr>
                  <th>{privacy.pattern}</th><th>{common.replacement}</th><th>{privacy.regex}</th>
                  <th>{privacy.enabled}</th><th className="text-right">{privacy.actions}</th>
                </tr>
              </thead>
              <tbody>
                {rules.data.map(rule => (
                  <tr key={rule.id} className={editing?.id === rule.id ? 'bg-wash' : ''}>
                    <td data-label={privacy.pattern}><code className="whitespace-pre-wrap">{rule.pattern}</code></td>
                    <td data-label={common.replacement}><code className="whitespace-pre-wrap">{rule.replacement}</code></td>
                    <td data-label={privacy.regex}>
                      <input type="checkbox" checked={rule.is_regex} disabled={locked}
                        aria-label={privacy.regexFor(rule.pattern)} onChange={() => toggle(rule, 'is_regex')} />
                    </td>
                    <td data-label={privacy.enabled}>
                      <input type="checkbox" checked={rule.enabled} disabled={locked}
                        aria-label={privacy.enabledFor(rule.pattern)} onChange={() => toggle(rule, 'enabled')} />
                    </td>
                    <td data-label={privacy.actions}>
                      <div className="actions justify-end gap-1">
                        <button className="icon-btn" disabled={locked} title={privacy.editRule}
                          aria-label={privacy.edit + ' ' + rule.pattern} onClick={() => setEditing(rule)}>
                          <PencilLine size={16} />
                        </button>
                        <DeleteButton name={rule.pattern} disabled={locked} onDelete={() => remove(rule.id)} />
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div> :
          <div className="border-t">
            <Empty icon={ShieldCheck} title={privacy.empty}>
              {privacy.builtIn}
            </Empty>
          </div>)}
      </section>
      <Tester version={version} />
    </>
  )
}
