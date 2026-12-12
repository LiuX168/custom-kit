// Response datetimes are ISO strings. A field with a backend default is optional on input.
export type Locale = 'zh' | 'en'

interface Localized {
  lang?: Locale
}

interface RecordFields {
  id: string
  created_at: string
  updated_at: string
}

export type CloudProviderName = 'deepseek' | 'openai' | 'openai_compatible' | 'mock'
export type OpenAIApiMode = 'responses' | 'chat_completions'
export type ReasoningEffort = 'none' | 'minimal' | 'low' | 'medium' | 'high' | 'xhigh'

interface ModelOverrides {
  llm_model?: string | null
  reasoning_effort?: ReasoningEffort | null
}

export interface CloudModelSettings extends ModelOverrides {
  llm_provider?: CloudProviderName | null
}

export interface CloudProviderProfile {
  id: CloudProviderName
  label: string
  model: string
  available_models?: string[]
  api_mode?: OpenAIApiMode
  reasoning_effort?: ReasoningEffort | null
  supported_efforts?: ReasoningEffort[]
  configured: boolean
  is_default: boolean
}

export interface LLMTier {
  provider: string
  model: string
  api_mode?: OpenAIApiMode | 'mock'
  reasoning_effort?: ReasoningEffort | null
  is_local: boolean
}

export interface SystemStatus {
  app_name: string
  version: string
  environment: 'development' | 'test' | 'production'
  database_ok: boolean
  privacy_and_llm: {
    privacy_strict_mode: boolean
    allow_cloud_for_sensitive: boolean
    local_tier: LLMTier
    cloud_tier: LLMTier
    cloud_providers?: CloudProviderProfile[]
  }
}

export type LLMTaskTier = 'local_sensitive' | 'cloud_reasoning'

export interface LLMAuditLogRead {
  id: string
  task_name: string
  tier: LLMTaskTier
  provider: string
  model: string
  sanitized_approved: boolean
  prompt_tokens: number
  completion_tokens: number
  total_tokens: number
  created_at: string
}

export type JDSourceType = 'manual_paste' | 'markdown_file' | 'browser_extension' | 'public_url'

export interface JDCreate {
  title: string
  company?: string
  role_category?: string
  location?: string | null
  salary_range?: string | null
  source_type?: JDSourceType
  source_url?: string | null
  raw_content: string
  tags?: string[]
}

type JDMetadata = Pick<JDCreate, 'location' | 'salary_range'>

export interface JDRead extends RecordFields, JDMetadata, Required<Omit<JDCreate, keyof JDMetadata>> {
  parsed_skills: string[]
}

export interface JDParseRequest extends ModelOverrides {
  use_llm?: boolean
  llm_provider?: CloudProviderName
}

export interface JDParsedOutput {
  summary: string
  skills: string[]
  must_have_skills: string[]
  nice_to_have_skills: string[]
  responsibilities: string[]
}

export interface JDParseResult {
  jd: JDRead
  parsed: JDParsedOutput
  used_llm: boolean
}

export interface SkillWeight {
  skill: string
  count: number
  weight: number
}

export interface CapabilityWeight {
  key: string
  label: string
  count: number
  weight: number
  matched_skills: string[]
}

export interface RoleProfileResponse {
  role_category: string | null
  location: string | null
  total_jds: number
  top_skills: SkillWeight[]
  capabilities: CapabilityWeight[]
  location_distribution: Record<string, number>
  salary_samples: string[]
  tags_distribution: Record<string, number>
}

export interface JDBatchParseRequest extends Localized, ModelOverrides {
  jd_ids?: string[] | null
  role_category?: string | null
  location?: string | null
  only_unparsed?: boolean
  use_llm?: boolean
  llm_provider?: CloudProviderName
}

export interface JDBatchParseResult {
  processed_count: number
  updated_jd_ids: string[]
  profile: RoleProfileResponse
}

export interface PrivacyRuleCreate {
  pattern: string
  replacement: string
  is_regex?: boolean
  enabled?: boolean
}

export type PrivacyRuleUpdate = {
  [K in keyof PrivacyRuleCreate]?: PrivacyRuleCreate[K] | null
}

export type PrivacyRuleRead = RecordFields & Required<PrivacyRuleCreate>

export interface RedactionFinding {
  category: string
  matched_text: string
  replacement: string
}

export interface RedactionPreviewRequest {
  text: string
  extra_aliases?: Record<string, string>
  include_db_rules?: boolean
}

export interface RedactionPreviewResponse {
  original_text: string
  redacted_text: string
  redacted_count: number
  has_changes: boolean
  findings: RedactionFinding[]
}

export type EvidenceSourceType = 'git_repo' | 'markdown_doc' | 'existing_resume' | 'metric_interview'
export type PrivacyApprovalStatus = 'pending_review' | 'approved_sanitized' | 'local_only'

export interface GitScanRequest extends Localized {
  repo_path: string
  author_filter?: string | null
  max_commits?: number
  title?: string | null
  extra_aliases?: Record<string, string>
}

export interface EvidenceCreate extends Localized {
  title: string
  source_type?: EvidenceSourceType
  source_ref: string
  raw_content: string
  tech_stack?: string[]
  metrics?: Record<string, string>
  extra_aliases?: Record<string, string>
}

export interface EvidenceUpdate {
  title?: string | null
  sanitized_summary?: string | null
  tech_stack?: string[] | null
  metrics?: Record<string, string> | null
}

export interface EvidenceApprovalUpdate {
  privacy_status: PrivacyApprovalStatus
}

export interface MetricPrompt {
  metric_key: string
  question: string
  rationale: string
}

export interface EvidenceRead extends RecordFields {
  title: string
  source_type: EvidenceSourceType
  source_ref: string
  raw_local_metadata: Record<string, unknown>
  sanitized_summary: string
  tech_stack: string[]
  metrics: Record<string, string>
  privacy_status: PrivacyApprovalStatus
}

export interface EvidenceScanResult {
  evidence: EvidenceRead
  redaction: RedactionPreviewResponse
  metric_prompts: MetricPrompt[]
}

export type DiscoveryPrivacyMode = 'cloud_direct' | 'cloud_redacted' | 'local_only'
export type DiscoveryStatus = 'idle' | 'waiting_approval' | 'completed'
export type DiscoveryEventRole = 'user' | 'assistant' | 'tool_call' | 'tool_result' | 'system'

export interface PendingCommandApproval {
  tool_call_id: string
  repo: string
  command: string
  reason: string
}

export interface DraftEvidenceCard {
  id: string
  title: string
  repo: string
  summary: string
  tech_stack: string[]
  metrics: Record<string, string>
  source_refs: string[]
  saved_evidence_id: string | null
}

export interface DiscoveryMessage {
  id: string
  role: DiscoveryEventRole
  content: string
  tool_name: string | null
  tool_call_id: string | null
  tool_args: Record<string, unknown> | null
  redacted_count: number
  created_at: string
}

export interface DiscoverySessionCreate extends Localized, CloudModelSettings {
  title?: string | null
  repo_paths: string[]
  author_filter?: string | null
  target_jd_id?: string | null
  privacy_mode?: DiscoveryPrivacyMode
  auto_approve_commands?: boolean
}

export interface DiscoverySessionUpdate extends CloudModelSettings {
  title?: string | null
  author_filter?: string | null
  target_jd_id?: string | null
  privacy_mode?: DiscoveryPrivacyMode | null
  auto_approve_commands?: boolean | null
}

export interface DiscoveryMessageRequest extends Localized, CloudModelSettings {
  message: string
  max_steps?: number
}

export interface CommandApprovalRequest extends Localized, CloudModelSettings {
  approved: boolean
  note?: string | null
  max_steps?: number
}

export interface DraftSaveRequest extends Localized {
  title?: string | null
  summary?: string | null
  tech_stack?: string[] | null
  metrics?: Record<string, string> | null
  extra_aliases?: Record<string, string>
}

export interface DiscoverySessionRead extends RecordFields, CloudModelSettings {
  title: string
  repo_paths: string[]
  repo_aliases: Record<string, string>
  author_filter: string | null
  target_jd_id: string | null
  privacy_mode: DiscoveryPrivacyMode
  llm_provider: CloudProviderName | null
  auto_approve_commands: boolean
  status: DiscoveryStatus
  messages: DiscoveryMessage[]
  draft_cards: DraftEvidenceCard[]
  pending_approval: PendingCommandApproval | null
}

export type DiscoveryEvent =
  | { event: Exclude<DiscoveryEventRole, 'system'>; data: DiscoveryMessage }
  | { event: 'draft_card'; data: DraftEvidenceCard }
  | { event: 'approval_required'; data: PendingCommandApproval }
  | { event: 'error'; data: { detail: string; error_code: string } }
  | { event: 'done'; data: DiscoverySessionRead }

export interface DiagnosisRequest extends Localized {
  jd_id?: string | null
  role_category?: string | null
  evidence_ids?: string[] | null
}

export interface DiagnosisResult {
  target_label: string
  match_score: number
  matched_skills: string[]
  missing_skills: string[]
  used_evidence_ids: string[]
  skipped_unapproved_count: number
  recommendations: string[]
}

export interface EducationItem {
  school: string
  degree?: string
  major?: string
  period?: string
  highlights?: string[]
}

export interface WorkExperienceItem {
  company: string
  role: string
  period?: string
  location?: string
  summary?: string
}

export interface CandidateProfileUpdate {
  full_name?: string
  headline?: string
  contact_line?: string
  location?: string
  education?: EducationItem[]
  work_experience?: WorkExperienceItem[]
}

export interface CandidateProfileRead extends Required<CandidateProfileUpdate> {
  education: Required<EducationItem>[]
  work_experience: Required<WorkExperienceItem>[]
}

export type ResumeTemplateName = 'classic' | 'latex' | 'modern'
export type ResumeDensity = 'standard' | 'compact'

export interface SkillAlignmentItem {
  skill: string
  status: 'met' | 'under_sold' | 'mislabeled' | 'gap'
  note?: string
}

export interface ResumeExemplarRead {
  id: string
  title: string
  role_category: string
  source_url: string | null
  style_notes: string
  bullet_patterns: string[]
  section_tips: string[]
  enabled: boolean
  is_builtin: boolean
  created_at: string | null
  updated_at: string | null
}

export interface ResumeExemplarImportRequest extends Localized, ModelOverrides {
  title: string
  role_category?: string
  raw_text?: string
  source_url?: string | null
  use_llm?: boolean
  llm_provider?: CloudProviderName
}

export interface ResumeExemplarUpdate {
  title?: string
  role_category?: string
  style_notes?: string
  bullet_patterns?: string[]
  section_tips?: string[]
  enabled?: boolean
}

export interface ResumeGenerateRequest extends Localized, ModelOverrides {
  name: string
  target_jd_id?: string | null
  role_category?: string | null
  evidence_ids?: string[] | null
  candidate_name?: string
  contact_line?: string
  template?: ResumeTemplateName
  density?: ResumeDensity
  review_pass?: boolean
  include_exemplars?: boolean
  use_llm?: boolean
  llm_provider?: CloudProviderName
}

export interface ResumeBullet {
  text: string
  evidence_ids: string[]
  matched_jd_keywords: string[]
}

export interface ResumeSection {
  heading: string
  bullets: ResumeBullet[]
}

export interface SkillGroup {
  category: string
  skills: string[]
}

export interface ResumeProject {
  title: string
  role_or_context?: string
  period?: string
  summary?: string
  tech_stack?: string[]
  bullets: ResumeBullet[]
}

export interface StructuredResumePayload extends Localized {
  template?: ResumeTemplateName
  density?: ResumeDensity
  review_notes?: string[]
  alignment_map?: SkillAlignmentItem[]
  candidate_name: string
  contact_line: string
  location?: string
  target_title: string
  summary: string
  skills: string[]
  skill_groups?: SkillGroup[]
  work_experience?: WorkExperienceItem[]
  projects?: ResumeProject[]
  education?: EducationItem[]
  sections: ResumeSection[]
  matched_skills: string[]
  missing_skills: string[]
  used_evidence_ids: string[]
}

export type ResumeExportFormat = 'html' | 'pdf' | 'markdown'

export interface ResumeVersionRead extends RecordFields {
  name: string
  target_jd_id: string | null
  content_markdown: string
  structured_payload: Record<string, unknown>
  match_score: number | null
}

export interface ResumeUpdate {
  name?: string | null
  content_markdown?: string | null
  structured_payload?: StructuredResumePayload | null
}

export type InterviewCategory = 'project_deep_dive' | 'architecture_tradeoff' | 'jd_gap' | 'reliability_testing'

export interface InterviewGenerateRequest extends Localized, ModelOverrides {
  resume_version_id: string
  count?: number
  use_llm?: boolean
  llm_provider?: CloudProviderName
}

export interface InterviewQuestionRead extends RecordFields {
  resume_version_id: string | null
  category: string
  question: string
  follow_up_chain: string[]
  answer_outline: string
  evidence_ids: string[]
}

export interface InterviewQuestionUpdate {
  answer_outline?: string | null
  follow_up_chain?: string[] | null
}

export interface InterviewPracticeRequest extends Localized, ModelOverrides {
  answer: string
  follow_up_index?: number
  use_llm?: boolean
  llm_provider?: CloudProviderName
}

export interface InterviewPracticeFeedback {
  score: number
  star_coverage: Record<'situation' | 'task' | 'action' | 'result', boolean>
  strengths: string[]
  gaps: string[]
  next_follow_up: string | null
  is_complete: boolean
  used_llm: boolean
}

export interface InterviewRetrospectiveRequest extends Localized {
  notes: string
  captured_metrics?: Record<string, string>
  save_to_evidence?: boolean
}

export interface InterviewRetrospectiveResult {
  question: InterviewQuestionRead
  created_evidence: EvidenceRead | null
}
