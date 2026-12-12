import { useState } from 'react'
import {
  ArrowRight, ArrowUpRight, BriefcaseBusiness, Cloud, Cpu, Database, FileText,
  FolderLock, History, LockKeyhole, MessagesSquare, Plus, RefreshCw, ShieldCheck,
} from 'lucide-react'
import { allPages, api } from '../api/client'
import type { LLMTier, PrivacyApprovalStatus, SystemStatus } from '../api/types'
import { dateTime, Empty, ErrorNotice, Heading, LoadState, PanelTitle } from '../components/ui'
import { useLoad } from '../hooks'

async function counts() {
  const [jobs, cards, resumes, questions] = await Promise.all([
    allPages(api.listJDs), allPages(api.listEvidence), allPages(api.listResumes), allPages(api.listQuestions),
  ])
  const byStatus = { approved_sanitized: 0, pending_review: 0, local_only: 0 }
  for (const card of cards) byStatus[card.privacy_status]++
  return { jobs: jobs.length, evidence: cards.length, resumes: resumes.length, interviews: questions.length, byStatus }
}

type Counts = Awaited<ReturnType<typeof counts>>
const shortcuts = [
  { key: 'jobs', label: 'Job descriptions', icon: BriefcaseBusiness, tone: 'bg-[#e5efff] text-[#375fb6]' },
  { key: 'evidence', label: 'Evidence cards', icon: FolderLock, tone: 'bg-wash text-accent' },
  { key: 'resumes', label: 'Resume versions', icon: FileText, tone: 'bg-[#f0eafe] text-[#754bb9]' },
  { key: 'interviews', label: 'Interview questions', icon: MessagesSquare, tone: 'bg-[#fff0df] text-[#aa591c]' },
] as const

const statuses: { key: PrivacyApprovalStatus; label: string; color: string }[] = [
  { key: 'approved_sanitized', label: 'Approved', color: '#10947d' },
  { key: 'pending_review', label: 'Pending review', color: '#eea534' },
  { key: 'local_only', label: 'Local only', color: '#8192b0' },
]

function EvidenceReview({ data }: { data?: Counts }) {
  const total = data?.evidence
  let offset = 0
  return (
    <section className="panel flex flex-col justify-between gap-5">
      <PanelTitle title="Evidence review">
        <a href="#evidence" className="link">Open vault <ArrowRight size={15} /></a>
      </PanelTitle>
      <div className="flex flex-wrap items-center justify-around gap-5 py-2">
        <div className="relative size-[138px] shrink-0">
          <svg aria-hidden="true" viewBox="0 0 120 120" className="size-full -rotate-90 fill-none">
            <circle cx="60" cy="60" r="52" stroke="#edf1f4" strokeWidth="12" />
            {data && total ? statuses.map(({ key, color }) => {
              const start = offset
              const percent = (data.byStatus[key] / total) * 100
              offset += percent
              return <circle key={key} cx="60" cy="60" r="52" pathLength="100" stroke={color}
                strokeWidth="12" strokeDasharray={`${percent} 100`} strokeDashoffset={-start} />
            }) : null}
          </svg>
          <div className="absolute inset-0 flex flex-col items-center justify-center">
            <strong className="text-[1.7rem] leading-tight tracking-tight">{total ?? '—'}</strong>
            <span className="text-xs text-muted">Total cards</span>
          </div>
        </div>
        <div className="w-full max-w-[245px] min-w-[150px] flex-1 space-y-1">
          {statuses.map(({ key, label, color }) => (
            <a className="flex items-center gap-2.5 rounded-md px-1.5 py-2 text-[.82rem] hover:bg-surface"
              href={`#evidence/${key}`} key={key}>
              <span className="dot" style={{ backgroundColor: color }} />
              <span className="flex-1">{label}</span>
              <strong className="tabular-nums">{data?.byStatus[key] ?? '—'}</strong>
            </a>
          ))}
        </div>
      </div>
      <div className="border-t pt-4 text-[.81rem] text-muted">
        {data?.byStatus.pending_review ?
          <a href="#evidence/pending_review" className="link">Review pending cards <ArrowRight size={15} /></a> :
          'Only approved cards are used for diagnosis and resumes.'}
      </div>
    </section>
  )
}

function Tier({ title, tier }: { title: string; tier: LLMTier }) {
  const Icon = title === 'Local tier' ? Cpu : Cloud
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 py-3 last:pb-0">
      <div className="flex w-28 items-center gap-2.5 text-[.83rem] font-medium">
        <Icon size={17} className="text-muted" />{title}
      </div>
      <span className="min-w-0 flex-1 text-right text-[.82rem]">
        <strong className="block font-mono text-[.8rem] font-medium">{tier.model}</strong>
        <span className="text-xs text-muted">{tier.provider} · {tier.is_local ? 'Local' : 'Remote'}</span>
      </span>
    </div>
  )
}

function SystemPanel({ status }: { status?: SystemStatus }) {
  const posture = status?.privacy_and_llm
  return (
    <section className="panel">
      <PanelTitle title="System & privacy">
        {posture &&
          <span className={`badge ${posture.privacy_strict_mode ? 'good' : 'warn'}`}>
            <ShieldCheck size={14} />Strict mode {posture.privacy_strict_mode ? 'on' : 'off'}
          </span>}
      </PanelTitle>
      {status && posture ?
        <div className="mt-3 divide-y">
          <div className="flex items-center justify-between gap-2 py-3 text-[.83rem] font-medium">
            <span className="actions"><Database size={17} className="text-muted" />Database</span>
            <span className={`actions gap-2 ${status.database_ok ? 'text-accent' : 'text-red-700'}`}>
              <span className="dot bg-current" />{status.database_ok ? 'Healthy' : 'Unavailable'}
            </span>
          </div>
          <div className="flex items-center justify-between gap-2 py-3 text-[.83rem] font-medium">
            <span className="actions"><LockKeyhole size={17} className="text-muted" />Sensitive data</span>
            <span className={posture.privacy_strict_mode && !posture.allow_cloud_for_sensitive ? 'text-accent' : 'text-amber-ink'}>
              {posture.allow_cloud_for_sensitive ? 'Cloud allowed' :
                posture.privacy_strict_mode ? 'Local only' : 'Locality not enforced'}
            </span>
          </div>
          <Tier title="Local tier" tier={posture.local_tier} />
          <Tier title="Cloud tier" tier={posture.cloud_tier} />
        </div> :
        <p className="my-6 text-muted">Waiting for the API to report database health and model routing.</p>}
    </section>
  )
}

function AuditLog({ refresh }: { refresh: number }) {
  const [tier, setTier] = useState('')
  const logs = useLoad(() => api.auditLogs({ limit: 10, tier: tier || undefined }), refresh + tier)
  return (
    <section className="panel overflow-hidden p-0 sm:p-0 lg:p-0">
      <div className="px-4 py-4 sm:px-6">
        <PanelTitle title="LLM audit log" icon={History}>
          <label className="w-fit">
            <span className="sr-only">Filter audit tier</span>
            <select className="min-h-8! py-1! text-xs!" value={tier} onChange={e => setTier(e.target.value)}>
              <option value="">All tiers</option>
              <option value="local_sensitive">Local sensitive</option>
              <option value="cloud_reasoning">Cloud reasoning</option>
            </select>
          </label>
        </PanelTitle>
      </div>
      <LoadState resource={logs} />
      {logs.data && (logs.data.length ?
        <div className="overflow-auto" role="region" aria-label="Recent model calls" tabIndex={0}>
          <table className="records md:min-w-[710px]">
            <thead><tr>
              <th className="pl-6">Task</th><th>Tier</th><th>Model / provider</th>
              <th>Sanitized approval</th><th className="text-right">Tokens</th><th className="pr-6 text-right">Time</th>
            </tr></thead>
            <tbody>
              {logs.data.map(log => (
                <tr key={log.id}>
                  <td data-label="Task" className="font-medium text-ink md:pl-6">{log.task_name.replaceAll('_', ' ')}</td>
                  <td data-label="Tier"><span className="tag">{log.tier === 'local_sensitive' ? 'Local sensitive' : 'Cloud reasoning'}</span></td>
                  <td data-label="Model"><div><span className="font-mono text-xs">{log.model}</span><p className="help">{log.provider}</p></div></td>
                  <td data-label="Sanitized approval">{log.sanitized_approved ? <span className="badge good">Approved</span> : 'No'}</td>
                  <td data-label="Tokens" className="text-right tabular-nums" title={`${log.prompt_tokens} input · ${log.completion_tokens} output`}>
                    {log.total_tokens.toLocaleString()}
                  </td>
                  <td data-label="Time" className="text-right whitespace-nowrap text-muted md:pr-6">{dateTime(log.created_at)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div> :
        <div className="border-t">
          <Empty icon={History} title={tier ? 'No calls for this tier' : 'No model calls yet'}>
            Recent model calls appear here with their routing and token counts.
          </Empty>
        </div>)}
    </section>
  )
}

export function Overview({ system }: { system: ReturnType<typeof useLoad<SystemStatus>> }) {
  const [refresh, setRefresh] = useState(0)
  const totals = useLoad(counts, String(refresh))
  function refreshAll() {
    system.reload()
    setRefresh(value => value + 1)
  }

  return (
    <>
      <Heading title="Overview" description="Your workspace, privacy settings and recent model activity.">
        <button className="btn" onClick={refreshAll} disabled={totals.busy || system.busy}>
          <RefreshCw size={15} />Refresh
        </button>
        <a className="btn primary" href="#jobs/add"><Plus size={17} />Add JD</a>
      </Heading>
      <ErrorNotice error={system.error || totals.error} retry={refreshAll} />
      <div className="grid grid-cols-2 gap-3 sm:gap-4 md:grid-cols-4">
        {shortcuts.map(({ key, label, icon: Icon, tone }) => (
          <a key={key} className="panel group flex flex-col gap-3 transition-shadow hover:shadow-md lg:p-5"
            href={`#${key}`}>
            <div className="flex items-center justify-between">
              <span className={`rounded-lg p-2.5 ${tone}`}><Icon size={19} /></span>
              <ArrowUpRight size={17} className="text-slate-400 group-hover:text-accent" />
            </div>
            <div>
              <strong className="block text-[1.85rem] leading-tight tracking-tight tabular-nums">
                {totals.data?.[key] ?? '—'}
              </strong>
              <span className="text-[.82rem] font-medium text-muted">{label}</span>
            </div>
          </a>
        ))}
      </div>
      <div className="grid gap-5 md:grid-cols-2 sm:gap-6">
        <SystemPanel status={system.data} />
        <EvidenceReview data={totals.data} />
      </div>
      {!system.error && <AuditLog refresh={refresh} />}
    </>
  )
}
