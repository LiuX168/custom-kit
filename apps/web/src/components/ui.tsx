import { AlertCircle, LoaderCircle, Trash2, X, type LucideIcon } from 'lucide-react'
import { createContext, useContext, useState, type ReactNode } from 'react'
import type { CloudModelSettings, CloudProviderName, CloudProviderProfile, Locale, ReasoningEffort } from '../api/types'
import { localeTag, useI18n } from '../i18n'

const CloudProvidersContext = createContext<CloudProviderProfile[]>([])

export function CloudProvidersProvider({ providers, children }: {
  providers: CloudProviderProfile[]
  children: ReactNode
}) {
  return <CloudProvidersContext.Provider value={providers}>{children}</CloudProvidersContext.Provider>
}

export function useCloudProviders() {
  return useContext(CloudProvidersContext)
}

export function Heading({ title, description, children }: {
  title: string
  description: string
  children?: ReactNode
}) {
  return (
    <header className="flex flex-wrap items-center justify-between gap-4 pb-1">
      <div>
        <h1>{title}</h1>
        <p className="mt-1.5 text-muted">{description}</p>
      </div>
      {children && <div className="actions">{children}</div>}
    </header>
  )
}

export function PanelTitle({ title, icon: Icon, children }: {
  title: string
  icon?: LucideIcon
  children?: ReactNode
}) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <h2 className="flex items-center gap-2.5">
        {Icon && <Icon size={18} className="text-muted" />}
        {title}
      </h2>
      {children}
    </div>
  )
}

export function Empty({ icon: Icon, title, children }: {
  icon: LucideIcon
  title: string
  children: ReactNode
}) {
  return (
    <div className="flex flex-col items-center gap-2 px-4 py-9 text-center">
      <span className="mb-1 rounded-xl bg-surface p-3 text-muted"><Icon size={23} /></span>
      <h3>{title}</h3>
      <div className="max-w-md text-sm text-muted">{children}</div>
    </div>
  )
}

export function ErrorNotice({ error, retry }: { error?: string; retry?: () => void }) {
  const { t } = useI18n()
  if (!error) return null
  return (
    <div role="alert" className="notice border-red-200 bg-red-50 text-red-900">
      <AlertCircle size={17} />
      <span className="flex-1">{error}</span>
      {retry && <button type="button" className="font-semibold underline" onClick={retry}>{t.common.retry}</button>}
    </div>
  )
}

export function LoadState({ resource }: {
  resource: { error?: string; busy: boolean; data?: unknown; reload: () => void }
}) {
  const { t } = useI18n()
  if (resource.busy && resource.data === undefined) {
    return (
      <div role="status" className="flex items-center justify-center gap-2 py-7 text-sm text-muted">
        <LoaderCircle size={16} className="motion-safe:animate-spin" />{t.common.loading}
      </div>
    )
  }
  return <ErrorNotice error={resource.error} retry={resource.reload} />
}

export function Close({ onClick, label }: { onClick: () => void; label?: string }) {
  const { t } = useI18n()
  const name = label ?? t.common.close
  return (
    <button type="button" className="icon-btn" onClick={onClick} aria-label={name} title={name}>
      <X size={18} />
    </button>
  )
}

export function DeleteButton({ name, onDelete, disabled }: {
  name: string
  onDelete: () => void
  disabled: boolean
}) {
  const { t } = useI18n()
  const [confirm, setConfirm] = useState(false)
  if (!confirm) return (
    <button className="icon-btn hover:bg-red-50 hover:text-red-700" type="button"
      aria-label={t.common.delete + ' ' + name} title={t.common.delete} disabled={disabled} onClick={() => setConfirm(true)}>
      <Trash2 size={16} />
    </button>
  )
  return (
    <div className="actions">
      <button className="btn small danger" type="button" disabled={disabled} onClick={onDelete}>
        {t.common.confirmDelete}
      </button>
      <button className="link" type="button" onClick={() => setConfirm(false)}>{t.common.cancel}</button>
    </div>
  )
}

export function Tags({ items, tone = '' }: { items: string[]; tone?: string }) {
  if (!items.length) return null
  return (
    <div className="flex flex-wrap gap-1.5">
      {items.map((item, i) => <span className={`tag ${tone}`} key={i}>{item}</span>)}
    </div>
  )
}

const compactInput = 'min-h-8! max-w-full py-1! text-xs!'

export function CloudProviderSelect({ value, onChange, name, disabled }: {
  value?: string
  onChange?: (value: CloudProviderName | '') => void
  name?: string
  disabled?: boolean
}) {
  const { t } = useI18n()
  const providers = useCloudProviders()
  if (!providers.length) return null
  return (
    <select name={name} aria-label={t.common.modelProvider} disabled={disabled}
      className={compactInput}
      value={value} onChange={onChange ? event => onChange(event.target.value as CloudProviderName | '') : undefined}>
      <option value="">{t.common.defaultProvider}</option>
      {providers.map(item => (
        <option key={item.id} value={item.id} disabled={!item.configured}>
          {item.label} · {item.model} ({item.configured ? t.common.configured : t.common.notConfigured})
        </option>
      ))}
    </select>
  )
}

const customOption = '__custom__'

function ModelSelect({ profile, model, disabled, commitOnBlur, onChange }: {
  profile: CloudProviderProfile
  model?: string | null
  disabled?: boolean
  commitOnBlur?: boolean
  onChange: (model: string | null) => void
}) {
  const { t: { common } } = useI18n()
  const models = profile.available_models ?? []
  const [draft, setDraft] = useState<string>()
  const custom = draft !== undefined || (model != null && !models.includes(model))

  function select(value: string) {
    const editing = value === customOption
    setDraft(editing ? '' : undefined)
    if (!editing) onChange(value || null)
    else if (!commitOnBlur) onChange('')
  }

  // A live session saves a finished model ID in one PATCH, never a partial name.
  function commit() {
    if (!commitOnBlur || draft === undefined) return
    const next = draft.trim()
    setDraft(undefined)
    if (next && next !== model) onChange(next)
  }

  return (
    <>
      <label className="field flex-[1_1_12rem] gap-1 text-xs text-muted">{common.modelName}
        <select aria-label={common.modelName} name={custom ? undefined : 'llm_model'} className={compactInput}
          disabled={disabled} value={custom ? customOption : model ?? ''} onChange={e => select(e.target.value)}>
          <option value="">{common.modelDefault(profile.model)}</option>
          {models.map(name => <option key={name} value={name}>{name}</option>)}
          <option value={customOption}>{common.customModel}</option>
        </select>
      </label>
      {custom && <label className="field flex-[1_1_12rem] gap-1 text-xs text-muted">{common.customModelName}
        <input name="llm_model" className={compactInput} autoComplete="off" spellCheck={false}
          disabled={disabled} required pattern=".*\S.*" value={draft ?? model ?? ''} autoFocus={draft !== undefined}
          placeholder={commitOnBlur ? common.commitModel : profile.model}
          onChange={e => {
            setDraft(e.target.value)
            if (!commitOnBlur) onChange(e.target.value)
          }}
          onBlur={commit} onKeyDown={e => {
            if (commitOnBlur && e.key === 'Enter' && !e.nativeEvent.isComposing) e.currentTarget.blur()
          }} />
      </label>}
    </>
  )
}

export function CloudModelControls({ value, onChange, disabled, commitOnBlur }: {
  value?: CloudModelSettings
  onChange?: (patch: CloudModelSettings) => void
  disabled?: boolean
  commitOnBlur?: boolean
}) {
  const { t: { common } } = useI18n()
  const providers = useCloudProviders()
  const [local, setLocal] = useState<CloudModelSettings>({})
  if (!providers.length) return null
  const { llm_provider, llm_model, reasoning_effort } = value ?? local
  const resolve = (id?: CloudProviderName | null) =>
    providers.find(item => id ? item.id === id : item.is_default && item.configured)
  const active = resolve(llm_provider)
  const update = onChange ?? ((patch: CloudModelSettings) => setLocal({ ...local, ...patch }))

  function changeProvider(id: CloudProviderName | '') {
    const reset = active?.id !== resolve(id || null)?.id
    update({
      llm_provider: id || null,
      ...(reset && llm_model != null && { llm_model: null }),
      ...(reset && reasoning_effort && { reasoning_effort: null }),
    })
  }

  return (
    <div className="flex min-w-0 flex-wrap items-end gap-2">
      <label className="field flex-[1_1_15rem] gap-1 text-xs text-muted">{common.modelProvider}
        <CloudProviderSelect name="llm_provider" value={llm_provider ?? ''} disabled={disabled} onChange={changeProvider} />
      </label>
      {active && <ModelSelect key={active.id} profile={active} model={llm_model} disabled={disabled}
        commitOnBlur={commitOnBlur} onChange={model => update({ llm_model: model })} />}
      {!!active?.supported_efforts?.length &&
        <label className="field flex-[1_1_10rem] gap-1 text-xs text-muted">{common.reasoningEffort}
          <select name="reasoning_effort" aria-label={common.reasoningEffort} className={compactInput}
            disabled={disabled} value={reasoning_effort ?? ''}
            onChange={e => update({ reasoning_effort: (e.target.value || null) as ReasoningEffort | null })}>
            <option value="">{common.modelDefault(active.reasoning_effort)}</option>
            {active.supported_efforts.map(effort =>
              <option key={effort} value={effort}>{common.efforts[effort]}</option>)}
          </select>
        </label>}
    </div>
  )
}

export function ModelOption({ children, options }: { children: ReactNode; options?: ReactNode }) {
  const { t } = useI18n()
  const [enabled, setEnabled] = useState(false)
  return (
    <div className="stack gap-2">
      <label className="check">
        <input type="checkbox" name="use_llm" checked={enabled} onChange={e => setEnabled(e.target.checked)} />
        <span>{t.common.useLLM} <span className="font-normal text-muted">· {children}</span></span>
      </label>
      {enabled && <div className="stack gap-2 pl-6">
        <CloudModelControls />
        {options}
      </div>}
    </div>
  )
}

export function providerField(fields: FormData): CloudProviderName | undefined {
  const value = textField(fields, 'llm_provider')
  return value ? value as CloudProviderName : undefined
}

export function modelOverrides({ llm_provider, llm_model, reasoning_effort }: CloudModelSettings): {
  llm_provider?: CloudProviderName
  llm_model?: string
  reasoning_effort?: ReasoningEffort
} {
  const model = llm_model?.trim()
  return {
    ...(llm_provider && { llm_provider }),
    ...(model && { llm_model: model }),
    ...(reasoning_effort && { reasoning_effort }),
  }
}

export function modelFields(fields: FormData) {
  return modelOverrides({
    llm_provider: providerField(fields),
    llm_model: textField(fields, 'llm_model'),
    reasoning_effort: (textField(fields, 'reasoning_effort') || null) as ReasoningEffort | null,
  })
}

export function textField(fields: FormData, name: string) {
  return String(fields.get(name) ?? '').trim()
}

export function splitList(value: string) {
  return [...new Set(value.split(/[,，、\n]/).map(v => v.trim()).filter(Boolean))]
}

export function dateTime(value: string, locale: Locale) {
  // SQLite can return the API's UTC timestamps without a zone suffix.
  const date = new Date(/Z|[+-]\d\d:\d\d$/.test(value) ? value : value + 'Z')
  return date.toLocaleString(localeTag(locale), {
    month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit',
  })
}
