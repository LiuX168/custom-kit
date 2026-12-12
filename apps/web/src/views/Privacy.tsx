import { useState, type FormEvent } from 'react'
import { BookOpen, PencilLine, ScanText, ShieldCheck } from 'lucide-react'
import { api } from '../api/client'
import type { PrivacyRuleCreate, PrivacyRuleRead } from '../api/types'
import { RedactionDiff } from '../components/RedactionDiff'
import { DeleteButton, Empty, ErrorNotice, Heading, LoadState, PanelTitle } from '../components/ui'
import { useAction, useLoad } from '../hooks'

function RuleForm({ rule, onSave, onCancel }: {
  rule?: PrivacyRuleRead
  onSave: (rule: PrivacyRuleRead) => void
  onCancel: () => void
}) {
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
        <label className="field">Pattern
          <input name="pattern" maxLength={255} required defaultValue={rule?.pattern} placeholder="Internal project name" />
        </label>
        <label className="field">Replacement
          <input name="replacement" maxLength={255} required defaultValue={rule?.replacement} placeholder="[PROJECT]" />
        </label>
      </div>
      <div className="actions justify-between">
        <div className="actions gap-x-5">
          <label className="check">
            <input type="checkbox" name="is_regex" defaultChecked={rule?.is_regex} />Regex
          </label>
          <label className="check">
            <input type="checkbox" name="enabled" defaultChecked={rule?.enabled ?? true} />Enabled
          </label>
        </div>
        <div className="actions">
          {rule && <button type="button" className="btn" disabled={action.busy} onClick={onCancel}>Cancel</button>}
          <button className="btn primary" disabled={action.busy}>{rule ? 'Save rule' : 'Add rule'}</button>
        </div>
      </div>
      <ErrorNotice error={action.error} />
    </form>
  )
}

function Tester({ version }: { version: number }) {
  const [text, setText] = useState('')
  const [includeRules, setIncludeRules] = useState(true)
  const result = useLoad(
    () => text ? api.preview({ text, include_db_rules: includeRules }) : Promise.resolve(null),
    `${version}:${includeRules}:${text}`, text ? 350 : 0,
  )

  return (
    <section className="panel stack">
      <PanelTitle title="Live redaction tester" icon={ScanText}>
        <label className="check">
          <input type="checkbox" checked={includeRules} onChange={e => setIncludeRules(e.target.checked)} />
          Include dictionary
        </label>
      </PanelTitle>
      <label className="field">Test text
        <textarea rows={4} value={text} onChange={e => setText(e.target.value)} spellCheck={false} autoComplete="off"
          placeholder="Try a project name, an email address or an internal URL…" />
      </label>
      <div className="actions justify-between">
        <p className="help">The API previews substitutions as you type. No evidence card is saved.</p>
        {text && <button className="link" onClick={() => setText('')}>Clear text</button>}
      </div>
      {text && <LoadState resource={result} />}
      {result.data && <RedactionDiff preview={result.data} />}
    </section>
  )
}

export function Privacy() {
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
      <Heading title="Privacy Firewall" description="Replace private terms before sharing reviewed work with a model." />
      <section className="panel stack gap-5">
        <PanelTitle title="Local dictionary" icon={BookOpen}>
          {rules.data && <span className="badge">{rules.data.filter(rule => rule.enabled).length} enabled</span>}
        </PanelTitle>
        <RuleForm key={editing?.id ?? 'new'} rule={editing} onSave={save} onCancel={() => setEditing(undefined)} />
        <LoadState resource={rules} />
        <ErrorNotice error={action.error} />
        {rules.data && (rules.data.length ?
          <div className="table-wrap">
            <table className="records md:min-w-[540px]">
              <thead>
                <tr><th>Pattern</th><th>Replacement</th><th>Regex</th><th>Enabled</th><th className="text-right">Actions</th></tr>
              </thead>
              <tbody>
                {rules.data.map(rule => (
                  <tr key={rule.id} className={editing?.id === rule.id ? 'bg-wash' : ''}>
                    <td data-label="Pattern"><code className="whitespace-pre-wrap">{rule.pattern}</code></td>
                    <td data-label="Replacement"><code className="whitespace-pre-wrap">{rule.replacement}</code></td>
                    <td data-label="Regex">
                      <input type="checkbox" checked={rule.is_regex} disabled={locked}
                        aria-label={'Regex for ' + rule.pattern} onChange={() => toggle(rule, 'is_regex')} />
                    </td>
                    <td data-label="Enabled">
                      <input type="checkbox" checked={rule.enabled} disabled={locked}
                        aria-label={'Enabled for ' + rule.pattern} onChange={() => toggle(rule, 'enabled')} />
                    </td>
                    <td data-label="Actions">
                      <div className="actions justify-end gap-1">
                        <button className="icon-btn" disabled={locked} title="Edit rule"
                          aria-label={'Edit ' + rule.pattern} onClick={() => setEditing(rule)}>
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
            <Empty icon={ShieldCheck} title="No custom rules">
              Built-in checks for secrets, email addresses and internal hosts still apply.
            </Empty>
          </div>)}
      </section>
      <Tester version={version} />
    </>
  )
}
