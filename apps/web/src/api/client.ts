import { messages, readLocale, type Messages } from '../i18n'
import type {
  CandidateProfileRead, CandidateProfileUpdate,
  CommandApprovalRequest, DiagnosisRequest, DiagnosisResult, DiscoveryEvent, DiscoveryMessageRequest,
  DiscoverySessionCreate, DiscoverySessionRead, DiscoverySessionUpdate, DraftSaveRequest,
  EvidenceApprovalUpdate, EvidenceCreate,
  EvidenceRead, EvidenceScanResult, EvidenceSourceType, EvidenceUpdate, GitScanRequest,
  InterviewGenerateRequest, InterviewPracticeFeedback, InterviewPracticeRequest, InterviewQuestionRead,
  InterviewQuestionUpdate, InterviewRetrospectiveRequest, InterviewRetrospectiveResult,
  JDBatchParseRequest, JDBatchParseResult, JDCreate, JDParseRequest, JDParseResult, JDRead,
  LLMAuditLogRead, Locale, MetricPrompt,
  PrivacyApprovalStatus, PrivacyRuleCreate, PrivacyRuleRead, PrivacyRuleUpdate,
  RedactionPreviewRequest, RedactionPreviewResponse, ResumeDensity, ResumeExemplarImportRequest,
  ResumeExemplarRead, ResumeExemplarUpdate, ResumeExportFormat, ResumeGenerateRequest,
  ResumeTemplateName, ResumeUpdate, ResumeVersionRead, RoleProfileResponse, SystemStatus,
} from './types'

const base = (import.meta.env.VITE_API_BASE_URL ?? '').trim().replace(/\/+$/, '')
const root = base.endsWith('/api/v1') ? base : base.endsWith('/api') ? base + '/v1' : base + '/api/v1'
const id = encodeURIComponent

type Page = { limit?: number; offset?: number }
type Query = Record<string, string | number | boolean | undefined>

function url(path: string, query: Query = {}) {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(query)) {
    if (value !== undefined) params.set(key, String(value))
  }
  return root + path + (params.size ? '?' + params : '')
}

export class ApiError extends Error {
  constructor(readonly describe: (t: Messages) => string, readonly status: number, readonly code?: string) {
    super(describe(messages[readLocale()]))
    this.name = 'ApiError'
  }
}

function errorDetail(detail: unknown): string | undefined {
  if (typeof detail === 'string') return detail
  if (!Array.isArray(detail)) return
  // FastAPI validation errors include the rejected input. Show only field names and reasons.
  return detail.map(({ loc, msg }) => {
    const field = Array.isArray(loc) ? loc.filter(part => part !== 'body').join('.') : ''
    return field ? `${field} — ${msg}` : msg
  }).join(' · ')
}

async function request(endpoint: string, method = 'GET', payload?: unknown, stream?: { signal?: AbortSignal }) {
  stream?.signal?.throwIfAborted()
  let response: Response
  try {
    response = await fetch(endpoint, {
      method,
      cache: 'no-store',
      signal: stream?.signal,
      ...(payload !== undefined && {
        headers: { 'Content-Type': 'application/json', ...(stream && { Accept: 'text/event-stream' }) },
        body: JSON.stringify(payload),
      }),
    })
  } catch {
    stream?.signal?.throwIfAborted()
    throw new ApiError(t => t.errors.offline, 0)
  }
  if (!response.ok) {
    const data = await response.json().catch(() => null)
    const detail = errorDetail(data?.detail)
    const code = data?.error_code
    throw new ApiError(t => detail ? t.errors.detail(detail, code) : t.errors.http(response.status),
      response.status, code)
  }
  return response
}

async function json<T>(path: string, method = 'GET', payload?: unknown): Promise<T> {
  const response = await request(path, method, payload)
  if (response.status === 204) return undefined as T
  try {
    return await response.json()
  } catch {
    throw new ApiError(t => t.errors.json, response.status)
  }
}

// List routes have no count header and default to just 50 records.
export async function allPages<T>(load: (page: Page) => Promise<T[]>): Promise<T[]> {
  const limit = 200
  const items: T[] = []
  for (;;) {
    const batch = await load({ limit, offset: items.length })
    items.push(...batch)
    if (batch.length < limit) return items
  }
}

export type ResumeExportOptions = { template?: ResumeTemplateName; density?: ResumeDensity }

function exportUrl(resumeId: string, format: ResumeExportFormat, options?: ResumeExportOptions) {
  return url(`/resumes/${id(resumeId)}/export`, {
    format, template: options?.template, density: options?.density,
  })
}

function localized<T extends { lang?: Locale }>(body: T) {
  return { ...body, lang: body.lang ?? readLocale() }
}

const sessions = '/discovery/sessions'
const sessionUrl = (key: string, suffix = '') => url(`${sessions}/${id(key)}${suffix}`)
type DiscoveryListener = (event: DiscoveryEvent) => void
const discoveryEvents = new Set<string>([
  'user', 'tool_call', 'tool_result', 'draft_card', 'approval_required', 'assistant', 'error', 'done',
] satisfies DiscoveryEvent['event'][])

function discoveryFrame(event: string, lines: string[], status: number): DiscoveryEvent | undefined {
  if (!lines.length || !discoveryEvents.has(event)) return
  let data
  try {
    data = JSON.parse(lines.join('\n'))
  } catch {
    throw new ApiError(t => t.errors.json, status)
  }
  // Never replace a working session with a partial or missing final snapshot.
  if (!data || typeof data !== 'object' || Array.isArray(data)
    || (event === 'done' && (!data.id || !Array.isArray(data.messages) || !Array.isArray(data.draft_cards)))
    || (event === 'error' && typeof data.detail !== 'string')) {
    throw new ApiError(t => t.errors.stream, status)
  }
  return { event, data } as DiscoveryEvent
}

async function streamDiscovery(endpoint: string, body: DiscoveryMessageRequest | CommandApprovalRequest,
  onEvent: DiscoveryListener, signal?: AbortSignal) {
  const response = await request(endpoint, 'POST', localized(body), { signal })
  const interrupted = () => new ApiError(t => t.errors.stream, response.status)
  if (!response.body) throw interrupted()
  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  const cancel = () => { void reader.cancel().catch(() => {}) }
  signal?.addEventListener('abort', cancel, { once: true })
  let buffer = ''
  let event = ''
  let data: string[] = []
  let failed = false
  try {
    signal?.throwIfAborted()
    for (;;) {
      const { done, value } = await reader.read().catch(() => {
        signal?.throwIfAborted()
        throw interrupted()
      })
      signal?.throwIfAborted()
      // Preserve incomplete UTF-8 characters, lines and CRLF pairs across reads.
      buffer += decoder.decode(value, { stream: !done })
      if (done) buffer += '\n\n'
      const lines = buffer.split(/\r\n|\n|\r(?!$)/)
      buffer = lines.pop()!
      for (const line of lines) {
        if (line.startsWith('event:')) event = line.slice(6).trim()
        else if (line.startsWith('data:')) data.push(line.slice(5).replace(/^ /, ''))
        else if (!line) {
          const frame = discoveryFrame(event, data, response.status)
          event = ''
          data = []
          if (!frame) continue
          onEvent(frame)
          signal?.throwIfAborted()
          if (frame.event === 'done') return
          // A provider error can still be followed by a persisted session snapshot.
          if (frame.event === 'error') failed = true
        }
      }
      if (done) {
        if (!failed) throw interrupted()
        return
      }
    }
  } finally {
    signal?.removeEventListener('abort', cancel)
    cancel()
    reader.releaseLock()
  }
}

export function streamDiscoveryMessage(sessionId: string, body: DiscoveryMessageRequest,
  onEvent: DiscoveryListener, signal?: AbortSignal) {
  return streamDiscovery(sessionUrl(sessionId, '/messages/stream'), body, onEvent, signal)
}

export function streamDiscoveryApproval(sessionId: string, body: CommandApprovalRequest,
  onEvent: DiscoveryListener, signal?: AbortSignal) {
  return streamDiscovery(sessionUrl(sessionId, '/approve-command/stream'), body, onEvent, signal)
}

export const api = {
  health: () => json<{ status: string; version: string }>(url('/health')),
  status: () => json<SystemStatus>(url('/system/status')),
  auditLogs: (query?: Page & { task_name?: string; tier?: string }) =>
    json<LLMAuditLogRead[]>(url('/system/audit-logs', query)),

  listJDs: (query?: Page & { role_category?: string; location?: string }) =>
    json<JDRead[]>(url('/jds', { ...query, lang: readLocale() })),
  getJD: (key: string) => json<JDRead>(url(`/jds/${id(key)}`)),
  createJD: (body: JDCreate) => json<JDRead>(url('/jds'), 'POST', body),
  parseJD: (key: string, body: JDParseRequest) =>
    json<JDParseResult>(url(`/jds/${id(key)}/parse`), 'POST', body),
  batchParseJDs: (body: JDBatchParseRequest) =>
    json<JDBatchParseResult>(url('/jds/batch-parse'), 'POST', localized(body)),
  deleteJD: (key: string) => json<void>(url(`/jds/${id(key)}`), 'DELETE'),
  profile: (role_category?: string, location?: string, lang = readLocale()) =>
    json<RoleProfileResponse>(url('/jds/profile', { role_category, location, lang })),

  listDiscoverySessions: (query?: Page) => json<DiscoverySessionRead[]>(url(sessions, query)),
  getDiscoverySession: (key: string) => json<DiscoverySessionRead>(sessionUrl(key)),
  createDiscoverySession: (body: DiscoverySessionCreate) =>
    json<DiscoverySessionRead>(url(sessions), 'POST', localized(body)),
  updateDiscoverySession: (key: string, body: DiscoverySessionUpdate) =>
    json<DiscoverySessionRead>(sessionUrl(key), 'PATCH', body),
  deleteDiscoverySession: (key: string) => json<void>(sessionUrl(key), 'DELETE'),
  saveDiscoveryDraft: (key: string, draftId: string, body: DraftSaveRequest = {}) =>
    json<EvidenceScanResult>(sessionUrl(key, `/drafts/${id(draftId)}/save`), 'POST', localized(body)),
  streamDiscoveryMessage,
  streamDiscoveryApproval,

  listRules: (enabled_only?: boolean) =>
    json<PrivacyRuleRead[]>(url('/privacy/rules', { enabled_only })),
  createRule: (body: PrivacyRuleCreate) =>
    json<PrivacyRuleRead>(url('/privacy/rules'), 'POST', body),
  updateRule: (key: string, body: PrivacyRuleUpdate) =>
    json<PrivacyRuleRead>(url(`/privacy/rules/${id(key)}`), 'PATCH', body),
  deleteRule: (key: string) => json<void>(url(`/privacy/rules/${id(key)}`), 'DELETE'),
  preview: (body: RedactionPreviewRequest) =>
    json<RedactionPreviewResponse>(url('/privacy/preview'), 'POST', body),

  listEvidence: (query?: Page & { source_type?: EvidenceSourceType; privacy_status?: PrivacyApprovalStatus }) =>
    json<EvidenceRead[]>(url('/evidence', query)),
  getEvidence: (key: string) => json<EvidenceRead>(url(`/evidence/${id(key)}`)),
  scanGit: (body: GitScanRequest) => json<EvidenceScanResult>(url('/evidence/scan/git'), 'POST', localized(body)),
  createEvidence: (body: EvidenceCreate) => json<EvidenceScanResult>(url('/evidence'), 'POST', localized(body)),
  updateEvidence: (key: string, body: EvidenceUpdate) =>
    json<EvidenceRead>(url(`/evidence/${id(key)}`), 'PATCH', body),
  approveEvidence: (key: string, body: EvidenceApprovalUpdate) =>
    json<EvidenceRead>(url(`/evidence/${id(key)}/approval`), 'PATCH', body),
  metricPrompts: (key: string, lang = readLocale()) =>
    json<MetricPrompt[]>(url(`/evidence/${id(key)}/metric-prompts`, { lang })),
  deleteEvidence: (key: string) => json<void>(url(`/evidence/${id(key)}`), 'DELETE'),

  getCandidateProfile: () => json<CandidateProfileRead>(url('/resumes/profile')),
  updateCandidateProfile: (body: CandidateProfileUpdate) =>
    json<CandidateProfileRead>(url('/resumes/profile'), 'PUT', body),
  listResumeExemplars: (query?: { role_category?: string; lang?: Locale }) =>
    json<ResumeExemplarRead[]>(url('/resumes/exemplars', { ...query, lang: query?.lang ?? readLocale() })),
  importResumeExemplar: (body: ResumeExemplarImportRequest) =>
    json<ResumeExemplarRead>(url('/resumes/exemplars'), 'POST', localized(body)),
  updateResumeExemplar: (key: string, body: ResumeExemplarUpdate) =>
    json<ResumeExemplarRead>(url(`/resumes/exemplars/${id(key)}`), 'PATCH', body),
  deleteResumeExemplar: (key: string) =>
    json<void>(url(`/resumes/exemplars/${id(key)}`), 'DELETE'),
  diagnose: (body: DiagnosisRequest) => json<DiagnosisResult>(url('/resumes/diagnose'), 'POST', localized(body)),
  generateResume: (body: ResumeGenerateRequest) =>
    json<ResumeVersionRead>(url('/resumes/generate'), 'POST', localized(body)),
  listResumes: (query?: Page & { target_jd_id?: string }) =>
    json<ResumeVersionRead[]>(url('/resumes', query)),
  getResume: (key: string) => json<ResumeVersionRead>(url(`/resumes/${id(key)}`)),
  updateResume: (key: string, body: ResumeUpdate) =>
    json<ResumeVersionRead>(url(`/resumes/${id(key)}`), 'PATCH', body),
  deleteResume: (key: string) => json<void>(url(`/resumes/${id(key)}`), 'DELETE'),
  exportUrl,
  download: async (key: string, format: 'markdown' | 'pdf', options?: ResumeExportOptions) =>
    (await request(exportUrl(key, format, options))).blob(),
  exportHtml: async (key: string, options?: ResumeExportOptions): Promise<string> =>
    (await request(exportUrl(key, 'html', options))).text(),

  generateQuestions: (body: InterviewGenerateRequest) =>
    json<InterviewQuestionRead[]>(url('/interviews/generate'), 'POST', localized(body)),
  listQuestions: (query?: Page & { resume_version_id?: string; category?: string }) =>
    json<InterviewQuestionRead[]>(url('/interviews', query)),
  getQuestion: (key: string) => json<InterviewQuestionRead>(url(`/interviews/${id(key)}`)),
  practiceQuestion: (key: string, body: InterviewPracticeRequest) =>
    json<InterviewPracticeFeedback>(url(`/interviews/${id(key)}/practice`), 'POST', localized(body)),
  saveRetrospective: (key: string, body: InterviewRetrospectiveRequest) =>
    json<InterviewRetrospectiveResult>(url(`/interviews/${id(key)}/retrospective`), 'POST', localized(body)),
  updateQuestion: (key: string, body: InterviewQuestionUpdate) =>
    json<InterviewQuestionRead>(url(`/interviews/${id(key)}`), 'PATCH', body),
  deleteQuestion: (key: string) => json<void>(url(`/interviews/${id(key)}`), 'DELETE'),
}
