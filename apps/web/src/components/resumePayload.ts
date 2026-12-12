import type {
  EducationItem, ResumeBullet, ResumeProject, ResumeSection, SkillAlignmentItem, SkillGroup,
  StructuredResumePayload, WorkExperienceItem,
} from '../api/types'

function strings(value: unknown): value is string[] {
  return Array.isArray(value) && value.every(item => typeof item === 'string')
}

function optionalText(value: unknown) {
  return value === undefined || typeof value === 'string'
}

function rows<T>(value: unknown, valid: (row: Record<keyof T, unknown>) => boolean): value is T[] {
  return Array.isArray(value) && value.every(row => row !== null && typeof row === 'object' && valid(row))
}

function hasBullets(value: unknown) {
  return rows<ResumeBullet>(value, bullet =>
    typeof bullet.text === 'string' && strings(bullet.evidence_ids) &&
    (bullet.matched_jd_keywords === undefined || strings(bullet.matched_jd_keywords)))
}

function readBullets(items: ResumeBullet[]) {
  return items.map(item => ({ ...item, matched_jd_keywords: item.matched_jd_keywords ?? [] }))
}

// ResumeVersionRead permits arbitrary JSON. If any row is unreadable, show the saved
// Markdown instead of allowing a partial view to overwrite the complete version.
export function readResumePayload(data: Record<string, unknown>): StructuredResumePayload | undefined {
  const { sections = [], projects, education, work_experience, skill_groups } = data
  const { template, density, review_notes, alignment_map } = data
  if (template !== undefined && template !== 'classic' && template !== 'latex' && template !== 'modern') return
  if (density !== undefined && density !== 'standard' && density !== 'compact') return
  if (review_notes !== undefined && !strings(review_notes)) return
  if (alignment_map !== undefined && !rows<SkillAlignmentItem>(alignment_map, item =>
    typeof item.skill === 'string' && optionalText(item.note) && typeof item.status === 'string' &&
    ['met', 'under_sold', 'mislabeled', 'gap'].includes(item.status))) return
  if (!rows<ResumeSection>(sections, section =>
    typeof section.heading === 'string' && hasBullets(section.bullets))) return
  if (projects !== undefined && !rows<ResumeProject>(projects, project =>
    typeof project.title === 'string' && optionalText(project.role_or_context) &&
    optionalText(project.period) && optionalText(project.summary) &&
    (project.tech_stack === undefined || strings(project.tech_stack)) &&
    hasBullets(project.bullets) && project.bullets.length > 0)) return
  if (education !== undefined && !rows<EducationItem>(education, item =>
    typeof item.school === 'string' && [item.degree, item.major, item.period].every(optionalText) &&
    (item.highlights === undefined || strings(item.highlights)))) return
  if (work_experience !== undefined && !rows<WorkExperienceItem>(work_experience, item =>
    typeof item.company === 'string' && typeof item.role === 'string' &&
    [item.period, item.location, item.summary].every(optionalText))) return
  if (skill_groups !== undefined && !rows<SkillGroup>(skill_groups, group =>
    typeof group.category === 'string' && strings(group.skills))) return
  if (!projects?.length && !sections.length && !work_experience?.length && !education?.length &&
    !skill_groups?.length && !review_notes?.length && !alignment_map?.length) return

  return {
    ...data,
    template,
    density,
    review_notes,
    alignment_map,
    candidate_name: typeof data.candidate_name === 'string' ? data.candidate_name : '',
    contact_line: typeof data.contact_line === 'string' ? data.contact_line : '',
    location: typeof data.location === 'string' ? data.location : undefined,
    target_title: typeof data.target_title === 'string' ? data.target_title : '',
    summary: typeof data.summary === 'string' ? data.summary : '',
    skills: Array.isArray(data.skills) ? data.skills.filter(item => typeof item === 'string') : [],
    sections: sections.map(item => ({ ...item, bullets: readBullets(item.bullets) })),
    projects: projects?.map(item => ({ ...item, bullets: readBullets(item.bullets) })),
    skill_groups,
    work_experience,
    education,
    matched_skills: strings(data.matched_skills) ? data.matched_skills : [],
    missing_skills: strings(data.missing_skills) ? data.missing_skills : [],
    used_evidence_ids: strings(data.used_evidence_ids) ? data.used_evidence_ids : [],
  }
}
