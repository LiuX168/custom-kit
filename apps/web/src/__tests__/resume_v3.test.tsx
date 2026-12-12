import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, expect, it, vi } from 'vitest'
import App from '../App'
import { api } from '../api/client'
import type { ResumeExemplarRead, StructuredResumePayload } from '../api/types'
import { readResumePayload } from '../components/resumePayload'
import { job, mockApi, modelStatus, resume, status } from './fixtures'

const bullet = {
  text: 'Reduced latency to **55 ms**. <img src=x onerror=alert(1)>', evidence_ids: ['e1'], matched_jd_keywords: ['SQL'],
}
const payload = {
  lang: 'en', candidate_name: 'Casey', contact_line: 'Remote', target_title: job.title,
  template: 'modern', density: 'compact', summary: '**API** engineer. <script>alert(1)</script> **SQL** expert.',
  skills: ['SQL'], matched_skills: ['SQL'], missing_skills: ['Kubernetes'], used_evidence_ids: ['e1'],
  projects: [{ title: 'Reports', summary: 'A **reporting** platform.', tech_stack: ['Go', 'Redis'], bullets: [bullet] }],
  sections: [{ heading: 'Projects', bullets: [bullet] }],
  review_notes: ['Explain your contribution to the migration.'],
  alignment_map: [
    { skill: 'SQL', status: 'met' },
    { skill: 'Profiling', status: 'under_sold', note: 'Show how you traced slow queries.' },
    { skill: 'Continuous delivery', status: 'mislabeled', note: 'Clarify CI vs CD.' },
    { skill: 'Kubernetes', status: 'gap' },
  ],
} satisfies StructuredResumePayload
const version = { ...resume, structured_payload: payload }
const exportRoute = 'GET /resumes/r1/export'
const listRoute = 'GET /resumes/exemplars'
const importRoute = 'POST /resumes/exemplars'
const builtin: ResumeExemplarRead = {
  id: 'curated', is_builtin: true, enabled: true, title: 'Services at scale', role_category: 'backend',
  style_notes: 'Lead with the result.', bullet_patterns: ['Impact, action, mechanism.'],
  section_tips: ['Group by service.'], source_url: null, created_at: null, updated_at: null,
}
const custom = { ...builtin, id: 'custom', is_builtin: false, title: 'Automation', role_category: 'sdet' }

beforeEach(() => {
  window.history.replaceState(null, '', '/#resumes')
  localStorage.setItem('custom-kit-locale', 'en')
})

function change(field: HTMLElement, value: string) {
  fireEvent.change(field, { target: { value } })
}

it('keeps format-only legacy links until a layout is selected and previews the active export in a sandbox', async () => {
  const user = userEvent.setup()
  const calls = mockApi({
    [exportRoute]: (_, params) => params.get('format') === 'html'
      ? new Response('<main>' + params.get('template') + ' ' + params.get('density') + '</main>')
      : Response.json({ detail: 'Download unavailable.' }, { status: 503 }),
  })
  render(<App />)
  const view = within(await screen.findByRole('article'))
  const button = (name: string) => view.getByRole('button', { name })
  expect(button('With sources').getAttribute('aria-pressed')).toBe('true')
  expect(button('Classic').getAttribute('aria-pressed')).toBe('true')
  expect(button('Standard').getAttribute('aria-pressed')).toBe('true')
  expect(button('Evidence e1')).toBeTruthy()
  expect(calls.some(call => call.route === exportRoute)).toBe(false)
  expect(view.getByRole('link', { name: 'HTML preview' }).getAttribute('href')).toBe('/api/v1/resumes/r1/export?format=html')
  for (const [action, template, density] of [
    ['A4 preview', 'classic', 'standard'], ['LaTeX', 'latex', 'standard'],
    ['Modern', 'modern', 'standard'], ['Compact', 'modern', 'compact'],
  ]) {
    await user.click(button(action))
    const frame = await view.findByTitle('A4 preview')
    expect(frame.tagName).toBe('IFRAME')
    expect(frame.getAttribute('sandbox')).toBe('')
    expect(frame.getAttribute('srcdoc')).toBe(`<main>${template} ${density}</main>`)
    expect(calls.at(-1)?.route).toBe(exportRoute)
    const query = `&template=${template}&density=${density}`
    expect(calls.at(-1)?.params.toString()).toBe('format=html' + query)
    if (action === 'A4 preview') continue
    for (const [name, format] of [['HTML preview', 'html'], ['Markdown', 'markdown'], ['ATS PDF', 'pdf']]) {
      expect(view.getByRole('link', { name }).getAttribute('href')).toBe('/api/v1/resumes/r1/export?format=' + format + query)
    }
  }
  await user.click(view.getByRole('link', { name: 'ATS PDF' }))
  expect((await view.findByRole('alert')).textContent).toContain('Download unavailable.')
  expect(calls.at(-1)?.params.toString()).toBe('format=pdf&template=modern&density=compact')
  await user.click(button('Markdown'))
  expect(view.queryByTitle('A4 preview')).toBeNull()
  expect(view.getByText(resume.content_markdown)).toBeTruthy()
  await user.click(button('With sources'))
  expect(button('Evidence e1')).toBeTruthy()
  expect(calls.filter(call => call.route === exportRoute)).toHaveLength(5)
})

it('retries a preview failure and ignores a late response for the previous layout', async () => {
  const user = userEvent.setup()
  let finish!: (value: Response) => void
  const slow = new Promise<Response>(resolve => { finish = resolve })
  let requests = 0
  mockApi({
    [exportRoute]: () => {
      requests++
      if (requests === 1) return Response.json({}, { status: 503 })
      return requests === 2 ? slow : new Response('<main>Latest layout</main>')
    },
  })
  render(<App />)
  await user.click(await screen.findByRole('button', { name: 'A4 preview' }))
  expect((await screen.findByRole('alert')).textContent).toContain('HTTP 503')
  await user.click(screen.getByRole('button', { name: 'Retry' }))
  expect(screen.getByText('Loading…')).toBeTruthy()
  await user.click(screen.getByRole('button', { name: 'LaTeX' }))
  await screen.findByTitle('A4 preview')
  await act(async () => finish(new Response('<main>Old layout</main>')))
  expect(screen.getByTitle('A4 preview').getAttribute('srcdoc')).toBe('<main>Latest layout</main>')
  expect(screen.queryByRole('alert')).toBeNull()
})

it('recovers from empty HTML and fits a narrow viewport without refetching or editing the A4 document', async () => {
  const user = userEvent.setup()
  const html = '<!doctype html><main>One page</main>'
  let requests = 0
  mockApi({ [exportRoute]: () => new Response(++requests === 1 ? ' ' : html) })
  vi.stubGlobal('ResizeObserver', class {
    constructor(private callback: (entries: { contentRect: { width: number } }[]) => void) {}
    observe() { this.callback([{ contentRect: { width: 360 } }]) }
    disconnect() {}
  })
  render(<App />)
  await user.click(await screen.findByRole('button', { name: 'A4 preview' }))
  expect((await screen.findByRole('alert')).textContent).toContain('preview is empty')
  await user.click(screen.getByRole('button', { name: 'Retry' }))
  const frame = await screen.findByTitle('A4 preview')
  const paper = frame.parentElement!
  expect(paper.style.transform).toMatch(/^scale\(0\./)
  await user.click(screen.getByRole('button', { name: 'Actual size (1:1)' }))
  expect(paper.style.transform).toBe('scale(1)')
  await user.click(screen.getByRole('button', { name: 'Fit to width' }))
  expect(paper.style.transform).toMatch(/^scale\(0\./)
  expect(frame.getAttribute('srcdoc')).toBe(html)
  expect(requests).toBe(2)
})

it('uses saved layout settings, highlights only bold text and localizes all four reviewer states', async () => {
  const user = userEvent.setup()
  mockApi({ 'GET /resumes': () => [version] })
  render(<App />)
  const article = await screen.findByRole('article')
  const view = within(article)
  for (const name of ['Modern', 'Compact']) {
    expect(view.getByRole('button', { name }).getAttribute('aria-pressed')).toBe('true')
  }
  expect(view.getByRole('link', { name: 'ATS PDF' }).getAttribute('href'))
    .toBe('/api/v1/resumes/r1/export?format=pdf&template=modern&density=compact')
  for (const text of ['API', 'SQL', 'reporting', '55 ms']) expect(view.getByText(text, { selector: 'p strong' })).toBeTruthy()
  expect(article.querySelector('script, img')).toBeNull()
  expect(article.textContent).toContain('<script>alert(1)</script>')
  expect(article.textContent).toContain('<img src=x onerror=alert(1)>')
  expect(view.getByText('Go')).toBeTruthy()
  expect(view.getByText('Redis')).toBeTruthy()
  await user.click(view.getByText('Reviewer notes & role alignment'))
  expect(view.getByText(payload.review_notes[0])).toBeTruthy()
  for (const [i, label] of ['Met', 'Under-sold', 'Mislabeled', 'Gap'].entries()) {
    const { skill, note } = payload.alignment_map[i]
    const row = view.getByText(label).closest('li')!
    expect(within(row).getByText(skill)).toBeTruthy()
    if (note) expect(within(row).getByText(note)).toBeTruthy()
  }
  await user.click(screen.getByRole('button', { name: '中文 / EN' }))
  for (const text of ['面试官审稿建议 & 岗位四态对齐', '已匹配', '体现不足', '表述不准', '技能缺口']) {
    expect(view.getByText(text)).toBeTruthy()
  }
  await user.click(view.getByRole('button', { name: 'A4 排版预览' }))
  expect((await view.findByTitle('A4 排版预览')).getAttribute('srcdoc')).toContain('<body>Casey</body>')
})

it('sends non-default layout choices and keeps the optional review and exemplar settings tied to the model', async () => {
  const user = userEvent.setup()
  const route = 'POST /resumes/generate'
  let id = 1
  const calls = mockApi({ [route]: body => ({ ...version, id: 'r' + ++id, name: body.name }) })
  render(<App />)
  await screen.findByRole('option', { name: /Platform Engineer/ })
  const form = within(screen.getByRole('form', { name: 'Tailored resume' }))
  const submit = () => user.click(form.getByRole('button', { name: 'Generate resume' }))
  expect(form.queryByLabelText(/interviewer review/)).toBeNull()
  await user.selectOptions(form.getByLabelText('Template'), 'latex')
  await user.selectOptions(form.getByLabelText('Density'), 'compact')
  await submit()
  const defaults = { name: job.title, target_jd_id: job.id, lang: 'en', candidate_name: 'Candidate', contact_line: '' }
  expect(calls.at(-1)?.body).toEqual({ ...defaults, use_llm: false, template: 'latex', density: 'compact' })
  await user.selectOptions(form.getByLabelText('Template'), 'modern')
  await user.selectOptions(form.getByLabelText('Density'), 'standard')
  await user.click(form.getByLabelText(/Use LLM/))
  await user.click(form.getByLabelText(/interviewer review/))
  await user.click(form.getByLabelText(/Use style exemplars/))
  await submit()
  expect(calls.at(-1)?.body).toEqual({
    ...defaults, template: 'modern', use_llm: true, review_pass: true, include_exemplars: false,
  })
  await user.click(form.getByLabelText(/Use LLM/))
  await user.selectOptions(form.getByLabelText('Template'), 'classic')
  await submit()
  expect(calls.at(-1)?.body).toEqual({ ...defaults, use_llm: false })
})

it('edits and clears project context without changing saved layout, reviewer metadata or evidence links', async () => {
  const user = userEvent.setup()
  const patch = 'PATCH /resumes/r1'
  const calls = mockApi({ 'GET /resumes': () => [version], [patch]: body => ({ ...version, ...body }) })
  render(<App />)
  for (const [summary, tags, stack] of [
    ['Frequent customer reports.', 'Rust, Kafka、Postgres，Kafka', ['Rust', 'Kafka', 'Postgres']],
    ['', '', []],
  ] as const) {
    await user.click(await screen.findByRole('button', { name: 'Edit resume' }))
    const form = within(screen.getByRole('form', { name: 'Edit resume' }))
    const project = within(form.getByRole('group', { name: 'Reports' }))
    if (summary) {
      expect(project.getByDisplayValue('A **reporting** platform.')).toBeTruthy()
      expect(project.getByDisplayValue('Go, Redis')).toBeTruthy()
    }
    change(project.getByLabelText('Project summary'), summary)
    change(project.getByLabelText('Project tech stack'), tags)
    await user.click(form.getByRole('button', { name: 'Save changes' }))
    await screen.findByText('Resume saved')
    expect(calls.at(-1)?.route).toBe(patch)
    expect(calls.at(-1)?.body).toEqual({
      name: version.name,
      structured_payload: { ...payload, projects: [{ ...payload.projects[0], summary, tech_stack: stack }] },
    })
    expect(screen.getByRole('button', { name: 'Evidence e1' })).toBeTruthy()
    if (summary) {
      expect(screen.getByText(summary)).toBeTruthy()
      for (const tag of stack) expect(screen.getByText(tag)).toBeTruthy()
    }
  }
  expect(screen.queryByText('Kafka')).toBeNull()
  expect(screen.queryByText('Frequent customer reports.')).toBeNull()
})

it('rejects unreadable V3 fields before allowing a partial edit', () => {
  for (const invalid of [
    { template: 'other' }, { density: 0 }, { review_notes: [{}] },
    { alignment_map: [{ skill: 'SQL', status: 'unknown' }] },
    { alignment_map: [{ skill: 'SQL', status: 'met', note: {} }] },
    { projects: [{ ...payload.projects[0], summary: 123 }] },
    { projects: [{ ...payload.projects[0], tech_stack: [null] }] },
  ]) expect(readResumePayload({ ...payload, ...invalid })).toBeUndefined()
})

it('filters and localizes read-only exemplars, imports anonymized text, toggles a custom entry and confirms deletion', async () => {
  const user = userEvent.setup()
  const added = { ...custom, id: 'new', title: 'Event pipeline', role_category: 'backend' }
  const calls = mockApi({
    [listRoute]: (_, params) => [builtin, custom].filter(item =>
      !params.has('role_category') || item.role_category === params.get('role_category')),
    [importRoute]: () => added,
    'PATCH /resumes/exemplars/new': body => ({ ...added, ...body }),
    'DELETE /resumes/exemplars/new': () => new Response(null, { status: 204 }),
  })
  render(<App />)
  const bank = screen.getByRole('button', { name: 'Style exemplar bank' })
  expect(bank.getAttribute('aria-expanded')).toBe('false')
  await user.click(bank)
  const row = (name: string) => within(screen.getByRole('button', { name }).closest('li')!)
  const example = await screen.findByRole('button', { name: builtin.title })
  expect(row(builtin.title).getByText('Built-in exemplar')).toBeTruthy()
  expect(row(builtin.title).queryByRole('checkbox')).toBeNull()
  expect(row(builtin.title).queryByRole('button', { name: /Delete/ })).toBeNull()
  expect(row(custom.title).getByRole('checkbox')).toBeTruthy()
  await user.click(example)
  expect(example.getAttribute('aria-expanded')).toBe('true')
  for (const text of [builtin.style_notes, ...builtin.bullet_patterns, ...builtin.section_tips]) {
    expect(row(builtin.title).getByText(text)).toBeTruthy()
  }
  await user.selectOptions(screen.getByLabelText('Filter exemplars by role'), 'backend')
  expect(screen.queryByText(custom.title)).toBeNull()
  await user.click(screen.getByRole('button', { name: 'Import exemplar' }))
  const form = within(screen.getByRole('form', { name: 'Import exemplar' }))
  expect(form.getByDisplayValue('Backend developer')).toBeTruthy()
  change(form.getByLabelText('Exemplar title'), '  ' + added.title)
  change(form.getByLabelText('Anonymized resume text'), '  Improved event throughput.  ')
  await user.click(screen.getByRole('button', { name: '中文 / EN' }))
  expect((form.getByLabelText('已脱敏的简历文本') as HTMLTextAreaElement).value).toBe('  Improved event throughput.  ')
  expect(screen.getByText('内置标杆')).toBeTruthy()
  expect(calls.filter(call => call.route === listRoute).map(call => call.params.toString()))
    .toEqual(['lang=en', 'role_category=backend&lang=en', 'role_category=backend&lang=zh'])
  await user.click(form.getByRole('button', { name: '导入标杆简历' }))
  await screen.findByRole('button', { name: added.title })
  expect(calls.at(-1)?.body).toEqual({
    title: added.title, role_category: 'backend', raw_text: 'Improved event throughput.', use_llm: false, lang: 'zh',
  })
  const enabled = row(added.title).getByRole('checkbox') as HTMLInputElement
  expect(enabled.checked).toBe(true)
  await user.click(enabled)
  await waitFor(() => expect(enabled.checked).toBe(false))
  expect(calls.at(-1)).toMatchObject({ route: 'PATCH /resumes/exemplars/new', body: { enabled: false } })
  await user.click(row(added.title).getByRole('button', { name: '删除 ' + added.title }))
  expect(calls.some(call => call.route.startsWith('DELETE'))).toBe(false)
  await user.click(row(added.title).getByRole('button', { name: '确认删除' }))
  expect(calls.at(-1)?.route).toBe('DELETE /resumes/exemplars/new')
  expect(screen.queryByText(added.title)).toBeNull()
})

it.each(['github.com/org/resumes/blob/main/example.md', 'raw.githubusercontent.com/org/resumes/main/example.md'])(
  'imports a public file from %s with the chosen provider and excludes the inactive text draft', async path => {
    const user = userEvent.setup()
    const url = 'https://' + path
    const calls = mockApi({
      'GET /system/status': () => ({
        ...status, privacy_and_llm: { ...status.privacy_and_llm, cloud_providers: [
          { id: 'openai', label: 'OpenAI', model: 'test', configured: true, is_default: false },
        ] },
      }),
      [importRoute]: () => custom,
    })
    render(<App />)
    await user.click(screen.getByRole('button', { name: 'Style exemplar bank' }))
    await user.click(screen.getByRole('button', { name: 'Import exemplar' }))
    const form = within(screen.getByRole('form', { name: 'Import exemplar' }))
    change(form.getByLabelText('Exemplar title'), custom.title)
    await user.selectOptions(form.getByLabelText('Exemplar role category'), 'sdet')
    change(form.getByLabelText('Anonymized resume text'), 'Unsubmitted notes')
    await user.click(form.getByRole('button', { name: 'GitHub URL' }))
    const field = form.getByLabelText('Public GitHub URL') as HTMLInputElement
    for (const bad of ['https://github.com.example.org/test.md', 'http://github.com/org/resume', 'https://github.com@other.test/x']) {
      change(field, bad)
      expect(field.validity.patternMismatch).toBe(true)
    }
    await user.click(form.getByRole('button', { name: 'Import exemplar' }))
    expect(calls.some(call => call.route === importRoute)).toBe(false)
    change(field, url)
    await user.click(form.getByLabelText(/Use LLM/))
    await user.selectOptions(form.getByLabelText('Model provider'), 'openai')
    await user.click(form.getByRole('button', { name: 'Import exemplar' }))
    expect(await screen.findByRole('button', { name: custom.title })).toBeTruthy()
    expect(calls.at(-1)).toMatchObject({ route: importRoute })
    expect(calls.at(-1)?.body).toEqual({
      title: custom.title, role_category: 'sdet', source_url: url, use_llm: true, llm_provider: 'openai', lang: 'en',
    })
  },
)

it('imports an exemplar with a model and effort override on the default provider', async () => {
  const user = userEvent.setup()
  const calls = mockApi({ 'GET /system/status': () => modelStatus, [importRoute]: () => custom })
  render(<App />)
  await user.click(screen.getByRole('button', { name: 'Style exemplar bank' }))
  await user.click(screen.getByRole('button', { name: 'Import exemplar' }))
  const form = within(screen.getByRole('form', { name: 'Import exemplar' }))
  change(form.getByLabelText('Exemplar title'), custom.title)
  change(form.getByLabelText('Anonymized resume text'), 'Sample text')
  await user.click(form.getByLabelText(/Use LLM/))
  await user.selectOptions(form.getByLabelText('Model'), 'gpt-5.4')
  await user.selectOptions(form.getByLabelText('Reasoning effort'), 'minimal')
  await user.click(form.getByRole('button', { name: 'Import exemplar' }))
  expect(calls.find(c => c.route === importRoute)?.body).toEqual({
    title: custom.title, raw_text: 'Sample text', lang: 'en', use_llm: true, llm_model: 'gpt-5.4', reasoning_effort: 'minimal',
  })
})

it('keeps import drafts through errors and collapse, and leaves an exemplar enabled after a rejected update', async () => {
  const user = userEvent.setup()
  let failed = false
  const unavailable = () => Response.json({}, { status: 503 })
  mockApi({
    [importRoute]: () => {
      if (failed) return custom
      failed = true
      return unavailable()
    },
    'PATCH /resumes/exemplars/custom': unavailable,
  })
  render(<App />)
  const bank = screen.getByRole('button', { name: 'Style exemplar bank' })
  await user.click(bank)
  const submit = () => user.click(screen.getByRole('button', { name: 'Import exemplar' }))
  await submit()
  change(screen.getByLabelText('Exemplar title'), custom.title)
  change(screen.getByLabelText('Anonymized resume text'), 'Testing patterns')
  await submit()
  expect((await screen.findByRole('alert')).textContent).toContain('HTTP 503')
  await user.click(bank)
  await user.click(bank)
  expect(screen.getByDisplayValue('Testing patterns')).toBeTruthy()
  await submit()
  const enabled = await screen.findByRole('checkbox', { name: 'Enabled for Automation' }) as HTMLInputElement
  expect(screen.queryByRole('alert')).toBeNull()
  await user.click(enabled)
  expect((await screen.findByRole('alert')).textContent).toContain('HTTP 503')
  expect(enabled.checked).toBe(true)
  expect(enabled.disabled).toBe(false)
})

it('encodes IDs, retains individual export options and honors explicit exemplar locales', async () => {
  const calls = mockApi({
    [importRoute]: () => custom,
    'PATCH /resumes/exemplars/a%2Fb': () => custom,
    'DELETE /resumes/exemplars/a%2Fb': () => new Response(null, { status: 204 }),
  })
  expect(api.exportUrl('r/1', 'pdf', {})).toBe('/api/v1/resumes/r%2F1/export?format=pdf')
  expect(api.exportUrl('r/1', 'pdf', { template: 'latex' })).toBe('/api/v1/resumes/r%2F1/export?format=pdf&template=latex')
  expect(api.exportUrl('r/1', 'markdown', { density: 'compact' }))
    .toBe('/api/v1/resumes/r%2F1/export?format=markdown&density=compact')
  await api.listResumeExemplars({ lang: 'zh', role_category: 'ai_engineer' })
  await api.importResumeExemplar({ lang: 'zh', title: 'Test', raw_text: 'Sample' })
  await api.updateResumeExemplar('a/b', { enabled: false })
  await api.deleteResumeExemplar('a/b')
  expect(calls.map(call => call.route)).toEqual([
    listRoute, importRoute, 'PATCH /resumes/exemplars/a%2Fb', 'DELETE /resumes/exemplars/a%2Fb',
  ])
  expect(Object.fromEntries(calls[0].params)).toEqual({ role_category: 'ai_engineer', lang: 'zh' })
  expect(calls[1].body).toEqual({ lang: 'zh', title: 'Test', raw_text: 'Sample' })
  expect(calls[2].body).toEqual({ enabled: false })
})
