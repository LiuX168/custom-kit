import { vi } from 'vitest'
import type {
  CandidateProfileRead, EvidenceRead, InterviewQuestionRead, JDRead, RedactionPreviewResponse, ResumeVersionRead,
  RoleProfileResponse, SystemStatus,
} from '../api/types'

const times = { created_at: '2026-03-04T09:00:00Z', updated_at: '2026-03-04T09:00:00Z' }

export const status: SystemStatus = {
  app_name: 'custom-kit', version: '0.1.0', environment: 'test', database_ok: true,
  privacy_and_llm: {
    privacy_strict_mode: true, allow_cloud_for_sensitive: false,
    local_tier: { provider: 'mock', model: 'mock-local:coder', is_local: true },
    cloud_tier: { provider: 'mock', model: 'mock-cloud:reasoner', is_local: true },
  },
}

export const modelStatus: SystemStatus = {
  ...status,
  privacy_and_llm: {
    ...status.privacy_and_llm,
    cloud_tier: {
      provider: 'openai', model: 'gpt-5.4-mini', is_local: false, api_mode: 'responses', reasoning_effort: 'medium',
    },
    cloud_providers: [
      {
        id: 'deepseek', label: 'DeepSeek', model: 'deepseek-chat', configured: true, is_default: false,
        api_mode: 'chat_completions', available_models: ['deepseek-chat', 'deepseek-reasoner'],
        reasoning_effort: 'high', supported_efforts: ['high'],
      },
      {
        id: 'openai', label: 'OpenAI', model: 'gpt-5.4-mini', configured: true, is_default: true,
        api_mode: 'responses', available_models: ['gpt-5.4', 'gpt-5.4-mini'], reasoning_effort: 'medium',
        supported_efforts: ['none', 'minimal', 'low', 'medium', 'high', 'xhigh'],
      },
    ],
  },
}

export const job: JDRead = {
  ...times, id: 'j1', title: 'Platform Engineer', company: 'Example', role_category: 'backend',
  source_type: 'manual_paste', source_url: null,
  raw_content: 'Develop Python services', tags: ['API'], parsed_skills: ['Python'],
}

export const profile: RoleProfileResponse = {
  location: null, capabilities: [], location_distribution: {}, salary_samples: [],
  role_category: 'backend', total_jds: 4, top_skills: [
    { skill: 'Python', weight: 1, count: 4 }, { skill: 'Redis', weight: 0.75, count: 3 },
  ], tags_distribution: { API: 2 },
}

export const card: EvidenceRead = {
  ...times, id: 'e1', title: 'Reporting service', source_type: 'markdown_doc', source_ref: 'local.md',
  raw_local_metadata: { raw_char_count: 120 }, sanitized_summary: 'Optimized reporting queries.',
  tech_stack: ['Python'], metrics: { latency: '55 ms' }, privacy_status: 'pending_review',
}

export const preview: RedactionPreviewResponse = {
  original_text: 'Example and Example', redacted_text: '[ORG] and [ORG]',
  redacted_count: 2, has_changes: true, findings: [
    { category: 'custom', matched_text: 'Example', replacement: '[ORG]' },
    { category: 'custom', matched_text: 'Example', replacement: '[ORG]' },
  ],
}

export const candidateProfile: CandidateProfileRead = {
  full_name: '', headline: '', contact_line: '', location: '', work_experience: [], education: [],
}

export const resume: ResumeVersionRead = {
  ...times, id: 'r1', name: 'Platform v1', target_jd_id: 'j1', match_score: 75,
  content_markdown: '# Casey', structured_payload: {
    candidate_name: 'Casey', contact_line: 'Remote', target_title: job.title, summary: 'Worked on APIs',
    skills: ['Python'], sections: [{
      heading: 'Projects',
      bullets: [{ text: 'Reduced latency.', evidence_ids: ['e1'], matched_jd_keywords: ['Python'] }],
    }], matched_skills: ['Python'], missing_skills: ['Redis'], used_evidence_ids: ['e1'],
  },
}

export const question: InterviewQuestionRead = {
  ...times, id: 'q1', resume_version_id: 'r1', category: 'project_deep_dive',
  question: 'How did reporting change?', follow_up_chain: ['Which constraints?', 'What changed?', 'How did you verify it?'],
  answer_outline: 'Discuss the query plan.', evidence_ids: ['e1'],
}

type Handler = (body: Record<string, unknown>, params: URLSearchParams) => unknown

export function mockApi(overrides: Record<string, Handler> = {}) {
  const routes: Record<string, Handler> = {
    'GET /system/status': () => status,
    'GET /system/audit-logs': () => [],
    'GET /jds': () => [job],
    'GET /jds/profile': () => profile,
    'GET /discovery/sessions': () => [],
    'GET /evidence': () => [card],
    'GET /evidence/e1': () => card,
    'GET /evidence/e1/metric-prompts': () => [],
    'GET /privacy/rules': () => [],
    'GET /resumes/profile': () => candidateProfile,
    'GET /resumes/exemplars': () => [],
    'GET /resumes': () => [resume],
    'GET /resumes/r1/export': () =>
      new Response('<!doctype html><html><body>Casey</body></html>', { headers: { 'Content-Type': 'text/html' } }),
    'GET /interviews': () => [question],
    ...overrides,
  }

  const calls: { route: string; body?: unknown; params: URLSearchParams }[] = []
  vi.mocked(fetch).mockImplementation(async (input, init) => {
    const { pathname, searchParams } = new URL(String(input), 'http://localhost')
    const route = `${init?.method ?? 'GET'} ${pathname.replace(/^\/api\/v1/, '')}`
    const body = init?.body ? JSON.parse(String(init.body)) : undefined
    calls.push({ route, body, params: searchParams })
    if (!routes[route]) throw new Error(`Unexpected request to ${route}`)
    const value = await routes[route](body, searchParams)
    return value instanceof Response ? value : Response.json(value)
  })
  return calls
}
