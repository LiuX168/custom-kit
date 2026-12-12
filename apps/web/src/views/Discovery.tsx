import { useState } from 'react'
import { BriefcaseBusiness, Files, FolderGit2, FolderSearch, History, Plus } from 'lucide-react'
import { allPages, api } from '../api/client'
import type {
  DiscoveryPrivacyMode, DiscoverySessionCreate, DiscoverySessionRead, DraftEvidenceCard,
} from '../api/types'
import { DiscoveryChat } from '../components/DiscoveryChat'
import { DiscoveryDraft } from '../components/DiscoveryDraft'
import { DiscoverySessionForm } from '../components/DiscoverySessionForm'
import { pairs } from '../components/EvidenceForm'
import {
  CloudProviderSelect, DeleteButton, Empty, ErrorNotice, Heading, LoadState, PanelTitle, splitList, textField,
} from '../components/ui'
import { useAction, useLoad } from '../hooks'
import { useI18n } from '../i18n'

function PrivacyBadge({ mode }: { mode: DiscoveryPrivacyMode }) {
  const { t: { discovery: d } } = useI18n()
  const tone = mode === 'cloud_direct' ? 'warn' : mode === 'local_only' ? 'good' : ''
  return <span className={`badge ${tone}`} title={d.modes[mode]}>{d.badges[mode]}</span>
}

function SessionList({ sessions, selected, busy, onSelect, onDelete }: {
  sessions: DiscoverySessionRead[]
  selected?: string
  busy: boolean
  onSelect: (id: string) => void
  onDelete: (id: string) => void
}) {
  const { t: { discovery: d } } = useI18n()
  return (
    <aside className="panel stack p-4 sm:p-4 lg:p-4">
      <PanelTitle title={d.sessions} icon={History}><span className="badge">{sessions.length}</span></PanelTitle>
      <ul className="grid max-h-48 gap-2 overflow-y-auto p-1 sm:grid-cols-2 md:grid-cols-3 xl:max-h-[66dvh] xl:grid-cols-1">
        {sessions.map(session => (
          <li key={session.id} className={`flex flex-wrap items-start gap-1 rounded-lg border p-2 ${selected === session.id
            ? 'border-accent/40 bg-wash' : 'hover:bg-surface'}`}>
            <button type="button" className="min-w-0 flex-1 basis-32 space-y-1.5 rounded-md p-1 text-left"
              disabled={busy} aria-pressed={selected === session.id} onClick={() => onSelect(session.id)}>
              <strong className="line-clamp-2">{session.title}</strong>
              <span className="actions gap-1.5 text-xs text-muted">
                {d.repos(session.repo_paths.length)}
                <PrivacyBadge mode={session.privacy_mode} />
                {session.pending_approval && <span className="badge warn">{d.status.waiting_approval}</span>}
              </span>
            </button>
            <DeleteButton name={session.title} disabled={busy} onDelete={() => onDelete(session.id)} />
          </li>
        ))}
      </ul>
    </aside>
  )
}

type QuickSettings = Partial<Pick<DiscoverySessionRead, 'auto_approve_commands' | 'llm_provider'>>

function SessionHeader({ session, job, busy, streaming, onUpdate }: {
  session: DiscoverySessionRead
  job?: string
  busy: boolean
  streaming: boolean
  onUpdate: (body: QuickSettings) => void
}) {
  const { t: { discovery: d, resume } } = useI18n()
  return (
    <header className="stack gap-3 border-b pb-4">
      <PanelTitle title={session.title} icon={FolderSearch}>
        {!streaming && <span className={`badge ${session.pending_approval ? 'warn' : ''}`}>{d.status[session.status]}</span>}
      </PanelTitle>
      <div className="actions gap-1.5">
        {Object.entries(session.repo_aliases).map(([alias, path]) =>
          <span className="tag" key={alias} title={path}><FolderGit2 size={13} />{alias}</span>)}
        <PrivacyBadge mode={session.privacy_mode} />
        {session.target_jd_id && <span className="tag good"><BriefcaseBusiness size={13} />
          {resume.targetJD} · {job ?? session.target_jd_id}
        </span>}
      </div>
      <div className="actions justify-between">
        <label className="check" title={d.commandHint}>
          <input type="checkbox" checked={session.auto_approve_commands} disabled={busy}
            onChange={event => onUpdate({ auto_approve_commands: event.target.checked })} />
          {d.autoApprove}
        </label>
        {session.privacy_mode !== 'local_only' &&
          <div className="max-w-full">
            <CloudProviderSelect value={session.llm_provider ?? ''} disabled={busy}
              onChange={provider => onUpdate({ llm_provider: provider || null })} />
          </div>}
      </div>
    </header>
  )
}

type Operation = 'create' | 'delete' | 'settings' | 'turn' | { draft: string }

export function Discovery() {
  const { t: { nav, discovery: d, errors } } = useI18n()
  const sessions = useLoad(() => allPages(api.listDiscoverySessions))
  const jobs = useLoad(() => allPages(api.listJDs))
  const [selected, setSelected] = useState<string>()
  const [showForm, setShowForm] = useState<boolean>()
  const list = sessions.data ?? []
  const active = list.find(item => item.id === selected) ?? list[0]
  const creating = showForm ?? sessions.data?.length === 0
  const target = jobs.data?.find(job => job.id === active?.target_jd_id)

  // Writes and turns replace session snapshots. Serialize them so a late snapshot
  // cannot overwrite a draft save, a settings change or an approval.
  const action = useAction()
  const [operation, setOperation] = useState<Operation>()
  const streaming = operation === 'turn' && action.busy
  function run(next: Operation, task: () => Promise<void>) {
    if (action.busy) return
    setOperation(next)
    action.run(task)
  }
  function select(id?: string) {
    setOperation(undefined)
    setSelected(id)
    setShowForm(false)
  }
  function replace(next: DiscoverySessionRead) {
    sessions.update(items => items.map(item => item.id === next.id ? next : item))
  }
  function create(body: DiscoverySessionCreate) {
    run('create', async () => {
      const created = await api.createDiscoverySession(body)
      sessions.update(items => [created, ...items])
      select(created.id)
    })
  }
  function remove(id: string) {
    run('delete', async () => {
      await api.deleteDiscoverySession(id)
      sessions.update(items => items.filter(item => item.id !== id))
      if (list.length === 1) setShowForm(true)
    })
  }
  function update(body: QuickSettings) {
    run('settings', async () => {
      replace({ ...active, ...body })
      try {
        replace(await api.updateDiscoverySession(active.id, body))
      } catch (error) {
        replace(active)
        throw error
      }
    })
  }
  function save(card: DraftEvidenceCard, fields?: FormData) {
    run({ draft: card.id }, async () => {
      const edits = fields ? {
        title: textField(fields, 'title'),
        summary: textField(fields, 'summary'),
        tech_stack: splitList(textField(fields, 'tech_stack')),
        metrics: pairs(fields, errors),
      } : {}
      const { evidence } = await api.saveDiscoveryDraft(active.id, card.id, edits)
      replace({
        ...active,
        draft_cards: active.draft_cards.map(item => item.id === card.id
          ? { ...item, ...edits, saved_evidence_id: evidence.id } : item),
      })
    })
  }

  return (
    <>
      <Heading title={nav.discovery} description={d.description}>
        {!creating &&
          <button type="button" className="btn primary" disabled={action.busy || !sessions.data}
            onClick={() => { setOperation(undefined); setShowForm(true) }}>
            <Plus size={16} />{d.new}
          </button>}
      </Heading>
      <LoadState resource={sessions} />
      <ErrorNotice error={jobs.error} retry={jobs.reload} />
      {operation === 'delete' && <ErrorNotice error={action.error} />}
      {sessions.data &&
        <div className={`grid min-w-0 items-start gap-5 ${list.length ? 'xl:grid-cols-[15rem_minmax(0,1fr)]' : ''}`}>
          {list.length > 0 &&
            <SessionList sessions={list} selected={creating ? undefined : active.id} busy={action.busy}
              onSelect={select} onDelete={remove} />}
          {creating ?
            <DiscoverySessionForm jobs={jobs.data ?? []} busy={action.busy}
              error={operation === 'create' ? action.error : undefined} onCreate={create}
              onClose={() => select(active?.id)} /> :
            active ?
              <div key={active.id} className="grid min-w-0 items-start gap-5 md:grid-cols-[minmax(0,1fr)_minmax(18rem,34%)]">
                <section className="panel stack">
                  <SessionHeader session={active} busy={action.busy} streaming={streaming} job={target?.title} onUpdate={update} />
                  {operation === 'settings' && <ErrorNotice error={action.error} />}
                  <DiscoveryChat session={active} busy={action.busy} streaming={streaming}
                    error={operation === 'turn' ? action.error : undefined} onChange={replace}
                    onTurn={task => run('turn', task)} />
                </section>
                <section className="panel stack" aria-label={d.drafts}>
                  <PanelTitle title={d.drafts} icon={Files}>
                    <span className="badge" aria-live="polite">{active.draft_cards.length}</span>
                  </PanelTitle>
                  {!active.draft_cards.length &&
                    <Empty title={d.noDrafts} icon={Files}>{d.draftsHint}</Empty>}
                  {active.draft_cards.map(card => {
                    const saving = typeof operation === 'object' && operation.draft === card.id
                    return <DiscoveryDraft key={card.id} card={card} busy={action.busy}
                      saving={saving && action.busy} error={saving ? action.error : undefined}
                      onSave={fields => save(card, fields)} />
                  })}
                </section>
              </div> :
              <section className="panel"><Empty icon={FolderSearch} title={d.empty}>{d.start}</Empty></section>}
        </div>}
    </>
  )
}
