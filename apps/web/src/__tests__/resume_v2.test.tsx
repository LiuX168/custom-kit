import { fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, expect, it } from 'vitest'
import App from '../App'
import type { CandidateProfileRead, StructuredResumePayload } from '../api/types'
import { candidateProfile, card, job, mockApi, resume } from './fixtures'

const profile: CandidateProfileRead = {
  full_name: 'Jamie Lee', headline: 'Quality Engineer', contact_line: 'jamie@example.org', location: 'Seattle',
  work_experience: [{
    company: 'Example Inc.', role: 'Engineer', period: '2021 – Present', location: 'Remote',
    summary: 'Owned the internal tooling platform.',
  }],
  education: [{
    school: 'Lake College', degree: 'BS', major: 'Computer Science', period: '2017 – 2021',
    highlights: ['High honors', 'Robotics club'],
  }],
}
const first = { text: 'Optimized reporting queries to run in 55 ms.', evidence_ids: ['e1'], matched_jd_keywords: ['Python'] }
const second = { text: 'Tested the new API.', evidence_ids: ['e1', 'e2'], matched_jd_keywords: ['Python', 'pytest'] }
const third = { text: 'Added regression checks.', evidence_ids: ['e2'], matched_jd_keywords: ['pytest'] }
const payload = {
  lang: 'en', candidate_name: profile.full_name, contact_line: profile.contact_line, location: profile.location,
  target_title: job.title, summary: 'Built reporting APIs.', skills: ['Hidden flat skill'],
  skill_groups: [{ category: 'Backend', skills: ['Python', 'FastAPI'] }, { category: 'Testing', skills: ['pytest'] }],
  work_experience: profile.work_experience, education: profile.education,
  projects: [
    { title: 'Reporting', role_or_context: 'API lead', period: '2023 – 2024', bullets: [first, second] },
    { title: 'Regression suite', role_or_context: '', period: '', bullets: [third] },
  ],
  sections: [{ heading: 'Projects', bullets: [first, second, third] }],
  matched_skills: ['Python', 'pytest'], missing_skills: ['Redis'], used_evidence_ids: ['e1', 'e2'],
} satisfies StructuredResumePayload
const version = { ...resume, id: 'r2', name: 'Quality v2', structured_payload: payload, content_markdown: '# Jamie Lee' }
const generate = 'POST /resumes/generate'
const saveProfile = 'PUT /resumes/profile'
const patch = 'PATCH /resumes/r2'

beforeEach(() => {
  window.history.replaceState(null, '', '/#resumes')
  localStorage.setItem('custom-kit-locale', 'en')
})

function change(field: HTMLElement, value: string) {
  fireEvent.change(field, { target: { value } })
}

it('keeps profile drafts separate, saves the entire profile and inherits both saved fields when generating', async () => {
  const user = userEvent.setup()
  const calls = mockApi({
    'GET /resumes/profile': () => ({ ...candidateProfile, full_name: 'Previous name' }),
    [saveProfile]: body => body,
    [generate]: () => version,
  })
  render(<App />)
  const open = screen.getByRole('button', { name: 'Candidate profile' })
  expect(open.getAttribute('aria-expanded')).toBe('false')
  await user.click(open)
  const form = within(await screen.findByRole('form', { name: 'Candidate profile' }))
  expect(form.getByLabelText('Full name')).toBe(form.getByDisplayValue('Previous name'))
  for (const [label, limit] of [['Full name', '120'], ['Headline', '200'], ['Contact details', '300'], ['Location', '100']]) {
    expect(form.getByLabelText(label).getAttribute('maxlength')).toBe(limit)
  }
  await user.click(form.getByRole('button', { name: 'Add work experience' }))
  await user.click(form.getByRole('button', { name: 'Add education' }))
  for (const label of ['Company', 'Role', 'School']) {
    const field = form.getByLabelText(label) as HTMLInputElement
    expect(field.validity.valueMissing).toBe(true)
    change(field, '   ')
    expect(field.validity.patternMismatch).toBe(true)
  }
  await user.click(form.getByRole('button', { name: 'Save profile' }))
  expect(calls.some(call => call.route === saveProfile)).toBe(false)

  const [work] = profile.work_experience
  const [school] = profile.education
  for (const [label, value] of [
    ['Full name', profile.full_name], ['Headline', profile.headline], ['Contact details', profile.contact_line],
    ['Location', profile.location], ['Company', work.company], ['Role', work.role], ['Employment dates', work.period],
    ['Work location', work.location], ['Work summary', work.summary], ['School', school.school], ['Degree', school.degree],
    ['Major', school.major], ['Dates attended', school.period], ['Highlights (one per line)', ' High honors \n  \nRobotics club\n'],
  ]) change(form.getByLabelText(label), value)
  await user.click(open)
  expect(screen.getByText('Unsaved changes')).toBeTruthy()
  expect(screen.getByLabelText('Candidate name').getAttribute('placeholder')).toBe('Previous name')
  await user.click(open)
  await user.click(screen.getByRole('button', { name: 'Save profile' }))
  expect(await screen.findByText('Profile saved')).toBeTruthy()
  expect(calls.find(call => call.route === saveProfile)?.body).toEqual(profile)
  expect(screen.getByLabelText('Candidate name').getAttribute('placeholder')).toBe(profile.full_name)
  expect(screen.getByLabelText('Contact line').getAttribute('placeholder')).toBe(profile.contact_line)
  expect(screen.getByText('Casey')).toBeTruthy()
  change(screen.getByLabelText('Contact line'), '  ')
  await user.click(screen.getByRole('button', { name: 'Generate resume' }))
  await screen.findByRole('heading', { name: version.name })
  expect(calls.find(call => call.route === generate)?.body).toEqual({
    lang: 'en', name: job.title, target_jd_id: job.id, use_llm: false,
  })
})

it.each([
  { saved: profile, name: '  Casey  ', contact: '', expected: { candidate_name: 'Casey' } },
  { saved: profile, name: '', contact: ' Other email ', expected: { contact_line: 'Other email' } },
  { saved: profile, name: 'Casey', contact: 'Remote', expected: { candidate_name: 'Casey', contact_line: 'Remote' } },
  { saved: { ...profile, full_name: '' }, name: '', contact: '', expected: { candidate_name: 'Candidate' } },
  { saved: { ...profile, contact_line: '' }, name: '', contact: '', expected: { contact_line: '' } },
])('resolves name and contact overrides independently for $expected', async ({ saved, name, contact, expected }) => {
  const user = userEvent.setup()
  const calls = mockApi({ 'GET /resumes/profile': () => saved, [generate]: () => version })
  render(<App />)
  await screen.findByPlaceholderText(saved.full_name || saved.contact_line)
  change(screen.getByLabelText('Candidate name'), name)
  change(screen.getByLabelText('Contact line'), contact)
  await user.click(screen.getByRole('button', { name: 'Generate resume' }))
  await screen.findByRole('heading', { name: version.name })
  expect(calls.find(call => call.route === generate)?.body).toEqual({
    lang: 'en', name: job.title, target_jd_id: job.id, use_llm: false, ...expected,
  })
})

it('keeps the right values when deleting the first rows of a longer history', async () => {
  const user = userEvent.setup()
  const work = { ...profile.work_experience[0], company: 'Another company', role: 'Team lead' }
  const education = { ...profile.education[0], school: 'North College', highlights: ['Dean’s list'] }
  const calls = mockApi({
    'GET /resumes/profile': () => ({
      ...profile, work_experience: [...profile.work_experience, work], education: [...profile.education, education],
    }),
    [saveProfile]: body => body,
  })
  render(<App />)
  await user.click(screen.getByRole('button', { name: 'Candidate profile' }))
  const secondJob = within(await screen.findByRole('group', { name: 'Work Experience 2' }))
  change(secondJob.getByLabelText('Role'), 'Engineering lead')
  const secondSchool = within(screen.getByRole('group', { name: 'Education 2' }))
  change(secondSchool.getByLabelText('Degree'), 'MS')
  await user.click(screen.getByRole('button', { name: 'Remove work experience 1' }))
  await user.click(screen.getByRole('button', { name: 'Remove education 1' }))
  expect(screen.getByLabelText('Company')).toBe(screen.getByDisplayValue(work.company))
  expect(screen.getByLabelText('School')).toBe(screen.getByDisplayValue(education.school))
  await user.click(screen.getByRole('button', { name: 'Save profile' }))
  await screen.findByText('Profile saved')
  expect(calls.at(-1)?.body).toEqual({
    ...profile, work_experience: [{ ...work, role: 'Engineering lead' }], education: [{ ...education, degree: 'MS' }],
  })
})

it('retries profile loading, preserves removals through a failed save and switches draft labels in place', async () => {
  const user = userEvent.setup()
  let loadFailed = false
  let saveFailed = false
  const failure = () => Response.json({}, { status: 503 })
  const calls = mockApi({
    'GET /resumes/profile': () => {
      if (loadFailed) return profile
      loadFailed = true
      return failure()
    },
    [saveProfile]: body => {
      if (saveFailed) return body
      saveFailed = true
      return failure()
    },
  })
  render(<App />)
  await user.click(await screen.findByRole('button', { name: 'Retry' }))
  await user.click(screen.getByRole('button', { name: 'Candidate profile' }))
  expect(await screen.findByDisplayValue(profile.work_experience[0].company)).toBeTruthy()
  expect((screen.getByLabelText(/Highlights/) as HTMLTextAreaElement).value).toBe('High honors\nRobotics club')
  await user.click(screen.getByRole('button', { name: 'Remove work experience 1' }))
  await user.click(screen.getByRole('button', { name: 'Remove education 1' }))
  change(screen.getByLabelText('Full name'), 'Updated name')
  await user.click(screen.getByRole('button', { name: 'Save profile' }))
  expect((await screen.findByRole('alert')).textContent).toContain('HTTP 503')
  expect(screen.queryByText('Profile saved')).toBeNull()
  expect(screen.getByLabelText('Candidate name').getAttribute('placeholder')).toBe(profile.full_name)
  await user.click(screen.getByRole('button', { name: '中文 / EN' }))
  expect(screen.getByRole('button', { name: '个人档案（教育 / 工作经历，多版本复用）' })).toBeTruthy()
  expect(screen.getByLabelText('姓名')).toBe(screen.getByDisplayValue('Updated name'))
  await user.click(screen.getByRole('button', { name: '保存档案' }))
  expect(await screen.findByText('档案已保存')).toBeTruthy()
  expect(screen.queryByRole('alert')).toBeNull()
  expect(calls.at(-1)?.body).toEqual({ ...profile, full_name: 'Updated name', work_experience: [], education: [] })
  expect(calls.filter(call => call.route === 'GET /resumes/profile')).toHaveLength(2)
})

it('renders V2 groups and history in order, with each project bullet linked to its sanitized evidence', async () => {
  const user = userEvent.setup()
  localStorage.removeItem('custom-kit-locale')
  const calls = mockApi({
    'GET /resumes': () => [version],
    'GET /evidence/e2': () => ({ ...card, id: 'e2', privacy_status: 'approved_sanitized' }),
  })
  render(<App />)
  const view = within(await screen.findByRole('article'))
  const headings = () => view.getAllByRole('heading', { level: 3 }).map(node => node.textContent)
  expect(headings()).toEqual([profile.full_name, '个人优势', '核心技能', '工作经历', '项目经历', '教育背景'])
  expect(view.getByRole('button', { name: '编辑简历' })).toBeTruthy()
  for (const text of [
    job.title, profile.contact_line, profile.location, payload.summary, 'Backend', 'Python', 'FastAPI', 'Testing', 'pytest',
    ...Object.values(profile.work_experience[0]), 'Reporting', 'API lead', '2023 – 2024', 'Regression suite',
    first.text, second.text, third.text, ...Object.values(profile.education[0]).flat(),
  ]) expect(view.getByText(text)).toBeTruthy()
  expect(view.queryByText('Hidden flat skill')).toBeNull()
  expect(calls.some(call => call.route.startsWith('GET /evidence/'))).toBe(false)
  await user.click(screen.getByRole('button', { name: '中文 / EN' }))
  expect(headings()).toEqual([profile.full_name, 'Summary', 'Skills', 'Work Experience', 'Projects', 'Education'])
  const item = within(view.getByText(second.text).closest('li')!)
  expect(item.getByRole('button', { name: 'Evidence e1' })).toBeTruthy()
  const link = item.getByRole('button', { name: 'Evidence e2' })
  await user.click(link)
  expect(await item.findByText(card.sanitized_summary)).toBeTruthy()
  expect(item.getByText(card.metrics.latency)).toBeTruthy()
  expect(item.queryByText(card.source_ref)).toBeNull()
  expect(calls.at(-1)?.route).toBe('GET /evidence/e2')
  await user.click(link)
  expect(item.queryByText(card.sanitized_summary)).toBeNull()
  await user.click(view.getByRole('button', { name: 'Markdown' }))
  expect(view.getByText(version.content_markdown)).toBeTruthy()
  await user.click(view.getByRole('button', { name: 'With sources' }))
  expect(view.getByText(second.text)).toBeTruthy()
})

it('shows project-only versions without a legacy mirror and falls back to flat skills for empty groups', async () => {
  mockApi({
    'GET /resumes': () => [{ ...version, structured_payload: {
      ...payload, sections: undefined, skill_groups: [{ category: 'Empty', skills: [] }],
    } }],
  })
  render(<App />)
  expect(await screen.findByText(third.text)).toBeTruthy()
  expect(screen.getByText('Hidden flat skill')).toBeTruthy()
  expect(screen.queryByText('Empty')).toBeNull()
})

it('falls back to Markdown instead of saving only the readable rows of an unknown payload', async () => {
  mockApi({
    'GET /resumes': () => [{ ...version, structured_payload: {
      ...payload, projects: [payload.projects[0], { title: 'Imported project', bullets: ['Legacy text'] }],
    } }],
  })
  render(<App />)
  expect(await screen.findByText(version.content_markdown)).toBeTruthy()
  expect(screen.queryByRole('button', { name: 'Edit resume' })).toBeNull()
  expect(screen.getByRole('link', { name: 'Markdown' })).toBeTruthy()
})

it('patches only the edited version, keeping bullet provenance and using the returned Markdown and export name', async () => {
  const user = userEvent.setup()
  const name = 'Platform quality'
  const summary = 'Built and tested reporting services.'
  const text = 'Verified the reporting API with pytest.'
  const markdown = '# Jamie Lee\n\n## Summary\n\n' + summary
  const calls = mockApi({
    'GET /resumes': () => [resume, version],
    [patch]: body => ({ ...version, ...body, content_markdown: markdown }),
  })
  render(<App />)
  await user.click(await screen.findByRole('button', { name: /Quality v2/ }))
  await user.click(screen.getByRole('button', { name: 'Edit resume' }))
  const form = within(screen.getByRole('form', { name: 'Edit resume' }))
  change(form.getByLabelText('Version name'), name)
  change(form.getByLabelText('Target title'), 'Quality Engineer')
  change(form.getByLabelText('Summary'), summary)
  change(form.getAllByLabelText('Skill category')[0], 'API development')
  change(form.getAllByLabelText('Skills')[0], 'Python、SQL，FastAPI, SQL')
  change(form.getAllByLabelText('Project title')[0], 'Reporting platform')
  change(form.getAllByLabelText('Role or context')[0], 'Lead engineer')
  change(form.getAllByLabelText('Project dates')[0], '2024')
  change(form.getByLabelText('Bullet 2'), text)
  await user.click(form.getByRole('button', { name: 'Save changes' }))
  expect(await screen.findByRole('heading', { name })).toBeTruthy()
  expect(calls.find(call => call.route === patch)?.body).toEqual({
    name,
    structured_payload: {
      ...payload,
      target_title: 'Quality Engineer', summary, skills: ['Python', 'SQL', 'FastAPI', 'pytest'],
      skill_groups: [{ category: 'API development', skills: ['Python', 'SQL', 'FastAPI'] }, payload.skill_groups[1]],
      projects: [{
        ...payload.projects[0], title: 'Reporting platform', role_or_context: 'Lead engineer', period: '2024',
        bullets: [first, { ...second, text }],
      }, payload.projects[1]],
    },
  })
  expect(screen.getByRole('button', { name: /Platform quality/ }).getAttribute('aria-pressed')).toBe('true')
  expect(screen.getByText('Resume saved')).toBeTruthy()
  for (const value of [summary, text, 'API development', 'SQL', 'Reporting platform', 'Lead engineer', '2024']) {
    expect(screen.getByText(value)).toBeTruthy()
  }
  expect(screen.queryByText(second.text)).toBeNull()
  const view = within(screen.getByRole('article'))
  expect(view.getByRole('link', { name: 'HTML preview' }).getAttribute('href')).toBe('/api/v1/resumes/r2/export?format=html')
  for (const [label, format, extension] of [['Markdown', 'markdown', 'md'], ['ATS PDF', 'pdf', 'pdf']]) {
    const link = view.getByRole('link', { name: label })
    expect(link.getAttribute('href')).toBe('/api/v1/resumes/r2/export?format=' + format)
    expect(link.getAttribute('download')).toBe(name + '.' + extension)
  }
  await user.click(view.getByRole('button', { name: 'Markdown' }))
  expect(view.getByText(markdown, { normalizer: value => value })).toBeTruthy()
  await user.click(screen.getByRole('button', { name: /Platform v1/ }))
  expect(screen.getByText('Reduced latency.')).toBeTruthy()
  await user.click(screen.getByRole('button', { name: /Platform quality/ }))
  expect(screen.getByText(text)).toBeTruthy()
  expect(calls.filter(call => call.route === 'GET /resumes')).toHaveLength(1)
})

it('keeps all edits after an unsupported metric, translates the error and lets the user check evidence and retry', async () => {
  const user = userEvent.setup()
  const detail = "Reporting, bullet 1: unsupported number '9ms'. Summary: unsupported number '99%'."
  let rejected = false
  const calls = mockApi({
    'GET /resumes': () => [version],
    [patch]: body => {
      if (rejected) return { ...version, ...body }
      rejected = true
      return Response.json({ error_code: 'VALIDATION_ERROR', detail }, { status: 422 })
    },
  })
  render(<App />)
  await user.click(await screen.findByRole('button', { name: 'Edit resume' }))
  const form = within(screen.getByRole('form', { name: 'Edit resume' }))
  change(form.getByLabelText('Version name'), 'Checked version')
  change(form.getByLabelText('Summary'), 'Cut latency by 99%.')
  change(form.getByDisplayValue(first.text), 'Reached 9 ms.')
  change(form.getByDisplayValue(third.text), 'Automated regression checks.')
  await user.click(form.getByRole('button', { name: 'Save changes' }))
  expect((await form.findByRole('alert')).textContent).toBe(detail)
  expect(screen.getByRole('heading', { name: version.name })).toBeTruthy()
  expect(form.getByDisplayValue('Cut latency by 99%.')).toBeTruthy()
  expect(form.getByDisplayValue('Reached 9 ms.')).toBeTruthy()
  await user.click(screen.getByRole('button', { name: '中文 / EN' }))
  const error = form.getByRole('alert').textContent
  expect(error).toContain('第 1 条要点中的数字「9ms」缺少关联证据支持')
  expect(error).toContain('个人优势中的数字「99%」缺少关联证据支持')
  await user.click(form.getAllByRole('button', { name: '证据 e1' })[0])
  expect(await form.findByText(card.metrics.latency)).toBeTruthy()
  expect(calls.filter(call => call.route === patch)).toHaveLength(1)
  change(form.getByLabelText('个人优势'), 'Optimized reporting queries.')
  change(form.getByDisplayValue('Reached 9 ms.'), 'Reached 55 ms.')
  await user.click(form.getByRole('button', { name: '保存更改' }))
  expect(await screen.findByRole('heading', { name: 'Checked version' })).toBeTruthy()
  expect(screen.queryByRole('alert')).toBeNull()
  expect(screen.getByText('Reached 55 ms.')).toBeTruthy()
  expect(screen.getByText('Automated regression checks.')).toBeTruthy()
  expect(calls.filter(call => call.route === patch)).toHaveLength(2)
  expect(calls.at(-1)?.body).toMatchObject({
    structured_payload: {
      lang: 'en', summary: 'Optimized reporting queries.', skills: payload.skills,
      projects: [
        { bullets: [{ ...first, text: 'Reached 55 ms.' }, second] },
        { bullets: [{ ...third, text: 'Automated regression checks.' }] },
      ],
    },
  })
})

it('cancels a legacy draft without mutating it and edits flat skills and custom section bullets on save', async () => {
  const user = userEvent.setup()
  const legacy = { ...resume, structured_payload: {
    ...resume.structured_payload, sections: [{ heading: 'Selected work', bullets: [first] }],
  } }
  const calls = mockApi({
    'GET /resumes': () => [legacy],
    'PATCH /resumes/r1': body => ({ ...legacy, ...body }),
  })
  render(<App />)
  await user.click(await screen.findByRole('button', { name: 'Edit resume' }))
  change(screen.getByLabelText('Bullet 1'), 'Discarded')
  await user.click(screen.getByRole('button', { name: 'Cancel' }))
  expect(screen.getByText(first.text)).toBeTruthy()
  expect(calls.some(call => call.route.startsWith('PATCH'))).toBe(false)
  await user.click(screen.getByRole('button', { name: 'Edit resume' }))
  change(screen.getByLabelText('Skills'), 'SQL, TypeScript')
  change(screen.getByLabelText('Bullet 1'), 'Improved reporting latency.')
  await user.click(screen.getByRole('button', { name: 'Save changes' }))
  expect(await screen.findByText('Improved reporting latency.')).toBeTruthy()
  expect(screen.getByText('TypeScript')).toBeTruthy()
  expect(screen.getByRole('heading', { name: 'Selected work' })).toBeTruthy()
  expect(calls.at(-1)?.body).toMatchObject({
    name: resume.name, structured_payload: {
      skills: ['SQL', 'TypeScript'],
      sections: [{ heading: 'Selected work', bullets: [{ ...first, text: 'Improved reporting latency.' }] }],
    },
  })
})
