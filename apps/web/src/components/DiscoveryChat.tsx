import { useEffect, useRef, useState } from 'react'
import { ArrowUpRight, Check, LoaderCircle, Send, ShieldQuestion, Square, X } from 'lucide-react'
import { api, ApiError } from '../api/client'
import type {
  CommandApprovalRequest, DiscoveryEvent, DiscoveryMessageRequest, DiscoverySessionRead, PendingCommandApproval,
} from '../api/types'
import { useI18n } from '../i18n'
import { DiscoveryTimeline } from './DiscoveryTimeline'
import { ErrorNotice, modelOverrides } from './ui'

function Approval({ pending, busy, onResolve }: {
  pending: PendingCommandApproval
  busy: boolean
  onResolve: (body: CommandApprovalRequest) => void
}) {
  const { t: { discovery: d } } = useI18n()
  const [note, setNote] = useState('')
  const resolve = (approved: boolean) => onResolve({ approved, note: note.trim() || null })
  return (
    <section className="stack gap-3 rounded-xl border border-amber-200 bg-amber-wash p-4">
      <div className="actions justify-between">
        <h3 className="flex items-center gap-2 text-amber-ink"><ShieldQuestion size={17} />{d.approval}</h3>
        <span className="tag bg-white">{pending.repo}</span>
      </div>
      <pre className="rounded-lg bg-ink p-3 text-white"><code>{pending.command}</code></pre>
      {pending.reason && <p className="summary"><strong>{d.reason}</strong> · {pending.reason}</p>}
      <label className="field">{d.note}
        <input maxLength={1000} value={note} onChange={event => setNote(event.target.value)} disabled={busy} />
      </label>
      <div className="actions">
        <button type="button" className="btn small primary" disabled={busy} onClick={() => resolve(true)}>
          <Check size={15} />{d.approve}
        </button>
        <button type="button" className="btn small" disabled={busy} onClick={() => resolve(false)}>
          <X size={15} />{d.deny}
        </button>
      </div>
    </section>
  )
}

function applyEvent(session: DiscoverySessionRead, event: DiscoveryEvent): DiscoverySessionRead {
  switch (event.event) {
    case 'done': return event.data
    case 'error': return session
    case 'approval_required': return { ...session, pending_approval: event.data, status: 'waiting_approval' }
    case 'draft_card': return { ...session, draft_cards: [...session.draft_cards, event.data] }
    default: return {
      ...session, messages: [...session.messages, event.data], pending_approval: null, status: 'idle',
    }
  }
}

export function DiscoveryChat({ session, busy, streaming, error, onChange, onTurn }: {
  session: DiscoverySessionRead
  busy: boolean
  streaming: boolean
  error?: string
  onChange: (session: DiscoverySessionRead) => void
  onTurn: (task: () => Promise<void>) => void
}) {
  const { t: { discovery: d, common } } = useI18n()
  const [message, setMessage] = useState('')
  const [cancelled, setCancelled] = useState(false)
  const stream = useRef<AbortController | null>(null)
  const composer = useRef<HTMLTextAreaElement>(null)
  useEffect(() => () => {
    stream.current?.abort()
    stream.current = null
  }, [])

  function start(body: DiscoveryMessageRequest | CommandApprovalRequest) {
    onTurn(async () => {
      const controller = new AbortController()
      stream.current = controller
      setCancelled(false)
      let current = session
      let failure: ApiError | undefined
      let complete = false
      function receive(event: DiscoveryEvent) {
        if (event.event === 'error') {
          const { detail, error_code } = event.data
          failure = new ApiError(t => t.errors.detail(detail, error_code), 200, error_code)
          return
        }
        if (event.event === 'user') setMessage('')
        if (event.event === 'done') complete = true
        current = applyEvent(current, event)
        onChange(current)
      }
      try {
        const turn = session.privacy_mode === 'local_only' ? body : { ...body, ...modelOverrides(session) }
        if ('approved' in turn) await api.streamDiscoveryApproval(session.id, turn, receive, controller.signal)
        else await api.streamDiscoveryMessage(session.id, turn, receive, controller.signal)
        if (failure) throw failure
      } catch (error) {
        if (!stream.current) return
        // Tools and drafts are provisional until the server persists the end of the turn.
        if (!complete && (current !== session || controller.signal.aborted)) {
          const persisted = await api.getDiscoverySession(session.id).catch(() => session)
          if (stream.current) onChange(persisted)
        }
        if (!controller.signal.aborted) throw error
        setCancelled(true)
      } finally {
        stream.current = null
      }
    })
  }

  const prompts = [d.architecture, session.target_jd_id ? d.match : d.history, d.testing]
  return (
    <>
      {session.messages.length > 0 ? <DiscoveryTimeline messages={session.messages} /> :
        <div className="stack items-start gap-2 py-2">
          <h3 className="mb-1">{d.starters}</h3>
          {prompts.map(prompt =>
            <button className="btn max-w-full text-left" type="button" key={prompt} disabled={busy}
              onClick={() => { setMessage(prompt); composer.current?.focus() }}>
              {prompt}<ArrowUpRight size={15} className="text-accent" />
            </button>)}
        </div>}
      {streaming &&
        <div className="actions justify-between rounded-lg bg-surface px-3 py-2">
          <span role="status" className="actions text-accent">
            <LoaderCircle size={16} className="motion-safe:animate-spin" />{d.running}
          </span>
          <button type="button" className="btn small" onClick={() => stream.current?.abort()}>
            <Square size={13} />{common.cancel}
          </button>
        </div>}
      {cancelled && <p role="status" className="help">{d.cancelled}</p>}
      <ErrorNotice error={error} />
      {session.pending_approval ?
        <Approval key={session.pending_approval.tool_call_id} pending={session.pending_approval}
          busy={busy} onResolve={start} /> :
        <form className="stack gap-2 border-t pt-4" onSubmit={event => {
          event.preventDefault()
          if (message.trim() && !busy) start({ message: message.trim() })
        }}>
          <textarea aria-label={d.message} ref={composer} rows={3} maxLength={6000} placeholder={d.placeholder}
            required value={message} onChange={event => setMessage(event.target.value)} disabled={streaming}
            onKeyDown={event => {
              if ((event.ctrlKey || event.metaKey) && event.key === 'Enter' && !event.nativeEvent.isComposing) {
                event.preventDefault()
                event.currentTarget.form?.requestSubmit()
              }
            }} />
          <div className="actions justify-between">
            <span className="help text-xs">{d.shortcut}</span>
            <button className="btn primary" disabled={busy || !message.trim()}><Send size={15} />{d.send}</button>
          </div>
        </form>}
    </>
  )
}
