import { useEffect, useRef } from 'react'
import { Check, ChevronRight, ShieldCheck, Terminal } from 'lucide-react'
import type { DiscoveryMessage } from '../api/types'
import { useI18n } from '../i18n'

type Entry = { message: DiscoveryMessage; result?: DiscoveryMessage }

function pairTools(messages: DiscoveryMessage[]) {
  const entries: Entry[] = []
  const pending = new Map<string, Entry>()
  for (const message of messages) {
    const id = message.tool_call_id
    if (message.role === 'tool_result' && id) {
      const call = pending.get(id)
      if (call) {
        call.result = message
        pending.delete(id)
        continue
      }
    }
    const entry = { message }
    if (message.role === 'tool_call') pending.set(id ?? message.id, entry)
    entries.push(entry)
  }
  return entries
}

function preview(value: string, limit: number) {
  return value.length > limit ? value.slice(0, limit) + '…' : value
}

function Redactions({ count }: { count: number }) {
  const { t: { discovery: d } } = useI18n()
  return count > 0 && <span className="badge good"><ShieldCheck size={12} />{d.redacted(count)}</span>
}

function ToolTrace({ message, result }: Entry) {
  const { t: { discovery: d } } = useI18n()
  const args = message.tool_args
  const output = message.role === 'tool_result' ? message : result
  const summary = args && [args.repo, args.path, args.query, args.mode, args.command, args.title]
    .filter(value => typeof value === 'string').join(' · ')
  return (
    <details className="group rounded-lg border bg-surface px-3 py-2.5 text-xs">
      <summary className="flex list-none items-center gap-2 text-muted">
        <ChevronRight size={14} className="group-open:rotate-90" />
        <Terminal size={15} />
        <span className="actions min-w-0 flex-1 gap-1.5">
          <span className="min-w-0 flex-1 basis-36">
            <code className="text-ink">{message.tool_name ?? output?.tool_name ?? d.tool}</code>
            {summary && <span className="mt-0.5 block truncate font-normal">{preview(summary, 100)}</span>}
          </span>
          <Redactions count={output?.redacted_count ?? 0} />
        </span>
        {output && <Check size={14} className="text-accent" />}
      </summary>
      {args && <>
        <p className="eyebrow">{d.args}</p>
        <pre className="mt-1 mb-2 max-h-28 overflow-auto text-xs">{preview(JSON.stringify(args, null, 2), 1000)}</pre>
      </>}
      {output && <>
        <p className="eyebrow">{d.output}</p>
        <pre className="mt-1 max-h-52 overflow-auto rounded-md bg-white p-2.5 text-xs">{preview(output.content, 2400)}</pre>
      </>}
    </details>
  )
}

export function DiscoveryTimeline({ messages }: { messages: DiscoveryMessage[] }) {
  const { t: { discovery: d } } = useI18n()
  const log = useRef<HTMLDivElement>(null)
  const follow = useRef(true)
  useEffect(() => {
    const node = log.current
    if (node && (follow.current || messages.at(-1)?.role === 'user')) node.scrollTop = node.scrollHeight
  }, [messages])

  return (
    <div className="stack max-h-[50dvh] gap-2.5 overflow-y-auto px-1 py-1" ref={log}
      role="log" aria-label={d.timeline} tabIndex={0} onScroll={({ currentTarget: node }) => {
        follow.current = node.scrollHeight - node.clientHeight - node.scrollTop < 40
      }}>
      {pairTools(messages).map(({ message, result }) => {
        if (message.role === 'tool_call' || message.role === 'tool_result') {
          return <ToolTrace key={message.id} message={message} result={result} />
        }
        const user = message.role === 'user'
        return (
          <div key={message.id} className={user ? 'max-w-[90%] self-end rounded-xl rounded-br-sm bg-wash px-4 py-3' : 'py-2'}>
            <div className="actions mb-1 gap-2">
              <span className={`eyebrow ${user ? 'text-accent' : ''}`}>{d[message.role]}</span>
              <Redactions count={message.redacted_count} />
            </div>
            <p className="summary">{message.content}</p>
          </div>
        )
      })}
    </div>
  )
}
