import { AlertCircle, LoaderCircle, Trash2, X, type LucideIcon } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import type { Locale } from '../api/types'
import { localeTag, useI18n } from '../i18n'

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

export function ModelOption({ children }: { children: ReactNode }) {
  const { t } = useI18n()
  return (
    <label className="check">
      <input type="checkbox" name="use_llm" />
      <span>{t.common.useLLM} <span className="font-normal text-muted">· {children}</span></span>
    </label>
  )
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
