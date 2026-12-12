import type { ReactNode } from 'react'
import { ArrowRight } from 'lucide-react'
import type { RedactionPreviewResponse } from '../api/types'
import { useI18n } from '../i18n'

// Findings arrive in source order, without offsets. Keep both versions as plain text.
function highlighted(preview: RedactionPreviewResponse) {
  const { original_text: before, redacted_text: after } = preview
  const left: ReactNode[] = []
  const right: ReactNode[] = []
  let from = 0
  let to = 0
  for (const [i, { matched_text, replacement }] of preview.findings.entries()) {
    const index = before.indexOf(matched_text, from)
    const same = before.slice(from, index)
    if (index < 0 || !after.startsWith(same + replacement, to)) return [before, after]
    left.push(same, <mark key={i} className="bg-[#ffe0da] text-red-900">{matched_text}</mark>)
    right.push(same, <mark key={i} className="bg-[#c6f2df] text-emerald-900">{replacement}</mark>)
    from = index + matched_text.length
    to += same.length + replacement.length
  }
  left.push(before.slice(from))
  right.push(after.slice(to))
  return [left, right]
}

export function RedactionDiff({ preview }: { preview: RedactionPreviewResponse }) {
  const { t: { privacy } } = useI18n()
  const [original, redacted] = highlighted(preview)
  return (
    <div className="stack">
      <div className="actions justify-between">
        <h3>{privacy.preview}</h3>
        <span className={`badge ${preview.has_changes ? 'warn' : 'good'}`}>
          {privacy.findings(preview.redacted_count)}
        </span>
      </div>
      <div className="grid gap-3 md:grid-cols-2">
        <div className="min-w-0 rounded-lg border bg-surface p-3.5">
          <p className="eyebrow mb-2">{privacy.original}</p>
          <pre className="max-h-64 overflow-auto">{original}</pre>
        </div>
        <div className="min-w-0 rounded-lg border border-[#cde5dc] bg-[#f3faf7] p-3.5">
          <p className="eyebrow mb-2 text-accent">{privacy.redacted}</p>
          <pre className="max-h-64 overflow-auto">{redacted}</pre>
        </div>
      </div>
      {preview.findings.length > 0 &&
        <ol className="max-h-64 divide-y overflow-auto text-[.81rem]">
          {preview.findings.map((item, i) =>
            <li key={i} className="flex flex-wrap items-center gap-2 py-2">
              <span className="tag">{privacy.category(item.category)}</span>
              <code className="whitespace-pre-wrap">{item.matched_text}</code>
              <ArrowRight size={14} className="text-muted" />
              <code className="whitespace-pre-wrap text-accent">{item.replacement}</code>
            </li>)}
        </ol>}
    </div>
  )
}
