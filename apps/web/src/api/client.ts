import type {
  DiagnosisRequest, DiagnosisResult, EvidenceApprovalUpdate, EvidenceCreate,
  EvidenceRead, EvidenceScanResult, EvidenceSourceType, EvidenceUpdate, GitScanRequest,
  InterviewGenerateRequest, InterviewPracticeFeedback, InterviewPracticeRequest, InterviewQuestionRead,
  InterviewQuestionUpdate, InterviewRetrospectiveRequest, InterviewRetrospectiveResult, JDCreate,
  JDParseRequest, JDParseResult, JDRead, LLMAuditLogRead, MetricPrompt,
  PrivacyApprovalStatus, PrivacyRuleCreate, PrivacyRuleRead, PrivacyRuleUpdate,
  RedactionPreviewRequest, RedactionPreviewResponse, ResumeExportFormat, ResumeGenerateRequest,
  ResumeUpdate, ResumeVersionRead, RoleProfileResponse, SystemStatus,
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
  constructor(message: string, readonly status: number, readonly code?: string) {
    super(message)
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

async function request(endpoint: string, method = 'GET', payload?: unknown) {
  let response: Response
  try {
    response = await fetch(endpoint, {
      method,
      cache: 'no-store',
      ...(payload !== undefined && {
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      }),
    })
  } catch {
    throw new ApiError('Cannot reach the API. Check that custom-kit is running and retry.', 0)
  }
  if (!response.ok) {
    const data = await response.json().catch(() => null)
    const message = errorDetail(data?.detail) || `The API request failed (HTTP ${response.status}).`
    throw new ApiError(message, response.status, data?.error_code)
  }
  return response
}

async function json<T>(path: string, method = 'GET', payload?: unknown): Promise<T> {
  const response = await request(path, method, payload)
  if (response.status === 204) return undefined as T
  try {
    return await response.json()
  } catch {
    throw new ApiError('Expected JSON from custom-kit. Check the API address.', response.status)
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

function exportUrl(resumeId: string, format: ResumeExportFormat) {
  return url(`/resumes/${id(resumeId)}/export`, { format })
}

export const api = {
  health: () => json<{ status: string; version: string }>(url('/health')),
  status: () => json<SystemStatus>(url('/system/status')),
  auditLogs: (query?: Page & { task_name?: string; tier?: string }) =>
    json<LLMAuditLogRead[]>(url('/system/audit-logs', query)),

  listJDs: (query?: Page & { role_category?: string }) => json<JDRead[]>(url('/jds', query)),
  getJD: (key: string) => json<JDRead>(url(`/jds/${id(key)}`)),
  createJD: (body: JDCreate) => json<JDRead>(url('/jds'), 'POST', body),
  parseJD: (key: string, body: JDParseRequest) =>
    json<JDParseResult>(url(`/jds/${id(key)}/parse`), 'POST', body),
  deleteJD: (key: string) => json<void>(url(`/jds/${id(key)}`), 'DELETE'),
  profile: (role_category?: string) =>
    json<RoleProfileResponse>(url('/jds/profile', { role_category })),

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
  scanGit: (body: GitScanRequest) => json<EvidenceScanResult>(url('/evidence/scan/git'), 'POST', body),
  createEvidence: (body: EvidenceCreate) => json<EvidenceScanResult>(url('/evidence'), 'POST', body),
  updateEvidence: (key: string, body: EvidenceUpdate) =>
    json<EvidenceRead>(url(`/evidence/${id(key)}`), 'PATCH', body),
  approveEvidence: (key: string, body: EvidenceApprovalUpdate) =>
    json<EvidenceRead>(url(`/evidence/${id(key)}/approval`), 'PATCH', body),
  metricPrompts: (key: string) => json<MetricPrompt[]>(url(`/evidence/${id(key)}/metric-prompts`)),
  deleteEvidence: (key: string) => json<void>(url(`/evidence/${id(key)}`), 'DELETE'),

  diagnose: (body: DiagnosisRequest) => json<DiagnosisResult>(url('/resumes/diagnose'), 'POST', body),
  generateResume: (body: ResumeGenerateRequest) =>
    json<ResumeVersionRead>(url('/resumes/generate'), 'POST', body),
  listResumes: (query?: Page & { target_jd_id?: string }) =>
    json<ResumeVersionRead[]>(url('/resumes', query)),
  getResume: (key: string) => json<ResumeVersionRead>(url(`/resumes/${id(key)}`)),
  updateResume: (key: string, body: ResumeUpdate) =>
    json<ResumeVersionRead>(url(`/resumes/${id(key)}`), 'PATCH', body),
  deleteResume: (key: string) => json<void>(url(`/resumes/${id(key)}`), 'DELETE'),
  exportUrl,
  download: async (key: string, format: 'markdown' | 'pdf') =>
    (await request(exportUrl(key, format))).blob(),

  generateQuestions: (body: InterviewGenerateRequest) =>
    json<InterviewQuestionRead[]>(url('/interviews/generate'), 'POST', body),
  listQuestions: (query?: Page & { resume_version_id?: string; category?: string }) =>
    json<InterviewQuestionRead[]>(url('/interviews', query)),
  getQuestion: (key: string) => json<InterviewQuestionRead>(url(`/interviews/${id(key)}`)),
  practiceQuestion: (key: string, body: InterviewPracticeRequest) =>
    json<InterviewPracticeFeedback>(url(`/interviews/${id(key)}/practice`), 'POST', body),
  saveRetrospective: (key: string, body: InterviewRetrospectiveRequest) =>
    json<InterviewRetrospectiveResult>(url(`/interviews/${id(key)}/retrospective`), 'POST', body),
  updateQuestion: (key: string, body: InterviewQuestionUpdate) =>
    json<InterviewQuestionRead>(url(`/interviews/${id(key)}`), 'PATCH', body),
  deleteQuestion: (key: string) => json<void>(url(`/interviews/${id(key)}`), 'DELETE'),
}
